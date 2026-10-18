"""Class timetables.

Adds the timetable feature:

- ``timetables`` — a named weekly grid for one class ("P1A — Term 1"):
  day count, slots per day, start time, lesson/break lengths, and which
  slot indexes are breaks. ``status`` is draft | published.
- ``timetable_slots`` — one lesson placed at (day, slot_index); empty
  cells simply have no row.
- ``class_subjects.periods_per_week`` — weekly load per assignment so the
  generator knows how many lessons to place. Each school sets its own
  loads; nothing is hardcoded.

The hard rule lives in the service layer, not the schema: a teacher can
never appear in two timetable slots at the same (day, slot_index) across
all timetables of one school in the same term/year.

Revision ID: 0015_timetables
Revises: 0014_merge_duplicate_events
"""
from alembic import op
import sqlalchemy as sa

revision = "0015_timetables"
down_revision = "0014_merge_duplicate_events"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "class_subjects",
        sa.Column("periods_per_week", sa.Integer(), nullable=True),
    )
    op.execute("UPDATE class_subjects SET periods_per_week = 4 WHERE periods_per_week IS NULL")

    op.create_table(
        "timetables",
        sa.Column("id", sa.Integer(), primary_key=True, index=True),
        sa.Column("tenant_id", sa.Integer(), sa.ForeignKey("schools.id"), nullable=False, index=True),
        sa.Column("classroom_id", sa.Integer(), sa.ForeignKey("classrooms.id"), nullable=False, index=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("term", sa.String(), nullable=False),
        sa.Column("academic_year", sa.String(), nullable=False),
        sa.Column("days_per_week", sa.Integer(), nullable=False, server_default="5"),
        sa.Column("slots_per_day", sa.Integer(), nullable=False, server_default="8"),
        sa.Column("start_time", sa.String(), nullable=False, server_default="08:00"),
        sa.Column("period_minutes", sa.Integer(), nullable=False, server_default="45"),
        sa.Column("break_minutes", sa.Integer(), nullable=False, server_default="15"),
        sa.Column("break_slots", sa.String(), nullable=False, server_default="3,6"),
        sa.Column("status", sa.String(), nullable=False, server_default="draft"),
        sa.Column("created_by_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=True),
    )
    op.create_table(
        "timetable_slots",
        sa.Column("id", sa.Integer(), primary_key=True, index=True),
        sa.Column("tenant_id", sa.Integer(), sa.ForeignKey("schools.id"), nullable=False, index=True),
        sa.Column(
            "timetable_id", sa.Integer(),
            sa.ForeignKey("timetables.id", ondelete="CASCADE"), nullable=False, index=True,
        ),
        sa.Column("day", sa.Integer(), nullable=False),
        sa.Column("slot_index", sa.Integer(), nullable=False),
        sa.Column("subject_id", sa.Integer(), sa.ForeignKey("subjects.id"), nullable=False),
        sa.Column("teacher_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.UniqueConstraint(
            "timetable_id", "day", "slot_index", name="uq_tt_slot_cell"
        ),
    )


def downgrade() -> None:
    op.drop_table("timetable_slots")
    op.drop_table("timetables")
    op.drop_column("class_subjects", "periods_per_week")
