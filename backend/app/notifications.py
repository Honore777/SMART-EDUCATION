"""
Notification dispatcher

Priority:
1. In-app notification (always stored, visible in the bell icon).
2. Firebase Cloud Messaging push (if FCM token and credentials exist).
3. SMS / email fallbacks (only when Twilio / Resend credentials are configured).
"""
import base64
import json
import os
import logging
from datetime import datetime
from typing import Optional
import httpx
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from app.models import Notification, User
from app.config import settings


logger = logging.getLogger(__name__)


# Lazy Firebase initialization so the app starts even if credentials are missing.
_fcm_initialized = False
_fcm_failed = False


def _resolve_credentials_path() -> Optional[str]:
    """
    Locate the service-account JSON.

    The setting is normally a bare filename, which only resolves when the
    process happens to be started from the backend directory. Fall back to a
    path relative to this package so `uvicorn` works from anywhere.
    """
    cred_path = settings.google_application_credentials
    if not cred_path:
        return None
    if os.path.isabs(cred_path) and os.path.exists(cred_path):
        return cred_path
    candidates = [
        cred_path,
        os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), cred_path),
    ]
    for candidate in candidates:
        if os.path.exists(candidate):
            return candidate
    return None


def _credentials_from_env() -> Optional[tuple]:
    """
    Build a credential from FIREBASE_CREDENTIALS_JSON, when set.

    Hosts that offer only environment variables (and no secret-file mount) can
    carry the whole service account this way. Base64 is accepted as well,
    because some dashboards mangle the embedded newlines of the private key.
    """
    raw = (settings.firebase_credentials_json or "").strip()
    if not raw:
        return None
    if not raw.startswith("{"):
        raw = base64.b64decode(raw).decode("utf-8")
    return json.loads(raw), "FIREBASE_CREDENTIALS_JSON"


def _ensure_fcm() -> bool:
    """
    Initialize the Firebase Admin SDK with the service-account credentials.

    The credential must be passed to `initialize_app` explicitly. Without it
    the SDK silently falls back to Application Default Credentials, which are
    absent on a normal server, and every send then fails with
    "Project ID is required to access Cloud Messaging service".

    Two sources are supported, env var first so a deployed value always wins
    over a stale file left in the image:
      1. FIREBASE_CREDENTIALS_JSON — the JSON itself (raw or base64)
      2. GOOGLE_APPLICATION_CREDENTIALS — a path to the JSON file
    """
    global _fcm_initialized, _fcm_failed
    if _fcm_initialized:
        return True
    if _fcm_failed:
        return False
    try:
        import firebase_admin
        from firebase_admin import initialize_app, credentials

        from_env = _credentials_from_env()
        if from_env:
            payload, source = from_env
            cred = credentials.Certificate(payload)
        else:
            cred_path = _resolve_credentials_path()
            if not cred_path:
                logger.warning(
                    "Push disabled: no Firebase credentials. Set "
                    "FIREBASE_CREDENTIALS_JSON, or point "
                    "GOOGLE_APPLICATION_CREDENTIALS at the service-account "
                    "file (looked for %r). In-app notifications still work.",
                    settings.google_application_credentials,
                )
                _fcm_failed = True
                return False
            cred = credentials.Certificate(cred_path)
            source = cred_path

        if not firebase_admin._apps:
            initialize_app(cred)
        _fcm_initialized = True
        logger.info("Firebase push initialized from %s", source)
        return True
    except Exception as e:
        logger.error("Push disabled: could not initialize Firebase: %s", e)
        _fcm_failed = True
        return False


async def create_in_app_notification(
    session: AsyncSession,
    tenant_id: int,
    user_id: int,
    title: str,
    body: str,
    data: Optional[dict] = None,
) -> Notification:
    """Persist an in-app notification and return it."""
    note = Notification(
        tenant_id=tenant_id,
        user_id=user_id,
        title=title,
        body=body,
        channel="in_app",
        data=json.dumps(data) if data else None,
    )
    session.add(note)
    await session.commit()
    return note


async def send_push(token: str, title: str, body: str, data: Optional[dict] = None) -> bool:
    """
    Send a Firebase push notification to a device token.

    Returns False on any failure — the in-app notification has already been
    stored by this point, so a failed push degrades rather than loses the
    message. `messaging.send` is blocking, so it runs in a worker thread to
    keep the event loop responsive.
    """
    if not _ensure_fcm():
        return False
    try:
        import anyio
        from firebase_admin import messaging

        message = messaging.Message(
            notification=messaging.Notification(title=title, body=body),
            data={k: str(v) for k, v in (data or {}).items()},
            token=token,
        )
        message_id = await anyio.to_thread.run_sync(messaging.send, message)
        logger.info("Push sent (%s): %s", message_id, title)
        return True
    except Exception as e:
        # An unregistered token means the browser/app was uninstalled or the
        # permission was revoked. Surface it distinctly so a dead token is not
        # mistaken for a broken configuration.
        name = type(e).__name__
        if name in ("UnregisteredError", "SenderIdMismatchError"):
            logger.info("Push token no longer valid, skipping: %s", name)
        else:
            logger.error("Push send failed (%s): %s", name, e)
        return False


async def send_sms(phone: str, body: str) -> bool:
    """Send SMS via Twilio if configured."""
    if not settings.twilio_sid or not settings.twilio_token or not settings.twilio_phone:
        logger.info("SMS not configured, skipping: %s", body[:40])
        return False
    try:
        url = f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_sid}/Messages.json"
        payload = {
            "From": settings.twilio_phone,
            "To": phone,
            "Body": body,
        }
        async with httpx.AsyncClient() as client:
            r = await client.post(
                url,
                data=payload,
                auth=(settings.twilio_sid, settings.twilio_token),
                timeout=20.0,
            )
            return r.status_code == 201
    except Exception as e:
        logger.warning("SMS send failed: %s", e)
        return False


async def send_email(to: str, subject: str, body: str) -> bool:
    """Send a plain text email via Resend if configured."""
    if not settings.resend_api_key:
        logger.info("Email not configured, skipping: %s", subject)
        return False
    try:
        async with httpx.AsyncClient() as client:
            r = await client.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {settings.resend_api_key}"},
                json={
                    "from": settings.sender_email,
                    "to": to,
                    "subject": subject,
                    "text": body,
                },
                timeout=20.0,
            )
            return r.status_code in (200, 201, 202)
    except Exception as e:
        logger.warning("Email send failed: %s", e)
        return False


async def notify_user(
    session: AsyncSession,
    tenant_id: int,
    user_id: int,
    title: str,
    body: str,
    data: Optional[dict] = None,
    push: bool = True,
    sms: bool = False,
    email: bool = False,
) -> None:
    """
    Multi-channel notification helper.
    Always creates an in-app notification, then tries push/SMS/email as requested.
    """
    # 1. In-app (MVP fallback)
    await create_in_app_notification(session, tenant_id, user_id, title, body, data)

    # 2. Load user contact details
    user = await session.get(User, user_id)
    if not user:
        return

    # 2. Push (FCM only when the service-account JSON is present)
    if push and user.fcm_token:
        await send_push(user.fcm_token, title, body, data)

    # SMS / email are disabled in the MVP; they can be enabled later.
    if sms or email:
        logger.info("SMS/email notifications are disabled in MVP; kept in-app only.")


async def notify_parent_about_attendance(
    session: AsyncSession,
    tenant_id: int,
    student_name: str,
    status: str,
    parent_id: int,
    subject_name: str | None = None,
) -> None:
    """Notify a parent when their child's attendance status is recorded."""
    title = f"Attendance update for {student_name}"
    lesson = f" in {subject_name}" if subject_name else ""
    body = f"{student_name} has been marked {status}{lesson} today."
    await notify_user(
        session,
        tenant_id,
        parent_id,
        title,
        body,
        push=True,
    )
