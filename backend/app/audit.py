"""
Audit logging.

Every write action records who performed it. The actor's email, name, and role
are denormalised onto the log row so the trail stays readable even if the user
is later renamed or deactivated.

Usage inside a router:

    await record_audit(
        db, token, action="student.create",
        entity_type="student", entity_id=student.id,
        summary=f"Registered {student.first_name} {student.last_name}",
        request=request,
    )
"""
from typing import Optional
from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from app.models import AuditLog, User
from app.auth import TokenPayload


async def record_audit(
    db: AsyncSession,
    token: TokenPayload,
    action: str,
    entity_type: Optional[str] = None,
    entity_id: Optional[int | str] = None,
    summary: Optional[str] = None,
    request: Optional[Request] = None,
    commit: bool = False,
) -> None:
    """
    Append an audit entry. Never raises: auditing must not break a business
    action, so failures are swallowed after a rollback-safe attempt.
    """
    try:
        actor_email = None
        actor_name = None
        try:
            result = await db.execute(select(User).where(User.id == int(token.sub)))
            user = result.scalar_one_or_none()
            if user:
                actor_email = user.email
                actor_name = user.full_name
        except Exception:
            pass

        entry = AuditLog(
            tenant_id=token.tenant_id or None,
            actor_id=int(token.sub),
            actor_email=actor_email,
            actor_name=actor_name,
            actor_role=token.role,
            action=action,
            entity_type=entity_type,
            entity_id=str(entity_id) if entity_id is not None else None,
            summary=summary,
            ip_address=request.client.host if request and request.client else None,
        )
        db.add(entry)
        if commit:
            await db.commit()
    except Exception:
        # Auditing is best-effort; never block the caller.
        pass
