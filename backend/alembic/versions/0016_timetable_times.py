"""Time-derived timetable layout.

The day structure moves from hand-counted rows to real times: the school
enters start time, end time, lesson length, and two differently-timed
pauses (a short break and lunch), and the service derives how many lesson
rows fit and where the pause rows land.

- ``end_time`` — when the school day finishes
- ``break1_at`` / ``break1_minutes`` — the short break
- ``break2_at`` / ``break2_minutes`` — lunch (usually longer)
- ``slot_kinds`` — the computed per-row layout:
  ``"lesson,lesson,lesson,break,lesson,lesson,lunch,lesson"``.
  NULL on old rows keeps the legacy break_slots interpretation.

Also fixes the slot-swap 500: swapping two lessons in one flush violated
``uq_tt_slot_cell`` mid-transaction — the router now parks the dragged
row at a sentinel cell before moving the partner into place.

Revision ID: 0016_timetable_times
Revises: 0015_timetables
"""
from alembic import op
import sqlalchemy as sa

revision = "0016_timetable_times"
down_revision = "0015_timetables"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("timetables", sa.Column("end_time", sa.String(), nullable=False, server_default="13:00"))
    op.add_column("timetables", sa.Column("break1_at", sa.String(), nullable=False, server_default="10:15"))
    op.add_column("timetables", sa.Column("break1_minutes", sa.Integer(), nullable=False, server_default="15"))
    op.add_column("timetables", sa.Column("break2_at", sa.String(), nullable=False, server_default="12:30"))
    op.add_column("timetables", sa.Column("break2_minutes", sa.Integer(), nullable=False, server_default="45"))
    op.add_column("timetables", sa.Column("slot_kinds", sa.String(), nullable=True))


def downgrade() -> None:
    op.drop_column("timetables", "slot_kinds")
    op.drop_column("timetables", "break2_minutes")
    op.drop_column("timetables", "break2_at")
    op.drop_column("timetables", "break1_minutes")
    op.drop_column("timetables", "break1_at")
    op.drop_column("timetables", "end_time")
