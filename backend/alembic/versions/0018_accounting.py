"""Double-entry accounting module.

Adds the general-ledger infrastructure:

- ``accounts`` — the chart of accounts. ``system_key`` marks the seeded
  accounts automatic postings write to (cash, bank, mobile money, fees
  receivable, payables, opening-balance equity, depreciation…).
- ``fiscal_periods`` — open/closed accounting periods.
- ``journal_entries`` + ``journal_lines`` — balanced, immutable once posted;
  corrections are reversing entries.
- ``expenses`` — school running costs, paid or on credit (Accounts Payable).
- ``fixed_assets`` — the asset register with depreciation and disposal.

Revision ID: 0018_accounting
Revises: 0017_opening_balance
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision = "0018_accounting"
down_revision = "0017_opening_balance"
branch_labels = None
depends_on = None


ACCOUNT_TYPES = ("asset", "liability", "equity", "income", "expense")
JOURNAL_STATUSES = ("draft", "posted", "void")
EXPENSE_STATUSES = ("paid", "payable", "cancelled")
DEPRECIATION_METHODS = ("straight_line", "reducing_balance")
ASSET_STATUSES = ("active", "fully_depreciated", "disposed")


def upgrade() -> None:
    bind = op.get_bind()

    account_type = postgresql.ENUM(*ACCOUNT_TYPES, name="accounttype", create_type=False)
    journal_status = postgresql.ENUM(*JOURNAL_STATUSES, name="journalstatus", create_type=False)
    expense_status = postgresql.ENUM(*EXPENSE_STATUSES, name="expensestatus", create_type=False)
    depreciation_method = postgresql.ENUM(*DEPRECIATION_METHODS, name="depreciationmethod", create_type=False)
    asset_status = postgresql.ENUM(*ASSET_STATUSES, name="assetstatus", create_type=False)

    for enum_type in (
        account_type, journal_status, expense_status,
        depreciation_method, asset_status,
    ):
        enum_type.create(bind, checkfirst=True)

    op.create_table(
        "accounts",
        sa.Column("id", sa.Integer(), primary_key=True, index=True),
        sa.Column("tenant_id", sa.Integer(), sa.ForeignKey("schools.id"), nullable=False, index=True),
        sa.Column("code", sa.String(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("type", account_type, nullable=False),
        sa.Column("parent_id", sa.Integer(), sa.ForeignKey("accounts.id"), nullable=True),
        sa.Column("system_key", sa.String(), nullable=True, index=True),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("tenant_id", "code", name="uq_account_code"),
        sa.UniqueConstraint("tenant_id", "system_key", name="uq_account_system_key"),
    )

    op.create_table(
        "fiscal_periods",
        sa.Column("id", sa.Integer(), primary_key=True, index=True),
        sa.Column("tenant_id", sa.Integer(), sa.ForeignKey("schools.id"), nullable=False, index=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("status", sa.String(), nullable=False, server_default="open"),
        sa.Column("closed_by_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("closed_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("tenant_id", "name", name="uq_fiscal_period_name"),
    )

    op.create_table(
        "journal_entries",
        sa.Column("id", sa.Integer(), primary_key=True, index=True),
        sa.Column("tenant_id", sa.Integer(), sa.ForeignKey("schools.id"), nullable=False, index=True),
        sa.Column("entry_number", sa.String(), nullable=False),
        sa.Column("entry_date", sa.Date(), nullable=False),
        sa.Column("memo", sa.Text(), nullable=True),
        sa.Column("status", journal_status, nullable=False, server_default="draft"),
        sa.Column("source_type", sa.String(), nullable=True, index=True),
        sa.Column("source_id", sa.Integer(), nullable=True, index=True),
        sa.Column("period_id", sa.Integer(), sa.ForeignKey("fiscal_periods.id"), nullable=True),
        sa.Column("reversal_of_id", sa.Integer(), sa.ForeignKey("journal_entries.id"), nullable=True),
        sa.Column("posted_at", sa.DateTime(), nullable=True),
        sa.Column("posted_by_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_by_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("tenant_id", "entry_number", name="uq_journal_entry_number"),
    )

    op.create_table(
        "journal_lines",
        sa.Column("id", sa.Integer(), primary_key=True, index=True),
        sa.Column("tenant_id", sa.Integer(), sa.ForeignKey("schools.id"), nullable=False, index=True),
        sa.Column(
            "entry_id", sa.Integer(),
            sa.ForeignKey("journal_entries.id", ondelete="CASCADE"),
            nullable=False, index=True,
        ),
        sa.Column("account_id", sa.Integer(), sa.ForeignKey("accounts.id"), nullable=False, index=True),
        sa.Column("description", sa.String(), nullable=True),
        sa.Column("debit", sa.Numeric(14, 2), nullable=False, server_default="0"),
        sa.Column("credit", sa.Numeric(14, 2), nullable=False, server_default="0"),
    )

    op.create_table(
        "expenses",
        sa.Column("id", sa.Integer(), primary_key=True, index=True),
        sa.Column("tenant_id", sa.Integer(), sa.ForeignKey("schools.id"), nullable=False, index=True),
        sa.Column("expense_account_id", sa.Integer(), sa.ForeignKey("accounts.id"), nullable=False),
        sa.Column("paid_from_account_id", sa.Integer(), sa.ForeignKey("accounts.id"), nullable=True),
        sa.Column("supplier", sa.String(), nullable=True),
        sa.Column("description", sa.String(), nullable=False),
        sa.Column("amount", sa.Numeric(14, 2), nullable=False),
        sa.Column("expense_date", sa.Date(), nullable=False),
        sa.Column("reference", sa.String(), nullable=True),
        sa.Column("status", expense_status, nullable=False, server_default="paid"),
        sa.Column("journal_entry_id", sa.Integer(), sa.ForeignKey("journal_entries.id"), nullable=True),
        sa.Column("settlement_journal_entry_id", sa.Integer(), sa.ForeignKey("journal_entries.id"), nullable=True),
        sa.Column("recorded_by_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=True),
    )

    op.create_table(
        "fixed_assets",
        sa.Column("id", sa.Integer(), primary_key=True, index=True),
        sa.Column("tenant_id", sa.Integer(), sa.ForeignKey("schools.id"), nullable=False, index=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("asset_code", sa.String(), nullable=False),
        sa.Column("asset_account_id", sa.Integer(), sa.ForeignKey("accounts.id"), nullable=False),
        sa.Column("purchase_date", sa.Date(), nullable=False),
        sa.Column("purchase_cost", sa.Numeric(14, 2), nullable=False),
        sa.Column("salvage_value", sa.Numeric(14, 2), nullable=False, server_default="0"),
        sa.Column("useful_life_months", sa.Integer(), nullable=False),
        sa.Column("depreciation_method", depreciation_method, nullable=False, server_default="straight_line"),
        sa.Column("funding_account_id", sa.Integer(), sa.ForeignKey("accounts.id"), nullable=True),
        sa.Column("location", sa.String(), nullable=True),
        sa.Column("supplier", sa.String(), nullable=True),
        sa.Column("serial_number", sa.String(), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("accumulated_depreciation", sa.Numeric(14, 2), nullable=False, server_default="0"),
        sa.Column("last_depreciation_date", sa.Date(), nullable=True),
        sa.Column("status", asset_status, nullable=False, server_default="active"),
        sa.Column("purchase_journal_entry_id", sa.Integer(), sa.ForeignKey("journal_entries.id"), nullable=True),
        sa.Column("disposal_date", sa.Date(), nullable=True),
        sa.Column("disposal_amount", sa.Numeric(14, 2), nullable=True),
        sa.Column("disposal_journal_entry_id", sa.Integer(), sa.ForeignKey("journal_entries.id"), nullable=True),
        sa.Column("created_by_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=True),
        sa.UniqueConstraint("tenant_id", "asset_code", name="uq_asset_code"),
    )


def downgrade() -> None:
    op.drop_table("fixed_assets")
    op.drop_table("expenses")
    op.drop_table("journal_lines")
    op.drop_table("journal_entries")
    op.drop_table("fiscal_periods")
    op.drop_table("accounts")
    bind = op.get_bind()
    for name in (
        "assetstatus", "depreciationmethod", "expensestatus",
        "journalstatus", "accounttype",
    ):
        sa.Enum(name=name).drop(bind, checkfirst=True)
