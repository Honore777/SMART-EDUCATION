"""
Audit trail browsing.

Only school leadership can read the trail, and nobody can edit or delete it
through the API. This is what lets a head teacher answer "who changed this
mark?" or "who received this payment?" with confidence.
"""
from datetime import date, datetime, time
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import or_, func
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db
from app.models import AuditLog
from app import schemas
from app.pagination import PageParams, page_params, paginate


router = APIRouter(prefix="/audit", tags=["Audit"])


@router.get("")
async def list_audit_logs(
    q: str | None = Query(None, description="Search actor, action, or summary"),
    action: str | None = None,
    entity_type: str | None = None,
    actor_id: int | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    params: PageParams = Depends(page_params),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin")),
):
    """Paginated, filterable audit trail for the signed-in school."""
    query = select(AuditLog).where(AuditLog.tenant_id == token.tenant_id)

    if q:
        pattern = f"%{q.strip().lower()}%"
        query = query.where(
            or_(
                func.lower(AuditLog.actor_email).like(pattern),
                func.lower(AuditLog.actor_name).like(pattern),
                func.lower(AuditLog.action).like(pattern),
                func.lower(AuditLog.summary).like(pattern),
            )
        )
    if action:
        query = query.where(AuditLog.action == action)
    if entity_type:
        query = query.where(AuditLog.entity_type == entity_type)
    if actor_id:
        query = query.where(AuditLog.actor_id == actor_id)
    if start_date:
        query = query.where(AuditLog.created_at >= datetime.combine(start_date, time.min))
    if end_date:
        query = query.where(AuditLog.created_at <= datetime.combine(end_date, time.max))

    query = query.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
    return await paginate(db, query, params)


@router.get("/actions", response_model=list[str])
async def list_actions(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin")),
):
    """Distinct action names, used to populate the filter dropdown."""
    rows = await db.execute(
        select(AuditLog.action)
        .where(AuditLog.tenant_id == token.tenant_id)
        .distinct()
        .order_by(AuditLog.action)
    )
    return [row[0] for row in rows.all()]
