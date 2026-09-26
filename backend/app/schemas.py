"""
Pydantic schemas used for request validation and API responses.
"""
from datetime import date, datetime
from decimal import Decimal
from pydantic import BaseModel, ConfigDict, Field
from typing import List, Optional
from app.models import UserRole, AssessmentType, AttendanceStatus


# A field literally named `date` shadows the `date` type inside the class body
# (`date: Optional[date] = None` binds `date = None` before the annotation is
# read, silently resolving the type to NoneType). Annotate such fields with
# this alias instead.
DateOnly = date


# ---------------------------------------------------------------------------
# Common
# ---------------------------------------------------------------------------
class TenantBase(BaseModel):
    """Mixin that exposes the tenant_id for admin/owner endpoints."""
    tenant_id: Optional[int] = None

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------
class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    role: str
    tenant_id: int
    user_id: int
    # True when the account still holds a temporary password and must pass
    # through /auth/change-password before using the rest of the API.
    must_change_password: bool = False


class LoginRequest(BaseModel):
    """Email or phone + password. The tenant is resolved from the account."""
    identifier: str
    password: str


class SchoolRegisterRequest(BaseModel):
    """Public school self-registration. The registrant becomes the school admin."""
    school_name: str = Field(..., min_length=3)
    admin_name: str = Field(..., min_length=3)
    admin_email: str
    admin_phone: Optional[str] = None
    password: str = Field(..., min_length=8)


class PlatformSchoolUpdate(BaseModel):
    """Fields the platform owner may edit on a tenant."""
    name: Optional[str] = None
    address: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None


class SubscriptionExtend(BaseModel):
    """Record or extend a school's subscription."""
    days: int = Field(..., ge=1, le=3660)
    note: Optional[str] = None


class PlatformSchoolOut(BaseModel):
    """School row as seen in the platform console."""
    id: int
    name: str
    slug: str
    address: Optional[str]
    phone: Optional[str]
    email: Optional[str]
    active: bool
    subscription_expires_at: Optional[datetime]
    deleted_at: Optional[datetime]
    created_at: datetime
    user_count: int = 0
    student_count: int = 0
    status: str  # active | suspended | expired | deleted


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(..., min_length=8)


# ---------------------------------------------------------------------------
# User / Role
# ---------------------------------------------------------------------------
class UserCreate(BaseModel):
    email: str
    phone: Optional[str] = None
    full_name: str
    password: str = Field(..., min_length=8)
    role: UserRole
    parent_id: Optional[int] = None


class LinkedChildOut(BaseModel):
    """A student linked to a parent account — shown in staff management."""
    id: int
    full_name: str
    unique_key: Optional[str] = None
    classroom_name: Optional[str] = None
    relation: Optional[str] = None


class UserOut(BaseModel):
    id: int
    email: str
    phone: Optional[str]
    full_name: str
    role: str
    is_active: bool
    # Still on a temporary password — shown as a badge in staff management.
    must_change_password: bool = False
    fcm_token: Optional[str] = None
    tenant_id: Optional[int] = None  # NULL for the platform owner
    created_at: datetime
    # Only populated for parent accounts: the children linked to them.
    children: List[LinkedChildOut] = []

    model_config = ConfigDict(from_attributes=True)


class UserList(BaseModel):
    items: List[UserOut]


class UserUpdate(BaseModel):
    """Admin-side edit of a staff account. All fields optional."""
    full_name: Optional[str] = None
    phone: Optional[str] = None
    role: Optional[UserRole] = None
    is_active: Optional[bool] = None


class AdminPasswordReset(BaseModel):
    """An admin sets a new password for a staff member who forgot theirs."""
    new_password: str = Field(..., min_length=8)


class ProfileUpdate(BaseModel):
    """Self-service profile edit (own account only)."""
    full_name: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None


# ---------------------------------------------------------------------------
# School (Tenant)
# ---------------------------------------------------------------------------
class SchoolCreate(BaseModel):
    name: str
    slug: str
    address: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None


class SchoolOut(BaseModel):
    id: int
    name: str
    slug: str
    address: Optional[str]
    phone: Optional[str]
    email: Optional[str]
    logo_url: Optional[str] = None
    active: bool
    subscription_expires_at: Optional[datetime] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class SchoolUpdate(BaseModel):
    """Profile fields a school owner may edit on their own tenant."""
    name: Optional[str] = Field(default=None, min_length=3)
    address: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None


class SchoolSettingsOut(SchoolOut):
    """Own-tenant view: profile plus computed subscription status."""
    status: str                    # active | suspended | expired | deleted
    days_left: Optional[int] = None
    user_count: int = 0
    student_count: int = 0


# ---------------------------------------------------------------------------
# Classroom / Subject
# ---------------------------------------------------------------------------
class ClassroomCreate(BaseModel):
    name: str
    level: str
    head_of_class_id: Optional[int] = None
    academic_year: str


class ClassroomOut(BaseModel):
    id: int
    name: str
    level: str
    head_of_class_id: Optional[int]
    academic_year: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class SubjectCreate(BaseModel):
    name: str
    code: Optional[str] = None


class SubjectOut(BaseModel):
    id: int
    name: str
    code: Optional[str]
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ClassSubjectAssign(BaseModel):
    classroom_id: int
    subject_id: int
    teacher_id: int


class ClassroomUpdate(BaseModel):
    """Owner/admin edit: rename a class, change its level, or (re)assign the head."""
    name: Optional[str] = None
    level: Optional[str] = None
    head_of_class_id: Optional[int] = None


class AssignmentOut(BaseModel):
    id: int
    classroom_id: int
    classroom_name: str
    subject_id: int
    subject_name: str
    teacher_id: int
    teacher_name: str


# ---------------------------------------------------------------------------
# Student
# ---------------------------------------------------------------------------
class StudentCreate(BaseModel):
    unique_key: str
    first_name: str
    last_name: str
    gender: Optional[str] = None
    date_of_birth: Optional[date] = None
    classroom_id: int
    parent_id: Optional[int] = None
    # Confirm creation even when a same-named student already exists
    # (siblings, repeated names). The API returns 409 without it.
    force: bool = False


class StudentOut(BaseModel):
    id: int
    unique_key: str
    first_name: str
    last_name: str
    gender: Optional[str]
    date_of_birth: Optional[date]
    classroom_id: int
    parent_id: Optional[int]
    active: bool
    photo_url: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class StudentUpdate(BaseModel):
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    gender: Optional[str] = None
    date_of_birth: Optional[date] = None
    classroom_id: Optional[int] = None
    active: Optional[bool] = None


class StudentList(BaseModel):
    items: List[StudentOut]


class StudentSuggestion(BaseModel):
    """Rich autosuggest row: name, admission key, class, year, and photo."""
    id: int
    unique_key: str
    full_name: str
    gender: Optional[str] = None
    photo_url: Optional[str] = None
    classroom_id: Optional[int] = None
    classroom_name: Optional[str] = None
    level: Optional[str] = None
    academic_year: Optional[str] = None
    enrollment_status: Optional[str] = None
    guardian_count: int = 0

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Academic year
# ---------------------------------------------------------------------------
class AcademicYearCreate(BaseModel):
    year: str = Field(..., examples=["2025-2026"])
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    is_active: bool = False


class AcademicYearUpdate(BaseModel):
    """Rename a year or adjust its dates. Activation uses /activate instead."""
    year: Optional[str] = None
    start_date: Optional[date] = None
    end_date: Optional[date] = None


class AcademicYearOut(BaseModel):
    id: int
    year: str
    start_date: Optional[date]
    end_date: Optional[date]
    is_active: bool
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Class enrollment / promotion
# ---------------------------------------------------------------------------
class EnrollmentCreate(BaseModel):
    student_id: int
    classroom_id: int
    academic_year: Optional[str] = None


class EnrollmentOut(BaseModel):
    id: int
    student_id: int
    classroom_id: int
    academic_year: str
    status: str
    enrolled_at: Optional[date]
    left_at: Optional[date]
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class RosterRow(BaseModel):
    """One line of a class roster, ready to render in a table."""
    enrollment_id: int
    student_id: int
    unique_key: str
    full_name: str
    gender: Optional[str] = None
    photo_url: Optional[str] = None
    status: str
    guardian_count: int = 0


class PromotionDecision(BaseModel):
    student_id: int
    action: str = Field(..., pattern="^(promote|repeat|transfer|withdraw|graduate)$")
    target_classroom_id: Optional[int] = None


class PromotionRequest(BaseModel):
    """Bulk end-of-year promotion for one class."""
    source_classroom_id: int
    from_academic_year: str
    to_academic_year: str
    decisions: List[PromotionDecision]


class PromotionResult(BaseModel):
    promoted: int
    repeated: int
    transferred: int
    withdrawn: int
    graduated: int
    skipped: List[str] = []


class RemoveFromClass(BaseModel):
    student_id: int
    reason: str = Field("transferred", pattern="^(transferred|withdrawn)$")


# ---------------------------------------------------------------------------
# Parent access codes / self-registration
# ---------------------------------------------------------------------------
class ParentCodeRequest(BaseModel):
    student_id: int
    max_uses: int = Field(2, ge=1, le=2, description="1 or 2 guardians")
    valid_days: int = Field(30, ge=1, le=365)


class ParentCodeOut(BaseModel):
    id: int
    student_id: int
    student_name: Optional[str] = None
    code: str
    max_uses: int
    used_count: int
    expires_at: datetime
    revoked: bool
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ParentCodeVerify(BaseModel):
    """Codes are globally unique, so no school ID is needed."""
    code: str


class ParentCodePreview(BaseModel):
    """Safe, minimal confirmation shown before a parent commits to signing up."""
    valid: bool
    student_name: Optional[str] = None
    classroom_name: Optional[str] = None
    academic_year: Optional[str] = None
    school_name: Optional[str] = None
    remaining_uses: int = 0
    message: Optional[str] = None


class ParentRegisterRequest(BaseModel):
    code: str
    full_name: str = Field(..., min_length=3)
    phone: str = Field(..., min_length=9)
    email: Optional[str] = None
    relation_type: str = Field("guardian", pattern="^(mother|father|guardian)$")
    password: str = Field(..., min_length=8)


class GuardianOut(BaseModel):
    id: int
    parent_id: int
    full_name: str
    email: Optional[str] = None
    phone: Optional[str] = None
    relation_type: str
    is_primary: bool

    model_config = ConfigDict(from_attributes=True)


class ChildSubjectAttendance(BaseModel):
    """Per-subject tally of a child's missed or late lessons."""
    subject_name: str
    absent: int = 0
    late: int = 0


class ChildAttendanceEntry(BaseModel):
    """One register line as a parent reads it: date, lesson, outcome."""
    date: DateOnly
    subject_name: str
    classroom_name: Optional[str] = None
    status: str
    recorded_at: Optional[datetime] = None


class ParentChildOut(BaseModel):
    """A child as seen from the parent portal."""
    student_id: int
    unique_key: str
    full_name: str
    photo_url: Optional[str] = None
    classroom_name: Optional[str] = None
    academic_year: Optional[str] = None
    attendance_rate: float = 0.0
    outstanding_balance: Decimal = Decimal("0")
    open_incidents: int = 0
    # Which subjects the child has been missing, and the latest register lines
    # so the parent sees exactly when and in which lesson it happened.
    absences_by_subject: List[ChildSubjectAttendance] = []
    recent_attendance: List[ChildAttendanceEntry] = []


# --- Full child record, shown when a parent opens one child -----------------
class ChildMarkEntry(BaseModel):
    """One recorded assessment on the child's report card."""
    subject_name: str
    type: str
    title: Optional[str] = None
    score: Decimal
    max_score: Decimal
    percentage: float
    term: str
    academic_year: str
    date: Optional[DateOnly] = None


class ChildSubjectReport(BaseModel):
    """Per-subject roll-up for a term — the report-card line."""
    subject_name: str
    term: str
    academic_year: str
    assessments: int
    total_score: Decimal
    total_max: Decimal
    percentage: float
    standing: str          # strong | average | weak


class ChildIncidentEntry(BaseModel):
    date: Optional[DateOnly] = None
    severity: Optional[str] = None
    description: str
    action_taken: Optional[str] = None
    classroom_name: Optional[str] = None
    subject_name: Optional[str] = None
    reported_by: Optional[str] = None


class ChildPaymentEntry(BaseModel):
    payment_date: Optional[date] = None
    amount: Decimal
    method: Optional[str] = None
    reference: Optional[str] = None
    note: Optional[str] = None
    fee_description: Optional[str] = None
    term: Optional[str] = None
    academic_year: Optional[str] = None
    balance_after: Decimal
    received_by: Optional[str] = None


class ChildFeeLine(BaseModel):
    """What the child was billed for a term, and how much of it is settled."""
    description: Optional[str] = None
    term: str
    academic_year: str
    billed: Decimal
    paid: Decimal
    balance: Decimal
    due_date: Optional[date] = None


class ChildDetailOut(BaseModel):
    """
    Everything a parent may see about one child: identity, the full attendance
    log with subjects, the report card, the fee ledger, and discipline.
    """
    student_id: int
    unique_key: str
    full_name: str
    photo_url: Optional[str] = None
    gender: Optional[str] = None
    date_of_birth: Optional[date] = None
    classroom_name: Optional[str] = None
    academic_year: Optional[str] = None

    # Attendance
    attendance_rate: float = 0.0
    days_present: int = 0
    days_absent: int = 0
    days_late: int = 0
    days_excused: int = 0
    absences_by_subject: List[ChildSubjectAttendance] = []
    attendance_log: List[ChildAttendanceEntry] = []

    # Report card
    marks: List[ChildMarkEntry] = []
    subject_reports: List[ChildSubjectReport] = []
    overall_percentage: Optional[float] = None

    # Finance
    total_billed: Decimal = Decimal("0")
    total_paid: Decimal = Decimal("0")
    outstanding_balance: Decimal = Decimal("0")
    fee_lines: List[ChildFeeLine] = []
    payments: List[ChildPaymentEntry] = []

    # Discipline
    incidents: List[ChildIncidentEntry] = []


# ---------------------------------------------------------------------------
# Audit log
# ---------------------------------------------------------------------------
class AuditLogOut(BaseModel):
    id: int
    actor_id: Optional[int]
    actor_email: Optional[str]
    actor_name: Optional[str]
    actor_role: Optional[str]
    action: str
    entity_type: Optional[str]
    entity_id: Optional[str]
    summary: Optional[str]
    ip_address: Optional[str]
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Attendance
# ---------------------------------------------------------------------------
class AttendanceCreate(BaseModel):
    student_id: int
    classroom_id: int
    subject_id: Optional[int] = None
    date: DateOnly
    status: AttendanceStatus
    note: Optional[str] = None


class AttendanceOut(BaseModel):
    id: int
    student_id: int
    classroom_id: int
    subject_id: Optional[int]
    date: DateOnly
    status: str
    note: Optional[str]
    recorded_at: datetime

    model_config = ConfigDict(from_attributes=True)


class AttendanceBulk(BaseModel):
    """Used by teachers to mark an entire class in one request."""
    classroom_id: int
    date: DateOnly
    subject_id: Optional[int] = None
    records: List[dict]  # {student_id, status, note?}


class AttendanceSummary(BaseModel):
    classroom_id: int
    classroom_name: str
    present: int
    absent: int
    late: int
    excused: int


# ---------------------------------------------------------------------------
# Marks / Assessments
# ---------------------------------------------------------------------------
class AssessmentCreate(BaseModel):
    student_id: int
    classroom_id: int
    subject_id: int
    type: AssessmentType
    title: Optional[str] = None
    score: Decimal
    max_score: Decimal
    weight: Decimal = Decimal("1.00")
    term: str
    academic_year: str
    date: Optional[DateOnly] = None


class AssessmentOut(BaseModel):
    id: int
    student_id: int
    subject_id: int
    type: str
    title: Optional[str]
    score: Decimal
    max_score: Decimal
    weight: Decimal
    term: str
    academic_year: str
    date: DateOnly
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class AssessmentFilter(BaseModel):
    classroom_id: Optional[int] = None
    subject_id: Optional[int] = None
    student_id: Optional[int] = None
    term: Optional[str] = None
    academic_year: Optional[str] = None
    type: Optional[AssessmentType] = None


class StudentSubjectAverage(BaseModel):
    student_id: int
    student_name: str
    subject: str
    average: float
    max_score: float
    percentage: float
    standing: str  # strong / average / weak


# ---------------------------------------------------------------------------
# Finance
# ---------------------------------------------------------------------------
class FeeStructureCreate(BaseModel):
    # Either a single class or several — one row is created per class so
    # balances and exports stay scoped to each classroom.
    classroom_id: Optional[int] = None
    classroom_ids: Optional[List[int]] = None
    term: str
    academic_year: str
    amount: Decimal
    description: Optional[str] = None
    due_date: Optional[date] = None


class FeeStructureOut(BaseModel):
    id: int
    classroom_id: int
    term: str
    academic_year: str
    amount: Decimal
    description: Optional[str]
    due_date: Optional[date]

    model_config = ConfigDict(from_attributes=True)


class PaymentCreate(BaseModel):
    student_id: int
    fee_structure_id: int
    amount: Decimal
    payment_date: Optional[date] = None
    method: Optional[str] = "cash"
    note: Optional[str] = None
    reference: Optional[str] = None


class PaymentUpdate(BaseModel):
    """Correct a payment after the fact. Only the supplied fields change."""
    amount: Optional[Decimal] = None
    payment_date: Optional[date] = None
    method: Optional[str] = None
    note: Optional[str] = None
    reference: Optional[str] = None


class PaymentOut(BaseModel):
    id: int
    student_id: int
    fee_structure_id: int
    amount: Decimal
    payment_date: date
    method: str
    balance_after: Decimal
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class StudentBalance(BaseModel):
    student_id: int
    student_name: str
    fee_amount: Decimal
    total_paid: Decimal
    balance: Decimal
    is_complete: bool


class PaymentRow(BaseModel):
    """A payment as the finance desk reads it — names, not ids."""
    id: int
    student_id: int
    student_name: str
    student_photo_url: Optional[str] = None
    admission_number: Optional[str] = None
    classroom_id: Optional[int] = None
    classroom_name: Optional[str] = None
    fee_structure_id: int
    fee_type: Optional[str] = None
    term: str
    academic_year: str
    amount: Decimal
    payment_date: date
    method: str
    balance_after: Decimal
    note: Optional[str] = None
    reference: Optional[str] = None
    received_by: Optional[str] = None
    # Lifetime position across every year, term, and fee type. Positive means
    # the student owes the school; negative means the school holds credit.
    student_outstanding: Optional[Decimal] = None


class CashbookEntry(BaseModel):
    """One payment line inside a fee-type bucket."""
    id: int
    payment_date: date
    amount: Decimal
    method: str
    note: Optional[str] = None
    reference: Optional[str] = None
    received_by: Optional[str] = None


class LedgerLine(BaseModel):
    """
    One line of the running account. A charge debits the student, a payment
    credits them, and `running_balance` is what is owed after that line.
    """
    entry_date: date
    kind: str  # charge | payment
    description: str
    academic_year: str
    term: str
    fee_type: Optional[str] = None
    debit: Decimal = Decimal("0")
    credit: Decimal = Decimal("0")
    running_balance: Decimal
    note: Optional[str] = None
    reference: Optional[str] = None
    received_by: Optional[str] = None
    payment_id: Optional[int] = None


class CashbookFeeType(BaseModel):
    fee_structure_id: int
    fee_type: str
    classroom_name: Optional[str] = None
    billed: Decimal
    paid: Decimal
    balance: Decimal
    is_complete: bool
    due_date: Optional[date] = None
    payments: List[CashbookEntry]


class CashbookTerm(BaseModel):
    term: str
    billed: Decimal
    paid: Decimal
    balance: Decimal
    fee_types: List[CashbookFeeType]


class CashbookYear(BaseModel):
    academic_year: str
    billed: Decimal
    paid: Decimal
    balance: Decimal
    terms: List[CashbookTerm]


class StudentCashbook(BaseModel):
    """Full payment history for one child, year → term → fee type."""
    student_id: int
    student_name: str
    photo_url: Optional[str] = None
    admission_number: Optional[str] = None
    classroom_name: Optional[str] = None
    total_billed: Decimal
    total_paid: Decimal
    total_balance: Decimal
    # 'owing' (student owes the school), 'credit' (school owes the student),
    # or 'settled'.
    position: str = "settled"
    years: List[CashbookYear]
    ledger: List[LedgerLine] = []


# ---------------------------------------------------------------------------
# Stock
# ---------------------------------------------------------------------------
class StockItemCreate(BaseModel):
    name: str
    unit: str
    current_quantity: Decimal = Decimal("0")
    reorder_level: Decimal = Decimal("0")
    ideal_level: Decimal = Decimal("0")


class StockItemUpdate(BaseModel):
    """Correct an item's identity or thresholds; quantity moves via transactions."""
    name: Optional[str] = None
    unit: Optional[str] = None
    reorder_level: Optional[Decimal] = None
    ideal_level: Optional[Decimal] = None


class StockMovementRow(BaseModel):
    """One stock in/out movement with names for the ledger view."""
    id: int
    stock_item_id: int
    item_name: str
    unit: str
    transaction_type: str
    quantity: Decimal
    unit_cost: Decimal
    date: DateOnly
    note: Optional[str] = None
    recorded_by: Optional[str] = None


class StockItemOut(BaseModel):
    id: int
    name: str
    unit: str
    current_quantity: Decimal
    reorder_level: Decimal
    ideal_level: Decimal
    status: str  # in_stock / low / out
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class StockTransactionCreate(BaseModel):
    stock_item_id: int
    transaction_type: str = Field(..., pattern="^(in|out)$")
    quantity: Decimal
    unit_cost: Optional[Decimal] = Decimal("0")
    date: Optional[DateOnly] = None
    note: Optional[str] = None


class StockTransactionOut(BaseModel):
    id: int
    stock_item_id: int
    transaction_type: str
    quantity: Decimal
    unit_cost: Decimal
    date: DateOnly
    note: Optional[str]
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class StockForecast(BaseModel):
    stock_item_id: int
    name: str
    average_daily_usage: float
    days_remaining: Optional[float]
    alert: str


# ---------------------------------------------------------------------------
# Library
# ---------------------------------------------------------------------------
class BookCreate(BaseModel):
    title: str
    author: Optional[str] = None
    isbn: Optional[str] = None
    copies_total: int = 1


class BookOut(BaseModel):
    id: int
    title: str
    author: Optional[str]
    isbn: Optional[str]
    copies_total: int
    copies_available: int
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class BookLoanCreate(BaseModel):
    book_id: int
    student_id: int
    due_at: date
    note: Optional[str] = None


class BookLoanOut(BaseModel):
    id: int
    book_id: int
    student_id: int
    borrowed_at: datetime
    due_at: date
    returned_at: Optional[datetime]
    status: str
    # Denormalised for display so the desk never has to translate raw ids.
    student_name: Optional[str] = None
    student_photo_url: Optional[str] = None
    book_title: Optional[str] = None
    book_author: Optional[str] = None
    admission_number: Optional[str] = None
    # Where the child was when the book went out — stays true after promotion.
    classroom_name: Optional[str] = None
    academic_year: Optional[str] = None
    lent_by: Optional[str] = None
    received_by: Optional[str] = None
    note: Optional[str] = None
    # How many days late; negative means returned/still within the due date.
    days_overdue: int = 0

    model_config = ConfigDict(from_attributes=True)


class BorrowerSummary(BaseModel):
    """One student's lending record, for the 'who is holding what' view."""
    student_id: int
    student_name: str
    photo_url: Optional[str] = None
    admission_number: Optional[str] = None
    classroom_name: Optional[str] = None
    academic_year: Optional[str] = None
    books_out: int = 0
    overdue: int = 0
    total_borrowed: int = 0
    returned: int = 0
    last_borrowed_at: Optional[datetime] = None


# ---------------------------------------------------------------------------
# Discipline
# ---------------------------------------------------------------------------
class DisciplineCreate(BaseModel):
    student_id: int
    severity: str = Field(..., pattern="^(low|medium|high)$")
    description: str
    action_taken: Optional[str] = None
    parent_notified: bool = False
    # Where the incident happened — the lesson context a teacher was in.
    classroom_id: Optional[int] = None
    subject_id: Optional[int] = None


class DisciplineOut(BaseModel):
    id: int
    student_id: int
    severity: str
    description: str
    action_taken: Optional[str]
    parent_notified: bool
    date: DateOnly
    classroom_id: Optional[int]
    subject_id: Optional[int]
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Notifications
# ---------------------------------------------------------------------------
class NotificationCreate(BaseModel):
    user_id: int
    title: str
    body: str
    channel: str = "in_app"
    data: Optional[str] = None


class NotificationOut(BaseModel):
    id: int
    user_id: int
    title: str
    body: str
    channel: str
    read_at: Optional[datetime]
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Dashboard / Reports
# ---------------------------------------------------------------------------
class DashboardStats(BaseModel):
    """
    Headline numbers for the signed-in user's own remit.

    Fields outside their remit are omitted entirely rather than zeroed, so a
    head of class is never shown the school's fee collection or stock levels.
    `scope` names the classes the figures cover.
    """
    total_students: int
    total_teachers: Optional[int] = None
    attendance_rate: Optional[float] = None
    fee_collection_rate: Optional[float] = None
    low_stock_items: Optional[int] = None
    overdue_books: Optional[int] = None
    discipline_incidents: Optional[int] = None
    scope: str = "school"
    scope_label: Optional[str] = None


class DateRangeFilter(BaseModel):
    start_date: Optional[date] = None
    end_date: Optional[date] = None
