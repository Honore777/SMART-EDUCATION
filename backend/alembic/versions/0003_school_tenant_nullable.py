"""Allow schools.tenant_id to be NULL.

The column is a self-reference (tenant_id == id) that is backfilled after the
row is flushed, so the INSERT must be permitted to write NULL first.

Revision ID: 0003_school_tenant_nullable
Revises: 0002_saas_platform
Create Date: 2026-09-13
"""
from alembic import op


revision = "0003_school_tenant_nullable"
down_revision = "0002_saas_platform"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("schools", "tenant_id", nullable=True)


def downgrade() -> None:
    op.execute("UPDATE schools SET tenant_id = id WHERE tenant_id IS NULL")
    op.alter_column("schools", "tenant_id", nullable=False)
