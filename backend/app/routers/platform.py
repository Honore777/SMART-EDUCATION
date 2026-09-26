"""
Platform owner console.

Endpoints for the software vendor (role=platform_owner) to manage tenant
schools: list them with usage stats, edit details, suspend/reactivate,
record or extend subscriptions, and soft-delete/restore accounts.
"""
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db
from app.models import School, User, Student
from app import schemas
from app.audit import record_audit


router = APIRouter(prefix="/platform", tags=["Platform"])

OWNER = RoleChecker("platform_owner")


def _status(school: School) -> str:
    if school.deleted_at is not None:
        return "deleted"
    if not school.active:
        return "suspended"
    if school.subscription_expires_at and school.subscription_expires_at < datetime.utcnow():
        return "expired"
    return "active"


async def _get_school(db: AsyncSession, school_id: int) -> School:
    school = await db.get(School, school_id)
    if not school:
        raise HTTPException(status_code=404, detail="School not found")
    return school


async def _to_out(db: AsyncSession, school: School) -> schemas.PlatformSchoolOut:
    users = await db.execute(
        select(func.count(User.id)).where(User.tenant_id == school.id)
    )
    students = await db.execute(
        select(func.count(Student.id)).where(Student.tenant_id == school.id)
    )
    return schemas.PlatformSchoolOut(
        id=school.id,
        name=school.name,
        slug=school.slug,
        address=school.address,
        phone=school.phone,
        email=school.email,
        active=school.active,
        subscription_expires_at=school.subscription_expires_at,
        deleted_at=school.deleted_at,
        created_at=school.created_at,
        user_count=users.scalar() or 0,
        student_count=students.scalar() or 0,
        status=_status(school),
    )


@router.get("/schools", response_model=list[schemas.PlatformSchoolOut])
async def list_schools(
    include_deleted: bool = False,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(OWNER),
):
    """Every registered school with usage counts and computed status."""
    q = select(School).order_by(School.created_at.desc())
    if not include_deleted:
        q = q.where(School.deleted_at.is_(None))
    schools = (await db.execute(q)).scalars().all()

    # Two grouped queries for the whole list instead of two per school.
    school_ids = [s.id for s in schools]
    user_counts: dict[int, int] = {}
    student_counts: dict[int, int] = {}
    if school_ids:
        for row in (await db.execute(
            select(User.tenant_id, func.count(User.id))
            .where(User.tenant_id.in_(school_ids))
            .group_by(User.tenant_id)
        )).all():
            user_counts[row[0]] = row[1]
        for row in (await db.execute(
            select(Student.tenant_id, func.count(Student.id))
            .where(Student.tenant_id.in_(school_ids))
            .group_by(Student.tenant_id)
        )).all():
            student_counts[row[0]] = row[1]

    return [
        schemas.PlatformSchoolOut(
            id=s.id,
            name=s.name,
            slug=s.slug,
            address=s.address,
            phone=s.phone,
            email=s.email,
            active=s.active,
            subscription_expires_at=s.subscription_expires_at,
            deleted_at=s.deleted_at,
            created_at=s.created_at,
            user_count=user_counts.get(s.id, 0),
            student_count=student_counts.get(s.id, 0),
            status=_status(s),
        )
        for s in schools
    ]


@router.patch("/schools/{school_id}", response_model=schemas.PlatformSchoolOut)
async def update_school(
    school_id: int,
    payload: schemas.PlatformSchoolUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(OWNER),
):
    """Edit a school's profile details."""
    school = await _get_school(db, school_id)
    changes = payload.model_dump(exclude_none=True)
    for field, value in changes.items():
        setattr(school, field, value)

    await record_audit(
        db, token, action="platform.school.update",
        entity_type="school", entity_id=school.id,
        summary=f"Updated school {school.name}: {', '.join(changes) or 'no changes'}",
        request=request,
    )
    await db.commit()
    await db.refresh(school)
    return await _to_out(db, school)


@router.post("/schools/{school_id}/subscription", response_model=schemas.PlatformSchoolOut)
async def extend_subscription(
    school_id: int,
    payload: schemas.SubscriptionExtend,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(OWNER),
):
    """
    Record or extend a subscription. Extends from the current expiry when it is
    still in the future, otherwise from today.
    """
    school = await _get_school(db, school_id)
    base = school.subscription_expires_at
    if base is None or base < datetime.utcnow():
        base = datetime.utcnow()
    school.subscription_expires_at = base + timedelta(days=payload.days)

    await record_audit(
        db, token, action="platform.subscription.extend",
        entity_type="school", entity_id=school.id,
        summary=f"Extended {school.name} subscription by {payload.days} day(s)"
                + (f" — {payload.note}" if payload.note else ""),
        request=request,
    )
    await db.commit()
    await db.refresh(school)
    return await _to_out(db, school)


@router.post("/schools/{school_id}/deactivate", response_model=schemas.PlatformSchoolOut)
async def deactivate_school(
    school_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(OWNER),
):
    """Suspend a school: its users cannot sign in until reactivated."""
    school = await _get_school(db, school_id)
    school.active = False
    await record_audit(
        db, token, action="platform.school.deactivate",
        entity_type="school", entity_id=school.id,
        summary=f"Suspended school {school.name}",
        request=request,
    )
    await db.commit()
    await db.refresh(school)
    return await _to_out(db, school)


@router.post("/schools/{school_id}/activate", response_model=schemas.PlatformSchoolOut)
async def activate_school(
    school_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(OWNER),
):
    """Reactivate a suspended school."""
    school = await _get_school(db, school_id)
    school.active = True
    await record_audit(
        db, token, action="platform.school.activate",
        entity_type="school", entity_id=school.id,
        summary=f"Reactivated school {school.name}",
        request=request,
    )
    await db.commit()
    await db.refresh(school)
    return await _to_out(db, school)


@router.delete("/schools/{school_id}", response_model=schemas.PlatformSchoolOut)
async def delete_school(
    school_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(OWNER),
):
    """Soft-delete a school. Data is kept; sign-in is blocked until restored."""
    school = await _get_school(db, school_id)
    school.deleted_at = datetime.utcnow()
    await record_audit(
        db, token, action="platform.school.delete",
        entity_type="school", entity_id=school.id,
        summary=f"Soft-deleted school {school.name}",
        request=request,
    )
    await db.commit()
    await db.refresh(school)
    return await _to_out(db, school)


@router.post("/schools/{school_id}/restore", response_model=schemas.PlatformSchoolOut)
async def restore_school(
    school_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(OWNER),
):
    """Undo a soft delete."""
    school = await _get_school(db, school_id)
    school.deleted_at = None
    await record_audit(
        db, token, action="platform.school.restore",
        entity_type="school", entity_id=school.id,
        summary=f"Restored school {school.name}",
        request=request,
    )
    await db.commit()
    await db.refresh(school)
    return await _to_out(db, school)
