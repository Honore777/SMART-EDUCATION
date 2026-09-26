"""
Authentication router.

- Login takes an identifier (email or phone) + password only; the tenant is
  resolved from the account so users never type a school ID.
- /register-school is the public self-service sign-up: it creates the school
  tenant and its first admin in one step, then signs the admin in.
- /seed is a one-time bootstrap that creates the platform owner account.
"""
import re
from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import or_
from pydantic import BaseModel
from app.auth import (
    create_access_token, verify_password, get_password_hash,
    TokenPayload, decode_request_token,
)
from app.dependencies import get_db, get_current_token
from app.models import User, School, UserRole, Notification
from app import schemas
from app.audit import record_audit
from app.config import settings
from app.database import AsyncSessionLocal


router = APIRouter(prefix="/auth", tags=["Auth"])

TRIAL_DAYS = 30


class LoginPayload(BaseModel):
    """Email or phone + password. No school ID — resolved from the account."""
    identifier: str
    password: str


class PlatformOwnerSeed(BaseModel):
    master_key: str
    email: str
    password: str
    full_name: str = "Platform Owner"


def _set_auth_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key="access_token",
        value=token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        max_age=settings.access_token_expire_minutes * 60,
    )


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug or "school"


async def _unique_slug(session: AsyncSession, name: str) -> str:
    base = _slugify(name)
    candidate = base
    suffix = 2
    while True:
        exists = await session.execute(select(School.id).where(School.slug == candidate))
        if not exists.scalar_one_or_none():
            return candidate
        candidate = f"{base}-{suffix}"
        suffix += 1


def _check_school_access(school: School | None) -> None:
    """Block sign-in for deleted, suspended, or expired tenants."""
    if school is None:
        return
    if school.deleted_at is not None:
        raise HTTPException(status_code=403, detail="This school account has been removed")
    if not school.active:
        raise HTTPException(status_code=403, detail="This school account is suspended")
    if school.subscription_expires_at and school.subscription_expires_at < datetime.utcnow():
        raise HTTPException(
            status_code=403,
            detail="This school's subscription has expired. Please contact SmartEducation.",
        )


@router.post("/login", response_model=schemas.TokenResponse)
async def login(payload: LoginPayload, response: Response):
    """Authenticate by email or phone; the tenant comes from the user record."""

    identifier = payload.identifier.strip().lower()
    session = AsyncSessionLocal()
    try:
        result = await session.execute(
            select(User).where(
                or_(User.email == identifier, User.phone == payload.identifier.strip()),
                User.is_active == True,
            )
        )
        user = result.scalars().first()
        if not user or not verify_password(payload.password, user.hashed_password):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")

        if user.tenant_id is not None:
            school = await session.get(School, user.tenant_id)
            _check_school_access(school)
    finally:
        await session.close()

    tenant_id = user.tenant_id or 0
    token = create_access_token(
        user.id, tenant_id, user.role.value,
        must_change_password=user.must_change_password,
    )
    _set_auth_cookie(response, token)
    return schemas.TokenResponse(
        access_token=token,
        role=user.role.value,
        tenant_id=tenant_id,
        user_id=user.id,
        must_change_password=user.must_change_password,
    )


@router.post("/logout", response_model=dict)
async def logout(response: Response):
    """Clear the HttpOnly access token cookie."""
    response.delete_cookie("access_token")
    return {"message": "Logged out"}


@router.post("/change-password", response_model=schemas.TokenResponse)
async def change_password(
    payload: schemas.PasswordChange,
    request: Request,
    response: Response,
    token: TokenPayload = Depends(decode_request_token),
):
    """
    Set a new password. Reachable while a forced change is pending: it uses
    `decode_request_token` rather than `validate_token` so the `mcp` claim does
    not block it. Returns a fresh token so the caller can continue immediately.
    """
    session = AsyncSessionLocal()
    try:
        user = await session.get(User, int(token.sub))
        if not user or not user.is_active:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
        if not verify_password(payload.current_password, user.hashed_password):
            raise HTTPException(status_code=400, detail="Current password is incorrect")
        if payload.current_password == payload.new_password:
            raise HTTPException(status_code=400, detail="Choose a password you have not used here")

        user.hashed_password = get_password_hash(payload.new_password)
        user.must_change_password = False

        await record_audit(
            session, token, action="auth.password_change",
            entity_type="user", entity_id=user.id,
            summary="Changed account password",
            request=request,
        )
        await session.commit()

        tenant_id = user.tenant_id or 0
        new_token = create_access_token(user.id, tenant_id, user.role.value)
        _set_auth_cookie(response, new_token)
        return schemas.TokenResponse(
            access_token=new_token,
            role=user.role.value,
            tenant_id=tenant_id,
            user_id=user.id,
            must_change_password=False,
        )
    finally:
        await session.close()


@router.post("/register-school", response_model=schemas.TokenResponse, status_code=201)
async def register_school(payload: schemas.SchoolRegisterRequest, response: Response):
    """
    Public school self-registration.

    Creates the tenant, makes the registrant its admin, starts a trial
    subscription, notifies every platform owner, and signs the admin in.
    """

    email = payload.admin_email.strip().lower()
    session = AsyncSessionLocal()
    try:
        existing = await session.execute(select(User.id).where(User.email == email))
        if existing.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="This email is already registered")

        school = School(
            name=payload.school_name.strip(),
            slug=await _unique_slug(session, payload.school_name),
            email=email,
            phone=payload.admin_phone,
            active=True,
            subscription_expires_at=datetime.utcnow() + timedelta(days=TRIAL_DAYS),
        )
        session.add(school)
        await session.flush()
        school.tenant_id = school.id

        admin = User(
            tenant_id=school.id,
            email=email,
            phone=payload.admin_phone,
            full_name=payload.admin_name.strip(),
            hashed_password=get_password_hash(payload.password),
            role=UserRole.OWNER,
            is_active=True,
        )
        session.add(admin)
        await session.flush()

        # Notify every platform owner that a new school signed up.
        owners = await session.execute(
            select(User).where(User.role == UserRole.PLATFORM_OWNER)
        )
        for owner in owners.scalars().all():
            session.add(Notification(
                tenant_id=None,
                user_id=owner.id,
                title="New school registered",
                body=f"{school.name} just created an account. "
                     f"Admin: {admin.full_name} ({admin.email}). "
                     f"Trial ends {school.subscription_expires_at:%d %b %Y}.",
                channel="in_app",
                data=f'{{"school_id": {school.id}}}',
            ))

        await session.commit()

        token = create_access_token(admin.id, school.id, admin.role.value)
        _set_auth_cookie(response, token)
        return schemas.TokenResponse(
            access_token=token,
            role=admin.role.value,
            tenant_id=school.id,
            user_id=admin.id,
        )
    finally:
        await session.close()


@router.post("/seed", response_model=dict)
async def seed_platform_owner(payload: PlatformOwnerSeed):
    """
    One-time bootstrap for the software owner. Requires the SECRET_KEY as the
    master key. Creates the platform_owner account (no tenant) used to manage
    schools, subscriptions, and activation.
    """
    if payload.master_key != settings.secret_key:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid master key")


    email = payload.email.strip().lower()
    session = AsyncSessionLocal()
    try:
        existing = await session.execute(
            select(User).where(User.role == UserRole.PLATFORM_OWNER)
        )
        if existing.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="Platform owner already exists")

        owner = User(
            tenant_id=None,
            email=email,
            full_name=payload.full_name,
            hashed_password=get_password_hash(payload.password),
            role=UserRole.PLATFORM_OWNER,
            is_active=True,
        )
        session.add(owner)
        await session.commit()
        return {"message": "Platform owner created", "email": owner.email}
    finally:
        await session.close()


@router.get("/me", response_model=schemas.TokenResponse)
async def me(token: TokenPayload = Depends(get_current_token)):
    """Return the currently authenticated user's token claims."""
    return schemas.TokenResponse(
        access_token="",  # not used here
        role=token.role,
        tenant_id=token.tenant_id,
        user_id=int(token.sub),
        must_change_password=token.mcp,
    )
