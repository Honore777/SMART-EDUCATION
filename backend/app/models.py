"""
SQLAlchemy models for SmartEducation.

Every table carries a `tenant_id` column. Supabase Row Level Security policies
filter rows by this column so each school sees only its own data.
"""
import enum
from datetime import datetime, date
from sqlalchemy import (
    Column, Integer, String, Float, Boolean, DateTime, Date, ForeignKey,
    Text, Enum, Numeric
)
from sqlalchemy.orm import relationship
from app.database import Base


# ---------------------------------------------------------------------------
# Tenant / School
# ---------------------------------------------------------------------------
class School(Base):
    __tablename__ = "schools"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    slug = Column(String, unique=True, nullable=False)
    address = Column(String)
    phone = Column(String)
    # Extra contact line printed on report cards (second phone, P.O. box…).
    phone_alt = Column(String, nullable=True)
    email = Column(String)
    # Letterhead details for official documents like report cards.
    district = Column(String, nullable=True)
    motto = Column(String, nullable=True)
    headteacher_name = Column(String, nullable=True)
    # Optional logo stored in the shared `smartschool` bucket (or local
    # uploads/ fallback); the dashboard shows it next to the school name.
    logo_url = Column(String, nullable=True)
    active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    # SaaS subscription: the platform owner records and extends this.
    # A school past its expiry — or before its start — cannot sign in.
    subscription_expires_at = Column(DateTime, nullable=True)
    subscription_starts_at = Column(DateTime, nullable=True)
    # Set once the platform owner has been told this school lapsed; cleared
    # whenever the subscription is renewed so the next expiry notifies again.
    expiry_notice_sent_at = Column(DateTime, nullable=True)
    # Soft delete: set when the platform owner removes the school. Data is
    # kept so the account can be restored; users cannot sign in while set.
    deleted_at = Column(DateTime, nullable=True)

    # Convenience: tenant_id for self-reference is the same as id.
    # Nullable because it can only be backfilled after the row's id exists.
    tenant_id = Column(Integer, nullable=True)


# ---------------------------------------------------------------------------
# Users and roles
# ---------------------------------------------------------------------------
class UserRole(str, enum.Enum):
    # Platform owner (the software vendor). Not attached to any school;
    # manages tenants, subscriptions, and activation from the platform console.
    PLATFORM_OWNER = "platform_owner"
    # The school's owner: the account created at registration. Holds the
    # tenant-level powers admins don't have (school settings, admin accounts).
    OWNER = "owner"
    ADMIN = "admin"
    # Director of studies: oversees every class's report batches, prints the
    # cards, and can freeze a batch so heads of class can no longer edit it.
    HEAD_OF_STUDIES = "head_of_studies"
    HEAD_OF_CLASS = "head_of_class"
    TEACHER = "teacher"
    FINANCE = "finance"
    DISCIPLINE = "discipline"
    DISCIPLINE_MANAGER = "discipline_manager"
    STORE = "store"
    LIBRARIAN = "librarian"
    PARENT = "parent"


class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True, index=True)
    # Nullable: the platform owner belongs to no school (tenant_id = NULL).
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=True, index=True)
    # Globally unique so users sign in with email only — no school ID needed.
    email = Column(String, unique=True, nullable=False)
    phone = Column(String)
    full_name = Column(String, nullable=False)
    hashed_password = Column(String, nullable=False)
    role = Column(
        Enum(UserRole, values_callable=lambda e: [m.value for m in e]),
        default=UserRole.TEACHER,
        nullable=False,
    )
    is_active = Column(Boolean, default=True)
    # Set when an admin/owner provisions the account with a temporary password;
    # the user must choose their own password before anything else works.
    must_change_password = Column(Boolean, default=False, nullable=False)
    fcm_token = Column(String)  # Firebase push token for mobile/PWA
    created_at = Column(DateTime, default=datetime.utcnow)

    # Parent-specific: a user with role=PARENT can be linked to many students.
    # For other roles this field is null.
    parent_id_self = Column(Integer, ForeignKey("users.id"), nullable=True)


# ---------------------------------------------------------------------------
# Academic structure
# ---------------------------------------------------------------------------
class AcademicYear(Base):
    """A school year, e.g. 2025-2026. Only one row per tenant may be active."""
    __tablename__ = "academic_years"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    year = Column(String, nullable=False)          # "2025-2026"
    start_date = Column(Date)
    end_date = Column(Date)
    is_active = Column(Boolean, default=False, index=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class Classroom(Base):
    __tablename__ = "classrooms"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    name = Column(String, nullable=False)          # e.g. "P5 A"
    level = Column(String, nullable=False)         # e.g. "Primary 5"
    head_of_class_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    academic_year = Column(String, nullable=False) # e.g. "2025-2026"
    created_at = Column(DateTime, default=datetime.utcnow)


class Subject(Base):
    __tablename__ = "subjects"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    code = Column(String)
    created_at = Column(DateTime, default=datetime.utcnow)


class ClassSubject(Base):
    """Links a teacher to a subject in a class."""
    __tablename__ = "class_subjects"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    classroom_id = Column(Integer, ForeignKey("classrooms.id"), nullable=False)
    subject_id = Column(Integer, ForeignKey("subjects.id"), nullable=False)
    teacher_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    periods_per_week = Column(Integer, default=4)


# ---------------------------------------------------------------------------
# Students
# ---------------------------------------------------------------------------
class Student(Base):
    __tablename__ = "students"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    unique_key = Column(String, unique=True, nullable=False, index=True)
    first_name = Column(String, nullable=False)
    last_name = Column(String, nullable=False)
    gender = Column(String)
    date_of_birth = Column(Date)
    classroom_id = Column(Integer, ForeignKey("classrooms.id"), nullable=False)
    parent_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    enrollment_date = Column(Date, default=date.today)
    active = Column(Boolean, default=True)
    # Debt (positive) or credit (negative) migrated from the school's old
    # records at onboarding — counted by the outstanding-balance helpers and
    # shown in the cashbook as a "Balance brought forward" line.
    opening_balance = Column(Numeric(12, 2), default=0, nullable=False)
    # Optional passport photo stored in the Supabase `student-photos` bucket.
    photo_url = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class EnrollmentStatus(str, enum.Enum):
    ACTIVE = "active"
    PROMOTED = "promoted"
    REPEATED = "repeated"
    TRANSFERRED = "transferred"
    WITHDRAWN = "withdrawn"
    GRADUATED = "graduated"


class ClassEnrollment(Base):
    """
    Historical record of which class a student belonged to in a given year.
    Attendance, marks, and discipline are always read against the ACTIVE row
    for the current academic year, so past years stay intact after promotion.
    """
    __tablename__ = "class_enrollments"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    student_id = Column(Integer, ForeignKey("students.id"), nullable=False, index=True)
    classroom_id = Column(Integer, ForeignKey("classrooms.id"), nullable=False, index=True)
    academic_year = Column(String, nullable=False, index=True)
    status = Column(
        Enum(EnrollmentStatus, values_callable=lambda e: [m.value for m in e]),
        default=EnrollmentStatus.ACTIVE,
        nullable=False,
    )
    enrolled_at = Column(Date, default=date.today)
    left_at = Column(Date, nullable=True)
    created_by_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class GuardianRelationship(str, enum.Enum):
    MOTHER = "mother"
    FATHER = "father"
    GUARDIAN = "guardian"


class ParentStudent(Base):
    """Links a parent/guardian user to a student. Max two per student."""
    __tablename__ = "parent_students"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    student_id = Column(Integer, ForeignKey("students.id"), nullable=False, index=True)
    parent_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    relation_type = Column(
        Enum(GuardianRelationship, values_callable=lambda e: [m.value for m in e]),
        default=GuardianRelationship.GUARDIAN,
    )
    is_primary = Column(Boolean, default=False)
    active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class ParentAccessCode(Base):
    """
    One-time invitation code issued by the head of class so a parent can
    self-register and be linked to their child automatically.

    The code is NOT the parent's password: it only authorises registration.
    The parent chooses their own password during sign-up.
    """
    __tablename__ = "parent_access_codes"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    student_id = Column(Integer, ForeignKey("students.id"), nullable=False, index=True)
    code = Column(String, unique=True, nullable=False, index=True)
    max_uses = Column(Integer, default=1, nullable=False)   # 1 or 2 guardians
    used_count = Column(Integer, default=0, nullable=False)
    expires_at = Column(DateTime, nullable=False)
    revoked = Column(Boolean, default=False)
    issued_by_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)


# ---------------------------------------------------------------------------
# Attendance
# ---------------------------------------------------------------------------
class AttendanceStatus(str, enum.Enum):
    PRESENT = "present"
    ABSENT = "absent"
    LATE = "late"
    EXCUSED = "excused"


class Attendance(Base):
    __tablename__ = "attendance"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    student_id = Column(Integer, ForeignKey("students.id"), nullable=False)
    classroom_id = Column(Integer, ForeignKey("classrooms.id"), nullable=False)
    subject_id = Column(Integer, ForeignKey("subjects.id"), nullable=True)
    date = Column(Date, nullable=False)
    status = Column(
        Enum(AttendanceStatus, values_callable=lambda e: [m.value for m in e]),
        default=AttendanceStatus.PRESENT,
        nullable=False,
    )
    recorded_by_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    recorded_at = Column(DateTime, default=datetime.utcnow)
    note = Column(String)


# ---------------------------------------------------------------------------
# Marks / Assessments
# ---------------------------------------------------------------------------
class AssessmentType(str, enum.Enum):
    QUIZ = "quiz"
    TEST = "test"
    EXAM = "exam"


class Assessment(Base):
    __tablename__ = "assessments"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    student_id = Column(Integer, ForeignKey("students.id"), nullable=False)
    classroom_id = Column(Integer, ForeignKey("classrooms.id"), nullable=False)
    subject_id = Column(Integer, ForeignKey("subjects.id"), nullable=False)
    type = Column(
        Enum(AssessmentType, values_callable=lambda e: [m.value for m in e]),
        nullable=False,
    )
    title = Column(String)  # e.g. "Math Quiz 1"
    score = Column(Numeric(6, 2), nullable=False)
    max_score = Column(Numeric(6, 2), nullable=False)
    weight = Column(Numeric(5, 2), default=1.00)  # multiplier in composite report
    term = Column(String, nullable=False)  # e.g. "Term 1"
    academic_year = Column(String, nullable=False)
    date = Column(Date, default=date.today)
    recorded_by_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    event_id = Column(Integer, ForeignKey("assessment_events.id"), nullable=True, index=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class AssessmentEvent(Base):
    """
    One named sitting — "Quiz 1", "Mid-term test" — shared by a class's mark
    rows. Teachers tick these when choosing what counts toward a report batch,
    so the event has to be a real row, not an implicit grouping.
    """
    __tablename__ = "assessment_events"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    classroom_id = Column(Integer, ForeignKey("classrooms.id"), nullable=False)
    subject_id = Column(Integer, ForeignKey("subjects.id"), nullable=False)
    type = Column(
        Enum(AssessmentType, values_callable=lambda e: [m.value for m in e]),
        nullable=False,
    )
    title = Column(String)
    term = Column(String, nullable=False)
    academic_year = Column(String, nullable=False)
    date = Column(Date)
    created_by_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class ReportBatchStatus(str, enum.Enum):
    OPEN = "open"            # teachers can submit and edit selections
    FROZEN = "frozen"        # head of studies locked it; heads of class read-only
    PUBLISHED = "published"  # locked; cards visible to staff and parents


class ReportBatch(Base):
    """
    One report run for a class — "Midterm One", "Midterm Two", "End of term"…
    The head of class creates it, teachers submit which of their assessment
    events count, the head weights categories, and the head of studies
    freezes it while cards are printed, then publishes it to parents.
    """
    __tablename__ = "report_batches"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    classroom_id = Column(Integer, ForeignKey("classrooms.id"), nullable=False, index=True)
    term = Column(String, nullable=False)
    academic_year = Column(String, nullable=False)
    title = Column(String, nullable=False)
    status = Column(
        Enum(ReportBatchStatus, values_callable=lambda e: [m.value for m in e]),
        default=ReportBatchStatus.OPEN,
        nullable=False,
    )
    quiz_weight = Column(Numeric(5, 2), default=20)
    test_weight = Column(Numeric(5, 2), default=30)
    exam_weight = Column(Numeric(5, 2), default=50)
    created_by_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    # Set when the head of studies freezes the batch; cleared on unfreeze.
    frozen_by_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    frozen_at = Column(DateTime, nullable=True)
    published_at = Column(DateTime, nullable=True)


class SelectionStatus(str, enum.Enum):
    DRAFT = "draft"          # teacher still choosing
    SUBMITTED = "submitted"  # locked in, counts toward the batch report
    RETURNED = "returned"    # head sent it back for corrections


class ReportSelection(Base):
    """A teacher's choice of assessment events for one subject in one batch."""
    __tablename__ = "report_selections"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    batch_id = Column(Integer, ForeignKey("report_batches.id"), nullable=False, index=True)
    subject_id = Column(Integer, ForeignKey("subjects.id"), nullable=False)
    teacher_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    status = Column(
        Enum(SelectionStatus, values_callable=lambda e: [m.value for m in e]),
        default=SelectionStatus.DRAFT,
        nullable=False,
    )
    note = Column(Text)
    submitted_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class ReportSelectionEvent(Base):
    """Join table: which assessment events a selection includes."""
    __tablename__ = "report_selection_events"
    selection_id = Column(
        Integer, ForeignKey("report_selections.id", ondelete="CASCADE"), primary_key=True
    )
    event_id = Column(
        Integer, ForeignKey("assessment_events.id", ondelete="CASCADE"), primary_key=True
    )


# ---------------------------------------------------------------------------
# Finance
# ---------------------------------------------------------------------------
class FeeStructure(Base):
    __tablename__ = "fee_structures"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    classroom_id = Column(Integer, ForeignKey("classrooms.id"), nullable=False)
    term = Column(String, nullable=False)
    academic_year = Column(String, nullable=False)
    amount = Column(Numeric(12, 2), nullable=False)
    description = Column(String)
    due_date = Column(Date)


class Payment(Base):
    __tablename__ = "payments"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    student_id = Column(Integer, ForeignKey("students.id"), nullable=False)
    fee_structure_id = Column(Integer, ForeignKey("fee_structures.id"), nullable=False)
    amount = Column(Numeric(12, 2), nullable=False)
    payment_date = Column(Date, default=date.today)
    method = Column(String, default="cash")  # cash, bank, mobile, etc.
    balance_after = Column(Numeric(12, 2), nullable=False)
    # Free-text context the bursar would otherwise keep in a paper ledger:
    # receipt number, who paid, part-payment arrangement, and so on.
    note = Column(Text)
    reference = Column(String)
    received_by_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, onupdate=datetime.utcnow)


# ---------------------------------------------------------------------------
# Stock / Inventory
# ---------------------------------------------------------------------------
class StockItem(Base):
    __tablename__ = "stock_items"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    unit = Column(String, nullable=False)  # kg, bags, litres
    current_quantity = Column(Numeric(12, 2), default=0)
    reorder_level = Column(Numeric(12, 2), default=0)
    ideal_level = Column(Numeric(12, 2), default=0)
    created_at = Column(DateTime, default=datetime.utcnow)


class StockTransaction(Base):
    __tablename__ = "stock_transactions"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    stock_item_id = Column(Integer, ForeignKey("stock_items.id"), nullable=False)
    transaction_type = Column(String, nullable=False)  # 'in' or 'out'
    quantity = Column(Numeric(12, 2), nullable=False)
    unit_cost = Column(Numeric(12, 2), default=0)
    recorded_by_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    date = Column(Date, default=date.today)
    note = Column(String)
    created_at = Column(DateTime, default=datetime.utcnow)


# ---------------------------------------------------------------------------
# Library
# ---------------------------------------------------------------------------
class Book(Base):
    __tablename__ = "books"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    title = Column(String, nullable=False)
    author = Column(String)
    isbn = Column(String)
    copies_total = Column(Integer, default=1)
    copies_available = Column(Integer, default=1)
    created_at = Column(DateTime, default=datetime.utcnow)


class BookLoan(Base):
    __tablename__ = "book_loans"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    book_id = Column(Integer, ForeignKey("books.id"), nullable=False)
    student_id = Column(Integer, ForeignKey("students.id"), nullable=False, index=True)
    borrowed_at = Column(DateTime, default=datetime.utcnow)
    due_at = Column(Date, nullable=False)
    returned_at = Column(DateTime, nullable=True)
    status = Column(String, default="borrowed")  # borrowed, returned, overdue
    # Stamped at lending time so the history still reads correctly after the
    # child is promoted to another class or year.
    classroom_id = Column(Integer, ForeignKey("classrooms.id"), nullable=True)
    academic_year = Column(String, nullable=True, index=True)
    lent_by_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    received_by_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    note = Column(Text)


# ---------------------------------------------------------------------------
# Discipline
# ---------------------------------------------------------------------------
class DisciplineIncident(Base):
    __tablename__ = "discipline_incidents"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    student_id = Column(Integer, ForeignKey("students.id"), nullable=False)
    reported_by_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    # Where it happened: the class and subject being taught at the time.
    # Optional — an incident in the corridor has no lesson attached.
    classroom_id = Column(Integer, ForeignKey("classrooms.id"), nullable=True)
    subject_id = Column(Integer, ForeignKey("subjects.id"), nullable=True)
    date = Column(Date, default=date.today)
    severity = Column(String)  # low, medium, high
    description = Column(Text, nullable=False)
    action_taken = Column(Text)
    parent_notified = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)


# ---------------------------------------------------------------------------
# Audit log
# ---------------------------------------------------------------------------
class AuditLog(Base):
    """
    Immutable trail of who did what. `actor_email` is denormalised so the log
    still reads correctly if the user is later renamed or deactivated.
    """
    __tablename__ = "audit_logs"
    id = Column(Integer, primary_key=True, index=True)
    # Nullable: platform-owner actions are recorded with tenant_id = NULL.
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=True, index=True)
    actor_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    actor_email = Column(String, nullable=True)
    actor_name = Column(String, nullable=True)
    actor_role = Column(String, nullable=True)
    action = Column(String, nullable=False, index=True)   # e.g. "student.create"
    entity_type = Column(String, nullable=True)           # e.g. "student"
    entity_id = Column(String, nullable=True)
    summary = Column(Text, nullable=True)                 # human readable line
    ip_address = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)


# ---------------------------------------------------------------------------
# Notifications
# ---------------------------------------------------------------------------
class Notification(Base):
    __tablename__ = "notifications"
    id = Column(Integer, primary_key=True, index=True)
    # Nullable: notifications for the platform owner have tenant_id = NULL.
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    title = Column(String, nullable=False)
    body = Column(Text)
    channel = Column(String, default="in_app")  # in_app, push, sms, email
    read_at = Column(DateTime, nullable=True)
    data = Column(Text)  # JSON string for deep links / payloads
    created_at = Column(DateTime, default=datetime.utcnow)


# ---------------------------------------------------------------------------
# Timetables
# ---------------------------------------------------------------------------
class Timetable(Base):
    """
    A named, saved weekly timetable for one class — e.g. "P1A — Term 1".
    The grid is `days_per_week` × `slots_per_day`; slot indexes listed in
    `break_slots` are breaks (uniform across days). Lesson times are derived
    from `start_time`, `period_minutes`, and `break_minutes`.
    """
    __tablename__ = "timetables"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    classroom_id = Column(Integer, ForeignKey("classrooms.id"), nullable=False, index=True)
    name = Column(String, nullable=False)
    term = Column(String, nullable=False)
    academic_year = Column(String, nullable=False)
    days_per_week = Column(Integer, default=5, nullable=False)     # 5 = Mon–Fri
    slots_per_day = Column(Integer, default=8, nullable=False)     # grid rows incl. breaks
    start_time = Column(String, default="08:00", nullable=False)   # first slot start, HH:MM
    end_time = Column(String, default="13:00", nullable=False)     # school day ends, HH:MM
    period_minutes = Column(Integer, default=45, nullable=False)
    break_minutes = Column(Integer, default=15, nullable=False)    # legacy: generic break
    break_slots = Column(String, default="3,6", nullable=False)    # comma-separated indexes
    # Time-mode config: two named pauses at different times/durations.
    # `slot_kinds` is the computed day layout, e.g. "lesson,lesson,break,lesson,lunch,lesson".
    break1_at = Column(String, default="10:15", nullable=False)    # short break, HH:MM
    break1_minutes = Column(Integer, default=15, nullable=False)
    break2_at = Column(String, default="12:30", nullable=False)    # lunch, HH:MM
    break2_minutes = Column(Integer, default=45, nullable=False)
    slot_kinds = Column(String, nullable=True)                     # derived row kinds
    status = Column(String, default="draft", nullable=False)       # draft | published
    created_by_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class TimetableSlot(Base):
    """One lesson placed at (day, slot_index). Empty cells simply have no row."""
    __tablename__ = "timetable_slots"
    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("schools.id"), nullable=False, index=True)
    timetable_id = Column(Integer, ForeignKey("timetables.id", ondelete="CASCADE"), nullable=False, index=True)
    day = Column(Integer, nullable=False)          # 0 = Monday … 5 = Saturday
    slot_index = Column(Integer, nullable=False)   # row in the day grid
    subject_id = Column(Integer, ForeignKey("subjects.id"), nullable=False)
    teacher_id = Column(Integer, ForeignKey("users.id"), nullable=False)
