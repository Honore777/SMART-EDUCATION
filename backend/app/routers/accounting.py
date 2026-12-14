"""
Accounting router.

A full double-entry ledger for the school: chart of accounts, fiscal periods,
journal entries, expenses, the fixed-asset register with depreciation, and the
derived financial statements (trial balance, P&L, balance sheet, general
ledger). Business events elsewhere (fee assessments, payments) post into the
same books through app.ledger.
"""
from datetime import date, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func

from app import ledger, schemas
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db
from app.models import (
    Account, AccountType, DepreciationMethod, Expense, ExpenseStatus,
    FeeStructure, FiscalPeriod, FixedAsset, AssetStatus, JournalEntry,
    JournalLine, JournalStatus, User,
)
from app.pagination import PageParams, page_params, build_page
from app.audit import record_audit

router = APIRouter(prefix="/accounting", tags=["Accounting"])

ACCOUNTING_ROLES = ("owner", "admin", "finance")


def _http(exc: ledger.PostingError) -> HTTPException:
    return HTTPException(status_code=400, detail=str(exc))


def _entry_out(entry: JournalEntry, accounts: dict[int, Account]) -> schemas.JournalEntryOut:
    lines = [
        schemas.JournalLineOut(
            id=l.id, account_id=l.account_id,
            account_code=accounts[l.account_id].code if l.account_id in accounts else None,
            account_name=accounts[l.account_id].name if l.account_id in accounts else None,
            description=l.description, debit=l.debit, credit=l.credit,
        )
        for l in entry.lines
    ]
    return schemas.JournalEntryOut(
        id=entry.id, entry_number=entry.entry_number,
        entry_date=entry.entry_date, memo=entry.memo,
        status=entry.status.value, source_type=entry.source_type,
        source_id=entry.source_id, reversal_of_id=entry.reversal_of_id,
        posted_at=entry.posted_at, created_at=entry.created_at,
        total_debit=sum(Decimal(l.debit) for l in entry.lines),
        total_credit=sum(Decimal(l.credit) for l in entry.lines),
        lines=lines,
    )


async def _accounts_map(db: AsyncSession, tenant_id: int) -> dict[int, Account]:
    rows = (await db.execute(
        select(Account).where(Account.tenant_id == tenant_id)
    )).scalars().all()
    return {a.id: a for a in rows}


async def _get_account(db: AsyncSession, tenant_id: int, account_id: int) -> Account:
    account = await db.get(Account, account_id)
    if not account or account.tenant_id != tenant_id:
        raise HTTPException(status_code=404, detail="Account not found")
    return account


# ---------------------------------------------------------------------------
# Chart of accounts
# ---------------------------------------------------------------------------
@router.get("/accounts", response_model=list[schemas.AccountOut])
async def list_accounts(
    include_inactive: bool = False,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """The school's chart of accounts, seeded on first use."""
    await ledger.ensure_chart_of_accounts(db, token.tenant_id)
    await db.commit()
    q = select(Account).where(Account.tenant_id == token.tenant_id)
    if not include_inactive:
        q = q.where(Account.active == True)  # noqa: E712
    rows = (await db.execute(q.order_by(Account.code))).scalars().all()
    return rows


@router.get("/accounts/balances", response_model=list[schemas.AccountBalance])
async def account_balances(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Every active account with its current signed balance."""
    return await ledger.account_balances(db, token.tenant_id)


@router.post("/accounts", response_model=schemas.AccountOut, status_code=201)
async def create_account(
    payload: schemas.AccountCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Add a custom account (e.g. a sub-account like '1510 Computers')."""
    await ledger.ensure_chart_of_accounts(db, token.tenant_id)
    try:
        acct_type = AccountType(payload.type.lower())
    except ValueError:
        raise HTTPException(status_code=400, detail="Type must be asset, liability, equity, income or expense")

    dupe = (await db.execute(
        select(Account.id).where(
            Account.tenant_id == token.tenant_id, Account.code == payload.code,
        )
    )).scalar_one_or_none()
    if dupe:
        raise HTTPException(status_code=400, detail=f"Account code {payload.code} is already used")
    if payload.parent_id:
        await _get_account(db, token.tenant_id, payload.parent_id)

    account = Account(
        tenant_id=token.tenant_id, code=payload.code.strip(),
        name=payload.name.strip(), type=acct_type, parent_id=payload.parent_id,
    )
    db.add(account)
    await db.flush()
    await record_audit(
        db, token, action="accounting.account.create",
        entity_type="account", entity_id=account.id,
        summary=f"Created account {account.code} {account.name}",
        request=request,
    )
    await db.commit()
    await db.refresh(account)
    return account


@router.patch("/accounts/{account_id}", response_model=schemas.AccountOut)
async def update_account(
    account_id: int,
    payload: schemas.AccountUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """
    Edit an account. Codes and parents may be changed freely (lines reference
    the account's id, not its code); retyping is only allowed while the
    account has no journal lines, since it changes how statements group it.
    System accounts may only be renamed — their code, type, and status are
    the wiring automatic postings rely on.
    """
    account = await _get_account(db, token.tenant_id, account_id)
    changes: list[str] = []

    if payload.name is not None:
        account.name = payload.name.strip()
        changes.append("name")
    if payload.code is not None and payload.code.strip() != account.code:
        if account.system_key:
            raise HTTPException(status_code=400, detail="System account codes cannot be changed")
        code = payload.code.strip()
        dupe = (await db.execute(
            select(Account.id).where(
                Account.tenant_id == token.tenant_id,
                Account.code == code, Account.id != account_id,
            )
        )).scalar_one_or_none()
        if dupe:
            raise HTTPException(status_code=400, detail=f"Account code {code} is already used")
        account.code = code
        changes.append("code")
    if payload.type is not None:
        try:
            new_type = AccountType(payload.type.lower())
        except ValueError:
            raise HTTPException(status_code=400, detail="Type must be asset, liability, equity, income or expense")
        if new_type != account.type:
            if account.system_key:
                raise HTTPException(status_code=400, detail="System account types cannot be changed")
            used = (await db.execute(
                select(JournalLine.id).where(JournalLine.account_id == account_id).limit(1)
            )).scalar_one_or_none()
            if used:
                raise HTTPException(
                    status_code=400,
                    detail="This account has journal lines — its type is fixed",
                )
            account.type = new_type
            changes.append("type")
    if payload.parent_id is not None:
        if payload.parent_id == account_id:
            raise HTTPException(status_code=400, detail="An account cannot be its own parent")
        if payload.parent_id:
            await _get_account(db, token.tenant_id, payload.parent_id)
        account.parent_id = payload.parent_id or None
        changes.append("parent")
    if payload.active is not None:
        if account.system_key and not payload.active:
            raise HTTPException(
                status_code=400,
                detail="System accounts cannot be deactivated — automatic postings rely on them",
            )
        account.active = payload.active
        changes.append("active")
    await record_audit(
        db, token, action="accounting.account.update",
        entity_type="account", entity_id=account.id,
        summary=f"Updated account {account.code} {account.name} ({', '.join(changes) or 'no change'})",
        request=request,
    )
    await db.commit()
    await db.refresh(account)
    return account


@router.delete("/accounts/{account_id}", status_code=204)
async def delete_account(
    account_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Delete a custom account that has never been posted to."""
    account = await _get_account(db, token.tenant_id, account_id)
    if account.system_key:
        raise HTTPException(status_code=400, detail="System accounts cannot be deleted")
    used = (await db.execute(
        select(JournalLine.id).where(JournalLine.account_id == account_id).limit(1)
    )).scalar_one_or_none()
    if used:
        raise HTTPException(
            status_code=400,
            detail="This account has journal lines — deactivate it instead of deleting",
        )
    await record_audit(
        db, token, action="accounting.account.delete",
        entity_type="account", entity_id=account.id,
        summary=f"Deleted account {account.code} {account.name}",
        request=request,
    )
    await db.delete(account)
    await db.commit()


# ---------------------------------------------------------------------------
# Fiscal periods
# ---------------------------------------------------------------------------
@router.get("/periods", response_model=list[schemas.FiscalPeriodOut])
async def list_periods(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    rows = (await db.execute(
        select(FiscalPeriod)
        .where(FiscalPeriod.tenant_id == token.tenant_id)
        .order_by(FiscalPeriod.start_date.desc())
    )).scalars().all()
    return rows


@router.post("/periods", response_model=schemas.FiscalPeriodOut, status_code=201)
async def create_period(
    payload: schemas.FiscalPeriodCreate,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    if payload.end_date <= payload.start_date:
        raise HTTPException(status_code=400, detail="The end date must be after the start date")
    overlap = (await db.execute(
        select(FiscalPeriod.id).where(
            FiscalPeriod.tenant_id == token.tenant_id,
            FiscalPeriod.start_date <= payload.end_date,
            FiscalPeriod.end_date >= payload.start_date,
        )
    )).scalar_one_or_none()
    if overlap:
        raise HTTPException(status_code=400, detail="This period overlaps an existing fiscal period")
    period = FiscalPeriod(
        tenant_id=token.tenant_id, name=payload.name,
        start_date=payload.start_date, end_date=payload.end_date,
    )
    db.add(period)
    await db.commit()
    await db.refresh(period)
    return period


@router.post("/periods/{period_id}/close", response_model=schemas.FiscalPeriodOut)
async def close_period(
    period_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin")),
):
    """Lock a period — no more entries can be posted into it."""
    period = await db.get(FiscalPeriod, period_id)
    if not period or period.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Fiscal period not found")
    period.status = "closed"
    period.closed_by_id = int(token.sub)
    period.closed_at = datetime.utcnow()
    await record_audit(
        db, token, action="accounting.period.close",
        entity_type="fiscal_period", entity_id=period.id,
        summary=f"Closed fiscal period {period.name}",
        request=request,
    )
    await db.commit()
    await db.refresh(period)
    return period


@router.post("/periods/{period_id}/reopen", response_model=schemas.FiscalPeriodOut)
async def reopen_period(
    period_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner")),
):
    """Reopen a closed period — owner only, fully audited."""
    period = await db.get(FiscalPeriod, period_id)
    if not period or period.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Fiscal period not found")
    period.status = "open"
    period.closed_by_id = None
    period.closed_at = None
    await record_audit(
        db, token, action="accounting.period.reopen",
        entity_type="fiscal_period", entity_id=period.id,
        summary=f"Reopened fiscal period {period.name}",
        request=request,
    )
    await db.commit()
    await db.refresh(period)
    return period


# ---------------------------------------------------------------------------
# Journal entries
# ---------------------------------------------------------------------------
@router.get("/journals")
async def list_journals(
    status: str | None = None,
    source_type: str | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    params: PageParams = Depends(page_params),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """The journal register — every entry with its lines, newest first."""
    q = select(JournalEntry).where(JournalEntry.tenant_id == token.tenant_id)
    if status:
        q = q.where(JournalEntry.status == status)
    if source_type:
        q = q.where(JournalEntry.source_type == source_type)
    if start_date:
        q = q.where(JournalEntry.entry_date >= start_date)
    if end_date:
        q = q.where(JournalEntry.entry_date <= end_date)
    q = q.order_by(JournalEntry.entry_date.desc(), JournalEntry.id.desc())

    total = (await db.execute(
        select(func.count()).select_from(q.order_by(None).subquery())
    )).scalar() or 0
    entries = (await db.execute(
        q.limit(params.page_size).offset(params.offset)
    )).scalars().all()
    accounts = await _accounts_map(db, token.tenant_id)
    return build_page([_entry_out(e, accounts) for e in entries], total, params)


@router.get("/journals/{entry_id}", response_model=schemas.JournalEntryOut)
async def get_journal(
    entry_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    entry = await db.get(JournalEntry, entry_id)
    if not entry or entry.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Journal entry not found")
    return _entry_out(entry, await _accounts_map(db, token.tenant_id))


@router.post("/journals", response_model=schemas.JournalEntryOut, status_code=201)
async def create_journal(
    payload: schemas.JournalEntryCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """A manual journal entry — adjustments, accruals, transfers."""
    accounts = await _accounts_map(db, token.tenant_id)
    for line in payload.lines:
        account = accounts.get(line.account_id)
        if not account:
            raise HTTPException(status_code=404, detail=f"Account {line.account_id} not found")
        if not account.active:
            raise HTTPException(status_code=400, detail=f"Account {account.code} is inactive")
    try:
        entry = await ledger.create_journal(
            db, token.tenant_id,
            entry_date=payload.entry_date or date.today(),
            memo=payload.memo,
            lines=[l.model_dump() for l in payload.lines],
            source_type="manual",
            created_by_id=int(token.sub),
            post=payload.post,
        )
    except ledger.PostingError as exc:
        raise _http(exc)
    await record_audit(
        db, token, action="accounting.journal.create",
        entity_type="journal_entry", entity_id=entry.id,
        summary=f"Journal {entry.entry_number}: {entry.memo or 'manual entry'}",
        request=request,
    )
    await db.commit()
    return _entry_out(entry, accounts)


@router.post("/journals/{entry_id}/post", response_model=schemas.JournalEntryOut)
async def post_journal(
    entry_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    entry = await db.get(JournalEntry, entry_id)
    if not entry or entry.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Journal entry not found")
    try:
        await ledger.post_journal(db, entry, int(token.sub))
    except ledger.PostingError as exc:
        raise _http(exc)
    await record_audit(
        db, token, action="accounting.journal.post",
        entity_type="journal_entry", entity_id=entry.id,
        summary=f"Posted journal {entry.entry_number}",
        request=request,
    )
    await db.commit()
    return _entry_out(entry, await _accounts_map(db, token.tenant_id))


@router.post("/journals/{entry_id}/reverse", response_model=schemas.JournalEntryOut, status_code=201)
async def reverse_journal(
    entry_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Reverse a posted entry — the only way to undo one already in the books."""
    entry = await db.get(JournalEntry, entry_id)
    if not entry or entry.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Journal entry not found")
    try:
        reversal = await ledger.reverse_journal(db, entry, user_id=int(token.sub))
    except ledger.PostingError as exc:
        raise _http(exc)
    await record_audit(
        db, token, action="accounting.journal.reverse",
        entity_type="journal_entry", entity_id=entry.id,
        summary=f"Reversed journal {entry.entry_number} via {reversal.entry_number}",
        request=request,
    )
    await db.commit()
    return _entry_out(reversal, await _accounts_map(db, token.tenant_id))


@router.post("/journals/{entry_id}/void", response_model=schemas.JournalEntryOut)
async def void_journal(
    entry_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Discard a draft entry. Posted entries must be reversed instead."""
    entry = await db.get(JournalEntry, entry_id)
    if not entry or entry.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Journal entry not found")
    if entry.status != JournalStatus.DRAFT:
        raise HTTPException(status_code=400, detail="Only draft entries can be voided — reverse posted ones")
    entry.status = JournalStatus.VOID
    await record_audit(
        db, token, action="accounting.journal.void",
        entity_type="journal_entry", entity_id=entry.id,
        summary=f"Voided draft {entry.entry_number}",
        request=request,
    )
    await db.commit()
    return _entry_out(entry, await _accounts_map(db, token.tenant_id))


# ---------------------------------------------------------------------------
# Expenses
# ---------------------------------------------------------------------------
def _expense_out(expense: Expense, accounts: dict[int, Account], user_name: str | None) -> schemas.ExpenseOut:
    ea = accounts.get(expense.expense_account_id)
    pa = accounts.get(expense.paid_from_account_id) if expense.paid_from_account_id else None
    return schemas.ExpenseOut(
        id=expense.id,
        expense_account_id=expense.expense_account_id,
        expense_account_name=f"{ea.code} {ea.name}" if ea else None,
        paid_from_account_id=expense.paid_from_account_id,
        paid_from_account_name=f"{pa.code} {pa.name}" if pa else None,
        supplier=expense.supplier, description=expense.description,
        amount=expense.amount, expense_date=expense.expense_date,
        reference=expense.reference, status=expense.status.value,
        recorded_by=user_name, created_at=expense.created_at,
    )


@router.get("/expenses")
async def list_expenses(
    status: str | None = None,
    params: PageParams = Depends(page_params),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    q = select(Expense, User).outerjoin(User, User.id == Expense.recorded_by_id).where(
        Expense.tenant_id == token.tenant_id
    )
    if status:
        q = q.where(Expense.status == status)
    q = q.order_by(Expense.expense_date.desc(), Expense.id.desc())
    total = (await db.execute(
        select(func.count()).select_from(q.order_by(None).subquery())
    )).scalar() or 0
    rows = (await db.execute(q.limit(params.page_size).offset(params.offset))).all()
    accounts = await _accounts_map(db, token.tenant_id)
    return build_page(
        [_expense_out(e, accounts, u.full_name if u else None) for e, u in rows],
        total, params,
    )


@router.post("/expenses", response_model=schemas.ExpenseOut, status_code=201)
async def create_expense(
    payload: schemas.ExpenseCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """
    Record a cost. With `paid_from_account_id` it posts paid immediately;
    without it the expense sits in Accounts Payable until settled.
    """
    if payload.amount <= 0:
        raise HTTPException(status_code=400, detail="The amount must be greater than zero")
    expense_account = await _get_account(db, token.tenant_id, payload.expense_account_id)
    if expense_account.type != AccountType.EXPENSE:
        raise HTTPException(status_code=400, detail="Pick an expense-type account for the cost")
    if payload.paid_from_account_id:
        paid_from = await _get_account(db, token.tenant_id, payload.paid_from_account_id)
        if paid_from.type != AccountType.ASSET:
            raise HTTPException(status_code=400, detail="Payment must come from a cash-type asset account")

    expense = Expense(
        tenant_id=token.tenant_id,
        expense_account_id=payload.expense_account_id,
        paid_from_account_id=payload.paid_from_account_id,
        supplier=payload.supplier,
        description=payload.description.strip(),
        amount=payload.amount,
        expense_date=payload.expense_date or date.today(),
        reference=payload.reference,
        status=ExpenseStatus.PAID if payload.paid_from_account_id else ExpenseStatus.PAYABLE,
        recorded_by_id=int(token.sub),
    )
    db.add(expense)
    await db.flush()
    try:
        entry = await ledger.post_expense(db, expense, int(token.sub))
    except ledger.PostingError as exc:
        raise _http(exc)
    expense.journal_entry_id = entry.id
    await record_audit(
        db, token, action="accounting.expense.create",
        entity_type="expense", entity_id=expense.id,
        summary=f"Expense {expense.description}: {expense.amount}",
        request=request,
    )
    await db.commit()
    user = await db.get(User, int(token.sub))
    return _expense_out(expense, await _accounts_map(db, token.tenant_id),
                       user.full_name if user else None)


@router.post("/expenses/{expense_id}/settle", response_model=schemas.ExpenseOut)
async def settle_expense(
    expense_id: int,
    payload: schemas.ExpenseSettle,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Pay an expense that was recorded on credit (clears Accounts Payable)."""
    expense = await db.get(Expense, expense_id)
    if not expense or expense.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Expense not found")
    if expense.status != ExpenseStatus.PAYABLE:
        raise HTTPException(status_code=400, detail="Only unpaid (payable) expenses can be settled")
    paid_from = await _get_account(db, token.tenant_id, payload.paid_from_account_id)
    if paid_from.type != AccountType.ASSET:
        raise HTTPException(status_code=400, detail="Payment must come from a cash-type asset account")

    try:
        entry = await ledger.post_expense_settlement(
            db, expense, payload.paid_from_account_id,
            payload.settlement_date or date.today(), int(token.sub),
        )
    except ledger.PostingError as exc:
        raise _http(exc)
    expense.status = ExpenseStatus.PAID
    expense.paid_from_account_id = payload.paid_from_account_id
    expense.settlement_journal_entry_id = entry.id
    await record_audit(
        db, token, action="accounting.expense.settle",
        entity_type="expense", entity_id=expense.id,
        summary=f"Settled expense {expense.description}",
        request=request,
    )
    await db.commit()
    user = await db.get(User, expense.recorded_by_id)
    return _expense_out(expense, await _accounts_map(db, token.tenant_id),
                       user.full_name if user else None)


@router.post("/expenses/{expense_id}/cancel", response_model=schemas.ExpenseOut)
async def cancel_expense(
    expense_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Cancel an expense by reversing its posting — the trail stays visible."""
    expense = await db.get(Expense, expense_id)
    if not expense or expense.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Expense not found")
    if expense.status == ExpenseStatus.CANCELLED:
        raise HTTPException(status_code=400, detail="This expense is already cancelled")
    try:
        await ledger.reverse_source_entries(
            db, token.tenant_id, "expense", expense.id, int(token.sub)
        )
    except ledger.PostingError as exc:
        raise _http(exc)
    expense.status = ExpenseStatus.CANCELLED
    await record_audit(
        db, token, action="accounting.expense.cancel",
        entity_type="expense", entity_id=expense.id,
        summary=f"Cancelled expense {expense.description}",
        request=request,
    )
    await db.commit()
    user = await db.get(User, expense.recorded_by_id)
    return _expense_out(expense, await _accounts_map(db, token.tenant_id),
                       user.full_name if user else None)


# ---------------------------------------------------------------------------
# Fixed assets & depreciation
# ---------------------------------------------------------------------------
def _asset_out(asset: FixedAsset, account_name: str | None) -> schemas.FixedAssetOut:
    return schemas.FixedAssetOut(
        id=asset.id, name=asset.name, asset_code=asset.asset_code,
        asset_account_id=asset.asset_account_id,
        asset_account_name=account_name,
        purchase_date=asset.purchase_date, purchase_cost=asset.purchase_cost,
        salvage_value=asset.salvage_value,
        useful_life_months=asset.useful_life_months,
        depreciation_method=asset.depreciation_method.value,
        depreciation_rate=asset.depreciation_rate,
        funding_account_id=asset.funding_account_id,
        location=asset.location, supplier=asset.supplier,
        serial_number=asset.serial_number, note=asset.note,
        accumulated_depreciation=asset.accumulated_depreciation,
        book_value=Decimal(asset.purchase_cost) - Decimal(asset.accumulated_depreciation or 0),
        monthly_depreciation=ledger.monthly_depreciation(asset) if asset.status == AssetStatus.ACTIVE else Decimal("0"),
        last_depreciation_date=asset.last_depreciation_date,
        status=asset.status.value,
        disposal_date=asset.disposal_date, disposal_amount=asset.disposal_amount,
        created_at=asset.created_at,
    )


@router.get("/assets", response_model=list[schemas.FixedAssetOut])
async def list_assets(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    assets = (await db.execute(
        select(FixedAsset)
        .where(FixedAsset.tenant_id == token.tenant_id)
        .order_by(FixedAsset.asset_code)
    )).scalars().all()
    accounts = await _accounts_map(db, token.tenant_id)
    return [_asset_out(a, accounts[a.asset_account_id].name if a.asset_account_id in accounts else None)
            for a in assets]


@router.post("/assets", response_model=schemas.FixedAssetOut, status_code=201)
async def create_asset(
    payload: schemas.FixedAssetCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Register a fixed asset — posts Dr Asset / Cr funding (or Payable)."""
    if payload.purchase_cost <= 0:
        raise HTTPException(status_code=400, detail="The purchase cost must be greater than zero")
    if payload.useful_life_months <= 0:
        raise HTTPException(status_code=400, detail="The useful life must be at least one month")
    if Decimal(payload.salvage_value) >= Decimal(payload.purchase_cost):
        raise HTTPException(status_code=400, detail="Salvage value must be below the purchase cost")
    try:
        method = DepreciationMethod(payload.depreciation_method)
    except ValueError:
        raise HTTPException(status_code=400, detail="Method must be straight_line or reducing_balance")
    if payload.depreciation_rate is not None and (
        Decimal(payload.depreciation_rate) <= 0 or Decimal(payload.depreciation_rate) > 100
    ):
        raise HTTPException(status_code=400, detail="Depreciation rate must be between 0 and 100 %/year")

    asset_account_id = payload.asset_account_id
    if asset_account_id:
        acct = await _get_account(db, token.tenant_id, asset_account_id)
        if acct.type != AccountType.ASSET:
            raise HTTPException(status_code=400, detail="The asset account must be an asset-type account")
    else:
        acct = await ledger.system_account(db, token.tenant_id, "fixed_assets")
        asset_account_id = acct.id
    if payload.funding_account_id:
        funding = await _get_account(db, token.tenant_id, payload.funding_account_id)
        if funding.type != AccountType.ASSET:
            raise HTTPException(status_code=400, detail="Funding must come from a cash-type asset account")

    asset_code = (payload.asset_code or "").strip()
    if not asset_code:
        count = (await db.execute(
            select(func.count(FixedAsset.id)).where(FixedAsset.tenant_id == token.tenant_id)
        )).scalar() or 0
        asset_code = f"AST-{count + 1:04d}"
    dupe = (await db.execute(
        select(FixedAsset.id).where(
            FixedAsset.tenant_id == token.tenant_id,
            FixedAsset.asset_code == asset_code,
        )
    )).scalar_one_or_none()
    if dupe:
        raise HTTPException(status_code=400, detail=f"Asset code {asset_code} is already used")

    asset = FixedAsset(
        tenant_id=token.tenant_id, name=payload.name.strip(),
        asset_code=asset_code, asset_account_id=asset_account_id,
        purchase_date=payload.purchase_date, purchase_cost=payload.purchase_cost,
        salvage_value=payload.salvage_value,
        useful_life_months=payload.useful_life_months,
        depreciation_method=method,
        depreciation_rate=payload.depreciation_rate,
        funding_account_id=payload.funding_account_id,
        location=payload.location, supplier=payload.supplier,
        serial_number=payload.serial_number, note=payload.note,
        created_by_id=int(token.sub),
    )
    db.add(asset)
    await db.flush()
    try:
        entry = await ledger.post_asset_purchase(db, asset, int(token.sub))
    except ledger.PostingError as exc:
        raise _http(exc)
    asset.purchase_journal_entry_id = entry.id
    await record_audit(
        db, token, action="accounting.asset.create",
        entity_type="fixed_asset", entity_id=asset.id,
        summary=f"Registered asset {asset.asset_code} {asset.name} at {asset.purchase_cost}",
        request=request,
    )
    await db.commit()
    accounts = await _accounts_map(db, token.tenant_id)
    return _asset_out(asset, accounts[asset.asset_account_id].name if asset.asset_account_id in accounts else None)


def _depreciation_base(asset: FixedAsset) -> date:
    return asset.last_depreciation_date or asset.purchase_date


def _months_between(base: date, through: date) -> int:
    """Whole calendar months after `base`'s month up to and incl. `through`'s."""
    return (through.year - base.year) * 12 + (through.month - base.month)


async def _depreciate_asset(
    db: AsyncSession, asset: FixedAsset, through_date: date, user_id: int
) -> Decimal:
    """Post one journal covering every un-depreciated month to `through_date`."""
    if asset.status != AssetStatus.ACTIVE:
        return Decimal("0")
    months = _months_between(_depreciation_base(asset), through_date)
    if months <= 0:
        return Decimal("0")
    monthly = ledger.monthly_depreciation(asset)
    amount = min(monthly * months, Decimal(asset.purchase_cost)
                 - Decimal(asset.salvage_value or 0)
                 - Decimal(asset.accumulated_depreciation or 0))
    if amount <= 0:
        return Decimal("0")
    await ledger.post_depreciation(db, asset, amount, through_date, user_id)
    asset.accumulated_depreciation = Decimal(asset.accumulated_depreciation or 0) + amount
    asset.last_depreciation_date = through_date
    remaining = Decimal(asset.purchase_cost) - Decimal(asset.salvage_value or 0) \
        - Decimal(asset.accumulated_depreciation)
    if remaining <= 0:
        asset.status = AssetStatus.FULLY_DEPRECIATED
    return amount


@router.post("/assets/{asset_id}/depreciate")
async def depreciate_asset(
    asset_id: int,
    payload: schemas.DepreciationRun,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Catch depreciation up on one asset through a given month-end."""
    asset = await db.get(FixedAsset, asset_id)
    if not asset or asset.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Asset not found")
    try:
        amount = await _depreciate_asset(db, asset, payload.through_date, int(token.sub))
    except ledger.PostingError as exc:
        raise _http(exc)
    if amount <= 0:
        return {"posted": 0, "detail": "Nothing to depreciate for that period"}
    await record_audit(
        db, token, action="accounting.asset.depreciate",
        entity_type="fixed_asset", entity_id=asset.id,
        summary=f"Depreciated {asset.asset_code} by {amount} through {payload.through_date}",
        request=request,
    )
    await db.commit()
    return {"posted": amount, "asset_id": asset.id}


@router.post("/assets/depreciate-all")
async def depreciate_all(
    payload: schemas.DepreciationRun,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """The period-end run: catches every active asset up to a month-end."""
    assets = (await db.execute(
        select(FixedAsset).where(
            FixedAsset.tenant_id == token.tenant_id,
            FixedAsset.status == AssetStatus.ACTIVE,
        )
    )).scalars().all()
    total = Decimal("0")
    processed = 0
    for asset in assets:
        try:
            amount = await _depreciate_asset(db, asset, payload.through_date, int(token.sub))
        except ledger.PostingError as exc:
            raise _http(exc)
        if amount > 0:
            total += amount
            processed += 1
    await record_audit(
        db, token, action="accounting.asset.depreciate_all",
        entity_type="fixed_asset", entity_id=None,
        summary=f"Depreciation run to {payload.through_date}: {processed} asset(s), {total} total",
        request=request,
    )
    await db.commit()
    return {"assets_processed": processed, "total_depreciation": total}


@router.post("/assets/{asset_id}/dispose", response_model=schemas.FixedAssetOut)
async def dispose_asset(
    asset_id: int,
    payload: schemas.DisposeAsset,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Sell or write off an asset — clears cost and accumulated depreciation."""
    asset = await db.get(FixedAsset, asset_id)
    if not asset or asset.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Asset not found")
    if asset.status == AssetStatus.DISPOSED:
        raise HTTPException(status_code=400, detail="This asset has already been disposed")
    if payload.proceeds > 0 and not payload.proceeds_account_id:
        raise HTTPException(status_code=400, detail="Pick the account the proceeds were received into")
    if payload.proceeds_account_id:
        acct = await _get_account(db, token.tenant_id, payload.proceeds_account_id)
        if acct.type != AccountType.ASSET:
            raise HTTPException(status_code=400, detail="Proceeds must go into a cash-type asset account")

    try:
        entry = await ledger.post_asset_disposal(
            db, asset, Decimal(payload.proceeds),
            payload.proceeds_account_id, payload.disposal_date, int(token.sub),
        )
    except ledger.PostingError as exc:
        raise _http(exc)
    asset.status = AssetStatus.DISPOSED
    asset.disposal_date = payload.disposal_date
    asset.disposal_amount = payload.proceeds
    asset.disposal_journal_entry_id = entry.id
    await record_audit(
        db, token, action="accounting.asset.dispose",
        entity_type="fixed_asset", entity_id=asset.id,
        summary=f"Disposed {asset.asset_code} for {payload.proceeds}",
        request=request,
    )
    await db.commit()
    accounts = await _accounts_map(db, token.tenant_id)
    return _asset_out(asset, accounts[asset.asset_account_id].name if asset.asset_account_id in accounts else None)


# ---------------------------------------------------------------------------
# Fee assessment — keeps the receivable aligned with billed fee structures
# ---------------------------------------------------------------------------
@router.post("/fees/{fee_id}/assess", status_code=200)
async def assess_fee(
    fee_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Post the un-posted receivable for one fee structure (e.g. new students)."""
    fee = await db.get(FeeStructure, fee_id)
    if not fee or fee.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Fee structure not found")
    try:
        entry = await ledger.post_fee_assessment(db, fee, int(token.sub))
    except ledger.PostingError as exc:
        raise _http(exc)
    await record_audit(
        db, token, action="accounting.fee.assess",
        entity_type="fee_structure", entity_id=fee.id,
        summary=f"Assessed fee {fee.description or fee.id}: "
                + (f"posted {entry.entry_number}" if entry else "already up to date"),
        request=request,
    )
    await db.commit()
    return {"posted": bool(entry), "entry_number": entry.entry_number if entry else None}


@router.post("/fees/assess-all", status_code=200)
async def assess_all_fees(
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Catch every fee structure's receivable up with current enrolment."""
    fees = (await db.execute(
        select(FeeStructure).where(FeeStructure.tenant_id == token.tenant_id)
    )).scalars().all()
    posted = 0
    for fee in fees:
        try:
            if await ledger.post_fee_assessment(db, fee, int(token.sub)):
                posted += 1
        except ledger.PostingError as exc:
            raise _http(exc)
    await record_audit(
        db, token, action="accounting.fee.assess_all",
        entity_type="fee_structure", entity_id=None,
        summary=f"Assessed all fees: {posted} journal entr(y/ies) posted",
        request=request,
    )
    await db.commit()
    return {"entries_posted": posted}


# ---------------------------------------------------------------------------
# Opening balances — the go-live migration entry
# ---------------------------------------------------------------------------
@router.post("/opening-balances", response_model=schemas.JournalEntryOut, status_code=201)
async def post_opening_balances(
    payload: schemas.OpeningBalanceCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """
    Bring the school's opening position into the books: bank, cash, mobile
    money, receivables, payables… Any imbalance plugs to Opening Balance
    Equity, exactly as a professional migration does.
    """
    accounts = await _accounts_map(db, token.tenant_id)
    if not payload.lines:
        raise HTTPException(status_code=400, detail="Enter at least one opening balance")

    lines = []
    net = Decimal("0")
    for item in payload.lines:
        account = accounts.get(item.account_id)
        if not account:
            raise HTTPException(status_code=404, detail=f"Account {item.account_id} not found")
        amount = Decimal(item.amount)
        if amount == 0:
            continue
        lines.append({
            "account_id": item.account_id,
            "debit": amount if amount > 0 else Decimal("0"),
            "credit": -amount if amount < 0 else Decimal("0"),
            "description": "Opening balance",
        })
        net += amount
    if not lines:
        raise HTTPException(status_code=400, detail="All amounts were zero")

    # The balancing figure — equity absorbs whatever the old books leave open.
    obe = await ledger.system_account(db, token.tenant_id, "opening_balance_equity")
    if net > 0:
        lines.append({"account_id": obe.id, "credit": net,
                      "description": "Opening balance equity (balancing figure)"})
    elif net < 0:
        lines.append({"account_id": obe.id, "debit": -net,
                      "description": "Opening balance equity (balancing figure)"})

    try:
        entry = await ledger.create_journal(
            db, token.tenant_id,
            entry_date=payload.as_of_date,
            memo=f"Opening balances as at {payload.as_of_date}",
            lines=lines,
            source_type="opening_balance",
            created_by_id=int(token.sub),
        )
    except ledger.PostingError as exc:
        raise _http(exc)
    await record_audit(
        db, token, action="accounting.opening_balances",
        entity_type="journal_entry", entity_id=entry.id,
        summary=f"Posted opening balances as at {payload.as_of_date} ({entry.entry_number})",
        request=request,
    )
    await db.commit()
    return _entry_out(entry, await _accounts_map(db, token.tenant_id))


@router.get("/opening-balances/status")
async def opening_balance_status(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Whether the go-live opening entry exists (and when it was posted)."""
    entries = (await db.execute(
        select(JournalEntry).where(
            JournalEntry.tenant_id == token.tenant_id,
            JournalEntry.source_type == "opening_balance",
            JournalEntry.status == JournalStatus.POSTED,
        ).order_by(JournalEntry.entry_date)
    )).scalars().all()
    return {
        "posted": bool(entries),
        "entries": [{"entry_number": e.entry_number, "entry_date": e.entry_date} for e in entries],
    }


# ---------------------------------------------------------------------------
# Financial statements
# ---------------------------------------------------------------------------
@router.get("/reports/trial-balance", response_model=schemas.TrialBalance)
async def report_trial_balance(
    start_date: date | None = None,
    end_date: date | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Debits = credits across every posted account — the books' integrity check."""
    return await ledger.trial_balance(db, token.tenant_id, start_date, end_date)


@router.get("/reports/profit-loss", response_model=schemas.ProfitLoss)
async def report_profit_loss(
    start_date: date | None = None,
    end_date: date | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Income minus expenses — the school's surplus or deficit for the period."""
    return await ledger.profit_and_loss(db, token.tenant_id, start_date, end_date)


@router.get("/reports/balance-sheet", response_model=schemas.BalanceSheet)
async def report_balance_sheet(
    as_of: date | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """Assets, liabilities and equity at a date; surplus folds into equity."""
    return await ledger.balance_sheet(db, token.tenant_id, as_of)


@router.get("/reports/general-ledger", response_model=list[schemas.GeneralLedgerLine])
async def report_general_ledger(
    account_id: int,
    start_date: date | None = None,
    end_date: date | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACCOUNTING_ROLES)),
):
    """One account's posted lines with a running balance."""
    account = await _get_account(db, token.tenant_id, account_id)
    q = (
        select(JournalLine, JournalEntry)
        .join(JournalEntry, JournalEntry.id == JournalLine.entry_id)
        .where(
            JournalLine.tenant_id == token.tenant_id,
            JournalLine.account_id == account_id,
            JournalEntry.status == JournalStatus.POSTED,
        )
        .order_by(JournalEntry.entry_date, JournalEntry.id, JournalLine.id)
    )
    if start_date:
        q = q.where(JournalEntry.entry_date >= start_date)
    if end_date:
        q = q.where(JournalEntry.entry_date <= end_date)
    rows = (await db.execute(q)).all()

    debit_natured = account.type in (AccountType.ASSET, AccountType.EXPENSE)
    running = Decimal("0")
    out = []
    for line, entry in rows:
        running += Decimal(line.debit) - Decimal(line.credit) if debit_natured \
            else Decimal(line.credit) - Decimal(line.debit)
        out.append(schemas.GeneralLedgerLine(
            entry_id=entry.id, entry_number=entry.entry_number,
            entry_date=entry.entry_date, memo=entry.memo,
            description=line.description,
            debit=line.debit, credit=line.credit, running_balance=running,
        ))
    return out
