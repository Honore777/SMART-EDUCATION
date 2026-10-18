"""
User management router.

The school owner manages every account, including other owners and admins.
Admins manage staff accounts only (teachers, finance, store, etc.) — they can
never create, edit, or deactivate owner/admin accounts.

Accounts created here get a temporary password and `must_change_password`, so
the staff member chooses their own password at first sign-in.
"""
import io
import json
import re
import secrets
from fastapi import (
    APIRouter, Depends, HTTPException, Request, UploadFile, File, Form, status,
)
from fastapi.responses import StreamingResponse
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
from app import import_utils as iu


router = APIRouter(prefix="/users", tags=["Users"])

# Roles above the staff line: only the owner may touch accounts holding them.
PRIVILEGED_ROLES = {UserRole.OWNER.value, UserRole.ADMIN.value}

STAFF_ROLES = [
    UserRole.HEAD_OF_STUDIES.value,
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


# ---------------------------------------------------------------------------
# Staff bulk import (teachers) — onboarding
#
# Same contract as the student importer: upload → preview (nothing written)
# → operator resolves flagged rows → commit creates accounts. Each new
# account gets a random temporary password + must_change_password; the
# plaintext is returned ONCE in the commit response for the credentials sheet
# and is never stored or retrievable again.
# ---------------------------------------------------------------------------
IMPORT_MANAGER_ROLES = (UserRole.OWNER.value, UserRole.ADMIN.value)

_TEACHER_ALIASES = {
    "full_name": {
        "full_name", "full name", "name", "names", "teacher", "teacher_name",
        "teacher name", "amazina", "umwalimu", "staff", "staff name",
    },
    "phone": {
        "phone", "phone_number", "phone number", "telephone", "tel",
        "mobile", "numero", "nimero", "contact",
    },
    "email": {"email", "e mail", "mail", "email_address", "email address", "adresse email", "imeyili"},
    "first_name": {"first_name", "firstname", "first name", "prenom", "prénom"},
    "last_name": {"last_name", "lastname", "last name", "surname", "nom", "nom de famille"},
}

_TEACHER_REQUIRED = ("full_name", "first_name")
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789"


def _temp_password() -> str:
    return "".join(secrets.choice(_PASSWORD_ALPHABET) for _ in range(10))


def _teacher_signin(email: str, phone: str) -> str:
    """Sign-in identity: the real email when present, else phone-derived —
    the same convention parent accounts already use."""
    if email:
        return email.strip().lower()
    digits = re.sub(r"\D", "", phone)
    return f"{digits}@staff.local"


def _parse_teacher_sheet(
    filename: str,
    data: bytes,
    mapping: dict[str, int] | None = None,
    header_row: int | None = None,
) -> list[dict]:
    rows_raw = iu.read_sheet(filename, data)
    if not rows_raw:
        raise ValueError("The file is empty — no rows were found.")

    if mapping is not None:
        header_idx = header_row if header_row is not None else iu.first_nonempty_row(rows_raw)
        colmap = {k: v for k, v in mapping.items() if v is not None and v >= 0}
    else:
        header_idx, colmap = iu.detect_header(rows_raw, _TEACHER_ALIASES, _TEACHER_REQUIRED)
        if header_idx is None:
            raise ValueError("no name column detected")

    parsed: list[dict] = []
    for ridx, row in iu.data_rows(rows_raw, header_idx):
        full = iu.cell(row, colmap.get("full_name", -1))
        if not full:
            first = iu.cell(row, colmap.get("first_name", -1))
            last = iu.cell(row, colmap.get("last_name", -1))
            full = f"{first} {last}".strip()
        parsed.append({
            "row_index": ridx,
            "full_name": full,
            "email": iu.cell(row, colmap.get("email", -1)).lower() or None,
            "phone": iu.cell(row, colmap.get("phone", -1)) or None,
        })
    if not parsed:
        raise ValueError("No rows were found below the header row.")
    return parsed


@router.get("/import/template")
async def teacher_import_template(
    token: TokenPayload = Depends(RoleChecker(*IMPORT_MANAGER_ROLES)),
):
    from openpyxl import Workbook

    wb = Workbook()
    ws = wb.active
    ws.title = "Teachers"
    ws.append(["full_name", "phone", "email"])
    ws.append(["Emmanuel Dusabimana", "0788000111", "emmanuel@school.rw"])
    for col, width in zip("ABC", (24, 16, 28)):
        ws.column_dimensions[col].width = width

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="teacher-import-template.xlsx"'},
    )


async def _teacher_preview_rows(
    db: AsyncSession, token: TokenPayload, parsed: list[dict]
) -> list[schemas.TeacherImportRowPreview]:
    existing = (await db.execute(
        select(User).where(User.tenant_id == token.tenant_id)
    )).scalars().all()
    # Emails are globally unique — a staff member already registered at
    # another school must be flagged here, not fail at commit.
    all_emails = {e.lower() for e in (await db.execute(select(User.email))).scalars().all() if e}
    by_email = {u.email.lower(): u for u in existing if u.email}
    by_phone = {re.sub(r"\D", "", u.phone): u for u in existing if u.phone}

    rows: list[schemas.TeacherImportRowPreview] = []
    file_emails: set[str] = set()
    file_phones: set[str] = set()

    for raw in parsed:
        row = schemas.TeacherImportRowPreview(
            row_index=raw["row_index"], full_name=raw["full_name"] or None,
            email=raw["email"], phone=raw["phone"], status="new",
        )
        name = (raw["full_name"] or "").strip()
        email = (raw["email"] or "").strip().lower()
        digits = re.sub(r"\D", "", raw["phone"] or "")

        if not name:
            row.status, row.message = "invalid", "Missing name"
        elif not email and not digits:
            row.status, row.message = "invalid", "Give an email or a phone number — teachers sign in with one of them"
        elif email and not _EMAIL_RE.match(email):
            row.status, row.message = "invalid", "That email address does not look right"
        elif email and email in file_emails:
            row.status, row.message = "invalid", f"Email {email} appears twice in the file"
        elif digits and digits in file_phones:
            row.status, row.message = "invalid", f"Phone {raw['phone']} appears twice in the file"
        elif email and email in by_email:
            u = by_email[email]
            row.status = "existing"
            row.matched_user_id, row.matched_user = u.id, f"{u.full_name} ({u.email})"
            row.message = "Already has an account"
        elif email and email in all_emails:
            row.status = "existing"
            row.message = "That email is already registered at another school"
        elif digits and digits in by_phone:
            u = by_phone[digits]
            row.status = "existing"
            row.matched_user_id, row.matched_user = u.id, f"{u.full_name} ({u.email})"
            row.message = "This phone number already belongs to an account"
        elif not email and _teacher_signin("", raw["phone"] or "").lower() in all_emails:
            row.status = "existing"
            row.message = "A sign-in for this phone number already exists elsewhere"
        else:
            row.signin_hint = _teacher_signin(email, raw["phone"] or "")
        if email:
            file_emails.add(email)
        if digits:
            file_phones.add(digits)
        rows.append(row)
    return rows


@router.post("/import/preview", response_model=schemas.TeacherImportPreviewResult)
async def teacher_import_preview(
    file: UploadFile = File(...),
    mapping: str | None = Form(None),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*IMPORT_MANAGER_ROLES)),
):
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="The uploaded file is empty")
    try:
        rows_raw = iu.read_sheet(file.filename or "", data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not rows_raw:
        raise HTTPException(status_code=400, detail="The file is empty — no rows were found.")

    overrides: dict[str, int] | None = None
    if mapping:
        try:
            overrides = {
                k: int(v) for k, v in json.loads(mapping).items()
                if v is not None and int(v) >= 0
            }
        except (ValueError, TypeError):
            raise HTTPException(status_code=400, detail="Invalid column mapping")

    header_idx, auto_map = iu.detect_header(rows_raw, _TEACHER_ALIASES, _TEACHER_REQUIRED)
    display_idx = header_idx if header_idx is not None else iu.first_nonempty_row(rows_raw)
    headers = [iu.cell(rows_raw[display_idx], j) for j in range(len(rows_raw[display_idx]))]
    sample_rows = [
        [iu.cell(r, j)[:30] for j in range(min(len(r), 8))]
        for r in rows_raw[display_idx + 1:display_idx + 5]
    ]

    if overrides is None and header_idx is None:
        return schemas.TeacherImportPreviewResult(
            rows=[], new=0, existing=0, invalid=0,
            headers=headers, sample_rows=sample_rows,
            auto_map=dict(auto_map), needs_mapping=True,
        )

    try:
        parsed = _parse_teacher_sheet(file.filename or "", data, mapping=overrides, header_row=header_idx)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    rows = await _teacher_preview_rows(db, token, parsed)
    return schemas.TeacherImportPreviewResult(
        rows=rows,
        new=sum(1 for r in rows if r.status == "new"),
        existing=sum(1 for r in rows if r.status == "existing"),
        invalid=sum(1 for r in rows if r.status == "invalid"),
        headers=headers, sample_rows=sample_rows, auto_map=dict(auto_map),
    )


@router.post("/import/commit", response_model=schemas.TeacherImportCommitResult)
async def teacher_import_commit(
    payload: schemas.TeacherImportCommitRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*IMPORT_MANAGER_ROLES)),
):
    existing = (await db.execute(
        select(User).where(User.tenant_id == token.tenant_id)
    )).scalars().all()
    by_email = {u.email.lower() for u in existing if u.email}
    by_phone = {re.sub(r"\D", "", u.phone) for u in existing if u.phone}
    # Sign-in ids are globally unique, not just per school.
    taken_emails = set(
        (await db.execute(select(User.email))).scalars().all()
    )

    result = schemas.TeacherImportCommitResult(created=0, skipped=0, failed=[], credentials=[])

    for row in payload.rows:
        if row.action == "skip":
            result.skipped += 1
            continue
        name = (row.full_name or "").strip()
        email = (row.email or "").strip().lower()
        digits = re.sub(r"\D", "", row.phone or "")

        if not name or (not email and not digits):
            result.failed.append(schemas.ImportFailure(
                row_index=row.row_index, name=name or "?",
                reason="Needs a name and an email or phone number",
            ))
            continue
        if email and not _EMAIL_RE.match(email):
            result.failed.append(schemas.ImportFailure(
                row_index=row.row_index, name=name, reason="Invalid email address",
            ))
            continue
        if (email and email in by_email) or (digits and digits in by_phone):
            result.failed.append(schemas.ImportFailure(
                row_index=row.row_index, name=name,
                reason="Already has an account",
            ))
            continue

        signin = _teacher_signin(email, row.phone or "")
        if signin.lower() in taken_emails:
            result.failed.append(schemas.ImportFailure(
                row_index=row.row_index, name=name,
                reason=f"Sign-in {signin} is already in use",
            ))
            continue

        temp = _temp_password()
        user = User(
            tenant_id=token.tenant_id,
            email=signin,
            phone=(row.phone or "").strip() or None,
            full_name=name,
            hashed_password=get_password_hash(temp),
            role=UserRole.TEACHER,
            must_change_password=True,
        )
        db.add(user)
        await db.flush()
        taken_emails.add(signin.lower())
        by_email.add(signin.lower())
        if digits:
            by_phone.add(digits)
        result.created += 1
        result.credentials.append(
            schemas.CredentialRow(name=name, signin=signin, password=temp)
        )

    await record_audit(
        db, token, action="user.import",
        entity_type="user", entity_id=None,
        summary=(
            f"Imported staff accounts: {result.created} created, "
            f"{result.skipped} skipped, {len(result.failed)} failed"
        ),
        request=request,
    )
    await db.commit()
    return result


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
