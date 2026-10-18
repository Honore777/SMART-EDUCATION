"""Scheduled subscription start date.

Lets the platform owner sell a subscription that activates on a chosen date —
e.g. paid now, valid from the first day of next term. NULL means "active as
soon as the school is approved" (the behaviour before this column existed).

Revision ID: 0011_subscription_start
Revises: 0010_school_letterhead
Create Date: 2026-10-17
"""
import sqlalchemy as sa
from alembic import op


revision = "0011_subscription_start"
down_revision = "0010_school_letterhead"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "schools",
        sa.Column("subscription_starts_at", sa.DateTime(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("schools", "subscription_starts_at")
