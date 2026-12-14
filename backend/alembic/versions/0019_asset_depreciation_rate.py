"""User-settable reducing-balance depreciation rate.

``fixed_assets.depreciation_rate`` holds the annual % rate a school chooses
for reducing-balance assets (NULL = the straight-line-equivalent default).

Revision ID: 0019_asset_depreciation_rate
Revises: 0018_accounting
"""
from alembic import op
import sqlalchemy as sa


revision = "0019_asset_depreciation_rate"
down_revision = "0018_accounting"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "fixed_assets",
        sa.Column("depreciation_rate", sa.Numeric(6, 2), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("fixed_assets", "depreciation_rate")
