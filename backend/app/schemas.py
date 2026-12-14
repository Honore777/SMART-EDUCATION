"""
Pydantic schemas used for request validation and API responses.
"""
from datetime import date, datetime
from decimal import Decimal
from pydantic import BaseModel, ConfigDict, Field
from typing import Dict, List, Optional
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
    """
    Record or extend a school's subscription. Either `days` (added onto the
    current expiry, or from today when expired) or an explicit `until` date.
    """
    days: Optional[int] = Field(default=None, ge=1, le=3660)
    start: Optional[DateOnly] = None
    until: Optional[DateOnly] = None
    note: Optional[str] = None


class SchoolRegisterResponse(BaseModel):
    """Returned after self-registration: the school awaits platform approval."""
    message: str
    school_name: str
    support_email: str
    support_phone: str


class PlatformSchoolOut(BaseModel):
    """School row as seen in the platform console."""
    id: int
    name: str
    slug: str
    address: Optional[str]
    phone: Optional[str]
    email: Optional[str]
    active: bool
    subscription_starts_at: Optional[datetime] = None
    subscription_expires_at: Optional[datetime]
    deleted_at: Optional[datetime]
    created_at: datetime
    user_count: int = 0
    student_count: int = 0
    status: str  # active | pending | scheduled | suspended | expired | deleted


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
    phone_alt: Optional[str] = None
    email: Optional[str]
    district: Optional[str] = None
    motto: Optional[str] = None
    headteacher_name: Optional[str] = None
    logo_url: Optional[str] = None
    active: bool
    subscription_starts_at: Optional[datetime] = None
    subscription_expires_at: Optional[datetime] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class SchoolUpdate(BaseModel):
    """Profile fields a school owner may edit on their own tenant."""
    name: Optional[str] = Field(default=None, min_length=3)
    address: Optional[str] = None
    phone: Optional[str] = None
    phone_alt: Optional[str] = None
    email: Optional[str] = None
    district: Optional[str] = None
    motto: Optional[str] = None
    headteacher_name: Optional[str] = None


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
    # Weekly lesson load for the timetable generator; each school sets its own.
    periods_per_week: int = 4


class ClassSubjectUpdate(BaseModel):
    """Edit an existing assignment. Any subset of fields may be changed."""
    classroom_id: Optional[int] = None
    subject_id: Optional[int] = None
    teacher_id: Optional[int] = None
    periods_per_week: Optional[int] = None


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
    periods_per_week: int = 4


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
    opening_balance: Optional[Decimal] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class StudentUpdate(BaseModel):
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    gender: Optional[str] = None
    date_of_birth: Optional[date] = None
    classroom_id: Optional[int] = None
    active: Optional[bool] = None


# ---------------------------------------------------------------------------
# Student bulk import (Excel / CSV onboarding)
# ---------------------------------------------------------------------------
class ImportRow(BaseModel):
    """One parsed spreadsheet row. All fields optional — the parser is
    forgiving; validation happens in preview and again in commit."""
    row_index: int
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    gender: Optional[str] = None
    date_of_birth: Optional[date] = None
    unique_key: Optional[str] = None


class ImportRowPreview(ImportRow):
    # new | existing | duplicate | invalid
    status: str
    message: Optional[str] = None
    matched_student_id: Optional[int] = None
    matched_student: Optional[str] = None
    suggested_key: Optional[str] = None


class ImportPreviewResult(BaseModel):
    classroom_id: int
    rows: List[ImportRowPreview]
    new: int
    existing: int
    duplicates: int
    invalid: int
    # Column-mapping support: always populated so the UI can show/adjust the
    # detected mapping; needs_mapping=True means auto-detection failed and the
    # user must choose columns before previewing again.
    headers: Optional[List[str]] = None
    sample_rows: Optional[List[List[str]]] = None
    auto_map: Optional[dict] = None
    needs_mapping: bool = False


class ImportCommitRow(ImportRow):
    # create | link | skip
    action: str = "create"
    link_student_id: Optional[int] = None


class ImportCommitRequest(BaseModel):
    classroom_id: int
    rows: List[ImportCommitRow]


class ImportFailure(BaseModel):
    row_index: int
    name: str
    reason: str


class ImportCommitResult(BaseModel):
    created: int
    linked: int
    skipped: int
    failed: List[ImportFailure]


class StudentList(BaseModel):
    items: List[StudentOut]


# ---------------------------------------------------------------------------
# Staff (teacher) bulk import
# ---------------------------------------------------------------------------
class TeacherImportRow(BaseModel):
    row_index: int
    full_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None


class TeacherImportRowPreview(TeacherImportRow):
    # new | existing | invalid
    status: str
    message: Optional[str] = None
    matched_user_id: Optional[int] = None
    matched_user: Optional[str] = None
    signin_hint: Optional[str] = None  # the email/sign-in id that will be used


class TeacherImportPreviewResult(BaseModel):
    rows: List[TeacherImportRowPreview]
    new: int
    existing: int
    invalid: int
    headers: Optional[List[str]] = None
    sample_rows: Optional[List[List[str]]] = None
    auto_map: Optional[dict] = None
    needs_mapping: bool = False


class TeacherImportCommitRow(TeacherImportRow):
    action: str = "create"  # create | skip


class TeacherImportCommitRequest(BaseModel):
    rows: List[TeacherImportCommitRow]


class CredentialRow(BaseModel):
    name: str
    signin: str
    password: str


class TeacherImportCommitResult(BaseModel):
    created: int
    skipped: int
    failed: List[ImportFailure]
    credentials: List[CredentialRow]


# ---------------------------------------------------------------------------
# Opening-balance import (finance onboarding — keyed by admission number)
# ---------------------------------------------------------------------------
class BalanceImportRow(BaseModel):
    row_index: int
    admission_no: Optional[str] = None
    amount: Optional[Decimal] = None
    note: Optional[str] = None


class BalanceImportRowPreview(BalanceImportRow):
    # new | invalid
    status: str
    message: Optional[str] = None
    matched_student_id: Optional[int] = None
    matched_student: Optional[str] = None


class BalanceImportPreviewResult(BaseModel):
    rows: List[BalanceImportRowPreview]
    ready: int
    invalid: int
    headers: Optional[List[str]] = None
    sample_rows: Optional[List[List[str]]] = None
    auto_map: Optional[dict] = None
    needs_mapping: bool = False


class BalanceImportCommitRow(BalanceImportRow):
    action: str = "write"  # write | skip


class BalanceImportCommitRequest(BaseModel):
    rows: List[BalanceImportCommitRow]


class BalanceImportCommitResult(BaseModel):
    written: int
    skipped: int
    failed: List[ImportFailure]


# ---------------------------------------------------------------------------
# Bulk photo import — zip of images named <admission_no>.<ext>
# ---------------------------------------------------------------------------
class PhotoMatchRow(BaseModel):
    filename: str
    admission_no: str
    # matched | unmatched | duplicate
    status: str
    student_id: Optional[int] = None
    student_name: Optional[str] = None
    message: Optional[str] = None


class PhotoPreviewResult(BaseModel):
    matched: List[PhotoMatchRow]
    unmatched: List[PhotoMatchRow]
    matched_count: int
    unmatched_count: int


class PhotoCommitResult(BaseModel):
    uploaded: int
    failed: List[ImportFailure]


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


class AttendanceLogRow(BaseModel):
    """One register line with everything needed to display it."""
    id: int
    student_id: int
    student_name: str
    student_key: str
    photo_url: Optional[str] = None
    subject_id: Optional[int]
    subject_name: Optional[str]
    date: DateOnly
    status: str
    note: Optional[str]
    recorded_by_name: Optional[str]
    recorded_at: datetime


class AttendanceLog(BaseModel):
    rows: List[AttendanceLogRow]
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
    student_key: Optional[str] = None
    photo_url: Optional[str] = None
    subject: str
    average: float
    max_score: float
    percentage: float
    standing: str  # strong / average / weak


class AssessmentUpdate(BaseModel):
    """Correct a recorded mark. Identity fields (student/subject/class) are fixed."""
    title: Optional[str] = None
    type: Optional[AssessmentType] = None
    score: Optional[Decimal] = None
    max_score: Optional[Decimal] = None
    weight: Optional[Decimal] = None
    date: Optional[DateOnly] = None


class AssessmentRow(AssessmentOut):
    """A mark with the display context the sheet needs."""
    student_name: str
    student_key: str
    photo_url: Optional[str] = None
    subject_name: str
    recorded_by_name: Optional[str] = None


class ClassReportSubjectCell(BaseModel):
    percentage: Optional[float]
    quiz: Optional[float] = None
    test: Optional[float] = None
    exam: Optional[float] = None
    assessments: int = 0


class ClassReportRow(BaseModel):
    student_id: int
    student_name: str
    student_key: str
    photo_url: Optional[str] = None
    subjects: Dict[int, ClassReportSubjectCell]
    average: Optional[float]
    rank: Optional[int]
    standing: str
    subjects_counted: int


class ClassReportOut(BaseModel):
    classroom_id: int
    classroom_name: str
    term: str
    academic_year: str
    weights: Dict[str, float]
    subjects: List[SubjectOut]
    rows: List[ClassReportRow]
    students_total: int
    students_ranked: int
    class_average: Optional[float]


# ---------------------------------------------------------------------------
# Assessment events and the report-card workflow
# ---------------------------------------------------------------------------
class AssessmentEventOut(BaseModel):
    """One named sitting a teacher can tick for a report batch."""
    id: int
    classroom_id: int
    subject_id: int
    subject_name: str
    type: str
    title: Optional[str]
    term: str
    academic_year: str
    date: Optional[DateOnly]
    marked_count: int
    average_pct: Optional[float]
    created_by_name: Optional[str] = None


class AssessmentEventUpdate(BaseModel):
    """Rename an event or fix its category — applies to every mark inside."""
    title: Optional[str] = None
    type: Optional[AssessmentType] = None
    date: Optional[DateOnly] = None


class ReportBatchCreate(BaseModel):
    classroom_id: int
    term: str
    academic_year: str
    title: str


class ReportBatchUpdate(BaseModel):
    title: Optional[str] = None
    status: Optional[str] = None  # open | frozen | published
    quiz_weight: Optional[float] = None
    test_weight: Optional[float] = None
    exam_weight: Optional[float] = None


class SubjectSubmissionOut(BaseModel):
    """How far one subject's teacher is in a batch: pending → submitted."""
    subject_id: int
    subject_name: str
    teacher_id: Optional[int] = None
    teacher_name: Optional[str] = None
    status: str  # pending | draft | submitted | returned
    event_count: int = 0
    submitted_at: Optional[datetime] = None


class ReportBatchOut(BaseModel):
    id: int
    classroom_id: int
    classroom_name: str
    term: str
    academic_year: str
    title: str
    status: str
    quiz_weight: float
    test_weight: float
    exam_weight: float
    created_by_name: Optional[str] = None
    created_at: datetime
    frozen_by_name: Optional[str] = None
    frozen_at: Optional[datetime] = None
    published_at: Optional[datetime] = None
    subjects_expected: int = 0
    subjects_submitted: int = 0


class ReportBatchDetail(ReportBatchOut):
    submissions: List[SubjectSubmissionOut] = []


class SelectionUpsert(BaseModel):
    event_ids: List[int] = []
    submit: bool = False
    note: Optional[str] = None


class SelectionOut(BaseModel):
    id: int
    batch_id: int
    subject_id: int
    subject_name: str
    teacher_id: int
    teacher_name: str
    status: str
    event_ids: List[int]
    note: Optional[str] = None
    submitted_at: Optional[datetime] = None


class ReportCardSubject(BaseModel):
    subject_id: int
    subject_name: str
    quiz: Optional[float] = None
    test: Optional[float] = None
    exam: Optional[float] = None
    percentage: Optional[float] = None
    missing_events: List[str] = []
    # This subject's percentage in each earlier published batch, aligned with
    # the `periods` list on the payload (None = no result that period).
    period_results: List[Optional[float]] = []


class ReportCardStudent(BaseModel):
    student_id: int
    student_name: str
    student_key: str
    photo_url: Optional[str] = None
    rank: Optional[int]
    average: Optional[float]
    standing: str
    subjects: List[ReportCardSubject]
    # The student's overall average in each earlier published batch, aligned
    # with `periods`. `combined_average` is the mean of all period averages
    # including the current report — the annual figure the card prints.
    period_averages: List[Optional[float]] = []
    combined_average: Optional[float] = None
    combined_rank: Optional[int] = None


class ReportPeriodRef(BaseModel):
    """An earlier published batch that shows up as a column on the card."""
    batch_id: int
    title: str
    term: str
    published_at: Optional[datetime] = None


class ReportCardsOut(BaseModel):
    batch_id: int
    classroom_id: int
    classroom_name: str
    title: str
    term: str
    academic_year: str
    weights: Dict[str, float]
    class_average: Optional[float]
    students_total: int
    cards: List[ReportCardStudent]
    periods: List[ReportPeriodRef] = []
    school_name: Optional[str] = None
    school_logo_url: Optional[str] = None
    school_address: Optional[str] = None
    school_phone: Optional[str] = None
    school_phone_alt: Optional[str] = None
    school_email: Optional[str] = None
    school_district: Optional[str] = None
    school_motto: Optional[str] = None
    school_headteacher: Optional[str] = None


class ReportCardOut(BaseModel):
    """One child's card with the context a printed page needs."""
    card: ReportCardStudent
    batch_id: int
    title: str
    term: str
    academic_year: str
    classroom_name: str
    weights: Dict[str, float]
    class_average: Optional[float]
    students_total: int
    periods: List[ReportPeriodRef] = []
    school_name: Optional[str] = None
    school_logo_url: Optional[str] = None
    school_address: Optional[str] = None
    school_phone: Optional[str] = None
    school_phone_alt: Optional[str] = None
    school_email: Optional[str] = None
    school_district: Optional[str] = None
    school_motto: Optional[str] = None
    school_headteacher: Optional[str] = None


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
    academic_year: Optional[str] = None
    term: Optional[str] = None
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


# ---------------------------------------------------------------------------
# Timetables
# ---------------------------------------------------------------------------
class TimetableCreate(BaseModel):
    classroom_id: int
    name: str
    term: str
    academic_year: str
    days_per_week: int = 5
    # Time-mode: the school enters the day's real clock — rows are derived.
    start_time: str = "08:00"
    end_time: str = "13:00"
    period_minutes: int = 45
    break1_at: str = "10:15"
    break1_minutes: int = 15
    break2_at: str = "12:30"
    break2_minutes: int = 45
    # Legacy explicit layout (used only if end_time is empty)
    slots_per_day: int = 8
    break_slots: List[int] = Field(default_factory=lambda: [3, 6])
    break_minutes: int = 15


class TimetableUpdate(BaseModel):
    name: Optional[str] = None
    days_per_week: Optional[int] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    period_minutes: Optional[int] = None
    break1_at: Optional[str] = None
    break1_minutes: Optional[int] = None
    break2_at: Optional[str] = None
    break2_minutes: Optional[int] = None
    # Legacy explicit layout
    slots_per_day: Optional[int] = None
    break_slots: Optional[List[int]] = None
    break_minutes: Optional[int] = None
    status: Optional[str] = None


class SlotTime(BaseModel):
    index: int
    start: str
    end: str
    is_break: bool
    label: str = "lesson"   # lesson | break | lunch


class TimetableOut(BaseModel):
    id: int
    classroom_id: int
    classroom_name: Optional[str] = None
    name: str
    term: str
    academic_year: str
    days_per_week: int
    slots_per_day: int
    start_time: str
    end_time: Optional[str] = None
    period_minutes: int
    break_minutes: int
    break1_at: Optional[str] = None
    break1_minutes: Optional[int] = None
    break2_at: Optional[str] = None
    break2_minutes: Optional[int] = None
    break_slots: List[int] = []
    status: str
    created_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class TimetableSlotOut(BaseModel):
    id: int
    day: int
    slot_index: int
    subject_id: int
    subject_name: Optional[str] = None
    teacher_id: int
    teacher_name: Optional[str] = None


class UnplacedLesson(BaseModel):
    """Weekly-load lessons that could not be auto-placed — shown in a tray."""
    assignment_id: int
    subject_id: int
    subject_name: Optional[str] = None
    teacher_id: int
    teacher_name: Optional[str] = None
    count: int


class TimetableDetail(TimetableOut):
    slots: List[TimetableSlotOut] = []
    slot_times: List[SlotTime] = []
    unplaced: List[UnplacedLesson] = []
    loads: List[UnplacedLesson] = []   # full weekly load per subject/teacher


class TimetablePlace(BaseModel):
    day: int
    slot_index: int
    subject_id: int
    teacher_id: int


class TimetableMove(BaseModel):
    day: int
    slot_index: int


class TeacherSlotOut(BaseModel):
    """One lesson for the /timetables/mine teacher view."""
    day: int
    slot_index: int
    start: str
    end: str
    subject_name: Optional[str] = None
    classroom_name: Optional[str] = None
    timetable_name: Optional[str] = None


class GenerateAllResult(BaseModel):
    created: int
    skipped: int
    placed: int
    unplaced: int
    lines: List[str] = []   # per-class summary e.g. "P1A: 24 placed"


class PublishAllResult(BaseModel):
    published: int
    teachers_notified: int
    classes: List[str] = []


# ---------------------------------------------------------------------------
# Accounting
# ---------------------------------------------------------------------------
class AccountCreate(BaseModel):
    code: str
    name: str
    type: str   # asset | liability | equity | income | expense
    parent_id: Optional[int] = None


class AccountUpdate(BaseModel):
    code: Optional[str] = None
    name: Optional[str] = None
    type: Optional[str] = None
    parent_id: Optional[int] = None
    active: Optional[bool] = None


class AccountOut(BaseModel):
    id: int
    code: str
    name: str
    type: str
    parent_id: Optional[int] = None
    system_key: Optional[str] = None
    active: bool
    balance: Optional[Decimal] = None

    model_config = ConfigDict(from_attributes=True)


class FiscalPeriodCreate(BaseModel):
    name: str
    start_date: DateOnly
    end_date: DateOnly


class FiscalPeriodOut(BaseModel):
    id: int
    name: str
    start_date: DateOnly
    end_date: DateOnly
    status: str
    closed_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class JournalLineIn(BaseModel):
    account_id: int
    debit: Decimal = Decimal("0")
    credit: Decimal = Decimal("0")
    description: Optional[str] = None


class JournalLineOut(BaseModel):
    id: int
    account_id: int
    account_code: Optional[str] = None
    account_name: Optional[str] = None
    description: Optional[str] = None
    debit: Decimal
    credit: Decimal


class JournalEntryCreate(BaseModel):
    entry_date: Optional[DateOnly] = None
    memo: Optional[str] = None
    lines: List[JournalLineIn]
    post: bool = True   # false saves a draft for review


class JournalEntryOut(BaseModel):
    id: int
    entry_number: str
    entry_date: DateOnly
    memo: Optional[str] = None
    status: str
    source_type: Optional[str] = None
    source_id: Optional[int] = None
    reversal_of_id: Optional[int] = None
    posted_at: Optional[datetime] = None
    created_at: Optional[datetime] = None
    total_debit: Decimal = Decimal("0")
    total_credit: Decimal = Decimal("0")
    lines: List[JournalLineOut] = []


class ExpenseCreate(BaseModel):
    expense_account_id: int
    paid_from_account_id: Optional[int] = None   # omit = bought on credit
    supplier: Optional[str] = None
    description: str
    amount: Decimal
    expense_date: Optional[DateOnly] = None
    reference: Optional[str] = None


class ExpenseSettle(BaseModel):
    paid_from_account_id: int
    settlement_date: Optional[DateOnly] = None


class ExpenseOut(BaseModel):
    id: int
    expense_account_id: int
    expense_account_name: Optional[str] = None
    paid_from_account_id: Optional[int] = None
    paid_from_account_name: Optional[str] = None
    supplier: Optional[str] = None
    description: str
    amount: Decimal
    expense_date: DateOnly
    reference: Optional[str] = None
    status: str
    recorded_by: Optional[str] = None
    created_at: Optional[datetime] = None


class FixedAssetCreate(BaseModel):
    name: str
    asset_code: Optional[str] = None             # auto "AST-0001" when blank
    asset_account_id: Optional[int] = None       # defaults to 1500 Fixed Assets
    purchase_date: DateOnly
    purchase_cost: Decimal
    salvage_value: Decimal = Decimal("0")
    useful_life_months: int
    depreciation_method: str = "straight_line"
    depreciation_rate: Optional[Decimal] = None  # annual % — reducing balance only
    funding_account_id: Optional[int] = None     # omit = bought on credit
    location: Optional[str] = None
    supplier: Optional[str] = None
    serial_number: Optional[str] = None
    note: Optional[str] = None


class FixedAssetOut(BaseModel):
    id: int
    name: str
    asset_code: str
    asset_account_id: int
    asset_account_name: Optional[str] = None
    purchase_date: DateOnly
    purchase_cost: Decimal
    salvage_value: Decimal
    useful_life_months: int
    depreciation_method: str
    depreciation_rate: Optional[Decimal] = None
    funding_account_id: Optional[int] = None
    location: Optional[str] = None
    supplier: Optional[str] = None
    serial_number: Optional[str] = None
    note: Optional[str] = None
    accumulated_depreciation: Decimal
    book_value: Decimal = Decimal("0")
    monthly_depreciation: Decimal = Decimal("0")
    last_depreciation_date: Optional[DateOnly] = None
    status: str
    disposal_date: Optional[DateOnly] = None
    disposal_amount: Optional[Decimal] = None
    created_at: Optional[datetime] = None


class DepreciationRun(BaseModel):
    through_date: DateOnly          # post depreciation up to and incl. this month


class DisposeAsset(BaseModel):
    disposal_date: DateOnly
    proceeds: Decimal = Decimal("0")
    proceeds_account_id: Optional[int] = None    # where proceeds were received


class OpeningBalanceLine(BaseModel):
    account_id: int
    amount: Decimal    # positive = debit balance, negative = credit balance


class OpeningBalanceCreate(BaseModel):
    as_of_date: DateOnly
    lines: List[OpeningBalanceLine]


class TrialBalanceRow(BaseModel):
    account_id: int
    code: str
    name: str
    type: str
    debit: Decimal
    credit: Decimal


class TrialBalance(BaseModel):
    rows: List[TrialBalanceRow]
    total_debit: Decimal
    total_credit: Decimal


class PLAccount(BaseModel):
    account_id: int
    code: str
    name: str
    amount: Decimal


class ProfitLoss(BaseModel):
    income: List[PLAccount]
    expenses: List[PLAccount]
    total_income: Decimal
    total_expenses: Decimal
    net_surplus: Decimal


class BSAccount(BaseModel):
    account_id: int
    code: str
    name: str
    balance: Decimal


class BalanceSheet(BaseModel):
    assets: List[BSAccount]
    liabilities: List[BSAccount]
    equity: List[BSAccount]
    total_assets: Decimal
    total_liabilities: Decimal
    total_equity: Decimal
    net_surplus: Decimal
    equity_plus_surplus: Decimal


class AccountBalance(BaseModel):
    account_id: int
    code: str
    name: str
    type: str
    system_key: Optional[str] = None
    balance: Decimal


class GeneralLedgerLine(BaseModel):
    entry_id: int
    entry_number: str
    entry_date: DateOnly
    memo: Optional[str] = None
    description: Optional[str] = None
    debit: Decimal
    credit: Decimal
    running_balance: Decimal
