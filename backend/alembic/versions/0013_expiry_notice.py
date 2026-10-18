"""Track when the platform owner was told a school's subscription lapsed.

The expiry watcher pushes an in-app + push notification the first time it
sees a school go past `subscription_expires_at`. This column stops it from
notifying on every poll; extending or approving a subscription clears it so
the *next* lapse notifies again.

Revision ID: 0013_expiry_notice
Revises: 0012_head_of_studies_freeze
Create Date: 2026-10-17
"""
import sqlalchemy as sa
from alembic import op


revision = "0013_expiry_notice"
down_revision = "0012_head_of_studies_freeze"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "schools",
        sa.Column("expiry_notice_sent_at", sa.DateTime(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("schools", "expiry_notice_sent_at")
