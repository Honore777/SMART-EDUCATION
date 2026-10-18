"""Head-of-studies role and the batch freeze state.

The director of studies (head_of_studies) oversees report cards school-wide:
prints them, and can freeze a batch so heads of class stop editing until it
is unfrozen or released. `reportbatchstatus` gains `frozen` between `open`
and `published`.

Enum values can only be added, never removed — the downgrade drops the
freeze bookkeeping columns and leaves the two new values in place, which is
harmless (no rows may hold them after the columns go).

Revision ID: 0012_head_of_studies_freeze
Revises: 0011_subscription_start
Create Date: 2026-10-17
"""
import sqlalchemy as sa
from alembic import op


revision = "0012_head_of_studies_freeze"
down_revision = "0011_subscription_start"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'head_of_studies'")
    op.execute("ALTER TYPE reportbatchstatus ADD VALUE IF NOT EXISTS 'frozen'")
    op.add_column(
        "report_batches",
        sa.Column("frozen_by_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
    )
    op.add_column(
        "report_batches",
        sa.Column("frozen_at", sa.DateTime(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("report_batches", "frozen_at")
    op.drop_column("report_batches", "frozen_by_id")
