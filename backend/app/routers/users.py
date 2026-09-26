"""
User management router.

The school owner manages every account, including other owners and admins.
Admins manage staff accounts only (teachers, finance, store, etc.) — they can
never create, edit, or deactivate owner/admin accounts.

Accounts created here get a temporary password and `must_change_password`, so
the staff member chooses their own password at first sign-in.
"""
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db, get_current_token
from app.models import (
    User, UserRole, School, ParentStudent, Student, Classroom,
    ClassEnrollment, EnrollmentStatus,
)
from app import schemas
from app.auth import get_password_hash
from app.audit import record_audit


router = APIRouter(prefix="/users", tags=["Users"])

# Roles above the staff line: only the owner may touch accounts holding them.
PRIVILEGED_ROLES = {UserRole.OWNER.value, UserRole.ADMIN.value}

STAFF_ROLES = [
    UserRole.HEAD_OF_CLASS.value,
    UserRole.TEACHER.value,
    UserRole.FINANCE.value,
    UserRole.DISCIPLINE.value,
    UserRole.DISCIPLINE_MANAGER.value,
    UserRole.STORE.value,
    UserRole.LIBRARIAN.value,
    UserRole.PARENT.value,
]


def _allowed_user_roles(token: TokenPayload) -> list:
    """Roles this caller may assign. platform_owner is never creatable."""
    if token.role == UserRole.OWNER.value:
        return [r.value for r in UserRole if r != UserRole.PLATFORM_OWNER]
    return STAFF_ROLES


def _can_manage(token: TokenPayload, target: User) -> None:
    """Admins may manage staff only; the owner may manage anyone but themselves."""
    if target.id == int(token.sub):
        raise HTTPException(
            status_code=400,
            detail="Use your profile page to edit your own account",
        )
    if token.role != UserRole.OWNER.value and target.role.value in PRIVILEGED_ROLES:
        raise HTTPException(
            status_code=403,
            detail="Only the school owner can manage admin accounts",
        )


async def _get_target(db: AsyncSession, token: TokenPayload, user_id: int) -> User:
    user = await db.get(User, user_id)
    if not user or user.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="User not found")
    return user


async def _assert_not_last_owner(db: AsyncSession, token: TokenPayload, target: User) -> None:
    """Never let a school end up with no active owner."""
    if target.role != UserRole.OWNER or not target.is_active:
        return
    remaining = await db.execute(
        select(func.count(User.id)).where(
            User.tenant_id == token.tenant_id,
            User.role == UserRole.OWNER,
            User.is_active == True,
            User.id != target.id,
        )
    )
    if not (remaining.scalar() or 0):
        raise HTTPException(
            status_code=400,
            detail="This is the school's only active owner. "
                   "Transfer ownership to another account first.",
        )


@router.post("", response_model=schemas.UserOut, status_code=status.HTTP_201_CREATED)
async def create_user(
    payload: schemas.UserCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(UserRole.OWNER.value, UserRole.ADMIN.value)),
):
    """Create a new user under the authenticated tenant."""
    if payload.role.value not in _allowed_user_roles(token):
        raise HTTPException(status_code=403, detail="Not allowed to create this role")

    # Email is globally unique: it is the sign-in identifier.
    existing = await db.execute(
        select(User).where(User.email == payload.email.strip().lower())
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Email already registered")

    user = User(
        tenant_id=token.tenant_id,
        email=payload.email.strip().lower(),
        phone=payload.phone,
        full_name=payload.full_name,
        hashed_password=get_password_hash(payload.password),
        role=payload.role.value,
        must_change_password=True,
    )
    db.add(user)
    await db.flush()

    await record_audit(
        db, token, action="user.create",
        entity_type="user", entity_id=user.id,
        summary=f"Created {payload.role.value} account for {user.full_name} ({user.email})",
        request=request,
    )
    await db.commit()
    await db.refresh(user)
    return user


@router.get("", response_model=schemas.UserList)
async def list_users(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(UserRole.OWNER.value, UserRole.ADMIN.value)),
):
    """
    List all users for the current school.

    Parent rows carry their linked children so the office can see exactly
    which family an account belongs to before disabling it.
    """
    users = (
        await db.execute(
            select(User)
            .where(User.tenant_id == token.tenant_id)
            .order_by(User.created_at)
        )
    ).scalars().all()

    # One batched pass: parent id → linked children (with their class name).
    parent_ids = [u.id for u in users if u.role == UserRole.PARENT]
    children_map: dict[int, list[schemas.LinkedChildOut]] = {pid: [] for pid in parent_ids}
    if parent_ids:
        link_rows = (
            await db.execute(
                select(ParentStudent.parent_id, ParentStudent.relation_type, Student)
                .join(Student, Student.id == ParentStudent.student_id)
                .where(
                    ParentStudent.parent_id.in_(parent_ids),
                    ParentStudent.active == True,
                )
                .order_by(Student.first_name, Student.last_name)
            )
        ).all()

        child_ids = {student.id for _, _, student in link_rows}
        class_names: dict[int, str] = {}
        if child_ids:
            enroll_rows = (
                await db.execute(
                    select(ClassEnrollment.student_id, Classroom.name)
                    .join(Classroom, Classroom.id == ClassEnrollment.classroom_id)
                    .where(
                        ClassEnrollment.student_id.in_(child_ids),
                        ClassEnrollment.status == EnrollmentStatus.ACTIVE,
                    )
                    .order_by(ClassEnrollment.academic_year.desc())
                )
            ).all()
            for student_id, class_name in enroll_rows:
                class_names.setdefault(student_id, class_name)

        for parent_id, relation, student in link_rows:
            children_map[parent_id].append(
                schemas.LinkedChildOut(
                    id=student.id,
                    full_name=f"{student.first_name} {student.last_name}",
                    unique_key=student.unique_key,
                    classroom_name=class_names.get(student.id),
                    relation=relation.value if relation else None,
                )
            )

    items = []
    for user in users:
        out = schemas.UserOut.model_validate(user)
        out.children = children_map.get(user.id, [])
        items.append(out)
    return schemas.UserList(items=items)


@router.get("/me", response_model=schemas.UserOut)
async def my_profile(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """The signed-in user's own profile."""
    user = await db.get(User, int(token.sub))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return user


@router.patch("/me", response_model=schemas.UserOut)
async def update_profile(
    payload: schemas.ProfileUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """Self-service edit of the caller's own name, phone, or email."""
    user = await db.get(User, int(token.sub))
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    changes = payload.model_dump(exclude_none=True)
    new_email = changes.get("email")
    if new_email:
        new_email = new_email.strip().lower()
        taken = await db.execute(
            select(User.id).where(User.email == new_email, User.id != user.id)
        )
        if taken.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="Email already registered")
        changes["email"] = new_email

    for field, value in changes.items():
        setattr(user, field, value)

    await record_audit(
        db, token, action="user.profile_update",
        entity_type="user", entity_id=user.id,
        summary=f"Updated own profile: {', '.join(changes) or 'no changes'}",
        request=request,
    )
    await db.commit()
    await db.refresh(user)
    return user


@router.patch("/{user_id}", response_model=schemas.UserOut)
async def update_user(
    user_id: int,
    payload: schemas.UserUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(UserRole.OWNER.value, UserRole.ADMIN.value)),
):
    """Edit a staff account: name, phone, role, or active flag."""
    target = await _get_target(db, token, user_id)
    _can_manage(token, target)

    changes = payload.model_dump(exclude_none=True)
    new_role = changes.get("role")
    if new_role is not None:
        if new_role.value not in _allowed_user_roles(token):
            raise HTTPException(status_code=403, detail="Not allowed to assign this role")
        # A privileged target keeps the owner-only guard even if the caller
        # somehow holds permission to assign the new role.
        if target.role.value in PRIVILEGED_ROLES or new_role.value in PRIVILEGED_ROLES:
            if token.role != UserRole.OWNER.value:
                raise HTTPException(status_code=403, detail="Only the school owner can change admin roles")
        changes["role"] = new_role

    if changes.get("is_active") is False or (new_role is not None and new_role != target.role):
        await _assert_not_last_owner(db, token, target)

    for field, value in changes.items():
        setattr(target, field, value)

    await record_audit(
        db, token, action="user.update",
        entity_type="user", entity_id=target.id,
        summary=f"Updated {target.full_name}: {', '.join(changes) or 'no changes'}",
        request=request,
    )
    await db.commit()
    await db.refresh(target)
    return target


@router.post("/{user_id}/reset-password", response_model=dict)
async def reset_user_password(
    user_id: int,
    payload: schemas.AdminPasswordReset,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(UserRole.OWNER.value, UserRole.ADMIN.value)),
):
    """
    Set a new temporary password for a staff member. The account is flagged
    `must_change_password` so the user chooses their own at next sign-in.
    """
    target = await _get_target(db, token, user_id)
    _can_manage(token, target)

    target.hashed_password = get_password_hash(payload.new_password)
    target.must_change_password = True

    await record_audit(
        db, token, action="user.password_reset",
        entity_type="user", entity_id=target.id,
        summary=f"Reset password for {target.full_name}",
        request=request,
    )
    await db.commit()
    return {"message": f"Password reset for {target.full_name}. They must set a new one at next sign-in."}
