"""Add schools.logo_url for the optional school logo shown on dashboards.

Revision ID: 0005_school_logo
Revises: 0004_owner_role
Create Date: 2026-09-14
"""
import sqlalchemy as sa
from alembic import op


revision = "0005_school_logo"
down_revision = "0004_owner_role"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("schools", sa.Column("logo_url", sa.String(), nullable=True))


def downgrade() -> None:
    op.drop_column("schools", "logo_url")
