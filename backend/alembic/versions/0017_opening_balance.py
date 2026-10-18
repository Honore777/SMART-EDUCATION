"""opening balance carried forward

Revision ID: 0017_opening_balance
Revises: 0016_timetable_times
Create Date: 2026-01-01
"""
from alembic import op
import sqlalchemy as sa


revision = "0017_opening_balance"
down_revision = "0016_timetable_times"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "students",
        sa.Column("opening_balance", sa.Numeric(12, 2), nullable=False, server_default="0"),
    )


def downgrade() -> None:
    op.drop_column("students", "opening_balance")
