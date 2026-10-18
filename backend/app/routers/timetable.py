"""
Timetables router.

The head of studies (or owner/admin) builds a named weekly timetable per
class — e.g. "P1A — Term 1". A generator produces a clash-free draft from
the class's subject→teacher assignments and each subject's weekly load
(`class_subjects.periods_per_week`); afterwards the user drags lessons
around and the API keeps enforcing the one hard rule: a teacher can never
be in two classrooms at the same (day, slot_index) across all timetables
of the school in the same term and year.

Heads of class get a read-only view of their own class; teachers get a
personal "my week" view across classes.
"""
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import delete, func
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db, get_current_token
from app.models import (
    Classroom, ClassSubject, Subject, Timetable, TimetableSlot, User,
)
from app.scoping import assert_can_read_classroom
from app import schemas
from app.audit import record_audit
from app.notifications import notify_user


router = APIRouter(prefix="/timetables", tags=["Timetables"])

MANAGERS = ("owner", "admin", "head_of_studies")
DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _is_manager(token: TokenPayload) -> bool:
    return token.role in MANAGERS


def _parse_breaks(raw) -> set:
    if not raw:
        return set()
    if isinstance(raw, list):
        return {int(x) for x in raw}
    return {int(x) for x in str(raw).split(",") if str(x).strip() != ""}


def _fmt_time(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def _hhmm(value: str, fallback: int) -> int:
    """'HH:MM' → minutes since midnight, with a sane fallback."""
    try:
        h, m = (int(p) for p in str(value).split(":"))
        return h * 60 + m
    except Exception:
        return fallback


def compute_kinds(
    start_time: str, end_time: str, period_minutes: int,
    break1_at: str, break1_minutes: int,
    break2_at: str, break2_minutes: int,
) -> list:
    """Derive the day's row kinds from real clock times.

    Lessons fill until the next pause is due; a pause starts at its
    configured time (or as soon as the in-flight lesson ends); whatever
    lesson time remains before end_time becomes the final lesson rows.
    """
    start = _hhmm(start_time, 8 * 60)
    end = _hhmm(end_time, 13 * 60)
    pauses = sorted(
        [(_hhmm(break1_at, 10 * 60 + 15), break1_minutes, "break"),
         (_hhmm(break2_at, 12 * 60 + 30), break2_minutes, "lunch")],
        key=lambda p: p[0],
    )
    kinds, cursor = [], start
    for at, minutes, kind in pauses:
        while cursor + period_minutes <= min(at, end):
            kinds.append("lesson")
            cursor += period_minutes
        if at <= end:
            if at > cursor:
                cursor = at          # short gap → pause starts on time
            kinds.append(kind)
            cursor += minutes
    while cursor + period_minutes <= end:
        kinds.append("lesson")
        cursor += period_minutes
    return kinds


def _row_kinds(tt: Timetable) -> list:
    """Per-row kinds: 'lesson' | 'break' | 'lunch'."""
    if tt.slot_kinds:
        return tt.slot_kinds.split(",")
    breaks = _parse_breaks(tt.break_slots)
    return ["break" if i in breaks else "lesson" for i in range(tt.slots_per_day)]


def _kind_minutes(tt: Timetable, kind: str) -> int:
    if kind == "lunch":
        return tt.break2_minutes or 45
    if kind == "break":
        # Prefer the short-break length for modern rows; legacy rows used
        # the single break_minutes column for every pause.
        return tt.break1_minutes if tt.slot_kinds else (tt.break_minutes or 15)
    return tt.period_minutes or 45


def _apply_layout(tt: Timetable):
    """Recompute slot_kinds, slots_per_day and break_slots from the
    timetable's clock fields."""
    kinds = compute_kinds(
        tt.start_time, tt.end_time, tt.period_minutes,
        tt.break1_at, tt.break1_minutes, tt.break2_at, tt.break2_minutes,
    )
    tt.slot_kinds = ",".join(kinds)
    tt.slots_per_day = len(kinds)
    tt.break_slots = ",".join(str(i) for i, k in enumerate(kinds) if k != "lesson")


def _slot_times(tt: Timetable):
    """Compute start/end per row from the layout kinds."""
    cursor = _hhmm(tt.start_time, 8 * 60)
    rows = []
    for i, kind in enumerate(_row_kinds(tt)):
        dur = _kind_minutes(tt, kind)
        rows.append(schemas.SlotTime(
            index=i, start=_fmt_time(cursor), end=_fmt_time(cursor + dur),
            is_break=kind != "lesson", label=kind,
        ))
        cursor += dur
    return rows


async def _teacher_conflict(
    db: AsyncSession, tt: Timetable, teacher_id: int, day: int, slot_index: int
):
    """Return the conflicting (slot, timetable, subject, classroom) if this
    teacher already teaches somewhere else in the school at that time —
    the one hard scheduling rule."""
    q = (
        select(TimetableSlot, Timetable, Subject, Classroom)
        .join(Timetable, Timetable.id == TimetableSlot.timetable_id)
        .join(Subject, Subject.id == TimetableSlot.subject_id)
        .join(Classroom, Classroom.id == Timetable.classroom_id)
        .where(
            TimetableSlot.tenant_id == tt.tenant_id,
            TimetableSlot.teacher_id == teacher_id,
            TimetableSlot.day == day,
            TimetableSlot.slot_index == slot_index,
            Timetable.academic_year == tt.academic_year,
            Timetable.term == tt.term,
            Timetable.id != tt.id,
        )
    )
    rows = (await db.execute(q)).all()
    return rows[0] if rows else None


async def _conflict_error(db: AsyncSession, tt, teacher_id, day, slot_index):
    hit = await _teacher_conflict(db, tt, teacher_id, day, slot_index)
    if hit:
        _slot, other_tt, subject, room = hit
        teacher = await db.get(User, teacher_id)
        day_name = DAY_NAMES[day] if 0 <= day < len(DAY_NAMES) else f"Day {day}"
        raise HTTPException(
            409,
            detail=(
                f"{teacher.full_name if teacher else 'This teacher'} already teaches "
                f"{subject.name} in {room.name} on {day_name}, slot {slot_index + 1}. "
                "Pick another time."
            ),
        )


async def _detail(db: AsyncSession, tt: Timetable) -> schemas.TimetableDetail:
    room = await db.get(Classroom, tt.classroom_id)
    slots = (await db.execute(
        select(TimetableSlot, Subject, User)
        .join(Subject, Subject.id == TimetableSlot.subject_id)
        .join(User, User.id == TimetableSlot.teacher_id)
        .where(TimetableSlot.timetable_id == tt.id)
    )).all()
    slot_outs = [
        schemas.TimetableSlotOut(
            id=s.id, day=s.day, slot_index=s.slot_index,
            subject_id=s.subject_id, subject_name=sub.name,
            teacher_id=s.teacher_id, teacher_name=u.full_name,
        )
        for s, sub, u in slots
    ]

    # Weekly loads → how many lessons each (subject, teacher) still needs.
    assignments = (await db.execute(
        select(ClassSubject, Subject, User)
        .join(Subject, Subject.id == ClassSubject.subject_id)
        .join(User, User.id == ClassSubject.teacher_id)
        .where(ClassSubject.classroom_id == tt.classroom_id)
    )).all()
    placed = {}
    for s, _sub, _u in slots:
        placed[(s.subject_id, s.teacher_id)] = placed.get((s.subject_id, s.teacher_id), 0) + 1

    loads, unplaced = [], []
    for a, sub, u in assignments:
        need = a.periods_per_week or 0
        have = placed.get((a.subject_id, a.teacher_id), 0)
        loads.append(schemas.UnplacedLesson(
            assignment_id=a.id, subject_id=a.subject_id, subject_name=sub.name,
            teacher_id=a.teacher_id, teacher_name=u.full_name, count=need,
        ))
        if have < need:
            unplaced.append(schemas.UnplacedLesson(
                assignment_id=a.id, subject_id=a.subject_id, subject_name=sub.name,
                teacher_id=a.teacher_id, teacher_name=u.full_name, count=need - have,
            ))

    return schemas.TimetableDetail(
        id=tt.id, classroom_id=tt.classroom_id,
        classroom_name=room.name if room else None,
        name=tt.name, term=tt.term, academic_year=tt.academic_year,
        days_per_week=tt.days_per_week, slots_per_day=tt.slots_per_day,
        start_time=tt.start_time, end_time=tt.end_time,
        period_minutes=tt.period_minutes, break_minutes=tt.break_minutes,
        break1_at=tt.break1_at, break1_minutes=tt.break1_minutes,
        break2_at=tt.break2_at, break2_minutes=tt.break2_minutes,
        break_slots=[i for i, k in enumerate(_row_kinds(tt)) if k != "lesson"],
        status=tt.status, created_at=tt.created_at,
        slots=slot_outs, slot_times=_slot_times(tt),
        unplaced=unplaced, loads=loads,
    )


async def _notify_published(db: AsyncSession, tt: Timetable) -> int:
    """Tell every teacher on the grid that the timetable is out. Students
    have no accounts — the publisher is prompted to inform them in person.
    Returns how many teachers were notified."""
    room = await db.get(Classroom, tt.classroom_id)
    room_name = room.name if room else "the class"
    teacher_ids = {r[0] for r in (await db.execute(
        select(TimetableSlot.teacher_id)
        .where(TimetableSlot.timetable_id == tt.id)
        .distinct()
    )).all()}
    for tid in teacher_ids:
        await notify_user(
            db, tt.tenant_id, tid,
            f"Timetable published — {room_name}",
            f"The {tt.term} timetable '{tt.name}' is now live. Open Timetables → My week to see your schedule.",
            {"url": "/timetable"},
        )
    return len(teacher_ids)


async def _get_tt(db: AsyncSession, tt_id: int, token: TokenPayload) -> Timetable:
    tt = await db.get(Timetable, tt_id)
    if not tt or (token.tenant_id is not None and tt.tenant_id != token.tenant_id):
        raise HTTPException(404, "Timetable not found.")
    return tt


def _assert_placeable(tt: Timetable, day: int, slot_index: int):
    if not (0 <= day < tt.days_per_week):
        raise HTTPException(400, f"Day must be between 1 and {tt.days_per_week}.")
    if not (0 <= slot_index < tt.slots_per_day):
        raise HTTPException(400, f"Slot must be between 1 and {tt.slots_per_day}.")
    if slot_index in _parse_breaks(tt.break_slots):
        raise HTTPException(400, "That row is a break — pick a lesson slot.")


# ---------------------------------------------------------------------------
# List / create
# ---------------------------------------------------------------------------
@router.get("", response_model=list[schemas.TimetableOut])
async def list_timetables(
    classroom_id: int | None = None,
    academic_year: str | None = None,
    term: str | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    if not _is_manager(token) and token.role != "head_of_class":
        raise HTTPException(403, "You do not have permission to view timetables.")
    q = (
        select(Timetable, Classroom)
        .join(Classroom, Classroom.id == Timetable.classroom_id)
        .where(Timetable.tenant_id == token.tenant_id)
    )
    if token.role == "head_of_class":
        q = q.where(Classroom.head_of_class_id == int(token.sub))
    if classroom_id:
        q = q.where(Timetable.classroom_id == classroom_id)
    if academic_year:
        q = q.where(Timetable.academic_year == academic_year)
    if term:
        q = q.where(Timetable.term == term)
    q = q.order_by(Timetable.created_at.desc())
    rows = (await db.execute(q)).all()
    return [
        schemas.TimetableOut(
            id=t.id, classroom_id=t.classroom_id, classroom_name=c.name,
            name=t.name, term=t.term, academic_year=t.academic_year,
            days_per_week=t.days_per_week, slots_per_day=t.slots_per_day,
            start_time=t.start_time, end_time=t.end_time,
            period_minutes=t.period_minutes, break_minutes=t.break_minutes,
            break1_at=t.break1_at, break1_minutes=t.break1_minutes,
            break2_at=t.break2_at, break2_minutes=t.break2_minutes,
            break_slots=[i for i, k in enumerate(_row_kinds(t)) if k != "lesson"],
            status=t.status, created_at=t.created_at,
        )
        for t, c in rows
    ]


@router.post("", response_model=schemas.TimetableDetail, status_code=201)
async def create_timetable(
    payload: schemas.TimetableCreate,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    if not _is_manager(token):
        raise HTTPException(403, "Only the head of studies or an administrator can create timetables.")
    room = await db.get(Classroom, payload.classroom_id)
    if not room or room.tenant_id != token.tenant_id:
        raise HTTPException(404, "Classroom not found.")
    if not (1 <= payload.days_per_week <= 7):
        raise HTTPException(400, "Check the days-per-week value — it looks out of range.")
    if payload.period_minutes < 10 or payload.period_minutes > 180:
        raise HTTPException(400, "Lesson length must be between 10 and 180 minutes.")
    tt = Timetable(
        tenant_id=token.tenant_id, classroom_id=payload.classroom_id,
        name=payload.name.strip(), term=payload.term,
        academic_year=payload.academic_year,
        days_per_week=payload.days_per_week,
        start_time=payload.start_time, period_minutes=payload.period_minutes,
        break_minutes=payload.break_minutes,
        created_by_id=int(token.sub),
    )
    if payload.end_time:
        # Time mode: the day layout is derived from clock times.
        if _hhmm(payload.end_time, 0) <= _hhmm(payload.start_time, 0):
            raise HTTPException(400, "The end time must be after the start time.")
        tt.end_time = payload.end_time
        tt.break1_at = payload.break1_at
        tt.break1_minutes = payload.break1_minutes
        tt.break2_at = payload.break2_at
        tt.break2_minutes = payload.break2_minutes
        _apply_layout(tt)
        if tt.slots_per_day - len(_parse_breaks(tt.break_slots)) < 1:
            raise HTTPException(400, "No lesson fits in that time range — check start/end and break times.")
    else:
        # Legacy explicit layout
        if not (1 <= payload.slots_per_day <= 14):
            raise HTTPException(400, "Check the number of rows — it looks out of range.")
        if any(b < 0 or b >= payload.slots_per_day for b in payload.break_slots):
            raise HTTPException(400, "A break slot is outside the grid — check the break rows.")
        tt.slots_per_day = payload.slots_per_day
        tt.break_slots = ",".join(str(b) for b in sorted(set(payload.break_slots)))
        tt.slot_kinds = None
    db.add(tt)
    await db.commit()
    await db.refresh(tt)
    await record_audit(db, token, "timetable.create", "timetable", str(tt.id),
                       f"Created timetable '{tt.name}' for {room.name}")
    return await _detail(db, tt)


# ---------------------------------------------------------------------------
# Teacher's own week
# ---------------------------------------------------------------------------
@router.get("/mine", response_model=list[schemas.TeacherSlotOut])
async def my_timetable(
    academic_year: str | None = None,
    term: str | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    if token.role not in ("teacher", "head_of_class") + MANAGERS:
        raise HTTPException(403, "You do not have permission to view timetables.")
    q = (
        select(TimetableSlot, Timetable, Subject, Classroom)
        .join(Timetable, Timetable.id == TimetableSlot.timetable_id)
        .join(Subject, Subject.id == TimetableSlot.subject_id)
        .join(Classroom, Classroom.id == Timetable.classroom_id)
        .where(
            TimetableSlot.tenant_id == token.tenant_id,
            TimetableSlot.teacher_id == int(token.sub),
        )
    )
    if academic_year:
        q = q.where(Timetable.academic_year == academic_year)
    if term:
        q = q.where(Timetable.term == term)
    rows = (await db.execute(q)).all()
    times = {}
    for _s, tt, _sub, _c in rows:
        if tt.id not in times:
            times[tt.id] = {t.index: t for t in _slot_times(tt)}
    out = []
    for s, tt, sub, room in rows:
        st = times[tt.id].get(s.slot_index)
        out.append(schemas.TeacherSlotOut(
            day=s.day, slot_index=s.slot_index,
            start=st.start if st else "", end=st.end if st else "",
            subject_name=sub.name, classroom_name=room.name,
            timetable_name=tt.name,
        ))
    return sorted(out, key=lambda x: (x.day, x.slot_index))


# ---------------------------------------------------------------------------
# Detail / settings
# ---------------------------------------------------------------------------
@router.get("/{tt_id}", response_model=schemas.TimetableDetail)
async def get_timetable(
    tt_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    tt = await _get_tt(db, tt_id, token)
    if not _is_manager(token):
        if token.role == "head_of_class":
            await assert_can_read_classroom(db, token, tt.classroom_id)
        else:
            raise HTTPException(403, "You do not have permission to view this timetable.")
    return await _detail(db, tt)


@router.patch("/{tt_id}", response_model=schemas.TimetableDetail)
async def update_timetable(
    tt_id: int, payload: schemas.TimetableUpdate,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    if not _is_manager(token):
        raise HTTPException(403, "Only the head of studies or an administrator can edit timetables.")
    tt = await _get_tt(db, tt_id, token)
    if payload.name is not None:
        tt.name = payload.name.strip()
    if payload.days_per_week is not None and 1 <= payload.days_per_week <= 7:
        tt.days_per_week = payload.days_per_week
    if payload.start_time is not None:
        tt.start_time = payload.start_time
    if payload.end_time is not None:
        tt.end_time = payload.end_time
    if payload.period_minutes is not None and payload.period_minutes > 0:
        tt.period_minutes = payload.period_minutes
    if payload.break1_at is not None:
        tt.break1_at = payload.break1_at
    if payload.break1_minutes is not None and payload.break1_minutes >= 0:
        tt.break1_minutes = payload.break1_minutes
    if payload.break2_at is not None:
        tt.break2_at = payload.break2_at
    if payload.break2_minutes is not None and payload.break2_minutes >= 0:
        tt.break2_minutes = payload.break2_minutes
    if payload.break_minutes is not None and payload.break_minutes >= 0:
        tt.break_minutes = payload.break_minutes
    publishing = (
        payload.status == "published" and tt.status != "published"
    )
    if payload.status is not None and payload.status in ("draft", "published"):
        tt.status = payload.status

    # Recompute the grid when any clock field moved — the day layout is
    # derived, so times are the source of truth.
    sent = payload.model_dump(exclude_unset=True)
    TIME_FIELDS = {"start_time", "end_time", "period_minutes",
                   "break1_at", "break1_minutes", "break2_at", "break2_minutes"}
    if sent.keys() & TIME_FIELDS:
        if _hhmm(tt.end_time, 0) <= _hhmm(tt.start_time, 0):
            raise HTTPException(400, "The end time must be after the start time.")
        _apply_layout(tt)
    elif payload.slots_per_day is not None or payload.break_slots is not None:
        # Legacy explicit rows — only when no clock field was sent.
        if payload.slots_per_day is not None and 1 <= payload.slots_per_day <= 14:
            tt.slots_per_day = payload.slots_per_day
        if payload.break_slots is not None:
            if any(b < 0 or b >= tt.slots_per_day for b in payload.break_slots):
                raise HTTPException(400, "A break slot is outside the grid — check the break rows.")
            tt.break_slots = ",".join(str(b) for b in sorted(set(payload.break_slots)))
            tt.slot_kinds = None
    tt.updated_at = datetime.utcnow()

    # Lessons that now sit on a break or outside the grid return to the
    # unplaced tray (unplaced is computed, so deleting the row is enough).
    breaks = _parse_breaks(tt.break_slots)
    doomed = (await db.execute(
        select(TimetableSlot).where(
            TimetableSlot.timetable_id == tt.id,
            (
                (TimetableSlot.slot_index >= tt.slots_per_day)
                | (TimetableSlot.day >= tt.days_per_week)
            ),
        )
    )).scalars().all()
    extra = (await db.execute(
        select(TimetableSlot).where(
            TimetableSlot.timetable_id == tt.id,
            TimetableSlot.slot_index.in_(breaks),
        )
    )).scalars().all()
    for s in doomed + extra:
        await db.delete(s)

    if publishing:
        await _notify_published(db, tt)

    await db.commit()
    await db.refresh(tt)
    return await _detail(db, tt)


@router.delete("/{tt_id}", status_code=204)
async def delete_timetable(
    tt_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    if not _is_manager(token):
        raise HTTPException(403, "Only the head of studies or an administrator can delete timetables.")
    tt = await _get_tt(db, tt_id, token)
    await db.execute(delete(TimetableSlot).where(TimetableSlot.timetable_id == tt.id))
    await db.delete(tt)
    await db.commit()
    await record_audit(db, token, "timetable.delete", "timetable", str(tt_id),
                       f"Deleted timetable '{tt.name}'")


# ---------------------------------------------------------------------------
# Generator
# ---------------------------------------------------------------------------
async def _fill_grid(db: AsyncSession, tt: Timetable, occupied: dict) -> int:
    """Place the class's weekly load greedily: busiest teachers first,
    subjects spread across days. `occupied` maps teacher_id → booked
    (day, slot) cells across the school and is updated in place so a
    batch run stays clash-free. Returns how many lessons were placed."""
    assignments = (await db.execute(
        select(ClassSubject).where(ClassSubject.classroom_id == tt.classroom_id)
    )).scalars().all()
    if not assignments:
        return 0

    teacher_load = {}
    lessons = []
    for a in assignments:
        teacher_load[a.teacher_id] = teacher_load.get(a.teacher_id, 0) + (a.periods_per_week or 0)
    for a in assignments:
        lessons += [(a.subject_id, a.teacher_id)] * (a.periods_per_week or 0)
    lessons.sort(key=lambda l: -teacher_load[l[1]])

    await db.execute(delete(TimetableSlot).where(TimetableSlot.timetable_id == tt.id))
    breaks = _parse_breaks(tt.break_slots)
    grid = {}
    per_day_subj = {}
    day_fill = [0] * tt.days_per_week

    for subj_id, teacher_id in lessons:
        busy = occupied.get(teacher_id, set())
        best = None
        for day in range(tt.days_per_week):
            for s in range(tt.slots_per_day):
                if s in breaks or (day, s) in grid or (day, s) in busy:
                    continue
                score = (
                    per_day_subj.get((day, subj_id), 0),  # subject spread
                    day_fill[day],                        # day balance
                    s,                                    # earlier slots first
                )
                if best is None or score < best[0]:
                    best = (score, day, s)
        if best:
            _sc, day, s = best
            grid[(day, s)] = (subj_id, teacher_id)
            per_day_subj[(day, subj_id)] = per_day_subj.get((day, subj_id), 0) + 1
            day_fill[day] += 1
        # else: stays in the unplaced tray (computed from loads - placed)

    for (day, s), (subj_id, teacher_id) in grid.items():
        db.add(TimetableSlot(
            tenant_id=tt.tenant_id, timetable_id=tt.id,
            day=day, slot_index=s, subject_id=subj_id, teacher_id=teacher_id,
        ))
        occupied.setdefault(teacher_id, set()).add((day, s))
    await db.flush()
    return len(grid)


@router.post("/{tt_id}/generate", response_model=schemas.TimetableDetail)
async def generate_timetable(
    tt_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """Fill the grid greedily: hardest-to-place teachers first, subjects
    spread across days. Whatever can't fit stays in the unplaced tray for
    the user to drag in manually."""
    if not _is_manager(token):
        raise HTTPException(403, "Only the head of studies or an administrator can generate timetables.")
    tt = await _get_tt(db, tt_id, token)

    has_assignments = (await db.execute(
        select(func.count(ClassSubject.id)).where(ClassSubject.classroom_id == tt.classroom_id)
    )).scalar() or 0
    if not has_assignments:
        raise HTTPException(
            400,
            "No subjects are assigned to this class yet. Assign teachers to subjects first.",
        )

    # Teacher occupancy across sibling timetables (same term + year).
    q = (
        select(TimetableSlot.teacher_id, TimetableSlot.day, TimetableSlot.slot_index)
        .join(Timetable, Timetable.id == TimetableSlot.timetable_id)
        .where(
            Timetable.tenant_id == tt.tenant_id,
            Timetable.academic_year == tt.academic_year,
            Timetable.term == tt.term,
            Timetable.id != tt.id,
        )
    )
    occupied = {}
    for tid, d, s in (await db.execute(q)).all():
        occupied.setdefault(tid, set()).add((d, s))

    placed = await _fill_grid(db, tt, occupied)
    await db.commit()
    await db.refresh(tt)
    await record_audit(db, token, "timetable.generate", "timetable", str(tt.id),
                       f"Generated {placed} lessons for '{tt.name}'")
    return await _detail(db, tt)


@router.post("/generate-all", response_model=schemas.GenerateAllResult)
async def generate_all(
    academic_year: str = Query(...),
    term: str = Query(...),
    overwrite: bool = Query(False),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """Draft a timetable for every class in one click. Timetables that
    already exist are kept (use ?overwrite=1 to regenerate them); classes
    are filled busiest-first and share one occupancy map, so no teacher is
    ever booked twice school-wide."""
    if not _is_manager(token):
        raise HTTPException(403, "Only the head of studies or an administrator can generate timetables.")

    rooms = (await db.execute(
        select(Classroom).where(
            Classroom.tenant_id == token.tenant_id,
            Classroom.academic_year == academic_year,
        ).order_by(Classroom.name)
    )).scalars().all()
    if not rooms:
        raise HTTPException(400, "No classes exist for that academic year yet.")

    existing = (await db.execute(
        select(Timetable).where(
            Timetable.tenant_id == token.tenant_id,
            Timetable.academic_year == academic_year,
            Timetable.term == term,
        )
    )).scalars().all()
    by_room = {t.classroom_id: t for t in existing}

    # School-wide occupancy — every existing timetable plus each class as
    # it gets filled in this run.
    q = (
        select(TimetableSlot.teacher_id, TimetableSlot.day, TimetableSlot.slot_index,
               Timetable.id.label("tt_id"))
        .join(Timetable, Timetable.id == TimetableSlot.timetable_id)
        .where(
            Timetable.tenant_id == token.tenant_id,
            Timetable.academic_year == academic_year,
            Timetable.term == term,
        )
    )
    occupied = {}
    for tid, d, s, ttid in (await db.execute(q)).all():
        if overwrite and ttid in by_room:
            continue   # regenerating — its old cells get cleared anyway
        occupied.setdefault(tid, set()).add((d, s))

    created = skipped = placed_total = unplaced_total = 0
    lines = []
    # Busiest classes first — most teacher load, hardest to fit.
    room_load = {}
    for room in rooms:
        room_load[room.id] = (await db.execute(
            select(func.coalesce(func.sum(ClassSubject.periods_per_week), 0))
            .where(ClassSubject.classroom_id == room.id)
        )).scalar() or 0
    for room in sorted(rooms, key=lambda r: -room_load[r.id]):
        tt = by_room.get(room.id)
        if tt and not overwrite:
            skipped += 1
            lines.append(f"{room.name}: kept existing “{tt.name}”")
            continue
        if not tt:
            tt = Timetable(
                tenant_id=token.tenant_id, classroom_id=room.id,
                name=f"{room.name} — {term}", term=term,
                academic_year=academic_year,
                created_by_id=int(token.sub),
            )
            db.add(tt)
            await db.flush()
            _apply_layout(tt)
            created += 1
        if not tt.slot_kinds:
            _apply_layout(tt)
        n_assign = (await db.execute(
            select(func.count(ClassSubject.id)).where(ClassSubject.classroom_id == room.id)
        )).scalar() or 0
        if not n_assign:
            skipped += 1
            lines.append(f"{room.name}: no subjects assigned — skipped")
            continue
        placed = await _fill_grid(db, tt, occupied)
        placed_total += placed
        detail_loads = sum(
            (a.periods_per_week or 0) for a in (await db.execute(
                select(ClassSubject).where(ClassSubject.classroom_id == room.id)
            )).scalars().all()
        )
        leftover = detail_loads - placed
        unplaced_total += leftover
        lines.append(
            f"{room.name}: {placed} placed" + (f", {leftover} left over" if leftover else "")
        )

    await db.commit()
    await record_audit(db, token, "timetable.generate_all", "timetable", None,
                       f"Generated {placed_total} lessons across {len(rooms)} classes ({term} {academic_year})")
    return schemas.GenerateAllResult(
        created=created, skipped=skipped,
        placed=placed_total, unplaced=unplaced_total,
        lines=lines,
    )


@router.post("/publish-all", response_model=schemas.PublishAllResult)
async def publish_all(
    academic_year: str = Query(...),
    term: str = Query(...),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """Publish every draft timetable for the term in one click and notify
    the teachers on each grid. The caller is reminded (in-app) to also
    inform students, who have no accounts."""
    if not _is_manager(token):
        raise HTTPException(403, "Only the head of studies or an administrator can publish timetables.")
    drafts = (await db.execute(
        select(Timetable).where(
            Timetable.tenant_id == token.tenant_id,
            Timetable.academic_year == academic_year,
            Timetable.term == term,
            Timetable.status == "draft",
        )
    )).scalars().all()
    classes, notified = [], 0
    for tt in drafts:
        tt.status = "published"
        tt.updated_at = datetime.utcnow()
        room = await db.get(Classroom, tt.classroom_id)
        classes.append(room.name if room else tt.name)
        notified += await _notify_published(db, tt)
    await db.commit()
    await record_audit(db, token, "timetable.publish_all", "timetable", None,
                       f"Published {len(classes)} timetables ({term} {academic_year})")
    return schemas.PublishAllResult(
        published=len(classes), teachers_notified=notified, classes=classes,
    )


# ---------------------------------------------------------------------------
# Interactive editing
# ---------------------------------------------------------------------------
@router.post("/{tt_id}/slots", response_model=schemas.TimetableDetail, status_code=201)
async def place_slot(
    tt_id: int, payload: schemas.TimetablePlace,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """Drop an unplaced lesson into a cell."""
    if not _is_manager(token):
        raise HTTPException(403, "Only the head of studies or an administrator can edit timetables.")
    tt = await _get_tt(db, tt_id, token)
    _assert_placeable(tt, payload.day, payload.slot_index)
    # Cell must be empty
    existing = (await db.execute(select(TimetableSlot).where(
        TimetableSlot.timetable_id == tt.id,
        TimetableSlot.day == payload.day,
        TimetableSlot.slot_index == payload.slot_index,
    ))).scalar_one_or_none()
    if existing:
        raise HTTPException(409, "That slot already has a lesson — move it or pick an empty cell.")
    # The (subject, teacher) pair must be a real assignment for this class.
    ok = (await db.execute(select(ClassSubject).where(
        ClassSubject.classroom_id == tt.classroom_id,
        ClassSubject.subject_id == payload.subject_id,
        ClassSubject.teacher_id == payload.teacher_id,
    ))).scalar_one_or_none()
    if not ok:
        raise HTTPException(400, "That teacher is not assigned to that subject in this class.")
    await _conflict_error(db, tt, payload.teacher_id, payload.day, payload.slot_index)

    db.add(TimetableSlot(
        tenant_id=tt.tenant_id, timetable_id=tt.id,
        day=payload.day, slot_index=payload.slot_index,
        subject_id=payload.subject_id, teacher_id=payload.teacher_id,
    ))
    await db.commit()
    return await _detail(db, tt)


@router.patch("/{tt_id}/slots/{slot_id}", response_model=schemas.TimetableDetail)
async def move_slot(
    tt_id: int, slot_id: int, payload: schemas.TimetableMove,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """Drag a lesson to another cell. If the target is occupied the two
    lessons swap — provided neither teacher gets double-booked."""
    if not _is_manager(token):
        raise HTTPException(403, "Only the head of studies or an administrator can edit timetables.")
    tt = await _get_tt(db, tt_id, token)
    slot = await db.get(TimetableSlot, slot_id)
    if not slot or slot.timetable_id != tt.id:
        raise HTTPException(404, "Lesson not found in this timetable.")
    _assert_placeable(tt, payload.day, payload.slot_index)

    await _conflict_error(db, tt, slot.teacher_id, payload.day, payload.slot_index)

    target = (await db.execute(select(TimetableSlot).where(
        TimetableSlot.timetable_id == tt.id,
        TimetableSlot.day == payload.day,
        TimetableSlot.slot_index == payload.slot_index,
    ))).scalar_one_or_none()
    if target:
        # Swap: validate the partner teacher at the source cell too. The
        # unique (timetable, day, slot) constraint means each hop needs its
        # own flush — park the dragged row, move the partner in, then land.
        await _conflict_error(db, tt, target.teacher_id, slot.day, slot.slot_index)
        src_day, src_idx = slot.day, slot.slot_index
        slot.day, slot.slot_index = -1, -1
        await db.flush()
        target.day, target.slot_index = src_day, src_idx
        await db.flush()
    slot.day, slot.slot_index = payload.day, payload.slot_index
    await db.flush()

    await db.commit()
    return await _detail(db, tt)


@router.delete("/{tt_id}/slots/{slot_id}", response_model=schemas.TimetableDetail)
async def clear_slot(
    tt_id: int, slot_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """Remove a lesson — it goes back to the unplaced tray."""
    if not _is_manager(token):
        raise HTTPException(403, "Only the head of studies or an administrator can edit timetables.")
    tt = await _get_tt(db, tt_id, token)
    slot = await db.get(TimetableSlot, slot_id)
    if not slot or slot.timetable_id != tt.id:
        raise HTTPException(404, "Lesson not found in this timetable.")
    await db.delete(slot)
    await db.commit()
    return await _detail(db, tt)
