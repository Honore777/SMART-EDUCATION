"""
Double-entry ledger service.

Every money event in the system posts through here so the books stay balanced
and the financial statements are derived — never computed twice.

Rules enforced here:
- A posted journal entry has debits == credits, always.
- Posted entries are immutable; corrections are reversing entries.
- Posting into a closed fiscal period is refused.
- Every school gets the same seeded chart of accounts; `system_key` accounts
  are the fixed wiring the automatic postings use.
"""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func

from app.models import (
    Account, AccountType, ClassEnrollment, Expense, FiscalPeriod, FixedAsset,
    DepreciationMethod, JournalEntry, JournalLine, JournalStatus, Payment,
    FeeStructure, Student,
)

ZERO = Decimal("0")

# (code, name, type, system_key) — seeded the first time a school touches the
# ledger, so automatic postings always have their target accounts.
DEFAULT_CHART: list[tuple[str, str, AccountType, str | None]] = [
    ("1000", "Cash on Hand", AccountType.ASSET, "cash"),
    ("1010", "Bank Account", AccountType.ASSET, "bank"),
    ("1020", "Mobile Money", AccountType.ASSET, "mobile_money"),
    ("1100", "Student Fees Receivable", AccountType.ASSET, "fees_receivable"),
    ("1200", "Prepaid Expenses", AccountType.ASSET, None),
    ("1500", "Fixed Assets", AccountType.ASSET, "fixed_assets"),
    ("1590", "Accumulated Depreciation", AccountType.ASSET, "accumulated_depreciation"),
    ("2000", "Accounts Payable", AccountType.LIABILITY, "accounts_payable"),
    ("2100", "Other Liabilities", AccountType.LIABILITY, None),
    ("3000", "School Capital / Equity", AccountType.EQUITY, "equity"),
    ("3900", "Opening Balance Equity", AccountType.EQUITY, "opening_balance_equity"),
    ("4000", "Tuition & Fee Income", AccountType.INCOME, "fee_income"),
    ("4100", "Other Income", AccountType.INCOME, "other_income"),
    ("5000", "Salaries & Wages", AccountType.EXPENSE, None),
    ("5100", "Utilities", AccountType.EXPENSE, None),
    ("5200", "Office Supplies & Materials", AccountType.EXPENSE, None),
    ("5300", "Maintenance & Repairs", AccountType.EXPENSE, None),
    ("5400", "Transport", AccountType.EXPENSE, None),
    ("5500", "Food & Catering", AccountType.EXPENSE, None),
    ("5600", "Learning Materials", AccountType.EXPENSE, None),
    ("5900", "Other Expenses", AccountType.EXPENSE, "other_expense"),
    ("6100", "Depreciation Expense", AccountType.EXPENSE, "depreciation_expense"),
    ("6200", "Gain/Loss on Asset Disposal", AccountType.EXPENSE, "disposal_gain_loss"),
]

# Payment.method values -> the system_key of the asset account money lands in.
METHOD_ACCOUNT_KEYS = {
    "cash": "cash",
    "bank": "bank",
    "mobile": "mobile_money",
    "mobile_money": "mobile_money",
    "momo": "mobile_money",
}


class PostingError(ValueError):
    """A posting rule was violated (unbalanced entry, closed period, …)."""


# ---------------------------------------------------------------------------
# Chart of accounts
# ---------------------------------------------------------------------------
async def ensure_chart_of_accounts(
    db: AsyncSession, tenant_id: int
) -> dict[str, Account]:
    """
    Seed the default chart of accounts the first time a school touches the
    ledger. Returns the system_key -> account map used by automatic postings.
    Never commits — callers own the transaction.
    """
    accounts = {a.system_key: a for a in (await db.execute(
        select(Account).where(Account.tenant_id == tenant_id)
    )).scalars().all() if a.system_key}
    if accounts:
        return accounts

    for code, name, acct_type, key in DEFAULT_CHART:
        db.add(Account(
            tenant_id=tenant_id, code=code, name=name,
            type=acct_type, system_key=key,
        ))
    await db.flush()
    return {a.system_key: a for a in (await db.execute(
        select(Account).where(
            Account.tenant_id == tenant_id,
            Account.system_key.isnot(None),
        )
    )).scalars().all()}


async def system_account(
    db: AsyncSession, tenant_id: int, system_key: str
) -> Account:
    """Resolve a seeded account by its system key, seeding the chart if needed."""
    accounts = await ensure_chart_of_accounts(db, tenant_id)
    account = accounts.get(system_key)
    if not account:
        raise PostingError(
            f"The '{system_key}' account is missing from the chart of accounts"
        )
    return account


# ---------------------------------------------------------------------------
# Fiscal periods
# ---------------------------------------------------------------------------
async def period_for_date(
    db: AsyncSession, tenant_id: int, entry_date: date
) -> FiscalPeriod:
    """
    The fiscal period containing `entry_date`, created on demand as a
    calendar-year period when none exists.
    """
    period = (await db.execute(
        select(FiscalPeriod).where(
            FiscalPeriod.tenant_id == tenant_id,
            FiscalPeriod.start_date <= entry_date,
            FiscalPeriod.end_date >= entry_date,
        )
    )).scalar_one_or_none()
    if period is None:
        period = FiscalPeriod(
            tenant_id=tenant_id,
            name=f"FY {entry_date.year}",
            start_date=date(entry_date.year, 1, 1),
            end_date=date(entry_date.year, 12, 31),
        )
        db.add(period)
        await db.flush()
    if period.status == "closed":
        raise PostingError(
            f"Fiscal period '{period.name}' is closed — "
            "entries can no longer be posted into it."
        )
    return period


# ---------------------------------------------------------------------------
# Journal engine
# ---------------------------------------------------------------------------
async def _next_entry_number(db: AsyncSession, tenant_id: int) -> str:
    """Sequential JE-0001… per school, retrying past collisions."""
    count = (await db.execute(
        select(func.count(JournalEntry.id)).where(
            JournalEntry.tenant_id == tenant_id
        )
    )).scalar() or 0
    n = count + 1
    while True:
        number = f"JE-{n:04d}"
        clash = (await db.execute(
            select(JournalEntry.id).where(
                JournalEntry.tenant_id == tenant_id,
                JournalEntry.entry_number == number,
            )
        )).scalar_one_or_none()
        if clash is None:
            return number
        n += 1


async def create_journal(
    db: AsyncSession,
    tenant_id: int,
    *,
    entry_date: date,
    memo: str | None,
    lines: list[dict],
    source_type: str | None = None,
    source_id: int | None = None,
    created_by_id: int | None = None,
    post: bool = True,
    reversal_of_id: int | None = None,
) -> JournalEntry:
    """
    Create a journal entry. Each line is
    {account_id, debit, credit, description?}; a line carries a debit xor a
    credit. When `post` is true the entry must balance and is immediately part
    of the books.
    """
    if len(lines) < 2:
        raise PostingError("A journal entry needs at least two lines")
    total_debit = sum(Decimal(str(l.get("debit") or 0)) for l in lines)
    total_credit = sum(Decimal(str(l.get("credit") or 0)) for l in lines)
    for line in lines:
        debit = Decimal(str(line.get("debit") or 0))
        credit = Decimal(str(line.get("credit") or 0))
        if debit < 0 or credit < 0:
            raise PostingError("Debit and credit amounts cannot be negative")
        if debit > 0 and credit > 0:
            raise PostingError("A line cannot carry both a debit and a credit")
        if debit == 0 and credit == 0:
            raise PostingError("Every line needs a debit or a credit amount")

    period = await period_for_date(db, tenant_id, entry_date) if post else None

    if post and total_debit != total_credit:
        raise PostingError(
            f"Entry does not balance: debits {total_debit} != credits {total_credit}"
        )
    if post and total_debit == 0:
        raise PostingError("A posted entry cannot be for a zero amount")

    entry = JournalEntry(
        tenant_id=tenant_id,
        entry_number=await _next_entry_number(db, tenant_id),
        entry_date=entry_date,
        memo=memo,
        status=JournalStatus.POSTED if post else JournalStatus.DRAFT,
        source_type=source_type,
        source_id=source_id,
        period_id=period.id if period else None,
        reversal_of_id=reversal_of_id,
        posted_at=datetime.utcnow() if post else None,
        posted_by_id=created_by_id if post else None,
        created_by_id=created_by_id,
    )
    db.add(entry)
    await db.flush()
    for line in lines:
        db.add(JournalLine(
            tenant_id=tenant_id,
            entry_id=entry.id,
            account_id=line["account_id"],
            description=line.get("description"),
            debit=Decimal(str(line.get("debit") or 0)),
            credit=Decimal(str(line.get("credit") or 0)),
        ))
    await db.flush()
    await db.refresh(entry, attribute_names=["lines"])
    return entry


async def entry_lines(db: AsyncSession, entry: JournalEntry) -> list[JournalLine]:
    """The entry's lines, queried explicitly — safe inside async sessions
    regardless of how the entry object was loaded."""
    return (await db.execute(
        select(JournalLine)
        .where(JournalLine.entry_id == entry.id)
        .order_by(JournalLine.id)
    )).scalars().all()


async def post_journal(
    db: AsyncSession, entry: JournalEntry, user_id: int
) -> JournalEntry:
    """Move a draft entry into the books after the balance checks."""
    if entry.status != JournalStatus.DRAFT:
        raise PostingError("Only a draft entry can be posted")
    lines = await entry_lines(db, entry)
    total_debit = sum(Decimal(l.debit) for l in lines)
    total_credit = sum(Decimal(l.credit) for l in lines)
    if total_debit != total_credit or total_debit == 0:
        raise PostingError(
            f"Entry does not balance: debits {total_debit} != credits {total_credit}"
        )
    period = await period_for_date(db, entry.tenant_id, entry.entry_date)
    entry.status = JournalStatus.POSTED
    entry.period_id = period.id
    entry.posted_at = datetime.utcnow()
    entry.posted_by_id = user_id
    await db.flush()
    return entry


async def reverse_journal(
    db: AsyncSession,
    entry: JournalEntry,
    *,
    user_id: int,
    reversal_date: date | None = None,
    memo: str | None = None,
) -> JournalEntry:
    """
    Undo a posted entry by posting its mirror image. The original stays in the
    books — the reversal is a new entry that nets it to zero.
    """
    if entry.status != JournalStatus.POSTED:
        raise PostingError("Only a posted entry can be reversed")
    existing = (await db.execute(
        select(JournalEntry.id).where(
            JournalEntry.reversal_of_id == entry.id,
            JournalEntry.status == JournalStatus.POSTED,
        )
    )).scalar_one_or_none()
    if existing:
        raise PostingError("This entry has already been reversed")

    lines = [
        {
            "account_id": l.account_id,
            "debit": l.credit,
            "credit": l.debit,
            "description": l.description,
        }
        for l in await entry_lines(db, entry)
    ]
    return await create_journal(
        db, entry.tenant_id,
        entry_date=reversal_date or date.today(),
        memo=memo or f"Reversal of {entry.entry_number}",
        lines=lines,
        source_type="reversal",
        source_id=entry.id,
        created_by_id=user_id,
        post=True,
        reversal_of_id=entry.id,
    )


async def reverse_source_entries(
    db: AsyncSession,
    tenant_id: int,
    source_type: str,
    source_id: int,
    user_id: int,
    memo: str | None = None,
) -> None:
    """Reverse every posted entry a business document produced."""
    entries = (await db.execute(
        select(JournalEntry).where(
            JournalEntry.tenant_id == tenant_id,
            JournalEntry.source_type == source_type,
            JournalEntry.source_id == source_id,
            JournalEntry.status == JournalStatus.POSTED,
        )
    )).scalars().all()
    for entry in entries:
        already = (await db.execute(
            select(JournalEntry.id).where(
                JournalEntry.reversal_of_id == entry.id,
                JournalEntry.status == JournalStatus.POSTED,
            )
        )).scalar_one_or_none()
        if not already:
            await reverse_journal(db, entry, user_id=user_id, memo=memo)


# ---------------------------------------------------------------------------
# Automatic postings from business events
# ---------------------------------------------------------------------------
def method_account_key(method: str | None) -> str:
    return METHOD_ACCOUNT_KEYS.get((method or "cash").lower(), "cash")


async def post_payment_received(
    db: AsyncSession, payment: Payment, student_name: str, user_id: int
) -> JournalEntry:
    """Dr Cash/Bank/MoMo — Cr Student Fees Receivable."""
    credit_account = await system_account(db, payment.tenant_id, "fees_receivable")
    debit_account = await system_account(
        db, payment.tenant_id, method_account_key(payment.method)
    )
    amount = Decimal(payment.amount)
    return await create_journal(
        db, payment.tenant_id,
        entry_date=payment.payment_date or date.today(),
        memo=f"Fee payment received — {student_name}"
             + (f" ({payment.reference})" if payment.reference else ""),
        lines=[
            {"account_id": debit_account.id, "debit": amount,
             "description": f"Receipt via {payment.method or 'cash'}"},
            {"account_id": credit_account.id, "credit": amount,
             "description": student_name},
        ],
        source_type="payment",
        source_id=payment.id,
        created_by_id=user_id,
    )


async def billable_student_count(
    db: AsyncSession, tenant_id: int, fee: FeeStructure
) -> int:
    """
    How many students a fee structure bills — the same rule the
    outstanding-balance helper uses: students enrolled in this class for the
    fee's year, plus unenrolled-record students currently sitting in the class.
    """
    enrolled = (await db.execute(
        select(func.count(func.distinct(ClassEnrollment.student_id))).where(
            ClassEnrollment.tenant_id == tenant_id,
            ClassEnrollment.classroom_id == fee.classroom_id,
            ClassEnrollment.academic_year == fee.academic_year,
        )
    )).scalar() or 0

    any_enrollment = select(ClassEnrollment.student_id).where(
        ClassEnrollment.tenant_id == tenant_id
    )
    fallback = (await db.execute(
        select(func.count(Student.id)).where(
            Student.tenant_id == tenant_id,
            Student.classroom_id == fee.classroom_id,
            Student.active == True,  # noqa: E712
            Student.id.notin_(any_enrollment),
        )
    )).scalar() or 0
    return int(enrolled + fallback)


async def post_fee_assessment(
    db: AsyncSession, fee: FeeStructure, user_id: int
) -> JournalEntry | None:
    """
    Bring the receivable for a fee structure up to date: post
    Dr Fees Receivable / Cr Fee Income for `amount × billable students`,
    minus what has already been posted for this fee. Re-runnable — it only
    ever posts the increment (e.g. when new students enrol mid-term).
    """
    target = Decimal(fee.amount) * await billable_student_count(
        db, fee.tenant_id, fee
    )
    posted = (await db.execute(
        select(func.coalesce(func.sum(JournalLine.debit), 0))
        .join(JournalEntry, JournalEntry.id == JournalLine.entry_id)
        .where(
            JournalEntry.tenant_id == fee.tenant_id,
            JournalEntry.source_type == "fee_assessment",
            JournalEntry.source_id == fee.id,
            JournalEntry.status == JournalStatus.POSTED,
        )
    )).scalar() or ZERO
    delta = target - Decimal(posted)
    if delta <= 0:
        return None

    ar = await system_account(db, fee.tenant_id, "fees_receivable")
    income = await system_account(db, fee.tenant_id, "fee_income")
    label = fee.description or "Fee"
    return await create_journal(
        db, fee.tenant_id,
        entry_date=fee.due_date or date.today(),
        memo=f"Fees assessed — {label} ({fee.term} {fee.academic_year})",
        lines=[
            {"account_id": ar.id, "debit": delta,
             "description": f"{label} billed"},
            {"account_id": income.id, "credit": delta,
             "description": f"{label} income"},
        ],
        source_type="fee_assessment",
        source_id=fee.id,
        created_by_id=user_id,
    )


async def post_expense(
    db: AsyncSession, expense: Expense, user_id: int
) -> JournalEntry:
    """Dr Expense — Cr Cash/Bank/MoMo (paid) or Accounts Payable (on credit)."""
    if expense.paid_from_account_id:
        credit_id = expense.paid_from_account_id
    else:
        credit_id = (await system_account(
            db, expense.tenant_id, "accounts_payable"
        )).id
    amount = Decimal(expense.amount)
    return await create_journal(
        db, expense.tenant_id,
        entry_date=expense.expense_date,
        memo=f"Expense — {expense.description}"
             + (f" ({expense.supplier})" if expense.supplier else ""),
        lines=[
            {"account_id": expense.expense_account_id, "debit": amount,
             "description": expense.description},
            {"account_id": credit_id, "credit": amount,
             "description": expense.supplier or expense.description},
        ],
        source_type="expense",
        source_id=expense.id,
        created_by_id=user_id,
    )


async def post_expense_settlement(
    db: AsyncSession, expense: Expense, paid_from_account_id: int,
    settlement_date: date, user_id: int,
) -> JournalEntry:
    """Dr Accounts Payable — Cr Cash/Bank/MoMo when a credit expense is paid."""
    ap = await system_account(db, expense.tenant_id, "accounts_payable")
    amount = Decimal(expense.amount)
    return await create_journal(
        db, expense.tenant_id,
        entry_date=settlement_date,
        memo=f"Paid supplier — {expense.description}"
             + (f" ({expense.supplier})" if expense.supplier else ""),
        lines=[
            {"account_id": ap.id, "debit": amount,
             "description": expense.description},
            {"account_id": paid_from_account_id, "credit": amount,
             "description": expense.supplier or expense.description},
        ],
        source_type="expense_settlement",
        source_id=expense.id,
        created_by_id=user_id,
    )


async def post_asset_purchase(
    db: AsyncSession, asset: FixedAsset, user_id: int
) -> JournalEntry:
    """Dr Fixed Asset account — Cr funding account or Accounts Payable."""
    if asset.funding_account_id:
        credit_id = asset.funding_account_id
    else:
        credit_id = (await system_account(
            db, asset.tenant_id, "accounts_payable"
        )).id
    amount = Decimal(asset.purchase_cost)
    return await create_journal(
        db, asset.tenant_id,
        entry_date=asset.purchase_date,
        memo=f"Asset acquired — {asset.name} ({asset.asset_code})",
        lines=[
            {"account_id": asset.asset_account_id, "debit": amount,
             "description": asset.name},
            {"account_id": credit_id, "credit": amount,
             "description": asset.supplier or asset.name},
        ],
        source_type="asset_purchase",
        source_id=asset.id,
        created_by_id=user_id,
    )


def monthly_depreciation(asset: FixedAsset) -> Decimal:
    """One month's depreciation under the asset's method."""
    cost = Decimal(asset.purchase_cost)
    salvage = Decimal(asset.salvage_value or 0)
    book_value = cost - Decimal(asset.accumulated_depreciation or 0)
    depreciable = book_value - salvage
    if depreciable <= 0 or asset.useful_life_months <= 0:
        return ZERO
    if asset.depreciation_method == DepreciationMethod.REDUCING_BALANCE:
        # The school's chosen annual rate on book value; default is the
        # straight-line-equivalent 1200/life_months percent per year.
        rate = (
            Decimal(asset.depreciation_rate)
            if asset.depreciation_rate
            else Decimal(1200) / Decimal(asset.useful_life_months)
        )
        monthly = book_value * rate / Decimal(1200)
    else:
        monthly = (cost - salvage) / Decimal(asset.useful_life_months)
    return min(monthly.quantize(Decimal("0.01")), depreciable)


async def post_depreciation(
    db: AsyncSession, asset: FixedAsset, amount: Decimal,
    through_date: date, user_id: int,
) -> JournalEntry:
    """Dr Depreciation Expense — Cr Accumulated Depreciation."""
    expense = await system_account(db, asset.tenant_id, "depreciation_expense")
    accum = await system_account(db, asset.tenant_id, "accumulated_depreciation")
    return await create_journal(
        db, asset.tenant_id,
        entry_date=through_date,
        memo=f"Depreciation — {asset.name} ({asset.asset_code})",
        lines=[
            {"account_id": expense.id, "debit": amount,
             "description": asset.name},
            {"account_id": accum.id, "credit": amount,
             "description": asset.name},
        ],
        source_type="depreciation",
        source_id=asset.id,
        created_by_id=user_id,
    )


async def post_asset_disposal(
    db: AsyncSession, asset: FixedAsset, proceeds: Decimal,
    proceeds_account_id: int | None, disposal_date: date, user_id: int,
) -> JournalEntry:
    """
    Remove the asset and its accumulated depreciation from the books, record
    the proceeds, and book the gain or loss on disposal.
    """
    accum = await system_account(db, asset.tenant_id, "accumulated_depreciation")
    gain_loss = await system_account(db, asset.tenant_id, "disposal_gain_loss")
    cost = Decimal(asset.purchase_cost)
    acc_dep = Decimal(asset.accumulated_depreciation or 0)
    book_value = cost - acc_dep
    difference = proceeds - book_value   # positive = gain, negative = loss

    lines = [
        {"account_id": accum.id, "debit": acc_dep,
         "description": f"Accumulated depreciation — {asset.name}"},
        {"account_id": asset.asset_account_id, "credit": cost,
         "description": f"Cost of {asset.name} removed"},
    ]
    if proceeds > 0 and proceeds_account_id:
        lines.append({
            "account_id": proceeds_account_id, "debit": proceeds,
            "description": "Disposal proceeds",
        })
    if difference > 0:
        lines.append({"account_id": gain_loss.id, "credit": difference,
                      "description": "Gain on disposal"})
    elif difference < 0:
        lines.append({"account_id": gain_loss.id, "debit": -difference,
                      "description": "Loss on disposal"})

    return await create_journal(
        db, asset.tenant_id,
        entry_date=disposal_date,
        memo=f"Asset disposed — {asset.name} ({asset.asset_code})",
        lines=lines,
        source_type="asset_disposal",
        source_id=asset.id,
        created_by_id=user_id,
    )


# ---------------------------------------------------------------------------
# Statements — everything below reads posted lines only
# ---------------------------------------------------------------------------
async def _posted_totals(
    db: AsyncSession,
    tenant_id: int,
    *,
    start: date | None = None,
    end: date | None = None,
) -> dict[int, dict[str, Decimal]]:
    """Per-account summed debits and credits from posted entries."""
    q = (
        select(
            JournalLine.account_id,
            func.coalesce(func.sum(JournalLine.debit), 0),
            func.coalesce(func.sum(JournalLine.credit), 0),
        )
        .join(JournalEntry, JournalEntry.id == JournalLine.entry_id)
        .where(
            JournalLine.tenant_id == tenant_id,
            JournalEntry.status == JournalStatus.POSTED,
        )
        .group_by(JournalLine.account_id)
    )
    if start:
        q = q.where(JournalEntry.entry_date >= start)
    if end:
        q = q.where(JournalEntry.entry_date <= end)
    return {
        r[0]: {"debit": Decimal(r[1]), "credit": Decimal(r[2])}
        for r in (await db.execute(q)).all()
    }


async def trial_balance(
    db: AsyncSession, tenant_id: int,
    start: date | None = None, end: date | None = None,
) -> dict:
    """Every account with its summed debits and credits; must foot to equal."""
    await ensure_chart_of_accounts(db, tenant_id)
    accounts = (await db.execute(
        select(Account).where(
            Account.tenant_id == tenant_id, Account.active == True,  # noqa: E712
        ).order_by(Account.code)
    )).scalars().all()
    totals = await _posted_totals(db, tenant_id, start=start, end=end)
    rows = []
    total_debit = total_credit = ZERO
    for account in accounts:
        t = totals.get(account.id, {"debit": ZERO, "credit": ZERO})
        if t["debit"] == 0 and t["credit"] == 0:
            continue
        rows.append({
            "account_id": account.id, "code": account.code,
            "name": account.name, "type": account.type.value,
            "debit": t["debit"], "credit": t["credit"],
        })
        total_debit += t["debit"]
        total_credit += t["credit"]
    return {"rows": rows, "total_debit": total_debit, "total_credit": total_credit}


async def profit_and_loss(
    db: AsyncSession, tenant_id: int,
    start: date | None = None, end: date | None = None,
) -> dict:
    """Income minus expenses for a period — the school's surplus or deficit."""
    await ensure_chart_of_accounts(db, tenant_id)
    accounts = (await db.execute(
        select(Account).where(Account.tenant_id == tenant_id)
    )).scalars().all()
    totals = await _posted_totals(db, tenant_id, start=start, end=end)

    income_rows, expense_rows = [], []
    total_income = total_expense = ZERO
    for account in accounts:
        t = totals.get(account.id)
        if not t:
            continue
        if account.type == AccountType.INCOME:
            amount = t["credit"] - t["debit"]
            if amount:
                income_rows.append({
                    "account_id": account.id, "code": account.code,
                    "name": account.name, "amount": amount,
                })
                total_income += amount
        elif account.type == AccountType.EXPENSE:
            amount = t["debit"] - t["credit"]
            if amount:
                expense_rows.append({
                    "account_id": account.id, "code": account.code,
                    "name": account.name, "amount": amount,
                })
                total_expense += amount
    income_rows.sort(key=lambda r: r["code"])
    expense_rows.sort(key=lambda r: r["code"])
    return {
        "income": income_rows, "expenses": expense_rows,
        "total_income": total_income, "total_expenses": total_expense,
        "net_surplus": total_income - total_expense,
    }


async def balance_sheet(
    db: AsyncSession, tenant_id: int, as_of: date | None = None
) -> dict:
    """
    Assets = liabilities + equity at a point in time. The period's surplus is
    folded into equity, as it would be after year-end closing entries.
    """
    await ensure_chart_of_accounts(db, tenant_id)
    accounts = (await db.execute(
        select(Account).where(Account.tenant_id == tenant_id)
    )).scalars().all()
    totals = await _posted_totals(db, tenant_id, end=as_of)

    sections: dict[str, list[dict]] = {"asset": [], "liability": [], "equity": []}
    sums = {"asset": ZERO, "liability": ZERO, "equity": ZERO}
    net_surplus = ZERO
    for account in accounts:
        t = totals.get(account.id)
        if not t:
            continue
        if account.type == AccountType.ASSET:
            balance = t["debit"] - t["credit"]
            if balance:
                sections["asset"].append({
                    "account_id": account.id, "code": account.code,
                    "name": account.name, "balance": balance,
                })
                sums["asset"] += balance
        elif account.type in (AccountType.LIABILITY, AccountType.EQUITY):
            balance = t["credit"] - t["debit"]
            if balance:
                key = account.type.value
                sections[key].append({
                    "account_id": account.id, "code": account.code,
                    "name": account.name, "balance": balance,
                })
                sums[key] += balance
        elif account.type == AccountType.INCOME:
            net_surplus += t["credit"] - t["debit"]
        elif account.type == AccountType.EXPENSE:
            net_surplus -= t["debit"] - t["credit"]
    for rows in sections.values():
        rows.sort(key=lambda r: r["code"])
    return {
        "assets": sections["asset"],
        "liabilities": sections["liability"],
        "equity": sections["equity"],
        "total_assets": sums["asset"],
        "total_liabilities": sums["liability"],
        "total_equity": sums["equity"],
        "net_surplus": net_surplus,
        "equity_plus_surplus": sums["equity"] + net_surplus,
    }


async def account_balances(db: AsyncSession, tenant_id: int) -> list[dict]:
    """Signed balance per account in its natural direction (dashboard cards)."""
    await ensure_chart_of_accounts(db, tenant_id)
    accounts = (await db.execute(
        select(Account).where(
            Account.tenant_id == tenant_id, Account.active == True,  # noqa: E712
        ).order_by(Account.code)
    )).scalars().all()
    totals = await _posted_totals(db, tenant_id)
    out = []
    for account in accounts:
        t = totals.get(account.id, {"debit": ZERO, "credit": ZERO})
        if account.type in (AccountType.ASSET, AccountType.EXPENSE):
            balance = t["debit"] - t["credit"]
        else:
            balance = t["credit"] - t["debit"]
        out.append({
            "account_id": account.id, "code": account.code,
            "name": account.name, "type": account.type.value,
            "system_key": account.system_key, "balance": balance,
        })
    return out
