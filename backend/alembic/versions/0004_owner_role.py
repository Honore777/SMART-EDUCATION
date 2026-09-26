"""Rename the 'superadmin' role to 'owner' and add users.must_change_password.

The owner is the school's registrant: it keeps every admin power and gains
tenant-level ones (school settings, admin account management). Accounts
provisioned by an owner/admin carry must_change_password so the staff member
chooses their own password at first sign-in.

Revision ID: 0004_owner_role
Revises: 0003_school_tenant_nullable
Create Date: 2026-09-14
"""
import sqlalchemy as sa
from alembic import op


revision = "0004_owner_role"
down_revision = "0003_school_tenant_nullable"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Renaming the enum value rewrites every stored row in one step.
    op.execute("ALTER TYPE userrole RENAME VALUE 'superadmin' TO 'owner'")
    op.add_column(
        "users",
        sa.Column(
            "must_change_password",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )


def downgrade() -> None:
    op.drop_column("users", "must_change_password")
    op.execute("ALTER TYPE userrole RENAME VALUE 'owner' TO 'superadmin'")
