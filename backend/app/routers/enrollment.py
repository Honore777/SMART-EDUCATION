"""
Class rosters, mid-year transfers, and end-of-year promotion.

A student's identity (the `students` row) is created once and never duplicated.
Which class they sit in during a given year is a separate `class_enrollments`
row. That separation is what makes it safe to promote a whole class each year
without losing last year's attendance, marks, or discipline history.
"""
from datetime import date
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db
from app.models import (
    Student, Classroom, ClassEnrollment, EnrollmentStatus,
    ParentStudent, UserRole,
)
from app import schemas
from app.audit import record_audit
from app.academic_year import resolve_active_year
from app.scoping import assert_can_read_classroom


router = APIRouter(prefix="/enrollment", tags=["Enrollment"])

ROSTER_MANAGERS = ("owner", "admin", "head_of_class")
PROMOTION_MANAGERS = ("owner", "admin")

_ACTION_STATUS = {
    "promote": EnrollmentStatus.PROMOTED,
    "repeat": EnrollmentStatus.REPEATED,
    "transfer": EnrollmentStatus.TRANSFERRED,
    "withdraw": EnrollmentStatus.WITHDRAWN,
    "graduate": EnrollmentStatus.GRADUATED,
}


async def _assert_can_manage(db: AsyncSession, token: TokenPayload, classroom_id: int) -> Classroom:
    """Heads of class may only touch their own roster; admins may touch any."""
    classroom = await db.get(Classroom, classroom_id)
    if not classroom or classroom.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Classroom not found")

    if token.role == UserRole.HEAD_OF_CLASS.value:
        if classroom.head_of_class_id != int(token.sub):
            raise HTTPException(
                status_code=403,
                detail="You can only manage the roster of your own class",
            )
    return classroom


# ---------------------------------------------------------------------------
# Roster
# ---------------------------------------------------------------------------
@router.get("/roster/{classroom_id}", response_model=list[schemas.RosterRow])
async def get_roster(
    classroom_id: int,
    academic_year: str | None = None,
    include_left: bool = False,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(
        RoleChecker(
            *ROSTER_MANAGERS, "head_of_studies", "teacher",
            "discipline", "discipline_manager", "finance",
        )
    ),
):
    """
    The definitive list of children a teacher marks attendance for.

    Only ACTIVE enrollments for the requested year are returned by default, so a
    student who transferred out in March disappears from the register without
    erasing the attendance they had before leaving.
    """
    classroom = await db.get(Classroom, classroom_id)
    if not classroom or classroom.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Classroom not found")

    # A teacher reads the roster of classes they teach or head, nothing else.
    await assert_can_read_classroom(db, token, classroom_id)

    year = academic_year or classroom.academic_year or await resolve_active_year(db, token.tenant_id)

    query = (
        select(ClassEnrollment, Student)
        .join(Student, Student.id == ClassEnrollment.student_id)
        .where(
            ClassEnrollment.classroom_id == classroom_id,
            ClassEnrollment.academic_year == year,
            ClassEnrollment.tenant_id == token.tenant_id,
        )
    )
    if not include_left:
        query = query.where(ClassEnrollment.status == EnrollmentStatus.ACTIVE)

    rows = (await db.execute(query.order_by(Student.first_name, Student.last_name))).all()

    student_ids = [student.id for _, student in rows]
    counts: dict[int, int] = {}
    if student_ids:
        result = await db.execute(
            select(ParentStudent.student_id, func.count(ParentStudent.id))
            .where(
                ParentStudent.student_id.in_(student_ids),
                ParentStudent.active == True,
            )
            .group_by(ParentStudent.student_id)
        )
        counts = {row[0]: row[1] for row in result.all()}

    return [
        schemas.RosterRow(
            enrollment_id=enrollment.id,
            student_id=student.id,
            unique_key=student.unique_key,
            full_name=f"{student.first_name} {student.last_name}",
            gender=student.gender,
            photo_url=student.photo_url,
            status=enrollment.status.value,
            guardian_count=counts.get(student.id, 0),
        )
        for enrollment, student in rows
    ]


@router.post("/roster/{classroom_id}/add", response_model=schemas.EnrollmentOut, status_code=201)
async def add_to_roster(
    classroom_id: int,
    payload: schemas.EnrollmentCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ROSTER_MANAGERS)),
):
    """
    Add an existing student to this class (new admission mid-term, or a move
    from another stream). The student must already exist in the office records,
    which is what prevents duplicate spellings of the same child.
    """
    classroom = await _assert_can_manage(db, token, classroom_id)
    year = payload.academic_year or classroom.academic_year or await resolve_active_year(db, token.tenant_id)

    student = await db.get(Student, payload.student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    existing = (await db.execute(
        select(ClassEnrollment).where(
            ClassEnrollment.student_id == student.id,
            ClassEnrollment.academic_year == year,
            ClassEnrollment.status == EnrollmentStatus.ACTIVE,
        )
    )).scalars().all()

    for row in existing:
        if row.classroom_id == classroom_id:
            raise HTTPException(
                status_code=400,
                detail=f"{student.first_name} is already on this class list",
            )
        # Moving between streams: close the previous active enrollment.
        row.status = EnrollmentStatus.TRANSFERRED
        row.left_at = date.today()

    enrollment = ClassEnrollment(
        tenant_id=token.tenant_id,
        student_id=student.id,
        classroom_id=classroom_id,
        academic_year=year,
        status=EnrollmentStatus.ACTIVE,
        enrolled_at=date.today(),
        created_by_id=int(token.sub),
    )
    db.add(enrollment)
    student.classroom_id = classroom_id
    student.active = True

    await record_audit(
        db, token, action="enrollment.add",
        entity_type="student", entity_id=student.id,
        summary=f"Added {student.first_name} {student.last_name} to "
                f"{classroom.name} for {year}",
        request=request,
    )

    await db.commit()
    await db.refresh(enrollment)
    return enrollment


@router.post("/roster/{classroom_id}/remove", response_model=dict)
async def remove_from_roster(
    classroom_id: int,
    payload: schemas.RemoveFromClass,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ROSTER_MANAGERS)),
):
    """
    Take a student off the current register without deleting any history.

    Their past attendance, marks, fees, and discipline records stay exactly
    where they are; only the active enrollment is closed.
    """
    classroom = await _assert_can_manage(db, token, classroom_id)
    year = classroom.academic_year or await resolve_active_year(db, token.tenant_id)

    student = await db.get(Student, payload.student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    enrollment = (await db.execute(
        select(ClassEnrollment).where(
            ClassEnrollment.student_id == payload.student_id,
            ClassEnrollment.classroom_id == classroom_id,
            ClassEnrollment.academic_year == year,
            ClassEnrollment.status == EnrollmentStatus.ACTIVE,
        )
    )).scalar_one_or_none()

    if not enrollment:
        raise HTTPException(status_code=404, detail="This student is not on the class list")

    enrollment.status = (
        EnrollmentStatus.TRANSFERRED if payload.reason == "transferred"
        else EnrollmentStatus.WITHDRAWN
    )
    enrollment.left_at = date.today()
    student.active = False

    await record_audit(
        db, token, action="enrollment.remove",
        entity_type="student", entity_id=student.id,
        summary=f"Removed {student.first_name} {student.last_name} from "
                f"{classroom.name} ({payload.reason})",
        request=request,
    )

    await db.commit()
    return {
        "message": f"{student.first_name} {student.last_name} removed from {classroom.name}",
        "history_preserved": True,
    }


# ---------------------------------------------------------------------------
# End-of-year promotion
# ---------------------------------------------------------------------------
@router.get("/promotion/preview/{classroom_id}", response_model=list[schemas.RosterRow])
async def promotion_preview(
    classroom_id: int,
    academic_year: str | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*PROMOTION_MANAGERS, "head_of_class")),
):
    """The class list the promotion screen starts from."""
    return await get_roster(
        classroom_id=classroom_id,
        academic_year=academic_year,
        include_left=False,
        db=db,
        token=token,
    )


@router.post("/promotion", response_model=schemas.PromotionResult)
async def run_promotion(
    payload: schemas.PromotionRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*PROMOTION_MANAGERS)),
):
    """
    Close one academic year for a class and open the next.

    For each student the office chooses promote / repeat / transfer / withdraw /
    graduate. Promotions and repeats create a fresh ACTIVE enrollment in the new
    year; leavers do not. Nothing is ever deleted.
    """
    source = await db.get(Classroom, payload.source_classroom_id)
    if not source or source.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Source classroom not found")

    if payload.from_academic_year == payload.to_academic_year:
        raise HTTPException(
            status_code=400,
            detail="The target academic year must be different from the current one",
        )

    result = schemas.PromotionResult(
        promoted=0, repeated=0, transferred=0, withdrawn=0, graduated=0, skipped=[]
    )

    for decision in payload.decisions:
        student = await db.get(Student, decision.student_id)
        if not student or student.tenant_id != token.tenant_id:
            result.skipped.append(f"Student {decision.student_id} not found")
            continue

        current = (await db.execute(
            select(ClassEnrollment).where(
                ClassEnrollment.student_id == student.id,
                ClassEnrollment.classroom_id == payload.source_classroom_id,
                ClassEnrollment.academic_year == payload.from_academic_year,
                ClassEnrollment.status == EnrollmentStatus.ACTIVE,
            )
        )).scalar_one_or_none()

        if not current:
            result.skipped.append(
                f"{student.first_name} {student.last_name} has no active enrollment "
                f"in {payload.from_academic_year}"
            )
            continue

        current.status = _ACTION_STATUS[decision.action]
        current.left_at = date.today()

        if decision.action in ("promote", "repeat"):
            target_id = decision.target_classroom_id
            if decision.action == "repeat" and not target_id:
                target_id = payload.source_classroom_id

            if not target_id:
                result.skipped.append(
                    f"{student.first_name} {student.last_name}: no target class chosen"
                )
                current.status = EnrollmentStatus.ACTIVE
                current.left_at = None
                continue

            target = await db.get(Classroom, target_id)
            if not target or target.tenant_id != token.tenant_id:
                result.skipped.append(
                    f"{student.first_name} {student.last_name}: target class not found"
                )
                current.status = EnrollmentStatus.ACTIVE
                current.left_at = None
                continue

            db.add(ClassEnrollment(
                tenant_id=token.tenant_id,
                student_id=student.id,
                classroom_id=target.id,
                academic_year=payload.to_academic_year,
                status=EnrollmentStatus.ACTIVE,
                enrolled_at=date.today(),
                created_by_id=int(token.sub),
            ))
            student.classroom_id = target.id
            student.active = True

            if decision.action == "promote":
                result.promoted += 1
            else:
                result.repeated += 1
        else:
            student.active = False
            if decision.action == "transfer":
                result.transferred += 1
            elif decision.action == "withdraw":
                result.withdrawn += 1
            else:
                result.graduated += 1

    await record_audit(
        db, token, action="enrollment.promotion",
        entity_type="classroom", entity_id=payload.source_classroom_id,
        summary=f"Promotion run for {source.name}: {payload.from_academic_year} -> "
                f"{payload.to_academic_year}. Promoted {result.promoted}, "
                f"repeated {result.repeated}, transferred {result.transferred}, "
                f"withdrawn {result.withdrawn}, graduated {result.graduated}",
        request=request,
    )

    await db.commit()
    return result


@router.get("/history/{student_id}", response_model=list[schemas.EnrollmentOut])
async def enrollment_history(
    student_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ROSTER_MANAGERS, "teacher", "finance")),
):
    """Every class a student has passed through, newest first."""
    student = await db.get(Student, student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    rows = (await db.execute(
        select(ClassEnrollment)
        .where(ClassEnrollment.student_id == student_id)
        .order_by(ClassEnrollment.academic_year.desc(), ClassEnrollment.id.desc())
    )).scalars().all()
    return rows
