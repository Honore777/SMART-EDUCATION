"""
Notifications router.

- Users see their in-app notifications.
- Users can mark a notification as read.
- Users can register their FCM push token (from the PWA or mobile app).
"""
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from app.auth import TokenPayload
from app.dependencies import get_db, get_current_token
from app.models import Notification, User
from app import schemas


router = APIRouter(prefix="/notifications", tags=["Notifications"])


class PushTokenPayload(BaseModel):
    fcm_token: str


@router.get("", response_model=list[schemas.NotificationOut])
async def list_notifications(
    unread_only: bool = False,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """Return the current user's notifications (per-user, tenant-agnostic)."""
    q = select(Notification).where(Notification.user_id == int(token.sub))
    if unread_only:
        q = q.where(Notification.read_at.is_(None))
    q = q.order_by(Notification.created_at.desc())
    result = await db.execute(q)
    return result.scalars().all()


@router.post("/{notification_id}/read", response_model=schemas.NotificationOut)
async def mark_as_read(
    notification_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """Mark a notification as read."""
    note = await db.get(Notification, notification_id)
    if not note or note.user_id != int(token.sub):
        raise HTTPException(status_code=404, detail="Notification not found")
    note.read_at = datetime.utcnow()
    await db.commit()
    await db.refresh(note)
    return note


@router.post("/push-token")
async def register_push_token(
    payload: PushTokenPayload,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """
    Store the user's Firebase push token.

    A device token identifies a browser, not a person, so it is detached from
    any other account first. Without this, a shared phone or school computer
    would keep delivering one family's alerts to whoever signed in next.
    """
    user = await db.get(User, int(token.sub))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    previous_owners = (await db.execute(
        select(User).where(
            User.fcm_token == payload.fcm_token,
            User.id != user.id,
        )
    )).scalars().all()
    for other in previous_owners:
        other.fcm_token = None

    user.fcm_token = payload.fcm_token
    await db.commit()
    return {"message": "Push token updated"}


@router.delete("/push-token")
async def remove_push_token(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """
    Turn push off. The browser keeps its permission, but with no stored token
    the backend has nowhere to send to, so alerts stop immediately. In-app
    notifications continue to work.
    """
    user = await db.get(User, int(token.sub))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    user.fcm_token = None
    await db.commit()
    return {"message": "Push notifications turned off"}


@router.get("/push-status")
async def push_status(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """Whether this account currently has a push token registered."""
    user = await db.get(User, int(token.sub))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return {"enabled": bool(user.fcm_token)}
