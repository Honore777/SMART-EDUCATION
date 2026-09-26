"""Baseline schema for SmartEducation.

Creates every table the application needs. Safe to run against a database that
already contains some of these tables: each object is created with a checkfirst
guard so an existing Supabase project is brought up to date rather than failing.

Revision ID: 0001_baseline
Revises:
Create Date: 2026-09-10
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision = "0001_baseline"
down_revision = None
branch_labels = None
depends_on = None


USER_ROLES = (
    "superadmin", "admin", "head_of_class", "teacher", "finance",
    "discipline", "discipline_manager", "store", "librarian", "parent",
)
ATTENDANCE_STATUSES = ("present", "absent", "late", "excused")
ASSESSMENT_TYPES = ("quiz", "test", "exam")
ENROLLMENT_STATUSES = (
    "active", "promoted", "repeated", "transferred", "withdrawn", "graduated",
)
GUARDIAN_RELATIONSHIPS = ("mother", "father", "guardian")


def _existing_tables(bind) -> set[str]:
    return set(sa.inspect(bind).get_table_names())


def upgrade() -> None:
    bind = op.get_bind()
    existing = _existing_tables(bind)

    user_role = postgresql.ENUM(*USER_ROLES, name="userrole", create_type=False)
    attendance_status = postgresql.ENUM(*ATTENDANCE_STATUSES, name="attendancestatus", create_type=False)
    assessment_type = postgresql.ENUM(*ASSESSMENT_TYPES, name="assessmenttype", create_type=False)
    enrollment_status = postgresql.ENUM(*ENROLLMENT_STATUSES, name="enrollmentstatus", create_type=False)
    guardian_relationship = postgresql.ENUM(*GUARDIAN_RELATIONSHIPS, name="guardianrelationship", create_type=False)

    for enum_type in (
        user_role, attendance_status, assessment_type,
        enrollment_status, guardian_relationship,
    ):
        enum_type.create(bind, checkfirst=True)

    # -- Tenant -------------------------------------------------------------
    if "schools" not in existing:
        op.create_table(
            "schools",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("name", sa.String, nullable=False),
            sa.Column("slug", sa.String, nullable=False, unique=True),
            sa.Column("address", sa.String),
            sa.Column("phone", sa.String),
            sa.Column("email", sa.String),
            sa.Column("active", sa.Boolean, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
            sa.Column("tenant_id", sa.Integer, nullable=False),
        )

    # -- Users --------------------------------------------------------------
    if "users" not in existing:
        op.create_table(
            "users",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("email", sa.String, nullable=False),
            sa.Column("phone", sa.String),
            sa.Column("full_name", sa.String, nullable=False),
            sa.Column("hashed_password", sa.String, nullable=False),
            sa.Column("role", user_role, nullable=False, server_default="teacher"),
            sa.Column("is_active", sa.Boolean, server_default=sa.true()),
            sa.Column("fcm_token", sa.String),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
            sa.Column("parent_id_self", sa.Integer, sa.ForeignKey("users.id")),
        )

    # -- Academic structure -------------------------------------------------
    if "academic_years" not in existing:
        op.create_table(
            "academic_years",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("year", sa.String, nullable=False),
            sa.Column("start_date", sa.Date),
            sa.Column("end_date", sa.Date),
            sa.Column("is_active", sa.Boolean, server_default=sa.false(), index=True),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
        )

    if "classrooms" not in existing:
        op.create_table(
            "classrooms",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("name", sa.String, nullable=False),
            sa.Column("level", sa.String, nullable=False),
            sa.Column("head_of_class_id", sa.Integer, sa.ForeignKey("users.id")),
            sa.Column("academic_year", sa.String, nullable=False),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
        )

    if "subjects" not in existing:
        op.create_table(
            "subjects",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("name", sa.String, nullable=False),
            sa.Column("code", sa.String),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
        )

    if "class_subjects" not in existing:
        op.create_table(
            "class_subjects",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("classroom_id", sa.Integer, sa.ForeignKey("classrooms.id"), nullable=False),
            sa.Column("subject_id", sa.Integer, sa.ForeignKey("subjects.id"), nullable=False),
            sa.Column("teacher_id", sa.Integer, sa.ForeignKey("users.id"), nullable=False),
        )

    # -- Students -----------------------------------------------------------
    if "students" not in existing:
        op.create_table(
            "students",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("unique_key", sa.String, nullable=False, unique=True, index=True),
            sa.Column("first_name", sa.String, nullable=False),
            sa.Column("last_name", sa.String, nullable=False),
            sa.Column("gender", sa.String),
            sa.Column("date_of_birth", sa.Date),
            sa.Column("classroom_id", sa.Integer, sa.ForeignKey("classrooms.id"), nullable=False),
            sa.Column("parent_id", sa.Integer, sa.ForeignKey("users.id")),
            sa.Column("enrollment_date", sa.Date),
            sa.Column("active", sa.Boolean, server_default=sa.true()),
            sa.Column("photo_url", sa.String),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
        )
    else:
        columns = {c["name"] for c in sa.inspect(bind).get_columns("students")}
        if "photo_url" not in columns:
            op.add_column("students", sa.Column("photo_url", sa.String, nullable=True))

    if "class_enrollments" not in existing:
        op.create_table(
            "class_enrollments",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("student_id", sa.Integer, sa.ForeignKey("students.id"), nullable=False, index=True),
            sa.Column("classroom_id", sa.Integer, sa.ForeignKey("classrooms.id"), nullable=False, index=True),
            sa.Column("academic_year", sa.String, nullable=False, index=True),
            sa.Column("status", enrollment_status, nullable=False, server_default="active"),
            sa.Column("enrolled_at", sa.Date),
            sa.Column("left_at", sa.Date),
            sa.Column("created_by_id", sa.Integer, sa.ForeignKey("users.id")),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
        )

    if "parent_students" not in existing:
        op.create_table(
            "parent_students",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("student_id", sa.Integer, sa.ForeignKey("students.id"), nullable=False, index=True),
            sa.Column("parent_id", sa.Integer, sa.ForeignKey("users.id"), nullable=False, index=True),
            sa.Column("relation_type", guardian_relationship, server_default="guardian"),
            sa.Column("is_primary", sa.Boolean, server_default=sa.false()),
            sa.Column("active", sa.Boolean, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
        )

    if "parent_access_codes" not in existing:
        op.create_table(
            "parent_access_codes",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("student_id", sa.Integer, sa.ForeignKey("students.id"), nullable=False, index=True),
            sa.Column("code", sa.String, nullable=False, unique=True, index=True),
            sa.Column("max_uses", sa.Integer, nullable=False, server_default="1"),
            sa.Column("used_count", sa.Integer, nullable=False, server_default="0"),
            sa.Column("expires_at", sa.DateTime, nullable=False),
            sa.Column("revoked", sa.Boolean, server_default=sa.false()),
            sa.Column("issued_by_id", sa.Integer, sa.ForeignKey("users.id"), nullable=False),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
        )

    # -- Attendance ---------------------------------------------------------
    if "attendance" not in existing:
        op.create_table(
            "attendance",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("student_id", sa.Integer, sa.ForeignKey("students.id"), nullable=False),
            sa.Column("classroom_id", sa.Integer, sa.ForeignKey("classrooms.id"), nullable=False),
            sa.Column("subject_id", sa.Integer, sa.ForeignKey("subjects.id")),
            sa.Column("date", sa.Date, nullable=False),
            sa.Column("status", attendance_status, nullable=False, server_default="present"),
            sa.Column("recorded_by_id", sa.Integer, sa.ForeignKey("users.id"), nullable=False),
            sa.Column("recorded_at", sa.DateTime, server_default=sa.func.now()),
            sa.Column("note", sa.String),
        )

    # -- Assessments --------------------------------------------------------
    if "assessments" not in existing:
        op.create_table(
            "assessments",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("student_id", sa.Integer, sa.ForeignKey("students.id"), nullable=False),
            sa.Column("classroom_id", sa.Integer, sa.ForeignKey("classrooms.id"), nullable=False),
            sa.Column("subject_id", sa.Integer, sa.ForeignKey("subjects.id"), nullable=False),
            sa.Column("type", assessment_type, nullable=False),
            sa.Column("title", sa.String),
            sa.Column("score", sa.Numeric(6, 2), nullable=False),
            sa.Column("max_score", sa.Numeric(6, 2), nullable=False),
            sa.Column("weight", sa.Numeric(5, 2), server_default="1.00"),
            sa.Column("term", sa.String, nullable=False),
            sa.Column("academic_year", sa.String, nullable=False),
            sa.Column("date", sa.Date),
            sa.Column("recorded_by_id", sa.Integer, sa.ForeignKey("users.id"), nullable=False),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
        )

    # -- Finance ------------------------------------------------------------
    if "fee_structures" not in existing:
        op.create_table(
            "fee_structures",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("classroom_id", sa.Integer, sa.ForeignKey("classrooms.id"), nullable=False),
            sa.Column("term", sa.String, nullable=False),
            sa.Column("academic_year", sa.String, nullable=False),
            sa.Column("amount", sa.Numeric(12, 2), nullable=False),
            sa.Column("description", sa.String),
            sa.Column("due_date", sa.Date),
        )

    if "payments" not in existing:
        op.create_table(
            "payments",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("student_id", sa.Integer, sa.ForeignKey("students.id"), nullable=False),
            sa.Column("fee_structure_id", sa.Integer, sa.ForeignKey("fee_structures.id"), nullable=False),
            sa.Column("amount", sa.Numeric(12, 2), nullable=False),
            sa.Column("payment_date", sa.Date),
            sa.Column("method", sa.String, server_default="cash"),
            sa.Column("balance_after", sa.Numeric(12, 2), nullable=False),
            sa.Column("received_by_id", sa.Integer, sa.ForeignKey("users.id"), nullable=False),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
        )

    # -- Stock --------------------------------------------------------------
    if "stock_items" not in existing:
        op.create_table(
            "stock_items",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("name", sa.String, nullable=False),
            sa.Column("unit", sa.String, nullable=False),
            sa.Column("current_quantity", sa.Numeric(12, 2), server_default="0"),
            sa.Column("reorder_level", sa.Numeric(12, 2), server_default="0"),
            sa.Column("ideal_level", sa.Numeric(12, 2), server_default="0"),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
        )

    if "stock_transactions" not in existing:
        op.create_table(
            "stock_transactions",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("stock_item_id", sa.Integer, sa.ForeignKey("stock_items.id"), nullable=False),
            sa.Column("transaction_type", sa.String, nullable=False),
            sa.Column("quantity", sa.Numeric(12, 2), nullable=False),
            sa.Column("unit_cost", sa.Numeric(12, 2), server_default="0"),
            sa.Column("recorded_by_id", sa.Integer, sa.ForeignKey("users.id"), nullable=False),
            sa.Column("date", sa.Date),
            sa.Column("note", sa.String),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
        )

    # -- Library ------------------------------------------------------------
    if "books" not in existing:
        op.create_table(
            "books",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("title", sa.String, nullable=False),
            sa.Column("author", sa.String),
            sa.Column("isbn", sa.String),
            sa.Column("copies_total", sa.Integer, server_default="1"),
            sa.Column("copies_available", sa.Integer, server_default="1"),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
        )

    if "book_loans" not in existing:
        op.create_table(
            "book_loans",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("book_id", sa.Integer, sa.ForeignKey("books.id"), nullable=False),
            sa.Column("student_id", sa.Integer, sa.ForeignKey("students.id"), nullable=False),
            sa.Column("borrowed_at", sa.DateTime, server_default=sa.func.now()),
            sa.Column("due_at", sa.Date, nullable=False),
            sa.Column("returned_at", sa.DateTime),
            sa.Column("status", sa.String, server_default="borrowed"),
        )

    # -- Discipline ---------------------------------------------------------
    if "discipline_incidents" not in existing:
        op.create_table(
            "discipline_incidents",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("student_id", sa.Integer, sa.ForeignKey("students.id"), nullable=False),
            sa.Column("reported_by_id", sa.Integer, sa.ForeignKey("users.id"), nullable=False),
            sa.Column("date", sa.Date),
            sa.Column("severity", sa.String),
            sa.Column("description", sa.Text, nullable=False),
            sa.Column("action_taken", sa.Text),
            sa.Column("parent_notified", sa.Boolean, server_default=sa.false()),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
        )

    # -- Audit --------------------------------------------------------------
    if "audit_logs" not in existing:
        op.create_table(
            "audit_logs",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("actor_id", sa.Integer, sa.ForeignKey("users.id")),
            sa.Column("actor_email", sa.String),
            sa.Column("actor_name", sa.String),
            sa.Column("actor_role", sa.String),
            sa.Column("action", sa.String, nullable=False, index=True),
            sa.Column("entity_type", sa.String),
            sa.Column("entity_id", sa.String),
            sa.Column("summary", sa.Text),
            sa.Column("ip_address", sa.String),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now(), index=True),
        )

    # -- Notifications ------------------------------------------------------
    if "notifications" not in existing:
        op.create_table(
            "notifications",
            sa.Column("id", sa.Integer, primary_key=True),
            sa.Column("tenant_id", sa.Integer, sa.ForeignKey("schools.id"), nullable=False, index=True),
            sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id"), nullable=False),
            sa.Column("title", sa.String, nullable=False),
            sa.Column("body", sa.Text),
            sa.Column("channel", sa.String, server_default="in_app"),
            sa.Column("read_at", sa.DateTime),
            sa.Column("data", sa.Text),
            sa.Column("created_at", sa.DateTime, server_default=sa.func.now()),
        )

    # The discipline manager role may be missing on databases created before
    # this revision; PostgreSQL needs an explicit ALTER TYPE for new members.
    if bind.dialect.name == "postgresql":
        op.execute(
            "ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'discipline_manager'"
        )


def downgrade() -> None:
    for table in (
        "notifications", "audit_logs", "discipline_incidents", "book_loans",
        "books", "stock_transactions", "stock_items", "payments",
        "fee_structures", "assessments", "attendance", "parent_access_codes",
        "parent_students", "class_enrollments", "students", "class_subjects",
        "subjects", "classrooms", "academic_years", "users", "schools",
    ):
        op.drop_table(table)

    bind = op.get_bind()
    for name in (
        "guardianrelationship", "enrollmentstatus", "assessmenttype",
        "attendancestatus", "userrole",
    ):
        sa.Enum(name=name).drop(bind, checkfirst=True)
