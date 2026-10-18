"""Report-card workflow: assessment events, report batches and selections.

A "Quiz 1" used to exist only as a shared label on many per-student mark
rows. Teachers now tick whole sittings when choosing what counts toward a
report, so the sitting becomes a real `assessment_events` row that marks
point at. `report_batches` (Midterm One, End of term…) and
`report_selections` carry the teacher → head-of-class workflow.

Revision ID: 0009_report_workflow
Revises: 0008_loan_context
Create Date: 2026-10-11
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision = "0009_report_workflow"
down_revision = "0008_loan_context"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    batch_status = postgresql.ENUM(
        "open", "published", name="reportbatchstatus", create_type=False
    )
    selection_status = postgresql.ENUM(
        "draft", "submitted", "returned", name="selectionstatus", create_type=False
    )
    batch_status.create(bind, checkfirst=True)
    selection_status.create(bind, checkfirst=True)

    op.create_table(
        "assessment_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("tenant_id", sa.Integer(), sa.ForeignKey("schools.id"), nullable=False),
        sa.Column("classroom_id", sa.Integer(), sa.ForeignKey("classrooms.id"), nullable=False),
        sa.Column("subject_id", sa.Integer(), sa.ForeignKey("subjects.id"), nullable=False),
        sa.Column(
            "type",
            postgresql.ENUM("quiz", "test", "exam", name="assessmenttype", create_type=False),
            nullable=False,
        ),
        sa.Column("title", sa.String(), nullable=True),
        sa.Column("term", sa.String(), nullable=False),
        sa.Column("academic_year", sa.String(), nullable=False),
        sa.Column("date", sa.Date(), nullable=True),
        sa.Column("created_by_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=True),
    )
    op.create_index("ix_assessment_events_id", "assessment_events", ["id"])
    op.create_index("ix_assessment_events_tenant_id", "assessment_events", ["tenant_id"])

    op.add_column(
        "assessments",
        sa.Column("event_id", sa.Integer(), nullable=True),
    )
    op.create_foreign_key(
        "fk_assessments_event", "assessments", "assessment_events",
        ["event_id"], ["id"],
    )
    op.create_index("ix_assessments_event_id", "assessments", ["event_id"])

    # Backfill: one event per sitting. A titled assessment is the same event
    # however many days its marks were entered across; an untitled one is
    # separated by date so "the quiz on Monday" is not merged with another.
    op.execute(
        """
        INSERT INTO assessment_events
            (tenant_id, classroom_id, subject_id, type, title, term,
             academic_year, date, created_by_id, created_at)
        SELECT tenant_id, classroom_id, subject_id, type, title, term,
               academic_year, MIN(date), MIN(recorded_by_id), NOW()
        FROM assessments
        GROUP BY tenant_id, classroom_id, subject_id, type, title, term,
                 academic_year,
                 CASE WHEN title IS NULL THEN date END
        """
    )
    op.execute(
        """
        UPDATE assessments a
        SET event_id = e.id
        FROM assessment_events e
        WHERE a.tenant_id = e.tenant_id
          AND a.classroom_id = e.classroom_id
          AND a.subject_id = e.subject_id
          AND a.type = e.type
          AND a.term = e.term
          AND a.academic_year = e.academic_year
          AND (a.title = e.title OR (a.title IS NULL AND e.title IS NULL))
          AND (a.title IS NOT NULL OR a.date = e.date)
        """
    )

    op.create_table(
        "report_batches",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("tenant_id", sa.Integer(), sa.ForeignKey("schools.id"), nullable=False),
        sa.Column("classroom_id", sa.Integer(), sa.ForeignKey("classrooms.id"), nullable=False),
        sa.Column("term", sa.String(), nullable=False),
        sa.Column("academic_year", sa.String(), nullable=False),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("status", batch_status, nullable=False, server_default="open"),
        sa.Column("quiz_weight", sa.Numeric(5, 2), server_default="20"),
        sa.Column("test_weight", sa.Numeric(5, 2), server_default="30"),
        sa.Column("exam_weight", sa.Numeric(5, 2), server_default="50"),
        sa.Column("created_by_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=True),
        sa.Column("published_at", sa.DateTime(), nullable=True),
    )
    op.create_index("ix_report_batches_id", "report_batches", ["id"])
    op.create_index("ix_report_batches_tenant_id", "report_batches", ["tenant_id"])
    op.create_index("ix_report_batches_classroom_id", "report_batches", ["classroom_id"])

    op.create_table(
        "report_selections",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("tenant_id", sa.Integer(), sa.ForeignKey("schools.id"), nullable=False),
        sa.Column("batch_id", sa.Integer(), sa.ForeignKey("report_batches.id"), nullable=False),
        sa.Column("subject_id", sa.Integer(), sa.ForeignKey("subjects.id"), nullable=False),
        sa.Column("teacher_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("status", selection_status, nullable=False, server_default="draft"),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("submitted_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=True),
    )
    op.create_index("ix_report_selections_id", "report_selections", ["id"])
    op.create_index("ix_report_selections_tenant_id", "report_selections", ["tenant_id"])
    op.create_index("ix_report_selections_batch_id", "report_selections", ["batch_id"])
    op.create_unique_constraint(
        "uq_report_selection", "report_selections",
        ["batch_id", "subject_id", "teacher_id"],
    )

    op.create_table(
        "report_selection_events",
        sa.Column(
            "selection_id", sa.Integer(),
            sa.ForeignKey("report_selections.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "event_id", sa.Integer(),
            sa.ForeignKey("assessment_events.id", ondelete="CASCADE"),
            primary_key=True,
        ),
    )


def downgrade() -> None:
    op.drop_table("report_selection_events")
    op.drop_constraint("uq_report_selection", "report_selections", type_="unique")
    op.drop_index("ix_report_selections_batch_id", table_name="report_selections")
    op.drop_index("ix_report_selections_tenant_id", table_name="report_selections")
    op.drop_index("ix_report_selections_id", table_name="report_selections")
    op.drop_table("report_selections")
    op.drop_index("ix_report_batches_classroom_id", table_name="report_batches")
    op.drop_index("ix_report_batches_tenant_id", table_name="report_batches")
    op.drop_index("ix_report_batches_id", table_name="report_batches")
    op.drop_table("report_batches")
    op.drop_index("ix_assessments_event_id", table_name="assessments")
    op.drop_constraint("fk_assessments_event", "assessments", type_="foreignkey")
    op.drop_column("assessments", "event_id")
    op.drop_index("ix_assessment_events_tenant_id", table_name="assessment_events")
    op.drop_index("ix_assessment_events_id", table_name="assessment_events")
    op.drop_table("assessment_events")
    postgresql.ENUM(name="selectionstatus").drop(op.get_bind(), checkfirst=True)
    postgresql.ENUM(name="reportbatchstatus").drop(op.get_bind(), checkfirst=True)
