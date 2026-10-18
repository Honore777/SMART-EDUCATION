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
from app.config import settings
from app.dependencies import get_db
from app.models import School, User, Student
from app import schemas
from app.audit import record_audit
from app.subscription_watch import notify_newly_expired


router = APIRouter(prefix="/platform", tags=["Platform"])

OWNER = RoleChecker("platform_owner")


def _status(school: School) -> str:
    if school.deleted_at is not None:
        return "deleted"
    if not school.active:
        # Never activated: registered but still awaiting platform approval.
        return "pending" if school.subscription_expires_at is None else "suspended"
    if school.subscription_starts_at and school.subscription_starts_at > datetime.utcnow():
        return "scheduled"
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
        subscription_starts_at=school.subscription_starts_at,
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
    # Opening the console doubles as an expiry sweep — a school that lapsed
    # since the hourly tick notifies here instead of waiting.
    await notify_newly_expired(db)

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
            subscription_starts_at=s.subscription_starts_at,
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
    Record or extend a subscription. Either `days` — added onto the current
    expiry (or from today when expired) — or an explicit `until` date that
    becomes the new expiry, end of day.
    """
    school = await _get_school(db, school_id)

    if payload.until is not None:
        new_expiry = datetime.combine(payload.until, datetime.max.time())
        if payload.start is not None:
            new_start = datetime.combine(payload.start, datetime.min.time())
            if new_start >= new_expiry:
                raise HTTPException(
                    status_code=400,
                    detail="The start date must be before the end date.",
                )
            school.subscription_starts_at = new_start
        else:
            school.subscription_starts_at = None
        if new_expiry <= datetime.utcnow():
            raise HTTPException(
                status_code=400, detail="The new expiry date must be in the future."
            )
        school.subscription_expires_at = new_expiry
        what = (f"{payload.start.isoformat()} → {payload.until.isoformat()}"
                if payload.start else f"until {payload.until.isoformat()}")
    elif payload.days is not None:
        base = school.subscription_expires_at
        if base is None or base < datetime.utcnow():
            base = datetime.utcnow()
        school.subscription_expires_at = base + timedelta(days=payload.days)
        school.subscription_starts_at = None
        what = f"by {payload.days} day(s)"
    else:
        raise HTTPException(
            status_code=400, detail="Provide either 'days' or an 'until' date."
        )

    # Renewal resets the notice flag so a future lapse notifies again.
    school.expiry_notice_sent_at = None

    await record_audit(
        db, token, action="platform.subscription.extend",
        entity_type="school", entity_id=school.id,
        summary=f"Extended {school.name} subscription {what}"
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
    """
    Approve a pending school or reactivate a suspended one. Approving a
    school that has never been activated starts its trial clock now, so it
    loses nothing while waiting for review.
    """
    school = await _get_school(db, school_id)
    school.active = True
    school.subscription_starts_at = None
    school.expiry_notice_sent_at = None
    started_trial = school.subscription_expires_at is None
    if started_trial:
        school.subscription_expires_at = (
            datetime.utcnow() + timedelta(days=settings.trial_days)
        )
    await record_audit(
        db, token, action="platform.school.activate",
        entity_type="school", entity_id=school.id,
        summary=(f"Approved school {school.name} — {settings.trial_days}-day "
                 f"trial started" if started_trial
                 else f"Reactivated school {school.name}"),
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
    school.expiry_notice_sent_at = None
    await record_audit(
        db, token, action="platform.school.restore",
        entity_type="school", entity_id=school.id,
        summary=f"Restored school {school.name}",
        request=request,
    )
    await db.commit()
    await db.refresh(school)
    return await _to_out(db, school)
