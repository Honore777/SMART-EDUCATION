"""
Dashboard router.

Aggregated KPIs scoped to the signed-in user's remit. A head of class sees
their class's attendance and discipline, never the school's fees or stock;
the office sees the whole school. Fields outside a role's remit are omitted
so the UI cannot even render them by accident.
"""
from datetime import date
from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db
from app.models import (
    Student, User, Attendance, Payment, FeeStructure, StockItem, BookLoan,
    DisciplineIncident, Classroom, ClassEnrollment, EnrollmentStatus, UserRole,
)
from app.scoping import visible_classroom_ids
from app import schemas


router = APIRouter(prefix="/dashboard", tags=["Dashboard"])

# Who is entitled to each number, by the desk that owns that data.
_FINANCE_ROLES = {UserRole.OWNER.value, UserRole.ADMIN.value, UserRole.FINANCE.value}
_STOCK_ROLES = {UserRole.OWNER.value, UserRole.ADMIN.value, UserRole.STORE.value}
_LIBRARY_ROLES = {UserRole.OWNER.value, UserRole.ADMIN.value, UserRole.LIBRARIAN.value}
_STAFF_COUNT_ROLES = {UserRole.OWNER.value, UserRole.ADMIN.value}


@router.get("/stats", response_model=schemas.DashboardStats)
async def dashboard_stats(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(
        RoleChecker("owner", "admin", "head_of_studies", "head_of_class",
                    "teacher", "finance", "librarian", "store")
    ),
):
    """Return the KPIs this role actually manages, scoped to their classes."""
    tenant_id = token.tenant_id
    role = token.role

    # Class-scoped staff see only their own classes everywhere.
    class_ids = await visible_classroom_ids(db, token)
    class_filter = class_ids if class_ids is not None else None

    def student_filter(query):
        if class_filter is None:
            return query
        enrolled = select(ClassEnrollment.student_id).where(
            ClassEnrollment.classroom_id.in_(class_filter or [0]),
            ClassEnrollment.status == EnrollmentStatus.ACTIVE,
        )
        return query.where(
            (Student.classroom_id.in_(class_filter or [0]))
            | (Student.id.in_(enrolled))
        )

    total_students = (await db.execute(
        student_filter(
            select(func.count(Student.id)).where(
                Student.tenant_id == tenant_id, Student.active == True
            )
        )
    )).scalar()

    today = date.today()
    att = select(
        func.count(Attendance.id),
        func.count(Attendance.id).filter(Attendance.status == "present"),
    ).where(Attendance.tenant_id == tenant_id, Attendance.date == today)
    if class_filter is not None:
        att = att.where(Attendance.classroom_id.in_(class_filter or [0]))
    att_row = (await db.execute(att)).one()
    attendance_total, attendance_present = att_row[0], att_row[1]
    attendance_rate = (attendance_present / attendance_total * 100) if attendance_total else 0.0

    disc = select(func.count(DisciplineIncident.id)).where(
        DisciplineIncident.tenant_id == tenant_id
    )
    if class_filter is not None:
        disc = disc.where(DisciplineIncident.classroom_id.in_(class_filter or [0]))
    discipline_count = (await db.execute(disc)).scalar()

    stats = schemas.DashboardStats(
        total_students=total_students,
        attendance_rate=round(attendance_rate, 2),
        discipline_incidents=discipline_count,
        scope="classes" if class_filter is not None else "school",
    )

    # Label the scope so the UI can say "your classes" instead of "the school".
    if class_filter is not None:
        names = (await db.execute(
            select(Classroom.name).where(Classroom.id.in_(class_filter or [0]))
        )).scalars().all()
        stats.scope_label = " · ".join(sorted(names)) or "your classes"

    if role in _STAFF_COUNT_ROLES:
        stats.total_teachers = (await db.execute(
            select(func.count(User.id)).where(
                User.tenant_id == tenant_id,
                User.role.in_([UserRole.TEACHER.value, UserRole.HEAD_OF_CLASS.value]),
                User.is_active == True,
            )
        )).scalar()

    if role in _FINANCE_ROLES:
        total_fees = (await db.execute(
            select(func.sum(FeeStructure.amount)).where(FeeStructure.tenant_id == tenant_id)
        )).scalar() or 0
        total_payments = (await db.execute(
            select(func.sum(Payment.amount)).where(Payment.tenant_id == tenant_id)
        )).scalar() or 0
        stats.fee_collection_rate = round(
            float(total_payments / total_fees * 100) if total_fees else 0.0, 2
        )

    if role in _STOCK_ROLES:
        stats.low_stock_items = (await db.execute(
            select(func.count(StockItem.id)).where(
                StockItem.tenant_id == tenant_id,
                StockItem.current_quantity <= StockItem.reorder_level,
            )
        )).scalar()

    if role in _LIBRARY_ROLES:
        stats.overdue_books = (await db.execute(
            select(func.count(BookLoan.id)).where(
                BookLoan.tenant_id == tenant_id,
                BookLoan.returned_at.is_(None),
                BookLoan.due_at < date.today(),
            )
        )).scalar()

    return stats
