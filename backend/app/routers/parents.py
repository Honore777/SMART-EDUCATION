"""
Parent / guardian onboarding.

Flow
----
1. The head of class registers the student.
2. On the student row they click "Generate parent code". This creates a
   short-lived invitation code with 1 or 2 permitted uses (mother + father, or a
   single guardian).
3. The code is given to the family (printed slip, SMS, or WhatsApp).
4. The parent opens the public "Create parent account" page, enters the code and
   chooses their OWN password. The code is only an invitation token, never the
   password, so a leaked slip cannot be reused after registration.
5. The system links the new parent user to that exact student, so a parent can
   never see another family's child.

A student is limited to two active guardians.
"""
import secrets
import string
from datetime import datetime, timedelta
from decimal import Decimal
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func
from app.auth import RoleChecker, TokenPayload, get_password_hash
from app.dependencies import get_db, get_current_token
from app.models import (
    Student, Classroom, School, User, UserRole,
    ParentStudent, ParentAccessCode, GuardianRelationship,
    ClassEnrollment, EnrollmentStatus,
)
from app import schemas
from app.audit import record_audit
from app.pagination import PageParams, page_params, paginate
from app.academic_year import resolve_active_year


router = APIRouter(prefix="/parents", tags=["Parents"])

ISSUER_ROLES = ("owner", "admin", "head_of_class")
MAX_GUARDIANS_PER_STUDENT = 2

# Unambiguous alphabet: no O/0, I/1, or L, so a hand-written slip cannot be
# mistyped by a parent.
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
CODE_LENGTH = 8


def _generate_code() -> str:
    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))


async def _unique_code(db: AsyncSession) -> str:
    """Generate a code that is not already present in the table."""
    for _ in range(10):
        candidate = _generate_code()
        exists = await db.execute(
            select(ParentAccessCode.id).where(ParentAccessCode.code == candidate)
        )
        if not exists.scalar_one_or_none():
            return candidate
    raise HTTPException(status_code=500, detail="Could not generate a unique code, please retry")


async def _active_guardian_count(db: AsyncSession, student_id: int) -> int:
    result = await db.execute(
        select(func.count(ParentStudent.id)).where(
            ParentStudent.student_id == student_id,
            ParentStudent.active == True,
        )
    )
    return result.scalar() or 0


async def _is_head_of_student_class(
    db: AsyncSession, token: TokenPayload, student: Student
) -> bool:
    result = await db.execute(
        select(Classroom).where(
            Classroom.id == student.classroom_id,
            Classroom.head_of_class_id == int(token.sub),
        )
    )
    return result.scalar_one_or_none() is not None


# ---------------------------------------------------------------------------
# Code issuing (staff side)
# ---------------------------------------------------------------------------
@router.post("/codes", response_model=schemas.ParentCodeOut, status_code=201)
async def generate_parent_code(
    payload: schemas.ParentCodeRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ISSUER_ROLES)),
):
    """
    Issue an invitation code so the student's guardians can create accounts.

    `max_uses=2` covers both parents with a single slip; `max_uses=1` restricts
    it to one guardian.
    """
    student = await db.get(Student, payload.student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    if token.role == UserRole.HEAD_OF_CLASS.value:
        if not await _is_head_of_student_class(db, token, student):
            raise HTTPException(
                status_code=403,
                detail="You can only issue codes for students in your own class",
            )

    already_linked = await _active_guardian_count(db, student.id)
    if already_linked >= MAX_GUARDIANS_PER_STUDENT:
        raise HTTPException(
            status_code=400,
            detail=f"{student.first_name} already has {MAX_GUARDIANS_PER_STUDENT} "
                   "registered guardians",
        )

    remaining_slots = MAX_GUARDIANS_PER_STUDENT - already_linked
    max_uses = min(payload.max_uses, remaining_slots)

    # Retire any previous unused code so only one slip is ever valid.
    old = await db.execute(
        select(ParentAccessCode).where(
            ParentAccessCode.student_id == student.id,
            ParentAccessCode.revoked == False,
        )
    )
    for row in old.scalars().all():
        row.revoked = True

    code = ParentAccessCode(
        tenant_id=token.tenant_id,
        student_id=student.id,
        code=await _unique_code(db),
        max_uses=max_uses,
        used_count=0,
        expires_at=datetime.utcnow() + timedelta(days=payload.valid_days),
        issued_by_id=int(token.sub),
    )
    db.add(code)

    await record_audit(
        db, token, action="parent_code.issue",
        entity_type="student", entity_id=student.id,
        summary=f"Issued parent access code for {student.first_name} "
                f"{student.last_name} ({max_uses} use(s), "
                f"{payload.valid_days} day validity)",
        request=request,
    )

    await db.commit()
    await db.refresh(code)

    return schemas.ParentCodeOut(
        id=code.id,
        student_id=code.student_id,
        student_name=f"{student.first_name} {student.last_name}",
        code=code.code,
        max_uses=code.max_uses,
        used_count=code.used_count,
        expires_at=code.expires_at,
        revoked=code.revoked,
        created_at=code.created_at,
    )


@router.get("/codes", response_model=list[schemas.ParentCodeOut])
async def list_parent_codes(
    student_id: int | None = None,
    classroom_id: int | None = None,
    active_only: bool = True,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ISSUER_ROLES)),
):
    """List issued codes so staff can re-print or revoke a slip."""
    query = (
        select(ParentAccessCode, Student)
        .join(Student, Student.id == ParentAccessCode.student_id)
        .where(ParentAccessCode.tenant_id == token.tenant_id)
    )
    if student_id:
        query = query.where(ParentAccessCode.student_id == student_id)
    if classroom_id:
        query = query.where(Student.classroom_id == classroom_id)
    if active_only:
        query = query.where(
            ParentAccessCode.revoked == False,
            ParentAccessCode.expires_at > datetime.utcnow(),
        )

    rows = (await db.execute(query.order_by(ParentAccessCode.created_at.desc()))).all()
    return [
        schemas.ParentCodeOut(
            id=code.id,
            student_id=code.student_id,
            student_name=f"{student.first_name} {student.last_name}",
            code=code.code,
            max_uses=code.max_uses,
            used_count=code.used_count,
            expires_at=code.expires_at,
            revoked=code.revoked,
            created_at=code.created_at,
        )
        for code, student in rows
    ]


@router.delete("/codes/{code_id}", response_model=dict)
async def revoke_parent_code(
    code_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ISSUER_ROLES)),
):
    """Cancel a slip that was lost or handed to the wrong family."""
    code = await db.get(ParentAccessCode, code_id)
    if not code or code.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Code not found")

    code.revoked = True
    await record_audit(
        db, token, action="parent_code.revoke",
        entity_type="parent_access_code", entity_id=code.id,
        summary=f"Revoked parent access code for student {code.student_id}",
        request=request,
    )
    await db.commit()
    return {"message": "Code revoked"}


# ---------------------------------------------------------------------------
# Public: verify a code, then register
# ---------------------------------------------------------------------------
@router.post("/verify-code", response_model=schemas.ParentCodePreview)
async def verify_code(payload: schemas.ParentCodeVerify):
    """
    Public endpoint. Confirms a code and shows the child's name so the parent
    knows they are about to be linked to the right student before typing a
    password. Deliberately reveals nothing beyond name, class, and school.
    """
    from app.database import AsyncSessionLocal, set_tenant

    session = AsyncSessionLocal()
    try:
        code = await _load_valid_code(session, payload.code)
        if isinstance(code, str):
            return schemas.ParentCodePreview(valid=False, message=code)

        await set_tenant(session, code.tenant_id)
        student = await session.get(Student, code.student_id)
        classroom = await session.get(Classroom, student.classroom_id) if student else None
        school = await session.get(School, code.tenant_id)
        year = await resolve_active_year(session, code.tenant_id)

        return schemas.ParentCodePreview(
            valid=True,
            student_name=f"{student.first_name} {student.last_name}" if student else None,
            classroom_name=classroom.name if classroom else None,
            academic_year=classroom.academic_year if classroom else year,
            school_name=school.name if school else None,
            remaining_uses=max(0, code.max_uses - code.used_count),
        )
    finally:
        await session.close()


async def _load_valid_code(session: AsyncSession, raw_code: str):
    """
    Return the ParentAccessCode row, or a human-readable error string.
    Codes are globally unique, so the tenant is read from the code itself.
    """
    normalised = (raw_code or "").strip().upper().replace(" ", "").replace("-", "")
    if not normalised:
        return "Please enter the code from the school."

    result = await session.execute(
        select(ParentAccessCode).where(ParentAccessCode.code == normalised)
    )
    code = result.scalar_one_or_none()
    if not code:
        return "This code was not recognised. Please check it with the school."
    if code.revoked:
        return "This code has been cancelled. Please ask the school for a new one."
    if code.expires_at < datetime.utcnow():
        return "This code has expired. Please ask the school for a new one."
    if code.used_count >= code.max_uses:
        return "This code has already been used. Please ask the school for a new one."
    return code


@router.post("/register", response_model=schemas.TokenResponse, status_code=201)
async def register_parent(payload: schemas.ParentRegisterRequest, request: Request):
    """
    Public endpoint. Creates the parent account and links it to the child in one
    step. The parent chooses their own password here; they can change it later
    from their profile.
    """
    from app.database import AsyncSessionLocal, set_tenant
    from app.auth import create_access_token

    session = AsyncSessionLocal()
    try:
        code = await _load_valid_code(session, payload.code)
        if isinstance(code, str):
            raise HTTPException(status_code=400, detail=code)

        tenant_id = code.tenant_id
        await set_tenant(session, tenant_id)

        student = await session.get(Student, code.student_id)
        if not student:
            raise HTTPException(status_code=404, detail="Student record not found")

        if await _active_guardian_count(session, student.id) >= MAX_GUARDIANS_PER_STUDENT:
            raise HTTPException(
                status_code=400,
                detail="This student already has the maximum number of guardians",
            )

        # Phone is the primary identifier for Rwandan parents; email is optional.
        login_email = (payload.email or "").strip().lower()
        if not login_email:
            login_email = f"{payload.phone.strip()}@parent.local"

        existing = await session.execute(
            select(User).where(User.email == login_email)
        )
        parent = existing.scalar_one_or_none()

        if parent:
            if parent.role != UserRole.PARENT:
                raise HTTPException(
                    status_code=400,
                    detail="This email already belongs to a staff account",
                )
            if parent.tenant_id != tenant_id:
                raise HTTPException(
                    status_code=400,
                    detail="This account belongs to a different school",
                )
            # Existing parent adding a second child: no new password is set.
        else:
            parent = User(
                tenant_id=tenant_id,
                email=login_email,
                phone=payload.phone.strip(),
                full_name=payload.full_name.strip(),
                hashed_password=get_password_hash(payload.password),
                role=UserRole.PARENT,
                is_active=True,
            )
            session.add(parent)
            await session.flush()

        duplicate = await session.execute(
            select(ParentStudent).where(
                ParentStudent.student_id == student.id,
                ParentStudent.parent_id == parent.id,
            )
        )
        link = duplicate.scalar_one_or_none()
        if link:
            link.active = True
        else:
            session.add(ParentStudent(
                tenant_id=tenant_id,
                student_id=student.id,
                parent_id=parent.id,
                relation_type=GuardianRelationship(payload.relation_type),
                is_primary=(await _active_guardian_count(session, student.id)) == 0,
                active=True,
            ))

        code.used_count += 1
        if code.used_count >= code.max_uses:
            code.revoked = True

        # Keep the legacy single-parent pointer in sync for older reads.
        if student.parent_id is None:
            student.parent_id = parent.id

        session.add(_audit_row(
            tenant_id=tenant_id,
            parent=parent,
            student=student,
            request=request,
        ))

        await session.commit()
        await session.refresh(parent)

        token = create_access_token(parent.id, parent.tenant_id, parent.role.value)
        return schemas.TokenResponse(
            access_token=token,
            role=parent.role.value,
            tenant_id=parent.tenant_id,
            user_id=parent.id,
        )
    finally:
        await session.close()


def _audit_row(tenant_id: int, parent: User, student: Student, request: Request):
    """Build the audit entry for a self-service parent registration."""
    from app.models import AuditLog
    return AuditLog(
        tenant_id=tenant_id,
        actor_id=parent.id,
        actor_email=parent.email,
        actor_name=parent.full_name,
        actor_role=UserRole.PARENT.value,
        action="parent.register",
        entity_type="student",
        entity_id=str(student.id),
        summary=f"{parent.full_name} registered as guardian of "
                f"{student.first_name} {student.last_name} ({student.unique_key})",
        ip_address=request.client.host if request.client else None,
    )


# ---------------------------------------------------------------------------
# Guardian management
# ---------------------------------------------------------------------------
@router.get("/students/{student_id}/guardians", response_model=list[schemas.GuardianOut])
async def list_guardians(
    student_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ISSUER_ROLES, "teacher", "finance")),
):
    """Show who is currently registered to receive this child's notifications."""
    student = await db.get(Student, student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    rows = (await db.execute(
        select(ParentStudent, User)
        .join(User, User.id == ParentStudent.parent_id)
        .where(
            ParentStudent.student_id == student_id,
            ParentStudent.active == True,
        )
    )).all()

    return [
        schemas.GuardianOut(
            id=link.id,
            parent_id=user.id,
            full_name=user.full_name,
            email=None if user.email.endswith("@parent.local") else user.email,
            phone=user.phone,
            relation_type=link.relation_type.value if link.relation_type else "guardian",
            is_primary=bool(link.is_primary),
        )
        for link, user in rows
    ]


@router.delete("/guardians/{link_id}", response_model=dict)
async def unlink_guardian(
    link_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin")),
):
    """
    Detach a guardian (for example after a custody change). The account itself is
    kept so historic notifications remain attributable.
    """
    link = await db.get(ParentStudent, link_id)
    if not link or link.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Guardian link not found")

    link.active = False
    await record_audit(
        db, token, action="guardian.unlink",
        entity_type="student", entity_id=link.student_id,
        summary=f"Unlinked guardian {link.parent_id} from student {link.student_id}",
        request=request,
    )
    await db.commit()
    return {"message": "Guardian unlinked"}


# ---------------------------------------------------------------------------
# Parent portal
# ---------------------------------------------------------------------------
@router.get("/me/children", response_model=list[schemas.ParentChildOut])
async def my_children(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("parent")),
):
    """Every child linked to the signed-in parent, with a snapshot per child."""
    from app.models import Attendance, AttendanceStatus, Payment, FeeStructure, DisciplineIncident

    year = await resolve_active_year(db, token.tenant_id)

    rows = (await db.execute(
        select(Student)
        .join(ParentStudent, ParentStudent.student_id == Student.id)
        .where(
            ParentStudent.parent_id == int(token.sub),
            ParentStudent.active == True,
            Student.tenant_id == token.tenant_id,
        )
    )).scalars().all()

    student_ids = [s.id for s in rows]
    if not student_ids:
        return []

    # Batch everything: one grouped query per fact, then assemble in memory.
    # A per-child loop here was issuing six round trips per student.
    enrollment_rows = (await db.execute(
        select(ClassEnrollment.student_id, Classroom.id, Classroom.name)
        .join(Classroom, Classroom.id == ClassEnrollment.classroom_id)
        .where(
            ClassEnrollment.student_id.in_(student_ids),
            ClassEnrollment.academic_year == year,
            ClassEnrollment.status == EnrollmentStatus.ACTIVE,
        )
    )).all()
    class_by_student = {r[0]: (r[1], r[2]) for r in enrollment_rows}

    att_rows = (await db.execute(
        select(
            Attendance.student_id,
            func.count(Attendance.id),
            func.count(Attendance.id).filter(
                Attendance.status.in_([AttendanceStatus.PRESENT, AttendanceStatus.LATE])
            ),
        )
        .where(Attendance.student_id.in_(student_ids))
        .group_by(Attendance.student_id)
    )).all()
    att_by_student = {r[0]: (r[1], r[2]) for r in att_rows}

    class_ids = {cid for cid, _ in class_by_student.values()}
    class_ids.update(s.classroom_id for s in rows if s.classroom_id)
    fee_rows = (await db.execute(
        select(FeeStructure.classroom_id, func.coalesce(func.sum(FeeStructure.amount), 0))
        .where(
            FeeStructure.tenant_id == token.tenant_id,
            FeeStructure.academic_year == year,
            FeeStructure.classroom_id.in_(class_ids or {0}),
        )
        .group_by(FeeStructure.classroom_id)
    )).all()
    billed_by_class = {r[0]: float(r[1]) for r in fee_rows}

    paid_rows = (await db.execute(
        select(Payment.student_id, func.coalesce(func.sum(Payment.amount), 0))
        .where(Payment.student_id.in_(student_ids))
        .group_by(Payment.student_id)
    )).all()
    paid_by_student = {r[0]: float(r[1]) for r in paid_rows}

    inc_rows = (await db.execute(
        select(DisciplineIncident.student_id, func.count(DisciplineIncident.id))
        .where(DisciplineIncident.student_id.in_(student_ids))
        .group_by(DisciplineIncident.student_id)
    )).all()
    incidents_by_student = {r[0]: r[1] for r in inc_rows}

    from app.models import Subject
    # Per-subject absence/late counts for the active year — answers "which
    # lessons is my child skipping?", not just "how often".
    miss_rows = (await db.execute(
        select(
            Attendance.student_id,
            Attendance.status,
            func.count(Attendance.id),
            Subject.name,
        )
        .outerjoin(Subject, Subject.id == Attendance.subject_id)
        .join(Classroom, Classroom.id == Attendance.classroom_id)
        .where(
            Attendance.student_id.in_(student_ids),
            Attendance.status.in_([AttendanceStatus.ABSENT, AttendanceStatus.LATE]),
            Classroom.academic_year == year,
        )
        .group_by(Attendance.student_id, Attendance.status, Subject.name)
    )).all()
    misses: dict[int, dict[str, dict[str, int]]] = {}
    for sid, status, count, subject_name in miss_rows:
        label = subject_name or "Register"
        bucket = misses.setdefault(sid, {}).setdefault(label, {"absent": 0, "late": 0})
        bucket[status.value] += count

    # The last few register lines per child, newest first.
    recent_rows = (await db.execute(
        select(Attendance, Subject.name, Classroom.name)
        .outerjoin(Subject, Subject.id == Attendance.subject_id)
        .join(Classroom, Classroom.id == Attendance.classroom_id)
        .where(Attendance.student_id.in_(student_ids))
        .order_by(Attendance.date.desc(), Attendance.id.desc())
    )).all()
    recent: dict[int, list[schemas.ChildAttendanceEntry]] = {}
    for record, subject_name, classroom_name in recent_rows:
        bucket = recent.setdefault(record.student_id, [])
        if len(bucket) >= 10:
            continue
        bucket.append(schemas.ChildAttendanceEntry(
            date=record.date,
            subject_name=subject_name or "Register",
            classroom_name=classroom_name,
            status=record.status.value,
            recorded_at=record.recorded_at,
        ))

    children: list[schemas.ParentChildOut] = []
    for student in rows:
        enrolled = class_by_student.get(student.id)
        classroom_id = enrolled[0] if enrolled else student.classroom_id
        total_days, present_days = att_by_student.get(student.id, (0, 0))
        billed = billed_by_class.get(classroom_id, 0.0)
        paid = paid_by_student.get(student.id, 0.0)

        children.append(schemas.ParentChildOut(
            student_id=student.id,
            unique_key=student.unique_key,
            full_name=f"{student.first_name} {student.last_name}",
            photo_url=student.photo_url,
            classroom_name=enrolled[1] if enrolled else None,
            academic_year=year,
            attendance_rate=round(present_days / total_days * 100, 1) if total_days else 0.0,
            outstanding_balance=max(billed - paid, 0),
            open_incidents=incidents_by_student.get(student.id, 0),
            absences_by_subject=[
                schemas.ChildSubjectAttendance(
                    subject_name=name, absent=v["absent"], late=v["late"],
                )
                for name, v in sorted(
                    misses.get(student.id, {}).items(),
                    key=lambda kv: kv[1]["absent"] + kv[1]["late"],
                    reverse=True,
                )
            ],
            recent_attendance=recent.get(student.id, []),
        ))

    return children


def _standing_label(percentage: float) -> str:
    """Same thresholds the staff mark sheet uses, so both agree."""
    if percentage >= 70:
        return "strong"
    if percentage >= 50:
        return "average"
    return "weak"


@router.get("/me/children/{student_id}", response_model=schemas.ChildDetailOut)
async def my_child_detail(
    student_id: int,
    academic_year: str | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("parent")),
):
    """
    The complete record for one of the signed-in parent's children:
    attendance log with subjects, report card, fee ledger, and discipline.

    Access is verified against the guardian link, so a parent can never open
    another family's child even by guessing the id.
    """
    from app.models import (
        Attendance, AttendanceStatus, Payment, FeeStructure,
        DisciplineIncident, Assessment, Subject,
    )

    link = (await db.execute(
        select(ParentStudent).where(
            ParentStudent.student_id == student_id,
            ParentStudent.parent_id == int(token.sub),
            ParentStudent.active == True,
        )
    )).scalar_one_or_none()
    if not link:
        raise HTTPException(status_code=403, detail="This is not your child")

    student = await db.get(Student, student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    year = academic_year or await resolve_active_year(db, token.tenant_id)

    # --- Class for the requested year ------------------------------------
    enrolled = (await db.execute(
        select(Classroom)
        .join(ClassEnrollment, ClassEnrollment.classroom_id == Classroom.id)
        .where(
            ClassEnrollment.student_id == student_id,
            ClassEnrollment.academic_year == year,
            ClassEnrollment.status == EnrollmentStatus.ACTIVE,
        )
    )).scalars().first()
    classroom_id = enrolled.id if enrolled else student.classroom_id

    # --- Attendance: full log plus per-status counts ----------------------
    att_rows = (await db.execute(
        select(Attendance, Subject.name, Classroom.name)
        .outerjoin(Subject, Subject.id == Attendance.subject_id)
        .join(Classroom, Classroom.id == Attendance.classroom_id)
        .where(Attendance.student_id == student_id)
        .order_by(Attendance.date.desc(), Attendance.id.desc())
    )).all()

    counts = {"present": 0, "absent": 0, "late": 0, "excused": 0}
    by_subject: dict[str, dict[str, int]] = {}
    attendance_log: list[schemas.ChildAttendanceEntry] = []
    for record, subject_name, classroom_name in att_rows:
        label = subject_name or "Register"
        status = record.status.value
        counts[status] = counts.get(status, 0) + 1
        if status in ("absent", "late"):
            bucket = by_subject.setdefault(label, {"absent": 0, "late": 0})
            bucket[status] += 1
        attendance_log.append(schemas.ChildAttendanceEntry(
            date=record.date,
            subject_name=label,
            classroom_name=classroom_name,
            status=status,
            recorded_at=record.recorded_at,
        ))

    total_marked = sum(counts.values())
    attended = counts["present"] + counts["late"]

    # --- Report card -------------------------------------------------------
    mark_rows = (await db.execute(
        select(Assessment, Subject.name)
        .outerjoin(Subject, Subject.id == Assessment.subject_id)
        .where(Assessment.student_id == student_id)
        .order_by(Assessment.date.desc(), Assessment.id.desc())
    )).all()

    marks: list[schemas.ChildMarkEntry] = []
    grouped: dict[tuple, dict] = {}
    for record, subject_name in mark_rows:
        label = subject_name or "Subject"
        score, max_score = float(record.score), float(record.max_score or 0)
        pct = round(score / max_score * 100, 1) if max_score else 0.0
        marks.append(schemas.ChildMarkEntry(
            subject_name=label,
            type=record.type.value if record.type else "test",
            title=record.title,
            score=record.score,
            max_score=record.max_score,
            percentage=pct,
            term=record.term,
            academic_year=record.academic_year,
            date=record.date,
        ))
        key = (label, record.term, record.academic_year)
        agg = grouped.setdefault(key, {"n": 0, "score": 0.0, "max": 0.0})
        agg["n"] += 1
        agg["score"] += score
        agg["max"] += max_score

    subject_reports = []
    for (label, term, yr), agg in sorted(grouped.items(), key=lambda kv: (kv[0][2], kv[0][1], kv[0][0])):
        pct = round(agg["score"] / agg["max"] * 100, 1) if agg["max"] else 0.0
        subject_reports.append(schemas.ChildSubjectReport(
            subject_name=label, term=term, academic_year=yr,
            assessments=agg["n"],
            total_score=Decimal(str(agg["score"])),
            total_max=Decimal(str(agg["max"])),
            percentage=pct,
            standing=_standing_label(pct),
        ))

    scored = sum(a["score"] for a in grouped.values())
    scored_max = sum(a["max"] for a in grouped.values())
    overall = round(scored / scored_max * 100, 1) if scored_max else None

    # --- Finance: what was billed for their class, and every receipt -------
    fee_rows = (await db.execute(
        select(FeeStructure).where(
            FeeStructure.tenant_id == token.tenant_id,
            FeeStructure.classroom_id == (classroom_id or 0),
        ).order_by(FeeStructure.academic_year.desc(), FeeStructure.term)
    )).scalars().all()

    pay_rows = (await db.execute(
        select(Payment, FeeStructure, User.full_name)
        .join(FeeStructure, FeeStructure.id == Payment.fee_structure_id)
        .outerjoin(User, User.id == Payment.received_by_id)
        .where(Payment.student_id == student_id)
        .order_by(Payment.payment_date.desc(), Payment.id.desc())
    )).all()

    paid_by_fee: dict[int, float] = {}
    payments: list[schemas.ChildPaymentEntry] = []
    for payment, fee, received_by in pay_rows:
        paid_by_fee[fee.id] = paid_by_fee.get(fee.id, 0.0) + float(payment.amount)
        payments.append(schemas.ChildPaymentEntry(
            payment_date=payment.payment_date,
            amount=payment.amount,
            method=payment.method,
            reference=payment.reference,
            note=payment.note,
            fee_description=fee.description,
            term=fee.term,
            academic_year=fee.academic_year,
            balance_after=payment.balance_after,
            received_by=received_by,
        ))

    fee_lines = []
    total_billed = total_paid = 0.0
    for fee in fee_rows:
        billed = float(fee.amount)
        paid = paid_by_fee.get(fee.id, 0.0)
        total_billed += billed
        total_paid += paid
        fee_lines.append(schemas.ChildFeeLine(
            description=fee.description,
            term=fee.term,
            academic_year=fee.academic_year,
            billed=Decimal(str(billed)),
            paid=Decimal(str(paid)),
            balance=Decimal(str(billed - paid)),
            due_date=fee.due_date,
        ))

    # --- Discipline --------------------------------------------------------
    inc_rows = (await db.execute(
        select(DisciplineIncident, Classroom.name, Subject.name, User.full_name)
        .outerjoin(Classroom, Classroom.id == DisciplineIncident.classroom_id)
        .outerjoin(Subject, Subject.id == DisciplineIncident.subject_id)
        .outerjoin(User, User.id == DisciplineIncident.reported_by_id)
        .where(DisciplineIncident.student_id == student_id)
        .order_by(DisciplineIncident.date.desc(), DisciplineIncident.id.desc())
    )).all()

    incidents = [
        schemas.ChildIncidentEntry(
            date=incident.date,
            severity=incident.severity,
            description=incident.description,
            action_taken=incident.action_taken,
            classroom_name=class_name,
            subject_name=subject_name,
            reported_by=reporter,
        )
        for incident, class_name, subject_name, reporter in inc_rows
    ]

    return schemas.ChildDetailOut(
        student_id=student.id,
        unique_key=student.unique_key,
        full_name=f"{student.first_name} {student.last_name}",
        photo_url=student.photo_url,
        gender=student.gender,
        date_of_birth=student.date_of_birth,
        classroom_name=enrolled.name if enrolled else None,
        academic_year=year,
        attendance_rate=round(attended / total_marked * 100, 1) if total_marked else 0.0,
        days_present=counts["present"],
        days_absent=counts["absent"],
        days_late=counts["late"],
        days_excused=counts["excused"],
        absences_by_subject=[
            schemas.ChildSubjectAttendance(
                subject_name=name, absent=v["absent"], late=v["late"],
            )
            for name, v in sorted(
                by_subject.items(),
                key=lambda kv: kv[1]["absent"] + kv[1]["late"],
                reverse=True,
            )
        ],
        attendance_log=attendance_log,
        marks=marks,
        subject_reports=subject_reports,
        overall_percentage=overall,
        total_billed=Decimal(str(total_billed)),
        total_paid=Decimal(str(total_paid)),
        outstanding_balance=Decimal(str(total_billed - total_paid)),
        fee_lines=fee_lines,
        payments=payments,
        incidents=incidents,
    )
