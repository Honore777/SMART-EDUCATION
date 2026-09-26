"""
Marks / assessments router.

Teachers enter quiz, test, and exam marks. Parents see simple calculated
standings: strong, average, or weak.
"""
from decimal import Decimal
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db, get_current_token
from app.models import (
    Assessment, Student, Subject, UserRole, Classroom,
    ClassEnrollment, EnrollmentStatus,
)
from app.scoping import (
    assert_can_enter_marks, assert_can_read_classroom, visible_classroom_ids,
    STAFF_ROLES,
)
from app import schemas


router = APIRouter(prefix="/marks", tags=["Marks"])


def _standing(percentage: float) -> str:
    """Simple non-AI standing based on percentage."""
    if percentage >= 75:
        return "strong"
    if percentage >= 60:
        return "average"
    return "weak"


@router.post("", response_model=schemas.AssessmentOut, status_code=201)
async def create_assessment(
    payload: schemas.AssessmentCreate,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(
        RoleChecker("owner", "admin", "head_of_class", "teacher")
    ),
):
    """Record a single quiz, test, or exam mark."""
    # A teacher may only mark the subject they were assigned to teach here.
    await assert_can_enter_marks(db, token, payload.classroom_id, payload.subject_id)

    student = await db.get(Student, payload.student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    # Marks must land on the class the student actually sits in for that year.
    enrollment = await db.execute(
        select(ClassEnrollment).where(
            ClassEnrollment.student_id == student.id,
            ClassEnrollment.academic_year == payload.academic_year,
            ClassEnrollment.status == EnrollmentStatus.ACTIVE,
        )
    )
    row = enrollment.scalar_one_or_none()
    actual_class = row.classroom_id if row else student.classroom_id
    if actual_class != payload.classroom_id:
        wanted = await db.get(Classroom, payload.classroom_id)
        actual = await db.get(Classroom, actual_class) if actual_class else None
        name = f"{student.first_name} {student.last_name}"
        raise HTTPException(
            status_code=400,
            detail=f"{name} is in {actual.name if actual else 'no class'} for "
                   f"{payload.academic_year}, not "
                   f"{wanted.name if wanted else 'the selected class'}.",
        )

    assessment = Assessment(
        tenant_id=token.tenant_id,
        recorded_by_id=int(token.sub),
        **payload.model_dump(),
    )
    db.add(assessment)
    await db.commit()
    await db.refresh(assessment)
    return assessment


@router.get("", response_model=list[schemas.AssessmentOut])
async def list_assessments(
    classroom_id: int | None = None,
    subject_id: int | None = None,
    student_id: int | None = None,
    term: str | None = None,
    academic_year: str | None = None,
    type: schemas.AssessmentType | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STAFF_ROLES)),
):
    """List marks with filters, limited to classes the caller works with."""
    q = select(Assessment).where(Assessment.tenant_id == token.tenant_id)

    # Teachers and heads of class never see another class's marks.
    allowed = await visible_classroom_ids(db, token)
    if allowed is not None:
        q = q.where(Assessment.classroom_id.in_(allowed or {0}))

    if classroom_id:
        if allowed is not None and classroom_id not in allowed:
            raise HTTPException(
                status_code=403, detail="You can only view classes you teach or head."
            )
        q = q.where(Assessment.classroom_id == classroom_id)
    if subject_id:
        q = q.where(Assessment.subject_id == subject_id)
    if student_id:
        q = q.where(Assessment.student_id == student_id)
    if term:
        q = q.where(Assessment.term == term)
    if academic_year:
        q = q.where(Assessment.academic_year == academic_year)
    if type:
        q = q.where(Assessment.type == type.value)
    q = q.order_by(Assessment.date.desc())
    result = await db.execute(q)
    return result.scalars().all()


@router.get("/averages", response_model=list[schemas.StudentSubjectAverage])
async def student_subject_averages(
    classroom_id: int,
    subject_id: int,
    term: str,
    academic_year: str,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STAFF_ROLES)),
):
    """
    Calculate per-student averages for a subject in a term.
    Returns a standing label so teachers can identify weak students.
    """
    await assert_can_read_classroom(db, token, classroom_id)

    q = select(Assessment).where(
        Assessment.tenant_id == token.tenant_id,
        Assessment.classroom_id == classroom_id,
        Assessment.subject_id == subject_id,
        Assessment.term == term,
        Assessment.academic_year == academic_year,
    )
    result = await db.execute(q)
    assessments = result.scalars().all()

    # Group by student
    by_student = {}
    for a in assessments:
        by_student.setdefault(a.student_id, []).append(a)

    # One preload instead of a db.get() per student.
    students = {
        s.id: s
        for s in (await db.execute(
            select(Student).where(Student.id.in_(by_student.keys()))
        )).scalars().all()
    }
    subject = await db.get(Subject, subject_id)

    out = []
    for student_id, items in by_student.items():
        student = students.get(student_id)
        if not student or not subject:
            continue

        total_score = sum(float(i.score) * float(i.weight) for i in items)
        total_max = sum(float(i.max_score) * float(i.weight) for i in items)
        percentage = (total_score / total_max * 100) if total_max else 0.0
        out.append(
            schemas.StudentSubjectAverage(
                student_id=student_id,
                student_name=f"{student.first_name} {student.last_name}",
                subject=subject.name,
                average=round(total_score, 2),
                max_score=round(total_max, 2),
                percentage=round(percentage, 2),
                standing=_standing(percentage),
            )
        )

    # Sort by percentage descending to show rank naturally.
    out.sort(key=lambda x: x.percentage, reverse=True)
    return out
