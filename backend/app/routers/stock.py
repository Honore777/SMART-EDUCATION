"""
Stock / inventory router.

Tracks food and supplies (rice, beans, etc.). Records stock-in (purchases) and
stock-out (consumption), computes status, and forecasts how many days stock
will last. Only the store desk and school leadership may read or move stock.
"""
from datetime import date, timedelta
from decimal import Decimal
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func
from sqlalchemy.orm import aliased
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db
from app.models import StockItem, StockTransaction, User
from app.pagination import PageParams, page_params, build_page
from app.audit import record_audit
from app import schemas


router = APIRouter(prefix="/stock", tags=["Stock"])

# Stock is the store keeper's desk; the owner/admin may look over their
# shoulder. Other staff — and especially parents — have no reason to read it.
STOCK_ROLES = ("owner", "admin", "store")


def _item_status(item: StockItem) -> str:
    """Return in_stock / low / out based on quantity and reorder level."""
    if item.current_quantity <= 0:
        return "out"
    if item.current_quantity <= item.reorder_level:
        return "low"
    return "in_stock"


def _item_out(item: StockItem) -> schemas.StockItemOut:
    return schemas.StockItemOut(
        id=item.id,
        name=item.name,
        unit=item.unit,
        current_quantity=item.current_quantity,
        reorder_level=item.reorder_level,
        ideal_level=item.ideal_level,
        status=_item_status(item),
        created_at=item.created_at,
    )


@router.post("/items", response_model=schemas.StockItemOut, status_code=201)
async def create_stock_item(
    payload: schemas.StockItemCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STOCK_ROLES)),
):
    """Add a new stock item (e.g. rice, beans)."""
    item = StockItem(tenant_id=token.tenant_id, **payload.model_dump())
    db.add(item)
    await record_audit(
        db, token, action="stock.item.create",
        entity_type="stock_item", entity_id=None,
        summary=f"Added stock item {item.name} ({item.unit})",
        request=request,
    )
    await db.commit()
    await db.refresh(item)
    return _item_out(item)


@router.get("/items", response_model=list[schemas.StockItemOut])
async def list_stock_items(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STOCK_ROLES)),
):
    """List all stock items with their computed status."""
    result = await db.execute(
        select(StockItem).where(StockItem.tenant_id == token.tenant_id)
        .order_by(StockItem.name)
    )
    return [_item_out(item) for item in result.scalars().all()]


@router.patch("/items/{item_id}", response_model=schemas.StockItemOut)
async def update_stock_item(
    item_id: int,
    payload: schemas.StockItemUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STOCK_ROLES)),
):
    """
    Correct an item later — rename it, change the unit, or adjust the reorder
    and ideal levels. Quantity itself only ever changes through transactions,
    so the movement history always stays true.
    """
    item = await db.get(StockItem, item_id)
    if not item or item.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Stock item not found")

    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=400, detail="Nothing to update")

    before = {k: str(getattr(item, k)) for k in changes}
    for field, value in changes.items():
        setattr(item, field, value)

    detail = ", ".join(
        f"{k} {before[k]}->{v}" for k, v in changes.items()
    )
    await record_audit(
        db, token, action="stock.item.update",
        entity_type="stock_item", entity_id=item.id,
        summary=f"Updated {item.name}: {detail}",
        request=request,
    )
    await db.commit()
    await db.refresh(item)
    return _item_out(item)


@router.post("/transactions", response_model=schemas.StockTransactionOut, status_code=201)
async def create_stock_transaction(
    payload: schemas.StockTransactionCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STOCK_ROLES)),
):
    """Record stock coming in (purchase) or going out (daily consumption)."""
    item = await db.get(StockItem, payload.stock_item_id)
    if not item or item.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Stock item not found")

    qty = Decimal(payload.quantity)
    if qty <= 0:
        raise HTTPException(
            status_code=400, detail="Quantity must be greater than zero"
        )
    if payload.transaction_type == "out":
        if qty > item.current_quantity:
            raise HTTPException(
                status_code=400,
                detail=f"Not enough {item.name}: only "
                       f"{item.current_quantity} {item.unit} on hand",
            )
        item.current_quantity -= qty
    else:
        item.current_quantity += qty

    transaction = StockTransaction(
        tenant_id=token.tenant_id,
        stock_item_id=payload.stock_item_id,
        transaction_type=payload.transaction_type,
        quantity=qty,
        unit_cost=payload.unit_cost or Decimal("0"),
        date=payload.date or date.today(),
        note=payload.note,
        recorded_by_id=int(token.sub),
    )
    db.add(transaction)
    await record_audit(
        db, token, action=f"stock.{payload.transaction_type}",
        entity_type="stock_item", entity_id=item.id,
        summary=f"{payload.transaction_type.upper()} {qty} {item.unit} "
                f"of {item.name}",
        request=request,
    )
    await db.commit()
    await db.refresh(transaction)
    return transaction


@router.get("/transactions")
async def list_stock_transactions(
    stock_item_id: int | None = None,
    transaction_type: str | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    params: PageParams = Depends(page_params),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STOCK_ROLES)),
):
    """Paginated movement history — every in and out, with who recorded it."""
    recorder = aliased(User)
    query = (
        select(StockTransaction, StockItem, recorder)
        .join(StockItem, StockItem.id == StockTransaction.stock_item_id)
        .outerjoin(recorder, recorder.id == StockTransaction.recorded_by_id)
        .where(StockTransaction.tenant_id == token.tenant_id)
    )
    if stock_item_id:
        query = query.where(StockTransaction.stock_item_id == stock_item_id)
    if transaction_type in ("in", "out"):
        query = query.where(StockTransaction.transaction_type == transaction_type)
    if start_date:
        query = query.where(StockTransaction.date >= start_date)
    if end_date:
        query = query.where(StockTransaction.date <= end_date)

    query = query.order_by(StockTransaction.date.desc(), StockTransaction.id.desc())

    total = (await db.execute(
        select(func.count()).select_from(query.order_by(None).subquery())
    )).scalar() or 0
    rows = (await db.execute(
        query.limit(params.page_size).offset(params.offset)
    )).all()

    items = [
        schemas.StockMovementRow(
            id=tx.id,
            stock_item_id=tx.stock_item_id,
            item_name=item.name,
            unit=item.unit,
            transaction_type=tx.transaction_type,
            quantity=tx.quantity,
            unit_cost=tx.unit_cost,
            date=tx.date,
            note=tx.note,
            recorded_by=user.full_name if user else None,
        )
        for tx, item, user in rows
    ]
    return build_page(items, total, params)


@router.get("/forecast", response_model=list[schemas.StockForecast])
async def stock_forecast(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STOCK_ROLES)),
):
    """Estimate how many days each item will last based on recent usage."""
    cutoff = date.today() - timedelta(days=30)
    items = (await db.execute(
        select(StockItem).where(StockItem.tenant_id == token.tenant_id)
    )).scalars().all()

    # One grouped query for the whole shelf instead of one SUM per item.
    usage_rows = (await db.execute(
        select(StockTransaction.stock_item_id, func.sum(StockTransaction.quantity))
        .where(
            StockTransaction.tenant_id == token.tenant_id,
            StockTransaction.transaction_type == "out",
            StockTransaction.date >= cutoff,
        )
        .group_by(StockTransaction.stock_item_id)
    )).all()
    usage_by_item = {r[0]: float(r[1]) for r in usage_rows}

    out = []
    for item in items:
        total_out = usage_by_item.get(item.id, 0.0)
        current = float(item.current_quantity)

        if total_out == 0 or current <= 0:
            days_remaining = None
            alert = "out" if current <= 0 else "no_usage_data"
        else:
            avg_daily = total_out / 30
            days_remaining = current / avg_daily
            if current <= float(item.reorder_level):
                alert = "low"
            elif days_remaining < 7:
                alert = "low_soon"
            else:
                alert = "ok"

        out.append(
            schemas.StockForecast(
                stock_item_id=item.id,
                name=item.name,
                average_daily_usage=round(total_out / 30, 2),
                days_remaining=round(days_remaining, 2) if days_remaining is not None else None,
                alert=alert,
            )
        )
    return out
