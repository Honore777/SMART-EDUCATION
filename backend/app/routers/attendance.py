"""
Attendance router.

Teachers mark students present/absent/late/excused. Parents are notified
automatically when a child is absent or late.
"""
from datetime import date
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func
from sqlalchemy.orm import aliased
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db, get_current_token
from app.models import (
    Attendance, Student, AttendanceStatus, UserRole,
    Classroom, ClassSubject, Subject, ParentStudent, User,
)
from app import schemas
from app.notifications import notify_parent_about_attendance
from app.scoping import assert_can_read_classroom, visible_classroom_ids, STAFF_ROLES


router = APIRouter(prefix="/attendance", tags=["Attendance"])


@router.post("/bulk", response_model=list[schemas.AttendanceOut], status_code=201)
async def mark_attendance_bulk(
    payload: schemas.AttendanceBulk,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(
        RoleChecker("owner", "admin", "head_of_class", "teacher")
    ),
):
    """
    Mark attendance for a class in one request.

    A register is either the whole-day class register (no subject — head of
    class or office) or a lesson register for one subject. When a subject is
    given, the marker must be the teacher assigned to that subject+class —
    except owner/admin, who may record on anyone's behalf.
    """
    recorded_by_id = int(token.sub)
    created = []

    classroom = await db.get(Classroom, payload.classroom_id)
    if not classroom or classroom.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Classroom not found")

    # Every register is a lesson register — a subject is always required, so a
    # teacher with no assignment in this class simply has nothing to mark.
    if not payload.subject_id:
        raise HTTPException(
            status_code=400,
            detail="Select the subject this register is for.",
        )
    subject = await db.get(Subject, payload.subject_id)
    if not subject or subject.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Subject not found")

    # Role gates: a plain teacher marks only lessons they are assigned to;
    # a head of class marks any lesson in their own class; owner/admin override.
    if token.role == UserRole.TEACHER.value:
        assigned = await db.execute(
            select(ClassSubject.id).where(
                ClassSubject.tenant_id == token.tenant_id,
                ClassSubject.teacher_id == int(token.sub),
                ClassSubject.subject_id == payload.subject_id,
                ClassSubject.classroom_id == payload.classroom_id,
            )
        )
        if not assigned.scalar_one_or_none():
            raise HTTPException(
                status_code=403,
                detail="You are not assigned to teach this subject in this class.",
            )
    elif token.role == UserRole.HEAD_OF_CLASS.value:
        if classroom.head_of_class_id != int(token.sub):
            raise HTTPException(
                status_code=403,
                detail="You can only mark attendance for the class you head.",
            )

    # Validate every student belongs to this class and tenant.
    for rec in payload.records:
        student_id = rec.get("student_id")
        status_str = rec.get("status")
        note = rec.get("note")

        if status_str not in [s.value for s in AttendanceStatus]:
            raise HTTPException(status_code=400, detail=f"Invalid status: {status_str}")

        student = await db.get(Student, student_id)
        if not student or student.tenant_id != token.tenant_id:
            raise HTTPException(status_code=400, detail=f"Student {student_id} not found")
        if student.classroom_id != payload.classroom_id:
            raise HTTPException(status_code=400, detail=f"Student {student_id} is not in this class")

        # Do not duplicate the same lesson register: one row per
        # student/class/date/subject, updated rather than duplicated.
        existing = await db.execute(
            select(Attendance).where(
                Attendance.student_id == student_id,
                Attendance.classroom_id == payload.classroom_id,
                Attendance.date == payload.date,
                Attendance.subject_id == payload.subject_id,
            )
        )
        row = existing.scalar_one_or_none()
        if row:
            row.status = AttendanceStatus(status_str)
            row.note = note
            row.recorded_by_id = recorded_by_id
        else:
            row = Attendance(
                tenant_id=token.tenant_id,
                student_id=student_id,
                classroom_id=payload.classroom_id,
                subject_id=payload.subject_id,
                date=payload.date,
                status=AttendanceStatus(status_str),
                note=note,
                recorded_by_id=recorded_by_id,
            )
            db.add(row)

        created.append(row)

        # Notify every registered guardian for absence or lateness, naming the
        # lesson that was missed.
        if status_str in (AttendanceStatus.ABSENT.value, AttendanceStatus.LATE.value):
            guardian_rows = await db.execute(
                select(ParentStudent.parent_id).where(
                    ParentStudent.student_id == student_id,
                    ParentStudent.active == True,
                )
            )
            guardian_ids = [row[0] for row in guardian_rows.all()]
            if not guardian_ids and student.parent_id:
                guardian_ids = [student.parent_id]
            full_name = f"{student.first_name} {student.last_name}"
            for parent_id in guardian_ids:
                await notify_parent_about_attendance(
                    db, token.tenant_id, full_name, status_str, parent_id,
                    subject_name=subject.name,
                )

    await db.commit()
    for row in created:
        await db.refresh(row)
    return created


@router.get("", response_model=list[schemas.AttendanceOut])
async def list_attendance(
    classroom_id: int | None = None,
    student_id: int | None = None,
    subject_id: int | None = None,
    date: date | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STAFF_ROLES)),
):
    """List attendance records, filtered by class/student/subject/date."""
    q = select(Attendance).where(Attendance.tenant_id == token.tenant_id)

    # Teachers and heads of class never read another class's register.
    allowed = await visible_classroom_ids(db, token)
    if allowed is not None:
        q = q.where(Attendance.classroom_id.in_(allowed or {0}))

    if classroom_id:
        if allowed is not None and classroom_id not in allowed:
            raise HTTPException(
                status_code=403, detail="You can only view classes you teach or head."
            )
        q = q.where(Attendance.classroom_id == classroom_id)
    if student_id:
        q = q.where(Attendance.student_id == student_id)
    if subject_id:
        q = q.where(Attendance.subject_id == subject_id)
    if date:
        q = q.where(Attendance.date == date)
    q = q.order_by(Attendance.date.desc())
    result = await db.execute(q)
    return result.scalars().all()


@router.get("/log", response_model=schemas.AttendanceLog)
async def attendance_log(
    classroom_id: int,
    date_from: date | None = None,
    date_to: date | None = None,
    subject_id: int | None = None,
    status_filter: str | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STAFF_ROLES)),
):
    """
    The register as a readable table: who was marked what, for which lesson,
    by whom, and when. Defaults to today; pass a range to look back.

    A plain teacher only sees the lessons they are assigned to in this class;
    the head of class and the office see every lesson.
    """
    await assert_can_read_classroom(db, token, classroom_id)
    if date_from is None and date_to is None:
        date_from = date_to = date.today()
    if date_from and date_to and date_from > date_to:
        date_from, date_to = date_to, date_from

    recorder = aliased(User)
    q = (
        select(Attendance, Student, Subject, recorder)
        .join(Student, Student.id == Attendance.student_id)
        .outerjoin(Subject, Subject.id == Attendance.subject_id)
        .outerjoin(recorder, recorder.id == Attendance.recorded_by_id)
        .where(
            Attendance.tenant_id == token.tenant_id,
            Attendance.classroom_id == classroom_id,
        )
    )
    if date_from:
        q = q.where(Attendance.date >= date_from)
    if date_to:
        q = q.where(Attendance.date <= date_to)
    if subject_id:
        q = q.where(Attendance.subject_id == subject_id)
    if status_filter:
        q = q.where(Attendance.status == AttendanceStatus(status_filter))

    if token.role == UserRole.TEACHER.value:
        mine = await db.execute(
            select(ClassSubject.subject_id).where(
                ClassSubject.tenant_id == token.tenant_id,
                ClassSubject.teacher_id == int(token.sub),
                ClassSubject.classroom_id == classroom_id,
            )
        )
        q = q.where(Attendance.subject_id.in_([r[0] for r in mine.all()] or [0]))

    q = q.order_by(
        Attendance.date.desc(), Subject.name, Student.last_name, Student.first_name
    )
    rows = (await db.execute(q)).all()

    counts = {"present": 0, "absent": 0, "late": 0, "excused": 0}
    out = []
    for att, student, subject, by in rows:
        counts[att.status.value] = counts.get(att.status.value, 0) + 1
        out.append(schemas.AttendanceLogRow(
            id=att.id,
            student_id=student.id,
            student_name=f"{student.first_name} {student.last_name}",
            student_key=student.unique_key,
            photo_url=student.photo_url,
            subject_id=subject.id if subject else None,
            subject_name=subject.name if subject else None,
            date=att.date,
            status=att.status.value,
            note=att.note,
            recorded_by_name=by.full_name if by else None,
            recorded_at=att.recorded_at,
        ))
    return schemas.AttendanceLog(rows=out, **counts)


@router.get("/summary", response_model=list[schemas.AttendanceSummary])
async def attendance_summary(
    classroom_id: int,
    date: date,
    subject_id: int | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(
        RoleChecker("owner", "admin", "head_of_studies", "head_of_class", "teacher")
    ),
):
    """Return counts of present/absent/late/excused for a class on a date."""
    classroom = await db.get(Classroom, classroom_id)
    if not classroom or classroom.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Classroom not found")
    await assert_can_read_classroom(db, token, classroom_id)

    # One grouped count instead of one query per status.
    q = select(Attendance.status, func.count(Attendance.id)).where(
        Attendance.classroom_id == classroom_id,
        Attendance.date == date,
    )
    if subject_id:
        q = q.where(Attendance.subject_id == subject_id)
    rows = await db.execute(q.group_by(Attendance.status))
    counts = {row[0].value: row[1] for row in rows.all()}

    return [
        schemas.AttendanceSummary(
            classroom_id=classroom_id,
            classroom_name=classroom.name,
            present=counts.get("present", 0),
            absent=counts.get("absent", 0),
            late=counts.get("late", 0),
            excused=counts.get("excused", 0),
        )
    ]
