"""Add note, reference, and updated_at to payments.

Lets the bursar record receipt numbers and context on a payment, and correct
a payment later without losing the original trail.

Revision ID: 0007_payment_notes
Revises: 0006_discipline_context
Create Date: 2026-09-19
"""
import sqlalchemy as sa
from alembic import op


revision = "0007_payment_notes"
down_revision = "0006_discipline_context"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("payments", sa.Column("note", sa.Text(), nullable=True))
    op.add_column("payments", sa.Column("reference", sa.String(), nullable=True))
    op.add_column("payments", sa.Column("updated_at", sa.DateTime(), nullable=True))


def downgrade() -> None:
    op.drop_column("payments", "updated_at")
    op.drop_column("payments", "reference")
    op.drop_column("payments", "note")
