"""
Marks / assessments router.

Teachers enter quiz, test, and exam marks. Parents see simple calculated
standings: strong, average, or weak.
"""
from datetime import date as _date, datetime
from decimal import Decimal
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func, delete
from sqlalchemy.exc import IntegrityError
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db, get_current_token
from app.models import (
    Assessment, AssessmentEvent, Student, Subject, UserRole, Classroom,
    ClassEnrollment, EnrollmentStatus, User, ClassSubject,
    ReportBatch, ReportBatchStatus, ReportSelection, ReportSelectionEvent,
    SelectionStatus,
)
from app.scoping import (
    assert_can_enter_marks, assert_can_read_classroom, visible_classroom_ids,
    teaches_subject_in_class, STAFF_ROLES,
)
from app import schemas
from app.audit import record_audit
from app.notifications import notify_user
from app.class_report import (
    CATEGORIES, DEFAULT_WEIGHTS, assert_can_build_report, build_class_report,
    missing_events_per_student, normalise_weights, standing as _standing,
)


router = APIRouter(prefix="/marks", tags=["Marks"])

MARKERS = ("owner", "admin", "head_of_class", "teacher")


async def _owned_assessment(
    db: AsyncSession, token: TokenPayload, assessment_id: int
) -> Assessment:
    """Load a mark and confirm the caller may change it (same rule as entry)."""
    assessment = await db.get(Assessment, assessment_id)
    if not assessment or assessment.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Mark not found")
    await assert_can_enter_marks(db, token, assessment.classroom_id, assessment.subject_id)
    return assessment


async def _event_for(
    db: AsyncSession,
    tenant_id: int,
    classroom_id: int,
    subject_id: int,
    type_,
    title: str | None,
    term: str,
    academic_year: str,
    day,
    user_id: int,
) -> AssessmentEvent:
    """
    Find or create the sitting a mark belongs to. A titled assessment ("Quiz 1")
    is the same event however many days its marks were entered across; an
    untitled one is separated by date so two different sittings never merge.
    """
    q = select(AssessmentEvent).where(
        AssessmentEvent.tenant_id == tenant_id,
        AssessmentEvent.classroom_id == classroom_id,
        AssessmentEvent.subject_id == subject_id,
        AssessmentEvent.type == type_,
        AssessmentEvent.term == term,
        AssessmentEvent.academic_year == academic_year,
    )
    if title:
        q = q.where(AssessmentEvent.title == title)
    else:
        q = q.where(AssessmentEvent.title.is_(None), AssessmentEvent.date == day)
    event = (await db.execute(q)).scalars().first()
    if event:
        return event
    event = AssessmentEvent(
        tenant_id=tenant_id, classroom_id=classroom_id, subject_id=subject_id,
        type=type_, title=title or None, term=term, academic_year=academic_year,
        date=day, created_by_id=user_id,
    )
    db.add(event)
    try:
        await db.flush()
    except IntegrityError:
        # Two requests raced to create the same sitting — the unique index
        # decides a winner; the loser re-reads and uses that row instead.
        await db.rollback()
        event = (await db.execute(q)).scalars().first()
        if event is None:
            raise
    return event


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

    event = await _event_for(
        db, token.tenant_id, payload.classroom_id, payload.subject_id,
        payload.type, payload.title, payload.term, payload.academic_year,
        payload.date or _date.today(), int(token.sub),
    )
    assessment = Assessment(
        tenant_id=token.tenant_id,
        recorded_by_id=int(token.sub),
        event_id=event.id,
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
    date_from: _date | None = None,
    date_to: _date | None = None,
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
    if date_from:
        q = q.where(Assessment.date >= date_from)
    if date_to:
        q = q.where(Assessment.date <= date_to)
    q = q.order_by(Assessment.date.desc())
    result = await db.execute(q)
    return result.scalars().all()


@router.get("/sheet", response_model=list[schemas.AssessmentRow])
async def mark_sheet(
    classroom_id: int,
    term: str,
    academic_year: str,
    subject_id: int | None = None,
    type: schemas.AssessmentType | None = None,
    date_from: _date | None = None,
    date_to: _date | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STAFF_ROLES)),
):
    """
    Recorded marks with student photo, subject and recorder — what the marks
    screen shows below the entry grid, filterable by quiz / test / exam.
    """
    await assert_can_read_classroom(db, token, classroom_id)
    q = (
        select(Assessment, Student, Subject, User)
        .join(Student, Student.id == Assessment.student_id)
        .join(Subject, Subject.id == Assessment.subject_id)
        .outerjoin(User, User.id == Assessment.recorded_by_id)
        .where(
            Assessment.tenant_id == token.tenant_id,
            Assessment.classroom_id == classroom_id,
            Assessment.term == term,
            Assessment.academic_year == academic_year,
        )
    )
    if subject_id:
        q = q.where(Assessment.subject_id == subject_id)
    if type:
        q = q.where(Assessment.type == type.value)
    if date_from:
        q = q.where(Assessment.date >= date_from)
    if date_to:
        q = q.where(Assessment.date <= date_to)
    q = q.order_by(Assessment.date.desc(), Subject.name, Student.last_name)
    rows = (await db.execute(q)).all()
    return [
        schemas.AssessmentRow(
            **schemas.AssessmentOut.model_validate(a).model_dump(),
            student_name=f"{s.first_name} {s.last_name}",
            student_key=s.unique_key,
            photo_url=s.photo_url,
            subject_name=subj.name,
            recorded_by_name=by.full_name if by else None,
        )
        for a, s, subj, by in rows
    ]


@router.patch("/{assessment_id}", response_model=schemas.AssessmentOut)
async def update_assessment(
    assessment_id: int,
    payload: schemas.AssessmentUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*MARKERS)),
):
    """Correct a mark that was entered wrongly. Every change is audited."""
    assessment = await _owned_assessment(db, token, assessment_id)
    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        return assessment

    score = changes.get("score", assessment.score)
    max_score = changes.get("max_score", assessment.max_score)
    if max_score is not None and max_score <= 0:
        raise HTTPException(status_code=400, detail="Maximum score must be greater than zero.")
    if score is not None and score < 0:
        raise HTTPException(status_code=400, detail="Score cannot be negative.")
    if score is not None and max_score is not None and score > max_score:
        raise HTTPException(status_code=400, detail="Score cannot exceed the maximum score.")

    before = f"{assessment.score}/{assessment.max_score}"
    for field, value in changes.items():
        setattr(assessment, field, value)

    # Re-key the sitting when its identity (type/title/date) changed.
    if changes.keys() & {"type", "title", "date"}:
        event = await _event_for(
            db, token.tenant_id, assessment.classroom_id, assessment.subject_id,
            assessment.type, assessment.title, assessment.term,
            assessment.academic_year, assessment.date, int(token.sub),
        )
        assessment.event_id = event.id

    student = await db.get(Student, assessment.student_id)
    await record_audit(
        db, token, action="mark.update",
        entity_type="assessment", entity_id=assessment.id,
        summary=f"Corrected {assessment.type.value if hasattr(assessment.type, 'value') else assessment.type} "
                f"for {student.first_name} {student.last_name}: {before} → "
                f"{assessment.score}/{assessment.max_score}",
        request=request,
    )
    await db.commit()
    await db.refresh(assessment)
    return assessment


@router.delete("/{assessment_id}", status_code=204)
async def delete_assessment(
    assessment_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*MARKERS)),
):
    """Remove a mark entered by mistake (e.g. the wrong student)."""
    assessment = await _owned_assessment(db, token, assessment_id)
    student = await db.get(Student, assessment.student_id)
    await record_audit(
        db, token, action="mark.delete",
        entity_type="assessment", entity_id=assessment.id,
        summary=f"Deleted {assessment.type.value if hasattr(assessment.type, 'value') else assessment.type} "
                f"{assessment.score}/{assessment.max_score} for "
                f"{student.first_name} {student.last_name}",
        request=request,
    )
    await db.delete(assessment)
    await db.commit()


@router.get("/class-report", response_model=schemas.ClassReportOut)
async def class_report(
    classroom_id: int,
    term: str,
    academic_year: str,
    quiz_weight: float = DEFAULT_WEIGHTS["quiz"],
    test_weight: float = DEFAULT_WEIGHTS["test"],
    exam_weight: float = DEFAULT_WEIGHTS["exam"],
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin", "head_of_studies", "head_of_class")),
):
    """
    Consolidated, ranked report for one class and term.

    Pulls every subject's marks — entered by different teachers — and combines
    them using the category weights the head of class chooses.
    """
    weights = normalise_weights(quiz_weight, test_weight, exam_weight)
    report = await build_class_report(db, token, classroom_id, term, academic_year, weights)
    ranked = [r for r in report.rows if r.average is not None]
    return schemas.ClassReportOut(
        classroom_id=report.classroom.id,
        classroom_name=report.classroom.name,
        term=report.term,
        academic_year=report.academic_year,
        weights=report.weights,
        subjects=[schemas.SubjectOut.model_validate(s) for s in report.subjects],
        rows=[
            schemas.ClassReportRow(
                student_id=r.student_id,
                student_name=r.student_name,
                student_key=r.student_key,
                photo_url=r.photo_url,
                subjects={
                    sid: schemas.ClassReportSubjectCell(
                        percentage=cell.percentage,
                        quiz=cell.by_category.get("quiz"),
                        test=cell.by_category.get("test"),
                        exam=cell.by_category.get("exam"),
                        assessments=cell.assessments,
                    )
                    for sid, cell in r.subjects.items()
                },
                average=r.average,
                rank=r.rank,
                standing=r.standing,
                subjects_counted=r.subjects_counted,
            )
            for r in report.rows
        ],
        students_total=len(report.rows),
        students_ranked=len(ranked),
        class_average=round(sum(r.average for r in ranked) / len(ranked), 2) if ranked else None,
    )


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
                student_key=student.unique_key,
                photo_url=student.photo_url,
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


# ---------------------------------------------------------------------------
# Assessment events — the sittings teachers tick for a report batch
# ---------------------------------------------------------------------------
async def _assert_can_edit_event(
    db: AsyncSession, token: TokenPayload, event: AssessmentEvent
) -> None:
    """Office, the class's head, or the teacher assigned to that subject."""
    if token.role in (UserRole.OWNER.value, UserRole.ADMIN.value):
        return
    room = await db.get(Classroom, event.classroom_id)
    if (
        token.role == UserRole.HEAD_OF_CLASS.value
        and room is not None
        and room.head_of_class_id == int(token.sub)
    ):
        return
    if token.role in (UserRole.TEACHER.value, UserRole.HEAD_OF_CLASS.value):
        if await teaches_subject_in_class(
            db, token, event.classroom_id, event.subject_id
        ):
            return
    raise HTTPException(
        status_code=403,
        detail="You can only edit assessments in classes you teach or head.",
    )


@router.get("/events", response_model=list[schemas.AssessmentEventOut])
async def list_events(
    classroom_id: int,
    subject_id: int | None = None,
    term: str | None = None,
    academic_year: str | None = None,
    type: schemas.AssessmentType | None = None,
    date_from: _date | None = None,
    date_to: _date | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STAFF_ROLES)),
):
    """
    The sittings of one class — each with how many students were marked and
    the group average. Teachers only see sittings for their own subjects.
    """
    await assert_can_read_classroom(db, token, classroom_id)
    q = (
        select(AssessmentEvent, Subject, User)
        .join(Subject, Subject.id == AssessmentEvent.subject_id)
        .outerjoin(User, User.id == AssessmentEvent.created_by_id)
        .where(
            AssessmentEvent.tenant_id == token.tenant_id,
            AssessmentEvent.classroom_id == classroom_id,
        )
    )
    if token.role == UserRole.TEACHER.value:
        mine = await db.execute(
            select(ClassSubject.subject_id).where(
                ClassSubject.tenant_id == token.tenant_id,
                ClassSubject.teacher_id == int(token.sub),
                ClassSubject.classroom_id == classroom_id,
            )
        )
        q = q.where(AssessmentEvent.subject_id.in_([r[0] for r in mine.all()] or [0]))
    if subject_id:
        q = q.where(AssessmentEvent.subject_id == subject_id)
    if term:
        q = q.where(AssessmentEvent.term == term)
    if academic_year:
        q = q.where(AssessmentEvent.academic_year == academic_year)
    if type:
        q = q.where(AssessmentEvent.type == type.value)
    if date_from:
        q = q.where(AssessmentEvent.date >= date_from)
    if date_to:
        q = q.where(AssessmentEvent.date <= date_to)
    q = q.order_by(AssessmentEvent.date.desc(), Subject.name)
    rows = (await db.execute(q)).all()

    event_ids = [e.id for e, _, _ in rows]
    stats = await db.execute(
        select(
            Assessment.event_id,
            func.count(Assessment.id),
            func.sum(Assessment.score),
            func.sum(Assessment.max_score),
        )
        .where(Assessment.event_id.in_(event_ids or [0]))
        .group_by(Assessment.event_id)
    )
    by_event = {r[0]: (r[1], float(r[2] or 0), float(r[3] or 0)) for r in stats.all()}

    out = []
    for event, subject, creator in rows:
        count, score, max_score = by_event.get(event.id, (0, 0.0, 0.0))
        out.append(schemas.AssessmentEventOut(
            id=event.id,
            classroom_id=event.classroom_id,
            subject_id=event.subject_id,
            subject_name=subject.name,
            type=event.type.value if hasattr(event.type, "value") else event.type,
            title=event.title,
            term=event.term,
            academic_year=event.academic_year,
            date=event.date,
            marked_count=count,
            average_pct=round(score / max_score * 100, 2) if max_score else None,
            created_by_name=creator.full_name if creator else None,
        ))
    return out


@router.patch("/events/{event_id}", response_model=schemas.AssessmentEventOut)
async def update_event(
    event_id: int,
    payload: schemas.AssessmentEventUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*MARKERS)),
):
    """
    Rename a sitting or fix its category — "Quiz 1 was really a test". Every
    mark inside moves with it, so a teacher fixes the group in one action.
    """
    event = await db.get(AssessmentEvent, event_id)
    if not event or event.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Assessment not found")
    await _assert_can_edit_event(db, token, event)

    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=400, detail="Nothing to update.")

    new_type = changes.get("type", event.type)
    new_title = changes.get("title", event.title)
    if isinstance(new_type, schemas.AssessmentType):
        new_type = new_type.value

    # Don't let the rename collide with another sitting of the same subject.
    clash = await db.execute(
        select(AssessmentEvent.id).where(
            AssessmentEvent.tenant_id == token.tenant_id,
            AssessmentEvent.classroom_id == event.classroom_id,
            AssessmentEvent.subject_id == event.subject_id,
            AssessmentEvent.type == new_type,
            AssessmentEvent.title == new_title,
            AssessmentEvent.term == event.term,
            AssessmentEvent.academic_year == event.academic_year,
            AssessmentEvent.id != event.id,
        )
    )
    if clash.scalar_one_or_none():
        raise HTTPException(
            status_code=409,
            detail="An assessment with that type and title already exists for "
                   "this subject and term.",
        )

    before = f"{event.type.value if hasattr(event.type, 'value') else event.type} '{event.title or ''}'"
    if "type" in changes:
        event.type = changes["type"]
    if "title" in changes:
        event.title = changes["title"]
    if "date" in changes:
        event.date = changes["date"]

    # Keep the member rows' display fields in step with the event.
    member_updates = {}
    if "type" in changes:
        member_updates["type"] = changes["type"]
    if "title" in changes:
        member_updates["title"] = changes["title"]
    if "date" in changes:
        member_updates["date"] = changes["date"]
    if member_updates:
        members = (await db.execute(
            select(Assessment).where(Assessment.event_id == event.id)
        )).scalars().all()
        for m in members:
            for k, v in member_updates.items():
                setattr(m, k, v)

    subject = await db.get(Subject, event.subject_id)
    await record_audit(
        db, token, action="assessment_event.update",
        entity_type="assessment_event", entity_id=event.id,
        summary=f"Renamed {subject.name if subject else 'subject'} assessment "
                f"{before} → {new_type} '{new_title or ''}'",
        request=request,
    )
    await db.commit()
    await db.refresh(event)

    stats = await db.execute(
        select(func.count(Assessment.id), func.sum(Assessment.score), func.sum(Assessment.max_score))
        .where(Assessment.event_id == event.id)
    )
    count, score, max_score = stats.one()
    creator = await db.get(User, event.created_by_id) if event.created_by_id else None
    return schemas.AssessmentEventOut(
        id=event.id, classroom_id=event.classroom_id, subject_id=event.subject_id,
        subject_name=subject.name if subject else "", type=new_type,
        title=event.title, term=event.term, academic_year=event.academic_year,
        date=event.date, marked_count=count,
        average_pct=round(float(score or 0) / float(max_score or 0) * 100, 2) if max_score else None,
        created_by_name=creator.full_name if creator else None,
    )
