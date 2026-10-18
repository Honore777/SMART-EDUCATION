"""
Consolidated class report.

Marks arrive from many teachers — one per subject — each recording quizzes,
tests and exams on their own scale. The head of class turns those into one
ranked sheet by choosing how much each *category* counts (for example
quiz 20 / test 30 / exam 50). Within a category every assessment is pooled
(sum of scores over sum of maximums, honouring per-item weights), so a teacher
who sets three quizzes is not penalised against one who sets one.

Subject percentage  = Σ (category weight × category %) / Σ weights of the
                      categories that actually have marks
Overall average     = mean of subject percentages across subjects with marks
Rank                = position by overall average; ties share a rank
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.auth import TokenPayload
from app.models import (
    Assessment, AssessmentEvent, Classroom, ClassEnrollment, EnrollmentStatus,
    Student, Subject, UserRole,
)

CATEGORIES = ("quiz", "test", "exam")
DEFAULT_WEIGHTS = {"quiz": 20.0, "test": 30.0, "exam": 50.0}


def standing(percentage: float | None) -> str:
    if percentage is None:
        return "none"
    if percentage >= 75:
        return "strong"
    if percentage >= 60:
        return "average"
    return "weak"


@dataclass
class SubjectResult:
    percentage: float | None
    by_category: dict[str, float | None] = field(default_factory=dict)
    assessments: int = 0


@dataclass
class StudentRow:
    student_id: int
    student_name: str
    student_key: str
    photo_url: str | None
    subjects: dict[int, SubjectResult]
    average: float | None
    rank: int | None
    standing: str
    subjects_counted: int


@dataclass
class ClassReport:
    classroom: Classroom
    term: str
    academic_year: str
    weights: dict[str, float]
    subjects: list[Subject]
    rows: list[StudentRow]


async def assert_can_build_report(
    db: AsyncSession, token: TokenPayload, classroom: Classroom
) -> None:
    """The office, the head of studies, or the class's own head may consolidate its marks."""
    if token.role in (
        UserRole.OWNER.value, UserRole.ADMIN.value, UserRole.HEAD_OF_STUDIES.value,
    ):
        return
    if (
        token.role == UserRole.HEAD_OF_CLASS.value
        and classroom.head_of_class_id == int(token.sub)
    ):
        return
    raise HTTPException(
        status_code=403,
        detail="Only the head of this class or the school office can generate its report.",
    )


def normalise_weights(quiz: float, test: float, exam: float) -> dict[str, float]:
    weights = {"quiz": float(quiz), "test": float(test), "exam": float(exam)}
    if any(w < 0 for w in weights.values()):
        raise HTTPException(status_code=400, detail="Weights cannot be negative.")
    if sum(weights.values()) == 0:
        raise HTTPException(status_code=400, detail="At least one category must carry weight.")
    return weights


async def _class_students(
    db: AsyncSession, tenant_id: int, classroom_id: int, academic_year: str
) -> list[Student]:
    """Students enrolled in this class for the year; falls back to the roster."""
    enrolled = await db.execute(
        select(Student)
        .join(ClassEnrollment, ClassEnrollment.student_id == Student.id)
        .where(
            Student.tenant_id == tenant_id,
            ClassEnrollment.classroom_id == classroom_id,
            ClassEnrollment.academic_year == academic_year,
            ClassEnrollment.status == EnrollmentStatus.ACTIVE,
        )
        .order_by(Student.last_name, Student.first_name)
    )
    students = enrolled.scalars().all()
    if students:
        return list(students)
    roster = await db.execute(
        select(Student)
        .where(
            Student.tenant_id == tenant_id,
            Student.classroom_id == classroom_id,
            Student.active == True,
        )
        .order_by(Student.last_name, Student.first_name)
    )
    return list(roster.scalars().all())


async def build_class_report(
    db: AsyncSession,
    token: TokenPayload,
    classroom_id: int,
    term: str,
    academic_year: str,
    weights: dict[str, float],
    event_ids: set[int] | None = None,
    authorize: bool = True,
) -> ClassReport:
    classroom = await db.get(Classroom, classroom_id)
    if not classroom or classroom.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Classroom not found")
    # Parents call this through the card endpoint, which has already verified
    # they may only ever receive their own child's row.
    if authorize:
        await assert_can_build_report(db, token, classroom)

    students = await _class_students(db, token.tenant_id, classroom_id, academic_year)
    student_ids = [s.id for s in students]

    query = select(Assessment).where(
        Assessment.tenant_id == token.tenant_id,
        Assessment.classroom_id == classroom_id,
        Assessment.term == term,
        Assessment.academic_year == academic_year,
        Assessment.student_id.in_(student_ids or [0]),
    )
    # A batch report counts only the sittings teachers submitted — everything
    # else that term is ignored even though it lives in the same table.
    if event_ids is not None:
        query = query.where(Assessment.event_id.in_(event_ids or {0}))
    assessments = (await db.execute(query)).scalars().all()

    subject_ids = sorted({a.subject_id for a in assessments})
    subjects = list((await db.execute(
        select(Subject).where(Subject.id.in_(subject_ids or [0])).order_by(Subject.name)
    )).scalars().all())

    # student -> subject -> category -> (Σ score·w, Σ max·w, count)
    pooled: dict[int, dict[int, dict[str, list[float]]]] = defaultdict(
        lambda: defaultdict(lambda: defaultdict(lambda: [0.0, 0.0, 0]))
    )
    for a in assessments:
        cat = a.type.value if hasattr(a.type, "value") else str(a.type)
        w = float(a.weight or Decimal("1"))
        bucket = pooled[a.student_id][a.subject_id][cat]
        bucket[0] += float(a.score) * w
        bucket[1] += float(a.max_score) * w
        bucket[2] += 1

    rows: list[StudentRow] = []
    for s in students:
        per_subject: dict[int, SubjectResult] = {}
        for subj in subjects:
            cats = pooled.get(s.id, {}).get(subj.id)
            if not cats:
                per_subject[subj.id] = SubjectResult(percentage=None)
                continue
            by_cat: dict[str, float | None] = {}
            weighted_sum = 0.0
            weight_total = 0.0
            count = 0
            for cat in CATEGORIES:
                bucket = cats.get(cat)
                if not bucket or bucket[1] == 0:
                    by_cat[cat] = None
                    continue
                pct = bucket[0] / bucket[1] * 100
                by_cat[cat] = round(pct, 2)
                count += bucket[2]
                if weights[cat] > 0:
                    weighted_sum += weights[cat] * pct
                    weight_total += weights[cat]
            subject_pct = round(weighted_sum / weight_total, 2) if weight_total else None
            per_subject[subj.id] = SubjectResult(subject_pct, by_cat, count)

        scored = [r.percentage for r in per_subject.values() if r.percentage is not None]
        average = round(sum(scored) / len(scored), 2) if scored else None
        rows.append(StudentRow(
            student_id=s.id,
            student_name=f"{s.first_name} {s.last_name}",
            student_key=s.unique_key,
            photo_url=s.photo_url,
            subjects=per_subject,
            average=average,
            rank=None,
            standing=standing(average),
            subjects_counted=len(scored),
        ))

    # Rank: highest average first; students without marks are listed last, unranked.
    rows.sort(key=lambda r: (r.average is None, -(r.average or 0), r.student_name))
    last_avg: float | None = None
    last_rank = 0
    for i, r in enumerate(rows, start=1):
        if r.average is None:
            break
        if r.average != last_avg:
            last_rank = i
            last_avg = r.average
        r.rank = last_rank

    return ClassReport(classroom, term, academic_year, weights, subjects, rows)


async def missing_events_per_student(
    db: AsyncSession,
    tenant_id: int,
    student_ids: list[int],
    event_ids: set[int],
) -> dict[int, dict[int, list[str]]]:
    """
    For each student, which selected events have no mark row — surfaced on the
    report card so a forgotten entry is visible. The engine itself never
    invents a score: a missed sitting only counts if the teacher records a 0.
    Returns student_id -> subject_id -> [event titles].
    """
    if not event_ids or not student_ids:
        return {}
    events = (await db.execute(
        select(AssessmentEvent).where(
            AssessmentEvent.tenant_id == tenant_id,
            AssessmentEvent.id.in_(event_ids),
        )
    )).scalars().all()
    by_id = {e.id: e for e in events}

    marked = await db.execute(
        select(Assessment.student_id, Assessment.event_id).where(
            Assessment.tenant_id == tenant_id,
            Assessment.student_id.in_(student_ids),
            Assessment.event_id.in_(event_ids),
        )
    )
    have: dict[int, set[int]] = defaultdict(set)
    for student_id, event_id in marked.all():
        have[student_id].add(event_id)

    def label(e: AssessmentEvent) -> str:
        kind = e.type.value if hasattr(e.type, "value") else str(e.type)
        name = e.title or (f"{kind.capitalize()} ({e.date})" if e.date else kind.capitalize())
        return f"{name} — {kind}"

    missing: dict[int, dict[int, list[str]]] = {}
    for sid in student_ids:
        for eid, ev in by_id.items():
            if eid not in have.get(sid, set()):
                missing.setdefault(sid, {}).setdefault(ev.subject_id, []).append(label(ev))
    return missing
