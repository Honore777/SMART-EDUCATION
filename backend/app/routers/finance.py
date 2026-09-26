"""
Finance router.

- Fee structures per class per semester.
- Payments (full or partial) recorded per student.
- Cashbook / ledger balance exposed per student.
"""
from datetime import date
from decimal import Decimal
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func
from sqlalchemy.orm import aliased
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db, get_current_token
from app.models import (
    FeeStructure, Payment, Student, Classroom, ClassEnrollment,
    EnrollmentStatus, User, UserRole,
)
from app.pagination import PageParams, page_params, build_page
from app.audit import record_audit
from app.scoping import STAFF_ROLES
from app import schemas


router = APIRouter(prefix="/finance", tags=["Finance"])


async def _outstanding_for_students(
    db: AsyncSession, tenant_id: int, student_ids: list[int]
) -> dict[int, Decimal]:
    """
    Lifetime position per student across every year, term, and fee type.

    Positive means the student owes the school; negative means the school is
    holding credit for them. A student is only charged for fees belonging to a
    class they were actually enrolled in that year (plus their current class).
    """
    if not student_ids:
        return {}

    enrollments = (await db.execute(
        select(ClassEnrollment.student_id, ClassEnrollment.classroom_id,
               ClassEnrollment.academic_year)
        .where(
            ClassEnrollment.tenant_id == tenant_id,
            ClassEnrollment.student_id.in_(student_ids),
        )
    )).all()
    # (classroom_id, academic_year) pairs each student is billable for.
    billable: dict[int, set[tuple[int, str]]] = {}
    for sid, cid, year in enrollments:
        billable.setdefault(sid, set()).add((cid, year))

    # Fall back to the student's current class for schools that have not
    # created enrollment rows yet.
    current = (await db.execute(
        select(Student.id, Student.classroom_id).where(Student.id.in_(student_ids))
    )).all()
    current_class = {sid: cid for sid, cid in current}

    class_ids = {cid for pairs in billable.values() for cid, _ in pairs}
    class_ids.update(cid for cid in current_class.values() if cid)
    fees = (await db.execute(
        select(FeeStructure).where(
            FeeStructure.tenant_id == tenant_id,
            FeeStructure.classroom_id.in_(class_ids or {0}),
        )
    )).scalars().all()

    paid_rows = (await db.execute(
        select(Payment.student_id, func.coalesce(func.sum(Payment.amount), 0))
        .where(
            Payment.tenant_id == tenant_id,
            Payment.student_id.in_(student_ids),
        )
        .group_by(Payment.student_id)
    )).all()
    paid = {r[0]: Decimal(r[1]) for r in paid_rows}

    out: dict[int, Decimal] = {}
    for sid in student_ids:
        pairs = billable.get(sid, set())
        fallback = current_class.get(sid)
        billed = Decimal("0")
        for fee in fees:
            if (fee.classroom_id, fee.academic_year) in pairs or (
                not pairs and fee.classroom_id == fallback
            ):
                billed += Decimal(fee.amount)
        out[sid] = billed - paid.get(sid, Decimal("0"))
    return out


@router.post("/fees", response_model=list[schemas.FeeStructureOut], status_code=201)
async def create_fee_structure(
    payload: schemas.FeeStructureCreate,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin", "finance")),
):
    """
    Set a fee (e.g. Tuition, Transport) for one or more classes, per term and
    academic year. One row is created per class so each class keeps its own
    balances and export.
    """
    class_ids = payload.classroom_ids or ([payload.classroom_id] if payload.classroom_id else [])
    class_ids = list(dict.fromkeys(class_ids))
    if not class_ids:
        raise HTTPException(status_code=400, detail="Select at least one class for this fee")

    result = await db.execute(
        select(Classroom).where(
            Classroom.id.in_(class_ids),
            Classroom.tenant_id == token.tenant_id,
        )
    )
    rooms = {room.id: room for room in result.scalars().all()}
    missing = [cid for cid in class_ids if cid not in rooms]
    if missing:
        raise HTTPException(status_code=404, detail=f"Classroom(s) not found: {missing}")

    created = []
    for cid in class_ids:
        # An identical fee for the same class/term/year/type is a duplicate —
        # warn instead of silently stacking two rows the operator must unwind.
        dupe = await db.execute(
            select(FeeStructure.id).where(
                FeeStructure.tenant_id == token.tenant_id,
                FeeStructure.classroom_id == cid,
                FeeStructure.term == payload.term,
                FeeStructure.academic_year == payload.academic_year,
                func.coalesce(FeeStructure.description, "") == (payload.description or ""),
            )
        )
        if dupe.scalar_one_or_none():
            label = payload.description or "fee"
            raise HTTPException(
                status_code=400,
                detail=f"A '{label}' fee for {rooms[cid].name} in {payload.term} "
                       f"{payload.academic_year} already exists.",
            )
        fee = FeeStructure(
            tenant_id=token.tenant_id,
            classroom_id=cid,
            term=payload.term,
            academic_year=payload.academic_year,
            amount=payload.amount,
            description=payload.description,
            due_date=payload.due_date,
        )
        db.add(fee)
        created.append(fee)

    await db.commit()
    for fee in created:
        await db.refresh(fee)
    return created


@router.get("/fees", response_model=list[schemas.FeeStructureOut])
async def list_fee_structures(
    classroom_id: int | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STAFF_ROLES)),
):
    """List fee structures for the current school (staff only)."""
    q = select(FeeStructure).where(FeeStructure.tenant_id == token.tenant_id)
    if classroom_id:
        q = q.where(FeeStructure.classroom_id == classroom_id)
    result = await db.execute(q)
    return result.scalars().all()


@router.post("/payments", response_model=schemas.PaymentOut, status_code=201)
async def record_payment(
    payload: schemas.PaymentCreate,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin", "finance")),
):
    """Record a payment (full or partial) for a student."""
    fee = await db.get(FeeStructure, payload.fee_structure_id)
    if not fee or fee.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Fee structure not found")

    student = await db.get(Student, payload.student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")
    if not student.active:
        raise HTTPException(status_code=400, detail="This student is no longer active")

    # The student must belong to the class this fee applies to, for the fee's
    # academic year — otherwise money lands on the wrong fee.
    enrollment = await db.execute(
        select(ClassEnrollment).where(
            ClassEnrollment.student_id == student.id,
            ClassEnrollment.academic_year == fee.academic_year,
            ClassEnrollment.status == EnrollmentStatus.ACTIVE,
        )
    )
    active_enrollment = enrollment.scalar_one_or_none()
    student_class_id = (
        active_enrollment.classroom_id if active_enrollment else student.classroom_id
    )
    if student_class_id != fee.classroom_id:
        fee_room = await db.get(Classroom, fee.classroom_id)
        student_room = await db.get(Classroom, student_class_id) if student_class_id else None
        name = f"{student.first_name} {student.last_name}"
        raise HTTPException(
            status_code=400,
            detail=f"{name} is in {student_room.name if student_room else 'no class'} "
                   f"for {fee.academic_year}, but this fee applies to "
                   f"{fee_room.name if fee_room else 'another class'}. "
                   "Pick the fee for their class instead.",
        )

    # Compute total already paid for this fee structure
    paid_result = await db.execute(
        select(func.sum(Payment.amount)).where(
            Payment.fee_structure_id == payload.fee_structure_id,
            Payment.student_id == payload.student_id,
        )
    )
    total_paid_before = paid_result.scalar() or 0
    new_total = total_paid_before + float(payload.amount)
    balance_after = float(fee.amount) - new_total

    payment = Payment(
        tenant_id=token.tenant_id,
        fee_structure_id=payload.fee_structure_id,
        student_id=payload.student_id,
        amount=payload.amount,
        payment_date=payload.payment_date or date.today(),
        method=payload.method,
        balance_after=balance_after,
        note=payload.note,
        reference=payload.reference,
        received_by_id=int(token.sub),
    )
    db.add(payment)
    await db.commit()
    await db.refresh(payment)
    return payment


@router.get("/balances", response_model=list[schemas.StudentBalance])
async def student_balances(
    fee_structure_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STAFF_ROLES)),
):
    """Return each student's balance for a specific fee structure (staff only)."""
    fee = await db.get(FeeStructure, fee_structure_id)
    if not fee or fee.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Fee structure not found")

    students = await db.execute(
        select(Student).where(
            Student.tenant_id == token.tenant_id,
            Student.classroom_id == fee.classroom_id,
            Student.active == True,
        )
    )
    # One grouped query for every student's payments instead of one per row.
    paid_rows = await db.execute(
        select(Payment.student_id, func.coalesce(func.sum(Payment.amount), 0))
        .where(Payment.fee_structure_id == fee_structure_id)
        .group_by(Payment.student_id)
    )
    paid_by_student = {r[0]: float(r[1]) for r in paid_rows.all()}

    out = []
    for student in students.scalars().all():
        total_paid = paid_by_student.get(student.id, 0.0)
        balance = float(fee.amount) - total_paid
        out.append(
            schemas.StudentBalance(
                student_id=student.id,
                student_name=f"{student.first_name} {student.last_name}",
                fee_amount=fee.amount,
                total_paid=total_paid,
                balance=balance,
                is_complete=balance <= 0,
            )
        )
    out.sort(key=lambda x: x.balance, reverse=True)
    return out


@router.get("/payments")
async def list_payments(
    student_id: int | None = None,
    classroom_id: int | None = None,
    academic_year: str | None = None,
    term: str | None = None,
    fee_structure_id: int | None = None,
    method: str | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    params: PageParams = Depends(page_params),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin", "finance")),
):
    """
    Paginated payment register for the finance desk, filterable by student,
    class, year, term, fee type, method, and date range.
    """
    receiver = aliased(User)
    query = (
        select(Payment, Student, FeeStructure, Classroom, receiver)
        .join(Student, Student.id == Payment.student_id)
        .join(FeeStructure, FeeStructure.id == Payment.fee_structure_id)
        .outerjoin(Classroom, Classroom.id == FeeStructure.classroom_id)
        .outerjoin(receiver, receiver.id == Payment.received_by_id)
        .where(Payment.tenant_id == token.tenant_id)
    )
    if student_id:
        query = query.where(Payment.student_id == student_id)
    if classroom_id:
        query = query.where(FeeStructure.classroom_id == classroom_id)
    if academic_year:
        query = query.where(FeeStructure.academic_year == academic_year)
    if term:
        query = query.where(FeeStructure.term == term)
    if fee_structure_id:
        query = query.where(Payment.fee_structure_id == fee_structure_id)
    if method:
        query = query.where(Payment.method == method)
    if start_date:
        query = query.where(Payment.payment_date >= start_date)
    if end_date:
        query = query.where(Payment.payment_date <= end_date)

    query = query.order_by(Payment.payment_date.desc(), Payment.id.desc())

    total = (await db.execute(
        select(func.count()).select_from(query.order_by(None).subquery())
    )).scalar() or 0
    rows = (await db.execute(
        query.limit(params.page_size).offset(params.offset)
    )).all()

    # One batched pass for the lifetime position shown beside each row, so the
    # desk sees whether the student still owes before opening the cashbook.
    outstanding = await _outstanding_for_students(
        db, token.tenant_id, list({s.id for _, s, _, _, _ in rows})
    )

    items = [
        schemas.PaymentRow(
            id=payment.id,
            student_id=student.id,
            student_name=f"{student.first_name} {student.last_name}",
            student_photo_url=student.photo_url,
            admission_number=student.unique_key,
            classroom_id=fee.classroom_id,
            classroom_name=classroom.name if classroom else None,
            fee_structure_id=fee.id,
            fee_type=fee.description,
            term=fee.term,
            academic_year=fee.academic_year,
            amount=payment.amount,
            payment_date=payment.payment_date,
            method=payment.method,
            balance_after=payment.balance_after,
            note=payment.note,
            reference=payment.reference,
            received_by=user.full_name if user else None,
            student_outstanding=outstanding.get(student.id),
        )
        for payment, student, fee, classroom, user in rows
    ]
    return build_page(items, total, params)


@router.patch("/payments/{payment_id}", response_model=schemas.PaymentOut)
async def update_payment(
    payment_id: int,
    payload: schemas.PaymentUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin", "finance")),
):
    """
    Correct a payment recorded earlier — a mistyped amount, the wrong date or
    method, or a note added after the fact. Every change is audited.
    """
    payment = await db.get(Payment, payment_id)
    if not payment or payment.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Payment not found")

    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=400, detail="Nothing to update")
    if "amount" in changes and changes["amount"] is not None and changes["amount"] <= 0:
        raise HTTPException(status_code=400, detail="The amount must be greater than zero")

    before = {
        "amount": str(payment.amount),
        "payment_date": str(payment.payment_date),
        "method": payment.method,
    }
    for field, value in changes.items():
        setattr(payment, field, value)

    # The stored balance must still reflect this student's position on this fee.
    fee = await db.get(FeeStructure, payment.fee_structure_id)
    if fee:
        paid = (await db.execute(
            select(func.coalesce(func.sum(Payment.amount), 0)).where(
                Payment.fee_structure_id == payment.fee_structure_id,
                Payment.student_id == payment.student_id,
            )
        )).scalar() or 0
        payment.balance_after = Decimal(fee.amount) - Decimal(paid)

    detail = ", ".join(
        "{} {}->{}".format(field, before.get(field, "-"), value)
        for field, value in changes.items()
    )
    await record_audit(
        db, token, action="finance.payment.update",
        entity_type="payment", entity_id=payment.id,
        summary=f"Corrected payment {payment.id}: {detail}",
        request=request,
    )
    await db.commit()
    await db.refresh(payment)
    return payment


@router.get("/cashbook/{student_id}", response_model=schemas.StudentCashbook)
async def student_cashbook(
    student_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin", "finance")),
):
    """
    One child's complete payment history, grouped year → term → fee type,
    with what was billed, paid, and still owed at every level.
    """
    student = await db.get(Student, student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    # Every class this child has sat in, so historical fees still resolve.
    enrolled_rows = (await db.execute(
        select(ClassEnrollment.classroom_id, ClassEnrollment.academic_year)
        .where(ClassEnrollment.student_id == student_id)
    )).all()
    class_years = {(r[0], r[1]) for r in enrolled_rows}
    if student.classroom_id:
        class_years.add((student.classroom_id, None))
    class_ids = {cid for cid, _ in class_years} or {0}

    fees = (await db.execute(
        select(FeeStructure, Classroom)
        .outerjoin(Classroom, Classroom.id == FeeStructure.classroom_id)
        .where(
            FeeStructure.tenant_id == token.tenant_id,
            FeeStructure.classroom_id.in_(class_ids),
        )
    )).all()

    receiver = aliased(User)
    payment_rows = (await db.execute(
        select(Payment, receiver)
        .outerjoin(receiver, receiver.id == Payment.received_by_id)
        .where(
            Payment.tenant_id == token.tenant_id,
            Payment.student_id == student_id,
        )
        .order_by(Payment.payment_date.asc(), Payment.id.asc())
    )).all()

    payments_by_fee: dict[int, list[schemas.CashbookEntry]] = {}
    for payment, user in payment_rows:
        payments_by_fee.setdefault(payment.fee_structure_id, []).append(
            schemas.CashbookEntry(
                id=payment.id,
                payment_date=payment.payment_date,
                amount=payment.amount,
                method=payment.method,
                note=payment.note,
                reference=payment.reference,
                received_by=user.full_name if user else None,
            )
        )

    # year -> term -> fee buckets
    tree: dict[str, dict[str, list[schemas.CashbookFeeType]]] = {}
    for fee, classroom in fees:
        entries = payments_by_fee.get(fee.id, [])
        # A fee the child never paid into and never sat for adds only noise;
        # keep it when it belongs to a year they were actually enrolled in.
        enrolled_that_year = (fee.classroom_id, fee.academic_year) in class_years
        if not entries and not enrolled_that_year:
            continue
        paid = sum((e.amount for e in entries), Decimal("0"))
        billed = Decimal(fee.amount)
        tree.setdefault(fee.academic_year, {}).setdefault(fee.term, []).append(
            schemas.CashbookFeeType(
                fee_structure_id=fee.id,
                fee_type=fee.description or "Fee",
                classroom_name=classroom.name if classroom else None,
                billed=billed,
                paid=paid,
                balance=billed - paid,
                is_complete=paid >= billed,
                due_date=fee.due_date,
                payments=entries,
            )
        )

    years: list[schemas.CashbookYear] = []
    for year in sorted(tree, reverse=True):
        terms: list[schemas.CashbookTerm] = []
        for term in sorted(tree[year]):
            buckets = sorted(tree[year][term], key=lambda b: b.fee_type)
            t_billed = sum((b.billed for b in buckets), Decimal("0"))
            t_paid = sum((b.paid for b in buckets), Decimal("0"))
            terms.append(schemas.CashbookTerm(
                term=term,
                billed=t_billed,
                paid=t_paid,
                balance=t_billed - t_paid,
                fee_types=buckets,
            ))
        y_billed = sum((t.billed for t in terms), Decimal("0"))
        y_paid = sum((t.paid for t in terms), Decimal("0"))
        years.append(schemas.CashbookYear(
            academic_year=year,
            billed=y_billed,
            paid=y_paid,
            balance=y_billed - y_paid,
            terms=terms,
        ))

    total_billed = sum((y.billed for y in years), Decimal("0"))
    total_paid = sum((y.paid for y in years), Decimal("0"))
    room = await db.get(Classroom, student.classroom_id) if student.classroom_id else None

    # ---- Running account -------------------------------------------------
    # Charges debit the student, payments credit them. Sorted by date so the
    # bursar reads it exactly like the paper ledger it replaces.
    events: list[tuple[date, int, schemas.LedgerLine]] = []
    for year in years:
        for term_row in year.terms:
            for bucket in term_row.fee_types:
                charge_date = bucket.due_date or date.today()
                events.append((charge_date, 0, schemas.LedgerLine(
                    entry_date=charge_date,
                    kind="charge",
                    description=f"{bucket.fee_type} charged",
                    academic_year=year.academic_year,
                    term=term_row.term,
                    fee_type=bucket.fee_type,
                    debit=bucket.billed,
                    credit=Decimal("0"),
                    running_balance=Decimal("0"),
                )))
                for entry in bucket.payments:
                    events.append((entry.payment_date, 1, schemas.LedgerLine(
                        entry_date=entry.payment_date,
                        kind="payment",
                        description=f"Payment received — {bucket.fee_type}",
                        academic_year=year.academic_year,
                        term=term_row.term,
                        fee_type=bucket.fee_type,
                        debit=Decimal("0"),
                        credit=entry.amount,
                        running_balance=Decimal("0"),
                        note=entry.note,
                        reference=entry.reference,
                        received_by=entry.received_by,
                        payment_id=entry.id,
                    )))

    events.sort(key=lambda e: (e[0], e[1]))
    running = Decimal("0")
    ledger: list[schemas.LedgerLine] = []
    for _, _, line in events:
        running += line.debit - line.credit
        line.running_balance = running
        ledger.append(line)

    balance = total_billed - total_paid
    position = "owing" if balance > 0 else "credit" if balance < 0 else "settled"

    return schemas.StudentCashbook(
        student_id=student.id,
        student_name=f"{student.first_name} {student.last_name}",
        photo_url=student.photo_url,
        admission_number=student.unique_key,
        classroom_name=room.name if room else None,
        total_billed=total_billed,
        total_paid=total_paid,
        total_balance=balance,
        position=position,
        years=years,
        ledger=ledger,
    )
