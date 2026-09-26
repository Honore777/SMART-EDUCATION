"""
Academic structure: academic years, classrooms, subjects, and
teacher-class-subject assignments.
"""
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db, get_current_token
from app.models import Classroom, Subject, ClassSubject, AcademicYear, User, UserRole
from app import schemas
from app.audit import record_audit
from app.academic_year import resolve_active_year
from app.scoping import visible_classroom_ids


router = APIRouter(prefix="/academic", tags=["Academic"])

ALL_STAFF = (
    "owner", "admin", "head_of_class", "teacher",
    "finance", "discipline", "discipline_manager", "librarian", "store",
)


# ---------------------------------------------------------------------------
# Academic years
# ---------------------------------------------------------------------------
@router.get("/years", response_model=list[schemas.AcademicYearOut])
async def list_years(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ALL_STAFF)),
):
    result = await db.execute(
        select(AcademicYear)
        .where(AcademicYear.tenant_id == token.tenant_id)
        .order_by(AcademicYear.year.desc())
    )
    return result.scalars().all()


@router.get("/years/active", response_model=dict)
async def active_year(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """The year every module defaults to. Never fails, even before setup."""
    return {"academic_year": await resolve_active_year(db, token.tenant_id)}


@router.post("/years", response_model=schemas.AcademicYearOut, status_code=201)
async def create_year(
    payload: schemas.AcademicYearCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin")),
):
    """Open a new school year. Marking it active deactivates the previous one."""
    existing = await db.execute(
        select(AcademicYear).where(
            AcademicYear.tenant_id == token.tenant_id,
            AcademicYear.year == payload.year,
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail=f"Academic year {payload.year} already exists")

    if payload.is_active:
        current = await db.execute(
            select(AcademicYear).where(
                AcademicYear.tenant_id == token.tenant_id,
                AcademicYear.is_active == True,
            )
        )
        for row in current.scalars().all():
            row.is_active = False

    year = AcademicYear(**payload.model_dump(), tenant_id=token.tenant_id)
    db.add(year)

    await record_audit(
        db, token, action="academic_year.create",
        entity_type="academic_year", entity_id=payload.year,
        summary=f"Created academic year {payload.year}"
                + (" and set it active" if payload.is_active else ""),
        request=request,
    )

    await db.commit()
    await db.refresh(year)
    return year


@router.post("/years/{year_id}/activate", response_model=schemas.AcademicYearOut)
async def activate_year(
    year_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin")),
):
    """Switch the whole school over to a different academic year."""
    year = await db.get(AcademicYear, year_id)
    if not year or year.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Academic year not found")

    current = await db.execute(
        select(AcademicYear).where(
            AcademicYear.tenant_id == token.tenant_id,
            AcademicYear.is_active == True,
        )
    )
    for row in current.scalars().all():
        row.is_active = False

    year.is_active = True

    await record_audit(
        db, token, action="academic_year.activate",
        entity_type="academic_year", entity_id=year.id,
        summary=f"Activated academic year {year.year}",
        request=request,
    )

    await db.commit()
    await db.refresh(year)
    return year


@router.patch("/years/{year_id}", response_model=schemas.AcademicYearOut)
async def update_year(
    year_id: int,
    payload: schemas.AcademicYearUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin")),
):
    """Rename a year or fix its dates. Activation stays on /activate."""
    year = await db.get(AcademicYear, year_id)
    if not year or year.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Academic year not found")

    changes = payload.model_dump(exclude_none=True)
    new_label = changes.get("year")
    if new_label and new_label != year.year:
        clash = await db.execute(
            select(AcademicYear.id).where(
                AcademicYear.tenant_id == token.tenant_id,
                AcademicYear.year == new_label.strip(),
                AcademicYear.id != year.id,
            )
        )
        if clash.scalar_one_or_none():
            raise HTTPException(status_code=400, detail=f"Academic year {new_label} already exists")
        changes["year"] = new_label.strip()

    for field, value in changes.items():
        setattr(year, field, value)

    await record_audit(
        db, token, action="academic_year.update",
        entity_type="academic_year", entity_id=year.id,
        summary=f"Updated academic year {year.year}: {', '.join(changes) or 'no changes'}",
        request=request,
    )

    await db.commit()
    await db.refresh(year)
    return year


# ---------------------------------------------------------------------------
# Classrooms
# ---------------------------------------------------------------------------
@router.post("/classrooms", response_model=schemas.ClassroomOut, status_code=201)
async def create_classroom(
    payload: schemas.ClassroomCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin")),
):
    data = payload.model_dump()
    if not data.get("academic_year"):
        data["academic_year"] = await resolve_active_year(db, token.tenant_id)

    classroom = Classroom(**data, tenant_id=token.tenant_id)
    db.add(classroom)

    await record_audit(
        db, token, action="classroom.create",
        entity_type="classroom", entity_id=payload.name,
        summary=f"Created class {payload.name} ({payload.level}) for {data['academic_year']}",
        request=request,
    )

    await db.commit()
    await db.refresh(classroom)
    return classroom


@router.get("/classrooms", response_model=list[schemas.ClassroomOut])
async def list_classrooms(
    academic_year: str | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ALL_STAFF)),
):
    """
    Classes for a year. Defaults to the school's active academic year.

    Class-scoped users (teacher, head of class) only receive the classes they
    teach or head, so every dropdown in the app narrows itself and nobody can
    pick a class that would be refused on submit anyway.
    """
    query = select(Classroom).where(Classroom.tenant_id == token.tenant_id)
    allowed = await visible_classroom_ids(db, token)
    if allowed is not None:
        query = query.where(Classroom.id.in_(allowed or {0}))
    if academic_year:
        query = query.where(Classroom.academic_year == academic_year)
    result = await db.execute(query.order_by(Classroom.level, Classroom.name))
    return result.scalars().all()


@router.patch("/classrooms/{classroom_id}", response_model=schemas.ClassroomOut)
async def update_classroom(
    classroom_id: int,
    payload: schemas.ClassroomUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin")),
):
    """Rename a class, change its level, or assign/replace the head of class."""
    classroom = await db.get(Classroom, classroom_id)
    if not classroom or classroom.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Classroom not found")

    changes = payload.model_dump(exclude_unset=True)
    if "head_of_class_id" in changes and changes["head_of_class_id"]:
        head = await db.get(User, changes["head_of_class_id"])
        if not head or head.tenant_id != token.tenant_id:
            raise HTTPException(status_code=404, detail="Head of class not found")

    for field, value in changes.items():
        setattr(classroom, field, value)

    await record_audit(
        db, token, action="classroom.update",
        entity_type="classroom", entity_id=classroom.id,
        summary=f"Updated class {classroom.name}: {', '.join(changes)}",
        request=request,
    )

    await db.commit()
    await db.refresh(classroom)
    return classroom


# ---------------------------------------------------------------------------
# Subjects
# ---------------------------------------------------------------------------
@router.post("/subjects", response_model=schemas.SubjectOut, status_code=201)
async def create_subject(
    payload: schemas.SubjectCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin")),
):
    subject = Subject(**payload.model_dump(), tenant_id=token.tenant_id)
    db.add(subject)

    await record_audit(
        db, token, action="subject.create",
        entity_type="subject", entity_id=payload.name,
        summary=f"Created subject {payload.name}",
        request=request,
    )

    await db.commit()
    await db.refresh(subject)
    return subject


@router.get("/subjects", response_model=list[schemas.SubjectOut])
async def list_subjects(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ALL_STAFF)),
):
    result = await db.execute(
        select(Subject)
        .where(Subject.tenant_id == token.tenant_id)
        .order_by(Subject.name)
    )
    return result.scalars().all()


# ---------------------------------------------------------------------------
# Assignments
# ---------------------------------------------------------------------------
@router.post("/assignments", status_code=201)
async def assign_teacher(
    payload: schemas.ClassSubjectAssign,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin")),
):
    """Assign a teacher to teach a subject in a classroom."""
    existing = await db.execute(
        select(ClassSubject).where(
            ClassSubject.classroom_id == payload.classroom_id,
            ClassSubject.subject_id == payload.subject_id,
            ClassSubject.teacher_id == payload.teacher_id,
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="This assignment already exists")

    assignment = ClassSubject(**payload.model_dump(), tenant_id=token.tenant_id)
    db.add(assignment)

    await record_audit(
        db, token, action="assignment.create",
        entity_type="class_subject", entity_id=payload.classroom_id,
        summary=f"Assigned teacher {payload.teacher_id} to subject "
                f"{payload.subject_id} in class {payload.classroom_id}",
        request=request,
    )

    await db.commit()
    return {"message": "Teacher assigned"}


@router.get("/assignments", response_model=list[schemas.AssignmentOut])
async def list_assignments(
    academic_year: str | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ALL_STAFF)),
):
    """
    Teacher-subject-class assignments, with names for display.

    Class-scoped users receive assignments for the classes they work with —
    enough for their subject pickers — while the office sees everything.
    """
    query = (
        select(ClassSubject, Classroom, Subject, User)
        .join(Classroom, Classroom.id == ClassSubject.classroom_id)
        .join(Subject, Subject.id == ClassSubject.subject_id)
        .join(User, User.id == ClassSubject.teacher_id)
        .where(ClassSubject.tenant_id == token.tenant_id)
    )
    allowed = await visible_classroom_ids(db, token)
    if allowed is not None:
        query = query.where(ClassSubject.classroom_id.in_(allowed or {0}))
    if academic_year:
        query = query.where(Classroom.academic_year == academic_year)
    result = await db.execute(query.order_by(Classroom.name, Subject.name))
    return [
        schemas.AssignmentOut(
            id=assignment.id,
            classroom_id=classroom.id,
            classroom_name=classroom.name,
            subject_id=subject.id,
            subject_name=subject.name,
            teacher_id=teacher.id,
            teacher_name=teacher.full_name,
        )
        for assignment, classroom, subject, teacher in result.all()
    ]


@router.delete("/assignments/{assignment_id}", status_code=204)
async def remove_assignment(
    assignment_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin")),
):
    assignment = await db.get(ClassSubject, assignment_id)
    if not assignment or assignment.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Assignment not found")

    await db.delete(assignment)
    await record_audit(
        db, token, action="assignment.delete",
        entity_type="class_subject", entity_id=assignment_id,
        summary=f"Removed teacher {assignment.teacher_id} from subject "
                f"{assignment.subject_id} in class {assignment.classroom_id}",
        request=request,
    )
    await db.commit()
