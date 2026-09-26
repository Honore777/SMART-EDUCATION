"""
Discipline router.

The **discipline manager** owns this module: they record incidents, decide the
action taken, and are accountable for what parents are told. Class teachers may
also report an incident they witnessed, but only the discipline manager and
school leadership can amend one afterwards.

Every incident notifies all registered guardians of the child (in-app + push)
when it is medium or high severity, or when the reporter explicitly asks.
"""
from datetime import date
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db, get_current_token
from app.models import (
    DisciplineIncident, Student, ParentStudent, Classroom, Subject,
    ClassSubject, ClassEnrollment, EnrollmentStatus,
)
from app import schemas
from app.notifications import notify_user
from app.audit import record_audit
from app.pagination import PageParams, page_params, paginate


router = APIRouter(prefix="/discipline", tags=["Discipline"])

# Who may record an incident.
REPORTERS = (
    "owner", "admin", "discipline_manager", "discipline",
    "head_of_class", "teacher",
)
# Who may correct or close an incident after the fact.
MANAGERS = ("owner", "admin", "discipline_manager", "discipline")


async def _guardian_ids(db: AsyncSession, student: Student) -> list[int]:
    """All active guardians for a child, falling back to the legacy pointer."""
    rows = await db.execute(
        select(ParentStudent.parent_id).where(
            ParentStudent.student_id == student.id,
            ParentStudent.active == True,
        )
    )
    ids = [row[0] for row in rows.all()]
    if not ids and student.parent_id:
        ids = [student.parent_id]
    return ids


@router.post("", response_model=schemas.DisciplineOut, status_code=201)
async def create_incident(
    payload: schemas.DisciplineCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*REPORTERS)),
):
    """Log a new discipline incident and inform the child's guardians."""
    student = await db.get(Student, payload.student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    # Lesson context: where the reporter was teaching when it happened.
    classroom_id = payload.classroom_id
    subject_id = payload.subject_id

    if classroom_id:
        room = await db.get(Classroom, classroom_id)
        if not room or room.tenant_id != token.tenant_id:
            raise HTTPException(status_code=404, detail="Classroom not found")
    else:
        # Default to the class the student is actually sitting in.
        enrollment = await db.execute(
            select(ClassEnrollment.classroom_id).where(
                ClassEnrollment.student_id == student.id,
                ClassEnrollment.status == EnrollmentStatus.ACTIVE,
            ).order_by(ClassEnrollment.id.desc()).limit(1)
        )
        classroom_id = enrollment.scalar() or student.classroom_id

    if subject_id:
        subject = await db.get(Subject, subject_id)
        if not subject or subject.tenant_id != token.tenant_id:
            raise HTTPException(status_code=404, detail="Subject not found")
        # A teacher can only tag a lesson they actually teach in that class.
        if token.role == "teacher" and classroom_id:
            assigned = await db.execute(
                select(ClassSubject.id).where(
                    ClassSubject.tenant_id == token.tenant_id,
                    ClassSubject.teacher_id == int(token.sub),
                    ClassSubject.subject_id == subject_id,
                    ClassSubject.classroom_id == classroom_id,
                )
            )
            if not assigned.scalar_one_or_none():
                raise HTTPException(
                    status_code=400,
                    detail="You are not assigned to teach that subject in that class.",
                )

    incident = DisciplineIncident(
        tenant_id=token.tenant_id,
        student_id=payload.student_id,
        reported_by_id=int(token.sub),
        severity=payload.severity,
        description=payload.description,
        action_taken=payload.action_taken,
        parent_notified=payload.parent_notified,
        classroom_id=classroom_id,
        subject_id=subject_id,
        date=date.today(),
    )
    db.add(incident)

    await record_audit(
        db, token, action="discipline.create",
        entity_type="student", entity_id=student.id,
        summary=f"Recorded a {payload.severity}-severity incident for "
                f"{student.first_name} {student.last_name}",
        request=request,
    )

    await db.commit()
    await db.refresh(incident)

    should_notify = payload.severity in ("medium", "high") or payload.parent_notified
    if should_notify:
        for parent_id in await _guardian_ids(db, student):
            await notify_user(
                db,
                token.tenant_id,
                parent_id,
                "Discipline update",
                f"{student.first_name} {student.last_name}: {payload.description}",
                push=True,
            )
        incident.parent_notified = True
        await db.commit()
        await db.refresh(incident)

    return incident


@router.get("")
async def list_incidents(
    student_id: int | None = None,
    severity: str | None = Query(None, pattern="^(low|medium|high)$"),
    start_date: date | None = None,
    end_date: date | None = None,
    params: PageParams = Depends(page_params),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    """
    Paginated incident register.

    Parents only ever see incidents belonging to their own children, whichever
    filters they send.
    """
    query = select(DisciplineIncident).where(
        DisciplineIncident.tenant_id == token.tenant_id
    )

    if token.role == "parent":
        own_children = select(ParentStudent.student_id).where(
            ParentStudent.parent_id == int(token.sub),
            ParentStudent.active == True,
        )
        query = query.where(DisciplineIncident.student_id.in_(own_children))

    if student_id:
        query = query.where(DisciplineIncident.student_id == student_id)
    if severity:
        query = query.where(DisciplineIncident.severity == severity)
    if start_date:
        query = query.where(DisciplineIncident.date >= start_date)
    if end_date:
        query = query.where(DisciplineIncident.date <= end_date)

    query = query.order_by(DisciplineIncident.created_at.desc())
    return await paginate(db, query, params)


@router.patch("/{incident_id}", response_model=schemas.DisciplineOut)
async def update_incident(
    incident_id: int,
    payload: schemas.DisciplineCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*MANAGERS)),
):
    """
    Amend an incident, typically to record the action the school finally took.
    Restricted to the discipline manager and leadership.
    """
    incident = await db.get(DisciplineIncident, incident_id)
    if not incident or incident.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Incident not found")

    incident.severity = payload.severity
    incident.description = payload.description
    incident.action_taken = payload.action_taken

    await record_audit(
        db, token, action="discipline.update",
        entity_type="discipline_incident", entity_id=incident.id,
        summary=f"Updated incident {incident.id}: severity={payload.severity}, "
                f"action={payload.action_taken or 'none recorded'}",
        request=request,
    )

    await db.commit()
    await db.refresh(incident)
    return incident
