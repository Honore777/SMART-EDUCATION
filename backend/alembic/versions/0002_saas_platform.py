"""SaaS platform model.

- Adds the `platform_owner` role (software vendor, attached to no school).
- Makes users.tenant_id nullable and users.email globally unique so people
  sign in with email only — the tenant is resolved from the account.
- Adds subscription_expires_at and deleted_at to schools for billing and
  soft-delete management by the platform owner.
- Makes notifications.tenant_id and audit_logs.tenant_id nullable so
  platform-level rows can exist outside any school.

Revision ID: 0002_saas_platform
Revises: 0001_baseline
Create Date: 2026-09-13
"""
from alembic import op
import sqlalchemy as sa


revision = "0002_saas_platform"
down_revision = "0001_baseline"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()

    if bind.dialect.name == "postgresql":
        op.execute("ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'platform_owner'")

    # users: nullable tenant + globally unique email
    op.alter_column("users", "tenant_id", nullable=True)
    op.create_unique_constraint("uq_users_email", "users", ["email"])

    # schools: subscription + soft delete
    existing_cols = {c["name"] for c in sa.inspect(bind).get_columns("schools")}
    if "subscription_expires_at" not in existing_cols:
        op.add_column("schools", sa.Column("subscription_expires_at", sa.DateTime, nullable=True))
    if "deleted_at" not in existing_cols:
        op.add_column("schools", sa.Column("deleted_at", sa.DateTime, nullable=True))

    # platform-level rows live outside a tenant
    op.alter_column("notifications", "tenant_id", nullable=True)
    op.alter_column("audit_logs", "tenant_id", nullable=True)


def downgrade() -> None:
    op.alter_column("audit_logs", "tenant_id", nullable=False)
    op.alter_column("notifications", "tenant_id", nullable=False)
    op.drop_column("schools", "deleted_at")
    op.drop_column("schools", "subscription_expires_at")
    op.drop_constraint("uq_users_email", "users", type_="unique")
    op.alter_column("users", "tenant_id", nullable=False)
    # Note: PostgreSQL cannot remove a value from an enum type; 'platform_owner'
    # remains in userrole after downgrade.
