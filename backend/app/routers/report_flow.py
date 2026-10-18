"""
Report-card workflow.

The head of class opens a *batch* for a report — "Midterm One", "Midterm Two",
"End of term". Each teacher ticks which of their assessment events count and
submits; the head assigns quiz/test/exam weights, generates the ranked class
report, and publishes per-student report cards parents can also see.

Mounted under the same /marks prefix as the marks router — every path here is
/batches/… or longer, so nothing collides with /marks/{assessment_id}.
"""
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func, delete

from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db
from app.models import (
    AssessmentEvent, Subject, UserRole, Classroom, User, ClassSubject,
    ReportBatch, ReportBatchStatus, ReportSelection, ReportSelectionEvent,
    SelectionStatus, ParentStudent, Student, ClassEnrollment, School,
)
from app.scoping import (
    assert_can_enter_marks, assert_can_read_classroom, visible_classroom_ids,
    teaches_subject_in_class, STAFF_ROLES,
)
from app import schemas
from app.audit import record_audit
from app.notifications import notify_user
from app.class_report import (
    assert_can_build_report, build_class_report, missing_events_per_student,
    normalise_weights,
)

router = APIRouter(prefix="/marks", tags=["Report workflow"])

MARKERS = ("owner", "admin", "head_of_class", "head_of_studies", "teacher")
# Who may open and edit batches: the office, the head of studies, and the
# class's own head.
BATCH_EDITORS = ("owner", "admin", "head_of_class", "head_of_studies")
# Who may freeze/unfreeze, print cards, and publish to parents: the head of
# studies and the office. Report cards are not printed in isolation — a head
# of class prepares them, the head of studies releases them.
OVERSEER_ROLES = ("owner", "admin", "head_of_studies")


def _status(value) -> str:
    return value.value if hasattr(value, "value") else value


def _is_overseer(token: TokenPayload) -> bool:
    return token.role in OVERSEER_ROLES


def _batch_out(batch: ReportBatch, classroom_name: str, creator_name: str | None,
               expected: int, submitted: int,
               frozen_by_name: str | None = None) -> schemas.ReportBatchOut:
    return schemas.ReportBatchOut(
        id=batch.id, classroom_id=batch.classroom_id,
        classroom_name=classroom_name, term=batch.term,
        academic_year=batch.academic_year, title=batch.title,
        status=_status(batch.status),
        quiz_weight=float(batch.quiz_weight or 0),
        test_weight=float(batch.test_weight or 0),
        exam_weight=float(batch.exam_weight or 0),
        created_by_name=creator_name,
        created_at=batch.created_at,
        frozen_by_name=frozen_by_name,
        frozen_at=batch.frozen_at,
        published_at=batch.published_at,
        subjects_expected=expected,
        subjects_submitted=submitted,
    )


async def _frozen_by_name(db: AsyncSession, batch: ReportBatch) -> str | None:
    if not batch.frozen_by_id:
        return None
    user = await db.get(User, batch.frozen_by_id)
    return user.full_name if user else None


async def _assert_head_not_frozen(
    db: AsyncSession, token: TokenPayload, batch: ReportBatch
) -> None:
    """
    Frozen and published batches are read-only for heads of class — the
    head of studies can still edit, unfreeze, or release them.
    """
    status = _status(batch.status)
    if status == "open" or _is_overseer(token):
        return
    if status == "published":
        raise HTTPException(
            status_code=403,
            detail="This report is already published. Only the head of "
                   "studies or the office can still change it.",
        )
    who = await _frozen_by_name(db, batch)
    by = f" by {who}" if who else ""
    raise HTTPException(
        status_code=403,
        detail=f"This report was frozen{by}. Ask the head of studies to "
               f"unfreeze it or to make the edit for you.",
    )


async def _load_batch(db: AsyncSession, token: TokenPayload, batch_id: int) -> ReportBatch:
    batch = await db.get(ReportBatch, batch_id)
    if not batch or batch.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Report batch not found")
    return batch


async def _assert_batch_editor(
    db: AsyncSession, token: TokenPayload, batch: ReportBatch
) -> Classroom:
    """Only the office or the class's own head manages its report batches."""
    classroom = await db.get(Classroom, batch.classroom_id)
    if not classroom:
        raise HTTPException(status_code=404, detail="Classroom not found")
    await assert_can_build_report(db, token, classroom)
    return classroom


async def _submission_counts(db: AsyncSession, batch: ReportBatch) -> tuple[int, int]:
    expected = (await db.execute(
        select(func.count(func.distinct(ClassSubject.subject_id))).where(
            ClassSubject.tenant_id == batch.tenant_id,
            ClassSubject.classroom_id == batch.classroom_id,
        )
    )).scalar() or 0
    submitted = (await db.execute(
        select(func.count(func.distinct(ReportSelection.subject_id))).where(
            ReportSelection.batch_id == batch.id,
            ReportSelection.status == SelectionStatus.SUBMITTED,
        )
    )).scalar() or 0
    return expected, submitted


async def _batch_detail(db: AsyncSession, batch: ReportBatch) -> schemas.ReportBatchDetail:
    classroom = await db.get(Classroom, batch.classroom_id)
    creator = await db.get(User, batch.created_by_id) if batch.created_by_id else None

    assignments = (await db.execute(
        select(ClassSubject, Subject, User)
        .join(Subject, Subject.id == ClassSubject.subject_id)
        .join(User, User.id == ClassSubject.teacher_id)
        .where(
            ClassSubject.tenant_id == batch.tenant_id,
            ClassSubject.classroom_id == batch.classroom_id,
        )
        .order_by(Subject.name)
    )).all()

    selections = (await db.execute(
        select(ReportSelection).where(ReportSelection.batch_id == batch.id)
    )).scalars().all()
    by_subject_teacher = {(s.subject_id, s.teacher_id): s for s in selections}
    event_counts = dict((await db.execute(
        select(ReportSelectionEvent.selection_id, func.count())
        .where(ReportSelectionEvent.selection_id.in_([s.id for s in selections] or [0]))
        .group_by(ReportSelectionEvent.selection_id)
    )).all())

    submissions = []
    submitted_subjects = set()
    for cs, subject, teacher in assignments:
        sel = by_subject_teacher.get((subject.id, teacher.id))
        status = _status(sel.status) if sel else "pending"
        if sel and status == "submitted":
            submitted_subjects.add(subject.id)
        submissions.append(schemas.SubjectSubmissionOut(
            subject_id=subject.id, subject_name=subject.name,
            teacher_id=teacher.id, teacher_name=teacher.full_name,
            status=status,
            event_count=event_counts.get(sel.id, 0) if sel else 0,
            submitted_at=sel.submitted_at if sel else None,
        ))

    expected = len({cs.subject_id for cs, _, _ in assignments})
    out = _batch_out(
        batch, classroom.name if classroom else "",
        creator.full_name if creator else None,
        expected, len(submitted_subjects),
        await _frozen_by_name(db, batch),
    )
    return schemas.ReportBatchDetail(**out.model_dump(), submissions=submissions)


@router.get("/batches", response_model=list[schemas.ReportBatchOut])
async def list_batches(
    classroom_id: int | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STAFF_ROLES)),
):
    """
    Batches the caller may see: the office sees all, heads see their class, and
    teachers see the classes they teach — they need open batches to submit to.
    """
    q = select(ReportBatch).where(ReportBatch.tenant_id == token.tenant_id)
    allowed = await visible_classroom_ids(db, token)
    if allowed is not None:
        q = q.where(ReportBatch.classroom_id.in_(allowed or {0}))
    if classroom_id:
        if allowed is not None and classroom_id not in allowed:
            raise HTTPException(
                status_code=403, detail="You can only view classes you teach or head."
            )
        q = q.where(ReportBatch.classroom_id == classroom_id)
    q = q.order_by(ReportBatch.created_at.desc())
    batches = (await db.execute(q)).scalars().all()

    out = []
    for batch in batches:
        classroom = await db.get(Classroom, batch.classroom_id)
        creator = await db.get(User, batch.created_by_id) if batch.created_by_id else None
        expected, submitted = await _submission_counts(db, batch)
        out.append(_batch_out(
            batch, classroom.name if classroom else "",
            creator.full_name if creator else None, expected, submitted,
            await _frozen_by_name(db, batch),
        ))
    return out


@router.post("/batches", response_model=schemas.ReportBatchOut, status_code=201)
async def create_batch(
    payload: schemas.ReportBatchCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*BATCH_EDITORS)),
):
    """The head of class (or the office / head of studies) opens a report run
    — 'Midterm One'."""
    classroom = await db.get(Classroom, payload.classroom_id)
    if not classroom or classroom.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Classroom not found")
    await assert_can_build_report(db, token, classroom)
    if not payload.title.strip():
        raise HTTPException(status_code=400, detail="The report needs a title.")

    batch = ReportBatch(
        tenant_id=token.tenant_id,
        classroom_id=payload.classroom_id,
        term=payload.term,
        academic_year=payload.academic_year,
        title=payload.title.strip(),
        created_by_id=int(token.sub),
    )
    db.add(batch)
    await db.flush()
    await record_audit(
        db, token, action="report_batch.create",
        entity_type="report_batch", entity_id=batch.id,
        summary=f"Opened report batch '{batch.title}' for {classroom.name} "
                f"({batch.term}, {batch.academic_year})",
        request=request,
    )

    # Tell every teacher of this class their selections are expected.
    teachers = (await db.execute(
        select(User).join(ClassSubject, ClassSubject.teacher_id == User.id)
        .where(
            ClassSubject.tenant_id == token.tenant_id,
            ClassSubject.classroom_id == payload.classroom_id,
        )
        .distinct()
    )).scalars().all()
    await db.commit()
    for teacher in teachers:
        if teacher.id != int(token.sub):
            await notify_user(
                db, token.tenant_id, teacher.id,
                f"Report batch: {batch.title}",
                f"Please choose which assessments count toward '{batch.title}' "
                f"for {classroom.name} and submit them to the head of class.",
                data={"batch_id": batch.id},
            )

    expected, _ = await _submission_counts(db, batch)
    creator = await db.get(User, int(token.sub))
    return _batch_out(batch, classroom.name,
                      creator.full_name if creator else None, expected, 0)


@router.get("/batches/{batch_id}", response_model=schemas.ReportBatchDetail)
async def get_batch(
    batch_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STAFF_ROLES)),
):
    batch = await _load_batch(db, token, batch_id)
    await assert_can_read_classroom(db, token, batch.classroom_id)
    return await _batch_detail(db, batch)


@router.patch("/batches/{batch_id}", response_model=schemas.ReportBatchOut)
async def update_batch(
    batch_id: int,
    payload: schemas.ReportBatchUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*BATCH_EDITORS)),
):
    """
    Rename, set category weights, or change lifecycle state. Heads of class
    edit content while the batch is open; only the head of studies / office
    may freeze, unfreeze, publish, or reopen — report cards are released by
    them, not by the class.
    """
    batch = await _load_batch(db, token, batch_id)
    classroom = await _assert_batch_editor(db, token, batch)
    await _assert_head_not_frozen(db, token, batch)
    changes = payload.model_dump(exclude_unset=True)

    if "status" in changes and changes["status"] is not None:
        new_status = changes["status"]
        if not _is_overseer(token):
            raise HTTPException(
                status_code=403,
                detail="Only the head of studies or the office can freeze, "
                       "publish, or reopen a report.",
            )
        if new_status not in (
            ReportBatchStatus.OPEN.value,
            ReportBatchStatus.FROZEN.value,
            ReportBatchStatus.PUBLISHED.value,
        ):
            raise HTTPException(
                status_code=400,
                detail="Status must be 'open', 'frozen', or 'published'.",
            )
        batch.status = new_status
        if new_status == "frozen":
            batch.frozen_by_id = int(token.sub)
            batch.frozen_at = datetime.utcnow()
        else:
            batch.frozen_by_id = None
            batch.frozen_at = None
        batch.published_at = (
            datetime.utcnow() if new_status == "published" else None
        )
    if "title" in changes and changes["title"]:
        batch.title = changes["title"].strip()
    for field in ("quiz_weight", "test_weight", "exam_weight"):
        if field in changes and changes[field] is not None:
            if changes[field] < 0:
                raise HTTPException(status_code=400, detail="Weights cannot be negative.")
            setattr(batch, field, changes[field])

    await record_audit(
        db, token, action="report_batch.update",
        entity_type="report_batch", entity_id=batch.id,
        summary=f"Updated report batch '{batch.title}' for {classroom.name}: {sorted(changes)}",
        request=request,
    )
    await db.commit()
    await db.refresh(batch)
    creator = await db.get(User, batch.created_by_id) if batch.created_by_id else None
    expected, submitted = await _submission_counts(db, batch)
    return _batch_out(batch, classroom.name, creator.full_name if creator else None,
                      expected, submitted, await _frozen_by_name(db, batch))


def _selection_out(sel: ReportSelection, subject_name: str, teacher_name: str,
                   event_ids: list[int]) -> schemas.SelectionOut:
    return schemas.SelectionOut(
        id=sel.id, batch_id=sel.batch_id, subject_id=sel.subject_id,
        subject_name=subject_name, teacher_id=sel.teacher_id,
        teacher_name=teacher_name,
        status=_status(sel.status),
        event_ids=event_ids, note=sel.note, submitted_at=sel.submitted_at,
    )


@router.get("/batches/{batch_id}/selections", response_model=list[schemas.SelectionOut])
async def list_selections(
    batch_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STAFF_ROLES)),
):
    batch = await _load_batch(db, token, batch_id)
    await assert_can_read_classroom(db, token, batch.classroom_id)
    q = select(ReportSelection).where(ReportSelection.batch_id == batch_id)
    if token.role == UserRole.TEACHER.value:
        q = q.where(ReportSelection.teacher_id == int(token.sub))
    selections = (await db.execute(q)).scalars().all()

    links = await db.execute(
        select(ReportSelectionEvent).where(
            ReportSelectionEvent.selection_id.in_([s.id for s in selections] or [0])
        )
    )
    events_by_sel: dict[int, list[int]] = {}
    for link in links.scalars().all():
        events_by_sel.setdefault(link.selection_id, []).append(link.event_id)

    out = []
    for sel in selections:
        subject = await db.get(Subject, sel.subject_id)
        teacher = await db.get(User, sel.teacher_id)
        out.append(_selection_out(sel, subject.name if subject else "",
                                  teacher.full_name if teacher else "",
                                  events_by_sel.get(sel.id, [])))
    return out


@router.put("/batches/{batch_id}/selections/{subject_id}", response_model=schemas.SelectionOut)
async def upsert_selection(
    batch_id: int,
    subject_id: int,
    payload: schemas.SelectionUpsert,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*MARKERS)),
):
    """
    The teacher chooses which of their sittings count and submits to the head.
    Drafts stay editable; a returned selection can be corrected and resent.
    """
    batch = await _load_batch(db, token, batch_id)
    status = _status(batch.status)
    # Teachers and heads of class only touch selections while the batch is
    # open. The head of studies may still adjust a frozen batch directly —
    # that is the whole point of freezing instead of reopening it to all.
    if status != "open" and not (status == "frozen" and _is_overseer(token)):
        raise HTTPException(
            status_code=409,
            detail=(
                "This report batch is frozen — ask the head of studies to "
                "unfreeze it before changing selections."
                if status == "frozen"
                else "This report batch is not open for selections."
            ),
        )

    if token.role == UserRole.TEACHER.value:
        if not await teaches_subject_in_class(db, token, batch.classroom_id, subject_id):
            raise HTTPException(
                status_code=403,
                detail="You are not assigned to this subject in this class.",
            )
    else:
        await assert_can_enter_marks(db, token, batch.classroom_id, subject_id)

    # Every ticked event must belong to this class, subject, term and year.
    events = (await db.execute(
        select(AssessmentEvent).where(
            AssessmentEvent.id.in_(payload.event_ids or [0]),
            AssessmentEvent.tenant_id == token.tenant_id,
            AssessmentEvent.classroom_id == batch.classroom_id,
            AssessmentEvent.subject_id == subject_id,
            AssessmentEvent.term == batch.term,
            AssessmentEvent.academic_year == batch.academic_year,
        )
    )).scalars().all()
    valid_ids = {e.id for e in events}
    if len(valid_ids) != len(set(payload.event_ids)):
        raise HTTPException(
            status_code=400,
            detail="Some selected assessments do not belong to this subject and batch.",
        )

    if token.role == UserRole.TEACHER.value:
        sel = (await db.execute(
            select(ReportSelection).where(
                ReportSelection.batch_id == batch_id,
                ReportSelection.subject_id == subject_id,
                ReportSelection.teacher_id == int(token.sub),
            )
        )).scalar_one_or_none()
    else:
        # The office / head of studies edit the assigned teacher's selection
        # in place — a parallel row under their own id would be invisible on
        # the submissions board and double-count events.
        sel = (await db.execute(
            select(ReportSelection).where(
                ReportSelection.batch_id == batch_id,
                ReportSelection.subject_id == subject_id,
            )
        )).scalars().first()
    if sel is None:
        teacher_id = int(token.sub)
        if token.role != UserRole.TEACHER.value:
            assigned = await db.execute(
                select(ClassSubject.teacher_id).where(
                    ClassSubject.tenant_id == token.tenant_id,
                    ClassSubject.classroom_id == batch.classroom_id,
                    ClassSubject.subject_id == subject_id,
                )
            )
            teacher_id = assigned.scalars().first() or teacher_id
        sel = ReportSelection(
            tenant_id=token.tenant_id, batch_id=batch_id,
            subject_id=subject_id, teacher_id=teacher_id,
        )
        db.add(sel)
        await db.flush()

    if payload.submit and not valid_ids:
        raise HTTPException(
            status_code=400, detail="Select at least one assessment before submitting."
        )

    await db.execute(
        delete(ReportSelectionEvent).where(ReportSelectionEvent.selection_id == sel.id)
    )
    for eid in valid_ids:
        db.add(ReportSelectionEvent(selection_id=sel.id, event_id=eid))

    sel.note = payload.note
    sel.status = SelectionStatus.SUBMITTED if payload.submit else SelectionStatus.DRAFT
    if payload.submit:
        sel.submitted_at = datetime.utcnow()

    teacher = await db.get(User, int(token.sub))
    subject = await db.get(Subject, subject_id)
    await record_audit(
        db, token, action="report_selection.save",
        entity_type="report_selection", entity_id=sel.id,
        summary=f"{teacher.full_name} {'submitted' if payload.submit else 'saved'} "
                f"{len(valid_ids)} assessments for {subject.name if subject else subject_id} "
                f"in batch '{batch.title}'",
        request=request,
    )
    await db.commit()

    if payload.submit:
        classroom = await db.get(Classroom, batch.classroom_id)
        if classroom and classroom.head_of_class_id:
            await notify_user(
                db, token.tenant_id, classroom.head_of_class_id,
                f"Selection submitted: {subject.name if subject else ''}",
                f"{teacher.full_name} submitted {len(valid_ids)} assessments for "
                f"'{batch.title}' in {classroom.name}.",
                data={"batch_id": batch.id},
            )

    return _selection_out(sel, subject.name if subject else "",
                          teacher.full_name if teacher else "",
                          sorted(valid_ids))


@router.post("/batches/{batch_id}/selections/{subject_id}/return", response_model=schemas.SelectionOut)
async def return_selection(
    batch_id: int,
    subject_id: int,
    request: Request,
    teacher_id: int | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*BATCH_EDITORS)),
):
    """The head sends a submission back so the teacher can correct it."""
    batch = await _load_batch(db, token, batch_id)
    classroom = await _assert_batch_editor(db, token, batch)
    await _assert_head_not_frozen(db, token, batch)

    q = select(ReportSelection).where(
        ReportSelection.batch_id == batch_id,
        ReportSelection.subject_id == subject_id,
    )
    if teacher_id:
        q = q.where(ReportSelection.teacher_id == teacher_id)
    sel = (await db.execute(q)).scalars().first()
    if not sel:
        raise HTTPException(status_code=404, detail="No submission for this subject.")
    sel.status = SelectionStatus.RETURNED
    sel.submitted_at = None

    teacher = await db.get(User, sel.teacher_id)
    subject = await db.get(Subject, subject_id)
    await record_audit(
        db, token, action="report_selection.return",
        entity_type="report_selection", entity_id=sel.id,
        summary=f"Returned {subject.name if subject else ''} submission to "
                f"{teacher.full_name if teacher else sel.teacher_id} for '{batch.title}'",
        request=request,
    )
    await db.commit()

    if teacher:
        await notify_user(
            db, token.tenant_id, teacher.id,
            f"Selection returned: {subject.name if subject else ''}",
            f"The head of class returned your '{batch.title}' selection for "
            f"{classroom.name} — please review and resubmit.",
            data={"batch_id": batch.id},
        )

    links = await db.execute(
        select(ReportSelectionEvent.event_id).where(
            ReportSelectionEvent.selection_id == sel.id
        )
    )
    return _selection_out(sel, subject.name if subject else "",
                          teacher.full_name if teacher else "",
                          [r[0] for r in links.all()])


async def _submitted_event_ids(db: AsyncSession, batch_id: int) -> set[int]:
    rows = await db.execute(
        select(ReportSelectionEvent.event_id)
        .join(ReportSelection, ReportSelection.id == ReportSelectionEvent.selection_id)
        .where(
            ReportSelection.batch_id == batch_id,
            ReportSelection.status == SelectionStatus.SUBMITTED,
        )
    )
    return {r[0] for r in rows.all()}


async def _build_batch_report(
    db: AsyncSession, token: TokenPayload, batch: ReportBatch,
    authorize: bool = True,
):
    event_ids = await _submitted_event_ids(db, batch.id)
    weights = normalise_weights(
        float(batch.quiz_weight or 0),
        float(batch.test_weight or 0),
        float(batch.exam_weight or 0),
    )
    report = await build_class_report(
        db, token, batch.classroom_id, batch.term, batch.academic_year,
        weights, event_ids=event_ids, authorize=authorize,
    )
    return report, weights, event_ids


@router.get("/batches/{batch_id}/report", response_model=schemas.ClassReportOut)
async def batch_report(
    batch_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*BATCH_EDITORS)),
):
    """Ranked class report built only from submitted selections."""
    batch = await _load_batch(db, token, batch_id)
    await _assert_batch_editor(db, token, batch)
    report, weights, _ = await _build_batch_report(db, token, batch)
    ranked = [r for r in report.rows if r.average is not None]
    return schemas.ClassReportOut(
        classroom_id=report.classroom.id,
        classroom_name=report.classroom.name,
        term=report.term,
        academic_year=report.academic_year,
        weights=weights,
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


@router.get("/batches/{batch_id}/cards", response_model=schemas.ReportCardsOut)
async def batch_cards(
    batch_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*OVERSEER_ROLES)),
):
    """
    Per-student report cards for the whole class. Print material — reserved
    for the head of studies and the office; heads of class prepare and view
    the ranked report but do not print cards themselves.
    """
    batch = await _load_batch(db, token, batch_id)
    await _assert_batch_editor(db, token, batch)
    cards = await _cards_for_batch(db, token, batch)
    return cards


async def _cards_for_batch(
    db: AsyncSession, token: TokenPayload, batch: ReportBatch,
    authorize: bool = True,
) -> schemas.ReportCardsOut:
    report, weights, event_ids = await _build_batch_report(
        db, token, batch, authorize=authorize
    )
    student_ids = [r.student_id for r in report.rows]
    missing = await missing_events_per_student(
        db, token.tenant_id, student_ids, event_ids
    )

    # Cumulative record: every earlier published batch for this class and
    # year becomes a period column (S1, S2…) on the card. Published batches
    # are frozen, so a prior term's figures can never shift after the fact.
    cutoff = batch.published_at or datetime.utcnow()
    prior_batches = (await db.execute(
        select(ReportBatch).where(
            ReportBatch.tenant_id == token.tenant_id,
            ReportBatch.classroom_id == batch.classroom_id,
            ReportBatch.academic_year == batch.academic_year,
            ReportBatch.id != batch.id,
            ReportBatch.status == ReportBatchStatus.PUBLISHED,
            ReportBatch.published_at < cutoff,
        ).order_by(ReportBatch.published_at)
    )).scalars().all()

    periods: list[schemas.ReportPeriodRef] = []
    prior_rows: list[dict[int, object]] = []  # student_id -> row, per period
    for b in prior_batches:
        prev, _, _ = await _build_batch_report(db, token, b, authorize=authorize)
        periods.append(schemas.ReportPeriodRef(
            batch_id=b.id, title=b.title, term=b.term,
            published_at=b.published_at,
        ))
        prior_rows.append({r.student_id: r for r in prev.rows})

    ranked = [r for r in report.rows if r.average is not None]
    cards = []
    for r in report.rows:
        subjects = []
        for subj in report.subjects:
            cell = r.subjects.get(subj.id)
            subjects.append(schemas.ReportCardSubject(
                subject_id=subj.id,
                subject_name=subj.name,
                quiz=cell.by_category.get("quiz") if cell else None,
                test=cell.by_category.get("test") if cell else None,
                exam=cell.by_category.get("exam") if cell else None,
                percentage=cell.percentage if cell else None,
                missing_events=missing.get(r.student_id, {}).get(subj.id, []),
                period_results=[
                    (prior_rows[i].get(r.student_id).subjects.get(subj.id).percentage
                     if prior_rows[i].get(r.student_id) else None)
                    for i in range(len(periods))
                ],
            ))
        period_averages = [
            (prior_rows[i][r.student_id].average if r.student_id in prior_rows[i] else None)
            for i in range(len(periods))
        ]
        # The annual figure: the mean of every period the child has a result
        # for, this report included. Missing periods are skipped, never
        # counted as zero — same rule as the marks engine.
        known = [v for v in period_averages if v is not None]
        if r.average is not None:
            known.append(r.average)
        cards.append(schemas.ReportCardStudent(
            student_id=r.student_id,
            student_name=r.student_name,
            student_key=r.student_key,
            photo_url=r.photo_url,
            rank=r.rank,
            average=r.average,
            standing=r.standing,
            subjects=subjects,
            period_averages=period_averages,
            combined_average=round(sum(known) / len(known), 2) if known else None,
        ))

    # Annual rank: students ordered by combined average, same tie rules as
    # the term ranking — equal averages share a rank.
    cards.sort(key=lambda c: (c.combined_average is None,
                              -(c.combined_average or 0), c.student_name))
    last_avg: float | None = None
    last_rank = 0
    for i, card in enumerate(cards, start=1):
        if card.combined_average is None:
            break
        if card.combined_average != last_avg:
            last_rank = i
            last_avg = card.combined_average
        card.combined_rank = last_rank

    # Restore display order: current report's ranking first.
    cards.sort(key=lambda c: (c.rank is None, c.rank or 0, c.student_name))

    school = await db.get(School, token.tenant_id)
    return schemas.ReportCardsOut(
        batch_id=batch.id,
        classroom_id=batch.classroom_id,
        classroom_name=report.classroom.name,
        title=batch.title,
        term=batch.term,
        academic_year=batch.academic_year,
        weights=weights,
        class_average=round(sum(r.average for r in ranked) / len(ranked), 2) if ranked else None,
        students_total=len(cards),
        cards=cards,
        periods=periods,
        school_name=school.name if school else None,
        school_logo_url=school.logo_url if school else None,
        school_address=school.address if school else None,
        school_phone=school.phone if school else None,
        school_phone_alt=school.phone_alt if school else None,
        school_email=school.email if school else None,
        school_district=school.district if school else None,
        school_motto=school.motto if school else None,
        school_headteacher=school.headteacher_name if school else None,
    )


@router.get("/students/{student_id}/cards", response_model=list[schemas.ReportBatchOut])
async def student_card_batches(
    student_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(
        "owner", "admin", "head_of_class", "head_of_studies", "parent"
    )),
):
    """
    Which published report cards exist for a student — the list a parent sees
    on their child's page, most recent first.
    """
    if token.role == UserRole.PARENT.value:
        student = await _assert_parent_of(db, token, student_id)
    else:
        student = await db.get(Student, student_id)
        if not student or student.tenant_id != token.tenant_id:
            raise HTTPException(status_code=404, detail="Student not found")
        allowed = await visible_classroom_ids(db, token)
        if allowed is not None and student.classroom_id not in allowed:
            raise HTTPException(
                status_code=403, detail="You can only view classes you teach or head."
            )

    # Classes the student has sat in: current class plus enrollment history.
    enrolled = await db.execute(
        select(ClassEnrollment.classroom_id).where(
            ClassEnrollment.student_id == student_id,
            ClassEnrollment.tenant_id == token.tenant_id,
        )
    )
    class_ids = {r[0] for r in enrolled.all()}
    if student.classroom_id:
        class_ids.add(student.classroom_id)

    batches = (await db.execute(
        select(ReportBatch).where(
            ReportBatch.tenant_id == token.tenant_id,
            ReportBatch.classroom_id.in_(class_ids or {0}),
            ReportBatch.status == ReportBatchStatus.PUBLISHED,
        )
        .order_by(ReportBatch.published_at.desc())
    )).scalars().all()

    out = []
    for batch in batches:
        classroom = await db.get(Classroom, batch.classroom_id)
        expected, submitted = await _submission_counts(db, batch)
        out.append(_batch_out(batch, classroom.name if classroom else "",
                              None, expected, submitted))
    return out


# ---------------------------------------------------------------------------
# Parent access — published cards only, and only for their own children
# ---------------------------------------------------------------------------
async def _assert_parent_of(
    db: AsyncSession, token: TokenPayload, student_id: int
) -> Student:
    link = await db.execute(
        select(ParentStudent).where(
            ParentStudent.tenant_id == token.tenant_id,
            ParentStudent.student_id == student_id,
            ParentStudent.parent_id == int(token.sub),
            ParentStudent.active == True,
        )
    )
    if not link.scalar_one_or_none():
        raise HTTPException(
            status_code=403, detail="This student is not linked to your account."
        )
    student = await db.get(Student, student_id)
    if not student:
        raise HTTPException(status_code=404, detail="Student not found")
    return student


@router.get("/batches/{batch_id}/cards/{student_id}", response_model=schemas.ReportCardOut)
async def student_card(
    batch_id: int,
    student_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(
        "owner", "admin", "head_of_class", "head_of_studies", "parent"
    )),
):
    """
    One student's card. Parents may only read published cards for their own
    children; printing-class staff (head of studies / office) see the working
    version at any time. Heads of class prepare reports — they do not print.
    """
    batch = await _load_batch(db, token, batch_id)
    if token.role == UserRole.PARENT.value:
        student = await _assert_parent_of(db, token, student_id)
        if _status(batch.status) != "published":
            raise HTTPException(status_code=404, detail="Report card not found")
        # The card only exists if the child actually sat in that class that year.
        sat_in_class = student.classroom_id == batch.classroom_id
        if not sat_in_class:
            enrollment = await db.execute(
                select(ClassEnrollment.id).where(
                    ClassEnrollment.student_id == student_id,
                    ClassEnrollment.classroom_id == batch.classroom_id,
                    ClassEnrollment.academic_year == batch.academic_year,
                )
            )
            sat_in_class = enrollment.scalar_one_or_none() is not None
        if not sat_in_class:
            raise HTTPException(status_code=404, detail="Report card not found")
    else:
        if token.role == UserRole.HEAD_OF_CLASS.value:
            raise HTTPException(
                status_code=403,
                detail="Report cards are printed by the head of studies or "
                       "the school office.",
            )
        await _assert_batch_editor(db, token, batch)

    cards = await _cards_for_batch(
        db, token, batch, authorize=token.role != UserRole.PARENT.value
    )
    card = next((c for c in cards.cards if c.student_id == student_id), None)
    if not card:
        raise HTTPException(status_code=404, detail="This student has no card in this batch.")
    payload = cards.model_dump()
    payload.pop("cards")
    payload.pop("classroom_id")
    return schemas.ReportCardOut(card=card, **payload)
