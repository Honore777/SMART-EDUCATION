"""
Library router.

Catalog books, lend to students, track returns and overdue items. Loans always
carry the student and book names so the desk never works with raw ids, and each
loan is stamped with the class and academic year it was issued in so the
history still reads correctly after a child is promoted.
"""
from datetime import date, datetime
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func, case
from sqlalchemy.orm import aliased
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db
from app.models import (
    Book, BookLoan, Student, Classroom, User,
    ClassEnrollment, EnrollmentStatus,
)
from app import schemas
from app.audit import record_audit
from app.pagination import PageParams, page_params, build_page
from app.academic_year import resolve_active_year


router = APIRouter(prefix="/library", tags=["Library"])

# Catalog management (adding/editing books) stays with the office and the
# librarian; circulation (lending and receiving returns) is also open to
# teachers and heads of class so a small school without a dedicated
# librarian is not blocked.
CATALOG_ROLES = ("owner", "admin", "librarian")
CIRCULATION_ROLES = CATALOG_ROLES + ("head_of_class", "teacher")


def _loan_status(loan: BookLoan) -> str:
    """Compute the current status of a book loan."""
    if loan.returned_at:
        return "returned"
    if loan.due_at < date.today():
        return "overdue"
    return "borrowed"


def _days_overdue(loan: BookLoan) -> int:
    """Days past the due date; 0 when returned on time or still in date."""
    if loan.returned_at:
        late = (loan.returned_at.date() - loan.due_at).days
    else:
        late = (date.today() - loan.due_at).days
    return max(0, late)


def _loan_out(
    loan: BookLoan,
    student: Student | None,
    book: Book | None,
    classroom_name: str | None = None,
    lent_by: str | None = None,
    received_by: str | None = None,
) -> schemas.BookLoanOut:
    return schemas.BookLoanOut(
        id=loan.id,
        book_id=loan.book_id,
        student_id=loan.student_id,
        borrowed_at=loan.borrowed_at,
        due_at=loan.due_at,
        returned_at=loan.returned_at,
        status=_loan_status(loan),
        student_name=(
            f"{student.first_name} {student.last_name}" if student else None
        ),
        student_photo_url=student.photo_url if student else None,
        admission_number=student.unique_key if student else None,
        book_title=book.title if book else None,
        book_author=book.author if book else None,
        classroom_name=classroom_name,
        academic_year=loan.academic_year,
        lent_by=lent_by,
        received_by=received_by,
        note=loan.note,
        days_overdue=_days_overdue(loan),
    )


@router.post("/books", response_model=schemas.BookOut, status_code=201)
async def create_book(
    payload: schemas.BookCreate,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*CATALOG_ROLES)),
):
    """Add a book to the library catalog."""
    book = Book(
        tenant_id=token.tenant_id,
        title=payload.title,
        author=payload.author,
        isbn=payload.isbn,
        copies_total=payload.copies_total,
        copies_available=payload.copies_total,
    )
    db.add(book)
    await db.commit()
    await db.refresh(book)
    return book


@router.get("/books", response_model=list[schemas.BookOut])
async def list_books(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*CIRCULATION_ROLES)),
):
    """List the school library catalog."""
    result = await db.execute(
        select(Book).where(Book.tenant_id == token.tenant_id).order_by(Book.title)
    )
    return result.scalars().all()


def _loan_query(tenant_id: int):
    """Loans joined to everything the desk needs to read a row in words."""
    lender = aliased(User)
    receiver = aliased(User)
    return (
        select(BookLoan, Student, Book, Classroom.name, lender.full_name, receiver.full_name)
        .join(Student, Student.id == BookLoan.student_id)
        .join(Book, Book.id == BookLoan.book_id)
        .outerjoin(Classroom, Classroom.id == BookLoan.classroom_id)
        .outerjoin(lender, lender.id == BookLoan.lent_by_id)
        .outerjoin(receiver, receiver.id == BookLoan.received_by_id)
        .where(BookLoan.tenant_id == tenant_id)
    )


@router.get("/loans", response_model=list[schemas.BookLoanOut])
async def list_loans(
    status: str = Query("open", pattern="^(open|overdue|returned|all)$"),
    student_id: int | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*CIRCULATION_ROLES)),
):
    """
    Loans with student and book names attached.

    `open` (default) means not yet returned — what the desk needs when a
    student walks in with a book. `student_id` narrows it to one borrower.
    """
    query = _loan_query(token.tenant_id)
    if status == "open":
        query = query.where(BookLoan.returned_at.is_(None))
    elif status == "overdue":
        query = query.where(
            BookLoan.returned_at.is_(None),
            BookLoan.due_at < date.today(),
        )
    elif status == "returned":
        query = query.where(BookLoan.returned_at.isnot(None))
    if student_id:
        query = query.where(BookLoan.student_id == student_id)

    query = query.order_by(BookLoan.due_at.asc(), BookLoan.id.desc())
    rows = (await db.execute(query)).all()
    return [
        _loan_out(loan, student, book, room, lent, received)
        for loan, student, book, room, lent, received in rows
    ]


@router.get("/loans/history")
async def loan_history(
    student_id: int | None = None,
    book_id: int | None = None,
    classroom_id: int | None = None,
    academic_year: str | None = None,
    status: str = Query("all", pattern="^(open|overdue|returned|all)$"),
    start_date: date | None = None,
    end_date: date | None = None,
    params: PageParams = Depends(page_params),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*CIRCULATION_ROLES)),
):
    """
    The full lending log, paginated and filterable — every book that went out,
    when it was returned, in which class and academic year, and by whom.
    """
    query = _loan_query(token.tenant_id)

    if student_id:
        query = query.where(BookLoan.student_id == student_id)
    if book_id:
        query = query.where(BookLoan.book_id == book_id)
    if classroom_id:
        query = query.where(BookLoan.classroom_id == classroom_id)
    if academic_year:
        query = query.where(BookLoan.academic_year == academic_year)
    if status == "open":
        query = query.where(BookLoan.returned_at.is_(None))
    elif status == "overdue":
        query = query.where(
            BookLoan.returned_at.is_(None), BookLoan.due_at < date.today()
        )
    elif status == "returned":
        query = query.where(BookLoan.returned_at.isnot(None))
    if start_date:
        query = query.where(func.date(BookLoan.borrowed_at) >= start_date)
    if end_date:
        query = query.where(func.date(BookLoan.borrowed_at) <= end_date)

    query = query.order_by(BookLoan.borrowed_at.desc(), BookLoan.id.desc())

    total = (await db.execute(
        select(func.count()).select_from(query.order_by(None).subquery())
    )).scalar() or 0
    rows = (await db.execute(
        query.limit(params.page_size).offset(params.offset)
    )).all()

    items = [
        _loan_out(loan, student, book, room, lent, received)
        for loan, student, book, room, lent, received in rows
    ]
    return build_page(items, total, params)


@router.get("/borrowers", response_model=list[schemas.BorrowerSummary])
async def borrowers(
    only_outstanding: bool = True,
    academic_year: str | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*CIRCULATION_ROLES)),
):
    """
    Per-student lending position: how many books they are still holding, how
    many are overdue, and their lifetime borrowing count. One grouped query.
    """
    year = academic_year or await resolve_active_year(db, token.tenant_id)
    today = date.today()

    out_expr = case((BookLoan.returned_at.is_(None), 1), else_=0)
    overdue_expr = case(
        ((BookLoan.returned_at.is_(None)) & (BookLoan.due_at < today), 1), else_=0
    )
    returned_expr = case((BookLoan.returned_at.isnot(None), 1), else_=0)

    query = (
        select(
            Student.id,
            Student.first_name,
            Student.last_name,
            Student.photo_url,
            Student.unique_key,
            func.sum(out_expr),
            func.sum(overdue_expr),
            func.count(BookLoan.id),
            func.sum(returned_expr),
            func.max(BookLoan.borrowed_at),
        )
        .join(BookLoan, BookLoan.student_id == Student.id)
        .where(BookLoan.tenant_id == token.tenant_id)
        .group_by(
            Student.id, Student.first_name, Student.last_name,
            Student.photo_url, Student.unique_key,
        )
        .order_by(func.sum(out_expr).desc(), Student.first_name)
    )
    if only_outstanding:
        query = query.having(func.sum(out_expr) > 0)

    rows = (await db.execute(query)).all()
    student_ids = [r[0] for r in rows]
    if not student_ids:
        return []

    # Current class for each borrower, so the desk knows where to send for the
    # book. Falls back to the student's own classroom pointer.
    class_rows = (await db.execute(
        select(ClassEnrollment.student_id, Classroom.name)
        .join(Classroom, Classroom.id == ClassEnrollment.classroom_id)
        .where(
            ClassEnrollment.student_id.in_(student_ids),
            ClassEnrollment.academic_year == year,
            ClassEnrollment.status == EnrollmentStatus.ACTIVE,
        )
    )).all()
    class_by_student = {r[0]: r[1] for r in class_rows}

    return [
        schemas.BorrowerSummary(
            student_id=sid,
            student_name=f"{first} {last}",
            photo_url=photo,
            admission_number=key,
            classroom_name=class_by_student.get(sid),
            academic_year=year,
            books_out=int(books_out or 0),
            overdue=int(overdue or 0),
            total_borrowed=int(total or 0),
            returned=int(returned or 0),
            last_borrowed_at=last_at,
        )
        for (
            sid, first, last, photo, key,
            books_out, overdue, total, returned, last_at,
        ) in rows
    ]


@router.post("/loans", response_model=schemas.BookLoanOut, status_code=201)
async def lend_book(
    payload: schemas.BookLoanCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*CIRCULATION_ROLES)),
):
    """Lend a book to a student, stamping the class and year it went out in."""
    book = await db.get(Book, payload.book_id)
    student = await db.get(Student, payload.student_id)
    if not book or book.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Book not found")
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")
    if not student.active:
        raise HTTPException(status_code=400, detail="This student is no longer active")
    if book.copies_available < 1:
        raise HTTPException(
            status_code=400,
            detail=f"All copies of '{book.title}' are currently out on loan",
        )
    if payload.due_at < date.today():
        raise HTTPException(status_code=400, detail="The return date cannot be in the past")

    year = await resolve_active_year(db, token.tenant_id)

    # Prefer the enrolment for the active year; fall back to the student's
    # current classroom pointer for schools that have not enrolled yet.
    enrolled = (await db.execute(
        select(ClassEnrollment.classroom_id).where(
            ClassEnrollment.student_id == student.id,
            ClassEnrollment.academic_year == year,
            ClassEnrollment.status == EnrollmentStatus.ACTIVE,
        )
    )).scalar_one_or_none()
    classroom_id = enrolled or student.classroom_id

    book.copies_available -= 1
    loan = BookLoan(
        tenant_id=token.tenant_id,
        book_id=payload.book_id,
        student_id=payload.student_id,
        due_at=payload.due_at,
        classroom_id=classroom_id,
        academic_year=year,
        lent_by_id=int(token.sub),
        note=payload.note,
    )
    db.add(loan)
    await record_audit(
        db, token, action="library.lend",
        entity_type="student", entity_id=student.id,
        summary=f"Lent '{book.title}' to {student.first_name} "
                f"{student.last_name}, due {payload.due_at:%d %b %Y}",
        request=request,
    )
    await db.commit()
    await db.refresh(loan)

    classroom = await db.get(Classroom, classroom_id) if classroom_id else None
    lender = await db.get(User, int(token.sub))
    return _loan_out(
        loan, student, book,
        classroom.name if classroom else None,
        lender.full_name if lender else None,
    )


@router.post("/loans/{loan_id}/return", response_model=schemas.BookLoanOut)
async def return_book(
    loan_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*CIRCULATION_ROLES)),
):
    """Mark a book loan as returned and make the copy available again."""
    loan = await db.get(BookLoan, loan_id)
    if not loan or loan.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Loan not found")
    if loan.returned_at:
        raise HTTPException(status_code=400, detail="Already returned")

    book = await db.get(Book, loan.book_id)
    student = await db.get(Student, loan.student_id)
    if book:
        book.copies_available = min(book.copies_total, book.copies_available + 1)
    loan.returned_at = datetime.utcnow()
    loan.received_by_id = int(token.sub)
    loan.status = "returned"

    late = _days_overdue(loan)
    await record_audit(
        db, token, action="library.return",
        entity_type="student", entity_id=loan.student_id,
        summary=f"Received '{book.title if book else 'book'}' back from "
                f"{student.first_name if student else 'student'}"
                + (f" ({late} day(s) late)" if late else " on time"),
        request=request,
    )
    await db.commit()
    await db.refresh(loan)

    classroom = await db.get(Classroom, loan.classroom_id) if loan.classroom_id else None
    lender = await db.get(User, loan.lent_by_id) if loan.lent_by_id else None
    receiver = await db.get(User, loan.received_by_id) if loan.received_by_id else None
    return _loan_out(
        loan, student, book,
        classroom.name if classroom else None,
        lender.full_name if lender else None,
        receiver.full_name if receiver else None,
    )


@router.get("/loans/overdue", response_model=list[schemas.BookLoanOut])
async def overdue_loans(
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*CIRCULATION_ROLES)),
):
    """All books past their due date and still out."""
    rows = (await db.execute(
        _loan_query(token.tenant_id)
        .where(
            BookLoan.returned_at.is_(None),
            BookLoan.due_at < date.today(),
        )
        .order_by(BookLoan.due_at.asc())
    )).all()
    return [
        _loan_out(loan, student, book, room, lent, received)
        for loan, student, book, room, lent, received in rows
    ]
