# SmartEducation — agent notes

## Stack
- `backend/` — FastAPI + async SQLAlchemy + Alembic, multi-tenant (`tenant_id` → `schools.id` on every table).
- `frontend/` — Next.js App Router, `[locale]` routes (en/rw/fr via next-intl), Tailwind (`card`, `input`, `btn-primary`, `btn-secondary` classes).

## Verify
- Backend migrate: `cd backend && alembic upgrade head`
- Backend compile check: `cd backend && python -m py_compile app/models.py app/routers/<r>.py`
- Frontend: `cd frontend && npx tsc --noEmit` and `npm run build`

## Accounting module
Double-entry ledger lives in `app/ledger.py`; endpoints in `app/routers/accounting.py`
(`POST/GET /api/v1/accounting/*`); UI under `frontend/src/app/[locale]/accounting/`.

Rules that must not regress:
- Posted journal entries are immutable — corrections post a **reversing entry**
  (`ledger.reverse_journal`), never an edit.
- `ledger.create_journal` enforces debits == credits and refuses posting into a
  closed `FiscalPeriod`.
- `system_key` accounts (`accounts.system_key`) are the fixed wiring for
  automatic postings (cash, bank, mobile_money, fees_receivable, accounts_payable,
  opening_balance_equity, depreciation_expense, accumulated_depreciation…).
  They cannot be deleted or deactivated; the chart seeds itself on first use
  via `ledger.ensure_chart_of_accounts`.
- Auto-postings wired into `app/routers/finance.py`: fee structure →
  Dr Fees Receivable / Cr Fee Income (`post_fee_assessment`, idempotent
  increment — safe to re-run via `POST /accounting/fees/{id}/assess`);
  payment → Dr Cash/Bank/MoMo / Cr Fees Receivable; payment edit → reverse +
  repost; student opening-balance import → net to Fees Receivable vs Opening
  Balance Equity.
- Go-live flow: `POST /accounting/opening-balances` (imbalance plugs to
  Opening Balance Equity), then import student opening balances via the
  existing `/finance/import/commit`.

## Depreciation
`ledger.monthly_depreciation` — straight line `(cost−salvage)/months` or
reducing balance `(12/life_months)×book_value`, floored at salvage value.
Run via `POST /accounting/assets/depreciate-all {through_date}`.
