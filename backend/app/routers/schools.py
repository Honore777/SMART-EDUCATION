"""
School (tenant) management.

Schools normally self-register via /auth/register-school. These endpoints let
the platform owner create or list tenants directly, and let a school's own
owner/admins view (and the owner edit) their tenant profile and subscription.
"""
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile, File
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db
from app.models import School, User, Student
from app import schemas
from app.audit import record_audit
from app.scoping import STAFF_ROLES
from app.storage import upload_school_logo, delete_school_logo


router = APIRouter(prefix="/schools", tags=["Schools"])

# Any school staff member may read their own school's public profile —
# the dashboard shows the logo, name, and contact details to everyone.
STAFF_READERS = STAFF_ROLES


def _status(school: School) -> str:
    if school.deleted_at is not None:
        return "deleted"
    if not school.active:
        return "pending" if school.subscription_expires_at is None else "suspended"
    if school.subscription_starts_at and school.subscription_starts_at > datetime.utcnow():
        return "scheduled"
    if school.subscription_expires_at and school.subscription_expires_at < datetime.utcnow():
        return "expired"
    return "active"


async def _settings_out(db: AsyncSession, school: School) -> schemas.SchoolSettingsOut:
    users = await db.execute(
        select(func.count(User.id)).where(User.tenant_id == school.id)
    )
    students = await db.execute(
        select(func.count(Student.id)).where(Student.tenant_id == school.id)
    )
    days_left = None
    if school.subscription_expires_at:
        days_left = (school.subscription_expires_at - datetime.utcnow()).days
    return schemas.SchoolSettingsOut(
        id=school.id,
        name=school.name,
        slug=school.slug,
        address=school.address,
        phone=school.phone,
        phone_alt=school.phone_alt,
        email=school.email,
        district=school.district,
        motto=school.motto,
        headteacher_name=school.headteacher_name,
        logo_url=school.logo_url,
        active=school.active,
        subscription_starts_at=school.subscription_starts_at,
        subscription_expires_at=school.subscription_expires_at,
        created_at=school.created_at,
        status=_status(school),
        days_left=days_left,
        user_count=users.scalar() or 0,
        student_count=students.scalar() or 0,
    )


@router.get("/me", response_model=schemas.SchoolSettingsOut)
async def my_school(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STAFF_READERS)),
):
    """The caller's own school: profile, usage counts, and subscription state."""
    school = await db.get(School, token.tenant_id)
    if not school:
        raise HTTPException(status_code=404, detail="School not found")
    return await _settings_out(db, school)


@router.patch("/me", response_model=schemas.SchoolSettingsOut)
async def update_my_school(
    payload: schemas.SchoolUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner")),
):
    """Owner-only: edit the school's profile (name, address, phone, email)."""
    school = await db.get(School, token.tenant_id)
    if not school:
        raise HTTPException(status_code=404, detail="School not found")

    changes = payload.model_dump(exclude_none=True)
    if "name" in changes and changes["name"]:
        changes["name"] = changes["name"].strip()
    for field, value in changes.items():
        setattr(school, field, value)

    await record_audit(
        db, token, action="school.update",
        entity_type="school", entity_id=school.id,
        summary=f"Updated school profile: {', '.join(changes) or 'no changes'}",
        request=request,
    )
    await db.commit()
    await db.refresh(school)
    return await _settings_out(db, school)


@router.post("/me/logo", response_model=schemas.SchoolSettingsOut)
async def upload_logo(
    request: Request,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner")),
):
    """
    Owner-only: upload or replace the school logo. Stored in the shared
    `smartschool` bucket (or the local uploads/ fallback) and shown on the
    school's dashboard.
    """
    school = await db.get(School, token.tenant_id)
    if not school:
        raise HTTPException(status_code=404, detail="School not found")

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="The uploaded file is empty")

    try:
        url = await upload_school_logo(
            tenant_id=school.id,
            school_slug=school.slug,
            data=data,
            content_type=file.content_type or "image/png",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc))

    previous = school.logo_url
    school.logo_url = url

    await record_audit(
        db, token, action="school.logo.upload",
        entity_type="school", entity_id=school.id,
        summary="Uploaded a new school logo",
        request=request,
    )
    await db.commit()
    await db.refresh(school)

    if previous and previous != url:
        await delete_school_logo(previous)

    return await _settings_out(db, school)


@router.delete("/me/logo", response_model=schemas.SchoolSettingsOut)
async def remove_logo(
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner")),
):
    """Owner-only: remove the school logo."""
    school = await db.get(School, token.tenant_id)
    if not school:
        raise HTTPException(status_code=404, detail="School not found")

    previous = school.logo_url
    school.logo_url = None

    await record_audit(
        db, token, action="school.logo.delete",
        entity_type="school", entity_id=school.id,
        summary="Removed the school logo",
        request=request,
    )
    await db.commit()
    await db.refresh(school)
    await delete_school_logo(previous)
    return await _settings_out(db, school)


@router.post("", response_model=schemas.SchoolOut, status_code=201)
async def create_school(
    payload: schemas.SchoolCreate,
    db: AsyncSession = Depends(get_db),
    _=Depends(RoleChecker("platform_owner")),
):
    """Create a new school tenant."""
    school = School(**payload.model_dump())
    db.add(school)
    await db.flush()
    school.tenant_id = school.id
    await db.commit()
    await db.refresh(school)
    return school


@router.get("", response_model=list[schemas.SchoolOut])
async def list_schools(
    db: AsyncSession = Depends(get_db),
    _=Depends(RoleChecker("platform_owner")),
):
    """List all schools in the platform (platform owner only)."""
    result = await db.execute(select(School))
    return result.scalars().all()
