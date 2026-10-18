"""
Subscription expiry watcher.

No scheduler is needed for correctness — the check runs at app startup, once
an hour on a background task, and every time the platform console loads the
school list. A school that crosses its `subscription_expires_at` notifies
every platform owner (in-app + push) exactly once, thanks to the
`expiry_notice_sent_at` marker, which renewal clears so the *next* lapse
notifies again.
"""
import asyncio
import logging
from datetime import datetime

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.database import AsyncSessionLocal
from app.models import School, User, UserRole
from app.notifications import notify_user


logger = logging.getLogger(__name__)

POLL_SECONDS = 3600  # hourly — expiry precision is days, so this is plenty


async def notify_newly_expired(session: AsyncSession) -> int:
    """
    Tell every platform owner about schools that lapsed since the last
    notice. Returns how many schools were flagged.
    """
    now = datetime.utcnow()
    expired = (await session.execute(
        select(School).where(
            School.active == True,
            School.deleted_at.is_(None),
            School.subscription_expires_at.is_not(None),
            School.subscription_expires_at <= now,
            School.expiry_notice_sent_at.is_(None),
        )
    )).scalars().all()
    if not expired:
        return 0

    owners = (await session.execute(
        select(User).where(User.role == UserRole.PLATFORM_OWNER)
    )).scalars().all()

    for school in expired:
        school.expiry_notice_sent_at = now
    await session.commit()

    for school in expired:
        contact = school.email or "no email"
        if school.phone:
            contact += f" / {school.phone}"
        for owner in owners:
            await notify_user(
                session, None, owner.id,
                "Subscription expired",
                f"{school.name}'s subscription has expired — their staff "
                f"can no longer sign in. Contact: {contact}.",
                data={"school_id": school.id},
            )
        logger.info("Expiry notice sent for school %s (%s)", school.id, school.name)
    return len(expired)


async def watch_subscriptions() -> None:
    """
    Hourly background loop. Failures are logged and retried on the next tick —
    a database blip must never kill the watcher for the process's lifetime.
    """
    while True:
        try:
            async with AsyncSessionLocal() as session:
                await notify_newly_expired(session)
        except Exception:
            logger.exception("Subscription expiry check failed")
        await asyncio.sleep(POLL_SECONDS)
