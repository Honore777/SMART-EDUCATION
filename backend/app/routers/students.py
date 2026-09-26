"""
Student management.

The student master record is the single source of truth for a child's identity.
Only the school office (admin / head of class) may create or rename a student;
every other module (finance, library, discipline, marks) must look the student up
through the autosuggest search so names can never diverge between departments.
"""
from datetime import date
from fastapi import APIRouter, Depends, HTTPException, Query, Request, UploadFile, File
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func, or_
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db, get_current_token
from app.models import (
    Student, Classroom, ClassEnrollment, EnrollmentStatus,
    ParentStudent, UserRole,
)
from app import schemas
from app.audit import record_audit
from app.pagination import PageParams, page_params, paginate, build_page
from app.storage import upload_student_photo, delete_student_photo
from app.academic_year import resolve_active_year
from app.scoping import visible_classroom_ids, STAFF_ROLES


router = APIRouter(prefix="/students", tags=["Students"])

OFFICE_ROLES = ("owner", "admin", "head_of_class")
# Any role that needs to *find* a student in order to do its own job.
LOOKUP_ROLES = (
    "owner", "admin", "head_of_class", "teacher",
    "finance", "discipline", "discipline_manager", "librarian", "store",
)


async def _is_head_of_own_class(token: TokenPayload, classroom_id: int, db: AsyncSession) -> bool:
    """Check whether the current token is head of the requested classroom."""
    result = await db.execute(
        select(Classroom).where(
            Classroom.id == classroom_id,
            Classroom.head_of_class_id == int(token.sub),
        )
    )
    return result.scalar_one_or_none() is not None


async def _guardian_counts(db: AsyncSession, student_ids: list[int]) -> dict[int, int]:
    """How many active guardians each student has, for the 'link parent' hint."""
    if not student_ids:
        return {}
    result = await db.execute(
        select(ParentStudent.student_id, func.count(ParentStudent.id))
        .where(
            ParentStudent.student_id.in_(student_ids),
            ParentStudent.active == True,
        )
        .group_by(ParentStudent.student_id)
    )
    return {row[0]: row[1] for row in result.all()}


# ---------------------------------------------------------------------------
# Autosuggest search
# ---------------------------------------------------------------------------
@router.get("/search", response_model=list[schemas.StudentSuggestion])
async def search_students(
    q: str = Query("", description="Name or admission number fragment"),
    classroom_id: int | None = None,
    academic_year: str | None = None,
    limit: int = Query(10, ge=1, le=25),
    include_inactive: bool = False,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*LOOKUP_ROLES)),
):
    """
    Rich autosuggest used everywhere a student must be selected.

    Returns the student's full name, admission number, current class, academic
    year, and photo (when one has been uploaded) so the operator can visually
    confirm they picked the right child before recording money or discipline.
    """
    year = academic_year or await resolve_active_year(db, token.tenant_id)

    query = (
        select(Student, Classroom, ClassEnrollment)
        .join(ClassEnrollment, (ClassEnrollment.student_id == Student.id)
              & (ClassEnrollment.academic_year == year)
              & (ClassEnrollment.status == EnrollmentStatus.ACTIVE), isouter=True)
        .join(Classroom, Classroom.id == ClassEnrollment.classroom_id, isouter=True)
        .where(Student.tenant_id == token.tenant_id)
    )

    if not include_inactive:
        query = query.where(Student.active == True)

    term = q.strip()
    if term:
        pattern = f"%{term.lower()}%"
        query = query.where(
            or_(
                func.lower(Student.first_name).like(pattern),
                func.lower(Student.last_name).like(pattern),
                func.lower(Student.unique_key).like(pattern),
                func.lower(Student.first_name + " " + Student.last_name).like(pattern),
            )
        )

    # A teacher searching for a student only ever finds children in the classes
    # they teach or head. Office/finance/welfare roles search school-wide.
    allowed = await visible_classroom_ids(db, token)
    if allowed is not None:
        query = query.where(ClassEnrollment.classroom_id.in_(allowed or {0}))

    if classroom_id:
        if allowed is not None and classroom_id not in allowed:
            raise HTTPException(
                status_code=403, detail="You can only view classes you teach or head."
            )
        query = query.where(ClassEnrollment.classroom_id == classroom_id)

    query = query.order_by(Student.first_name, Student.last_name).limit(limit)
    rows = (await db.execute(query)).all()

    counts = await _guardian_counts(db, [r[0].id for r in rows])

    return [
        schemas.StudentSuggestion(
            id=student.id,
            unique_key=student.unique_key,
            full_name=f"{student.first_name} {student.last_name}",
            gender=student.gender,
            photo_url=student.photo_url,
            classroom_id=classroom.id if classroom else student.classroom_id,
            classroom_name=classroom.name if classroom else None,
            level=classroom.level if classroom else None,
            academic_year=enrollment.academic_year if enrollment else year,
            enrollment_status=enrollment.status.value if enrollment else None,
            guardian_count=counts.get(student.id, 0),
        )
        for student, classroom, enrollment in rows
    ]


# ---------------------------------------------------------------------------
# Create / list / read
# ---------------------------------------------------------------------------
@router.post("", response_model=schemas.StudentOut, status_code=201)
async def create_student(
    payload: schemas.StudentCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*OFFICE_ROLES)),
):
    """
    Register a new student master record and enroll them in a class for the
    active academic year.

    No parent account is created here. The head of class issues a parent access
    code afterwards so the real guardian can self-register with their own
    password (see `/parents/codes`).
    """
    if token.role == UserRole.HEAD_OF_CLASS.value:
        if not await _is_head_of_own_class(token, payload.classroom_id, db):
            raise HTTPException(status_code=403, detail="You are not head of this class")

    classroom = await db.get(Classroom, payload.classroom_id)
    if not classroom or classroom.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Classroom not found")

    existing = await db.execute(
        select(Student).where(
            Student.unique_key == payload.unique_key,
            Student.tenant_id == token.tenant_id,
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(
            status_code=400,
            detail=f"Admission number '{payload.unique_key}' is already in use",
        )

    # Duplicate-name guard: one child must not end up with two records. Names
    # repeat legitimately (siblings, common names), so this warns — it does
    # not block — and `force` confirms the operator has checked.
    if not payload.force:
        full = f"{payload.first_name.strip()} {payload.last_name.strip()}".lower()
        dupes = await db.execute(
            select(Student).where(
                Student.tenant_id == token.tenant_id,
                Student.active == True,
                func.lower(
                    func.concat(Student.first_name, " ", Student.last_name)
                ) == full,
            )
        )
        matches = dupes.scalars().all()
        if matches:
            listing = "; ".join(
                f"{m.first_name} {m.last_name} ({m.unique_key})" for m in matches
            )
            raise HTTPException(
                status_code=409,
                detail=f"Possible duplicate: {listing} already exist(s). "
                       f"If this is a different child, resubmit with force=true.",
            )

    data = payload.model_dump(exclude={"parent_id", "force"})
    student = Student(**data, tenant_id=token.tenant_id)
    db.add(student)
    await db.flush()

    year = classroom.academic_year or await resolve_active_year(db, token.tenant_id)
    db.add(ClassEnrollment(
        tenant_id=token.tenant_id,
        student_id=student.id,
        classroom_id=classroom.id,
        academic_year=year,
        status=EnrollmentStatus.ACTIVE,
        enrolled_at=date.today(),
        created_by_id=int(token.sub),
    ))

    await record_audit(
        db, token, action="student.create",
        entity_type="student", entity_id=student.id,
        summary=f"Registered {student.first_name} {student.last_name} "
                f"({student.unique_key}) into {classroom.name} for {year}",
        request=request,
    )

    await db.commit()
    await db.refresh(student)
    return student


@router.get("")
async def list_students(
    classroom_id: int | None = None,
    academic_year: str | None = None,
    q: str | None = None,
    include_inactive: bool = False,
    params: PageParams = Depends(page_params),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STAFF_ROLES)),
):
    """
    Paginated student list.

    Teachers and heads of class only ever see children in the classes they
    teach or head — a P1/P2 teacher cannot read P5 records. Parents use the
    /parents/me/children portal instead of the school roster.
    """
    year = academic_year or await resolve_active_year(db, token.tenant_id)

    query = select(Student).where(Student.tenant_id == token.tenant_id)
    if not include_inactive:
        query = query.where(Student.active == True)

    allowed = await visible_classroom_ids(db, token)
    if allowed is not None and classroom_id and classroom_id not in allowed:
        raise HTTPException(
            status_code=403, detail="You can only view classes you teach or head."
        )

    scope_ids = [classroom_id] if classroom_id else (
        list(allowed) if allowed is not None else None
    )
    if scope_ids is not None:
        enrolled = select(ClassEnrollment.student_id).where(
            ClassEnrollment.classroom_id.in_(scope_ids or [0]),
            ClassEnrollment.academic_year == year,
            ClassEnrollment.status == EnrollmentStatus.ACTIVE,
        )
        query = query.where(Student.id.in_(enrolled))

    if q:
        pattern = f"%{q.strip().lower()}%"
        query = query.where(
            or_(
                func.lower(Student.first_name).like(pattern),
                func.lower(Student.last_name).like(pattern),
                func.lower(Student.unique_key).like(pattern),
            )
        )

    query = query.order_by(Student.first_name, Student.last_name)
    return await paginate(db, query, params)


@router.get("/{student_id}", response_model=schemas.StudentOut)
async def get_student(
    student_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    student = await db.get(Student, student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    if token.role == UserRole.PARENT.value:
        link = await db.execute(
            select(ParentStudent).where(
                ParentStudent.student_id == student_id,
                ParentStudent.parent_id == int(token.sub),
                ParentStudent.active == True,
            )
        )
        if not link.scalar_one_or_none():
            raise HTTPException(status_code=403, detail="This is not your child")

    # A class-scoped teacher may only open a child in one of their classes.
    allowed = await visible_classroom_ids(db, token)
    if allowed is not None:
        enrolled = await db.execute(
            select(ClassEnrollment.classroom_id).where(
                ClassEnrollment.student_id == student_id,
                ClassEnrollment.status == EnrollmentStatus.ACTIVE,
            )
        )
        their_classes = {row[0] for row in enrolled.all()}
        if student.classroom_id:
            their_classes.add(student.classroom_id)
        if not (their_classes & allowed):
            raise HTTPException(
                status_code=403,
                detail="This student is not in a class you teach or head.",
            )

    return student


@router.patch("/{student_id}", response_model=schemas.StudentOut)
async def update_student(
    student_id: int,
    payload: schemas.StudentUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*OFFICE_ROLES)),
):
    """Correct a student's details. Names are deliberately office-only."""
    student = await db.get(Student, student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        return student

    for field, value in changes.items():
        setattr(student, field, value)

    await record_audit(
        db, token, action="student.update",
        entity_type="student", entity_id=student.id,
        summary=f"Updated {student.first_name} {student.last_name}: "
                + ", ".join(f"{k}={v}" for k, v in changes.items()),
        request=request,
    )

    await db.commit()
    await db.refresh(student)
    return student


# ---------------------------------------------------------------------------
# Passport photo
# ---------------------------------------------------------------------------
@router.post("/{student_id}/photo", response_model=schemas.StudentOut)
async def upload_photo(
    student_id: int,
    request: Request,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*OFFICE_ROLES)),
):
    """
    Attach an optional passport photo. Stored in the object-storage bucket, not
    in the database, and surfaced in autosuggest results afterwards.
    """
    student = await db.get(Student, student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="The uploaded file is empty")

    try:
        url = await upload_student_photo(
            tenant_id=token.tenant_id,
            student_key=student.unique_key,
            data=data,
            content_type=file.content_type or "image/jpeg",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc))

    previous = student.photo_url
    student.photo_url = url

    await record_audit(
        db, token, action="student.photo.upload",
        entity_type="student", entity_id=student.id,
        summary=f"Uploaded photo for {student.first_name} {student.last_name}",
        request=request,
    )

    await db.commit()
    await db.refresh(student)

    if previous and previous != url:
        await delete_student_photo(previous)

    return student


@router.delete("/{student_id}/photo", response_model=schemas.StudentOut)
async def remove_photo(
    student_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*OFFICE_ROLES)),
):
    student = await db.get(Student, student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    previous = student.photo_url
    student.photo_url = None

    await record_audit(
        db, token, action="student.photo.delete",
        entity_type="student", entity_id=student.id,
        summary=f"Removed photo for {student.first_name} {student.last_name}",
        request=request,
    )

    await db.commit()
    await db.refresh(student)
    await delete_student_photo(previous)
    return student
