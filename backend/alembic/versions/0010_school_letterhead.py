"""School letterhead fields for printed documents.

Report cards need a real letterhead: district, motto, a second contact line,
and the head teacher's name for the signature block. All optional — schools
fill them in from Settings when they want them on printed cards.

Revision ID: 0010_school_letterhead
Revises: 0009_report_workflow
Create Date: 2026-10-17
"""
import sqlalchemy as sa
from alembic import op


revision = "0010_school_letterhead"
down_revision = "0009_report_workflow"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("schools", sa.Column("phone_alt", sa.String(), nullable=True))
    op.add_column("schools", sa.Column("district", sa.String(), nullable=True))
    op.add_column("schools", sa.Column("motto", sa.String(), nullable=True))
    op.add_column("schools", sa.Column("headteacher_name", sa.String(), nullable=True))


def downgrade() -> None:
    op.drop_column("schools", "headteacher_name")
    op.drop_column("schools", "motto")
    op.drop_column("schools", "district")
    op.drop_column("schools", "phone_alt")
