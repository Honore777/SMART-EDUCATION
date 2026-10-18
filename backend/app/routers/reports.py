"""
Reports router.

Exports professional Excel files for marks, attendance, and finance.
These endpoints can be consumed by the frontend with a simple download link.
"""
from collections import defaultdict
from datetime import date
from io import BytesIO
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func
from sqlalchemy.orm import aliased
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db, get_current_token
from app.models import (
    Assessment, Attendance, FeeStructure, Payment, Student, Subject,
    Classroom, AssessmentType, User,
)
from app.scoping import assert_can_read_classroom
from app.class_report import DEFAULT_WEIGHTS, build_class_report, normalise_weights
from app import schemas


router = APIRouter(prefix="/reports", tags=["Reports"])

# Each report belongs to the desk that owns the data. A bursar has no business
# pulling a marks sheet, and a teacher has none pulling the cashbook.
ACADEMIC_READERS = ("owner", "admin", "head_of_studies", "head_of_class", "teacher")
FINANCE_READERS = ("owner", "admin", "finance")


@router.get("/marks/excel")
async def marks_excel(
    classroom_id: int,
    term: str,
    academic_year: str,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACADEMIC_READERS)),
):
    """Export a class marks report as an Excel workbook."""
    classroom = await db.get(Classroom, classroom_id)
    if not classroom or classroom.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Classroom not found")
    await assert_can_read_classroom(db, token, classroom_id)

    result = await db.execute(
        select(Assessment).where(
            Assessment.tenant_id == token.tenant_id,
            Assessment.classroom_id == classroom_id,
            Assessment.term == term,
            Assessment.academic_year == academic_year,
        )
    )
    assessments = result.scalars().all()

    # Group by student -> subject
    data = defaultdict(lambda: defaultdict(list))
    for a in assessments:
        data[a.student_id][a.subject_id].append(a)

    # Preload students and subjects
    students = {s.id: s for s in (await db.execute(
        select(Student).where(Student.tenant_id == token.tenant_id)
    )).scalars().all()}
    subjects = {s.id: s for s in (await db.execute(
        select(Subject).where(Subject.tenant_id == token.tenant_id)
    )).scalars().all()}

    from openpyxl import Workbook
    wb = Workbook()
    ws = wb.active
    ws.title = "Marks Report"

    headers = ["Student", "Subject", "Quiz", "Test", "Exam", "Total", "Max", "Percentage", "Standing"]
    ws.append(headers)

    for student_id, subj_map in data.items():
        student = students.get(student_id)
        if not student:
            continue
        for subject_id, items in subj_map.items():
            subject = subjects.get(subject_id)
            if not subject:
                continue

            by_type = defaultdict(list)
            for i in items:
                by_type[i.type].append(i)

            def first_score(t):
                vals = by_type.get(t, [])
                return float(vals[0].score) if vals else ""

            total = sum(float(i.score) * float(i.weight) for i in items)
            total_max = sum(float(i.max_score) * float(i.weight) for i in items)
            pct = (total / total_max * 100) if total_max else 0.0
            standing = "Strong" if pct >= 75 else "Average" if pct >= 60 else "Weak"

            ws.append([
                f"{student.first_name} {student.last_name}",
                subject.name,
                first_score(AssessmentType.QUIZ),
                first_score(AssessmentType.TEST),
                first_score(AssessmentType.EXAM),
                round(total, 2),
                round(total_max, 2),
                round(pct, 2),
                standing,
            ])

    # Save to memory
    output = BytesIO()
    wb.save(output)
    output.seek(0)
    filename = f"marks_{classroom.name}_{term}_{academic_year}.xlsx"
    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@router.get("/class-report/excel")
async def class_report_excel(
    classroom_id: int,
    term: str,
    academic_year: str,
    quiz_weight: float = DEFAULT_WEIGHTS["quiz"],
    test_weight: float = DEFAULT_WEIGHTS["test"],
    exam_weight: float = DEFAULT_WEIGHTS["exam"],
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker("owner", "admin", "head_of_studies", "head_of_class")),
):
    """
    The consolidated class ranking as a printable workbook: one row per
    student, one column per subject, then average, rank and standing.
    A second sheet breaks every subject down by quiz / test / exam.
    """
    weights = normalise_weights(quiz_weight, test_weight, exam_weight)
    report = await build_class_report(db, token, classroom_id, term, academic_year, weights)

    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    ws = wb.active
    ws.title = "Ranking"

    head_font = Font(bold=True, color="FFFFFF")
    head_fill = PatternFill("solid", fgColor="2F667C")
    title_font = Font(bold=True, size=13)

    ws.append([f"{report.classroom.name} — {term} {academic_year}"])
    ws["A1"].font = title_font
    ws.append([
        f"Weights: quiz {weights['quiz']:g} · test {weights['test']:g} · exam {weights['exam']:g}"
    ])
    ws.append([])

    headers = ["Rank", "Student", "ID", *[s.name for s in report.subjects],
               "Average %", "Subjects", "Standing"]
    ws.append(headers)
    header_row = ws.max_row
    for col in range(1, len(headers) + 1):
        cell = ws.cell(row=header_row, column=col)
        cell.font = head_font
        cell.fill = head_fill
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    for r in report.rows:
        ws.append([
            r.rank if r.rank is not None else "—",
            r.student_name,
            r.student_key,
            *[
                r.subjects[s.id].percentage if r.subjects[s.id].percentage is not None else "—"
                for s in report.subjects
            ],
            r.average if r.average is not None else "—",
            r.subjects_counted,
            r.standing.capitalize() if r.standing != "none" else "No marks",
        ])

    ws.freeze_panes = ws.cell(row=header_row + 1, column=4)
    widths = [7, 28, 12, *[14] * len(report.subjects), 12, 10, 12]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = w

    # Detail sheet: per-category breakdown so a disputed average can be traced.
    detail = wb.create_sheet("By category")
    detail.append(["Student", "ID", "Subject", "Quiz %", "Test %", "Exam %", "Subject %", "Assessments"])
    for col in range(1, 9):
        c = detail.cell(row=1, column=col)
        c.font = head_font
        c.fill = head_fill
    for r in report.rows:
        for s in report.subjects:
            cell = r.subjects[s.id]
            if cell.percentage is None:
                continue
            bc = cell.by_category
            detail.append([
                r.student_name, r.student_key, s.name,
                bc.get("quiz") if bc.get("quiz") is not None else "—",
                bc.get("test") if bc.get("test") is not None else "—",
                bc.get("exam") if bc.get("exam") is not None else "—",
                cell.percentage, cell.assessments,
            ])
    for i, w in enumerate([28, 12, 20, 10, 10, 10, 12, 12], start=1):
        detail.column_dimensions[get_column_letter(i)].width = w
    detail.freeze_panes = "A2"

    output = BytesIO()
    wb.save(output)
    output.seek(0)
    safe_class = "".join(ch for ch in report.classroom.name if ch.isalnum() or ch in "-_ ").strip().replace(" ", "_")
    filename = f"class_report_{safe_class}_{term.replace(' ', '_')}_{academic_year}.xlsx"
    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@router.get("/attendance/excel")
async def attendance_excel(
    classroom_id: int,
    start_date: date,
    end_date: date,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*ACADEMIC_READERS)),
):
    """Export attendance records for a class between two dates."""
    await assert_can_read_classroom(db, token, classroom_id)

    records = await db.execute(
        select(Attendance).where(
            Attendance.tenant_id == token.tenant_id,
            Attendance.classroom_id == classroom_id,
            Attendance.date >= start_date,
            Attendance.date <= end_date,
        ).order_by(Attendance.date.desc())
    )
    records = records.scalars().all()

    students = {s.id: s for s in (await db.execute(
        select(Student).where(Student.tenant_id == token.tenant_id)
    )).scalars().all()}

    from openpyxl import Workbook
    wb = Workbook()
    ws = wb.active
    ws.title = "Attendance"
    ws.append(["Date", "Student", "Status", "Note"])
    for r in records:
        student = students.get(r.student_id)
        ws.append([
            r.date.isoformat(),
            f"{student.first_name} {student.last_name}" if student else "",
            r.status.value,
            r.note or "",
        ])

    output = BytesIO()
    wb.save(output)
    output.seek(0)
    filename = f"attendance_{classroom_id}_{start_date}_{end_date}.xlsx"
    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@router.get("/finance/excel")
async def finance_excel(
    fee_structure_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*FINANCE_READERS)),
):
    """
    Export a fee report as a two-sheet workbook:

    - **Summary**: one row per student with the fee type, what was billed,
      paid, and still owed.
    - **Receipts**: every individual payment with its date, method, reference,
      and the bursar's note — enough to replace the paper ledger entirely.
    """
    fee = await db.get(FeeStructure, fee_structure_id)
    if not fee or fee.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Fee structure not found")

    classroom = await db.get(Classroom, fee.classroom_id)
    class_name = classroom.name if classroom else str(fee.classroom_id)
    fee_type = fee.description or "Fee"

    students = (await db.execute(
        select(Student).where(
            Student.tenant_id == token.tenant_id,
            Student.classroom_id == fee.classroom_id,
            Student.active == True,
        ).order_by(Student.first_name, Student.last_name)
    )).scalars().all()

    receiver = aliased(User)
    payment_rows = (await db.execute(
        select(Payment, Student, receiver)
        .join(Student, Student.id == Payment.student_id)
        .outerjoin(receiver, receiver.id == Payment.received_by_id)
        .where(Payment.fee_structure_id == fee_structure_id)
        .order_by(Payment.payment_date.asc(), Payment.id.asc())
    )).all()

    paid_by_student: dict[int, float] = {}
    for payment, _, _ in payment_rows:
        paid_by_student[payment.student_id] = (
            paid_by_student.get(payment.student_id, 0.0) + float(payment.amount)
        )

    from openpyxl import Workbook
    from openpyxl.styles import Font
    from openpyxl.utils import get_column_letter

    bold = Font(bold=True)
    wb = Workbook()

    # ---- Summary sheet ---------------------------------------------------
    ws = wb.active
    ws.title = "Summary"
    ws.append([f"{fee_type} — {class_name} — {fee.term} {fee.academic_year}"])
    ws["A1"].font = Font(bold=True, size=13)
    ws.append([
        f"Amount per student: {float(fee.amount):,.2f}",
        f"Due date: {fee.due_date.isoformat() if fee.due_date else 'not set'}",
    ])
    ws.append([])

    headers = [
        "Admission No", "Student", "Class", "Fee Type", "Term",
        "Academic Year", "Billed", "Paid", "Balance", "Status", "Receipts",
    ]
    ws.append(headers)
    for cell in ws[ws.max_row]:
        cell.font = bold

    receipt_counts: dict[int, int] = {}
    for payment, _, _ in payment_rows:
        receipt_counts[payment.student_id] = receipt_counts.get(payment.student_id, 0) + 1

    total_billed = total_paid = 0.0
    for student in students:
        paid = paid_by_student.get(student.id, 0.0)
        billed = float(fee.amount)
        balance = billed - paid
        total_billed += billed
        total_paid += paid
        ws.append([
            student.unique_key,
            f"{student.first_name} {student.last_name}",
            class_name,
            fee_type,
            fee.term,
            fee.academic_year,
            billed,
            paid,
            balance,
            "Paid" if balance <= 0 else ("Part-paid" if paid > 0 else "Unpaid"),
            receipt_counts.get(student.id, 0),
        ])

    ws.append([])
    ws.append([
        "", "TOTAL", "", "", "", "",
        total_billed, total_paid, total_billed - total_paid, "", len(payment_rows),
    ])
    for cell in ws[ws.max_row]:
        cell.font = bold

    for idx, width in enumerate([14, 26, 12, 16, 10, 14, 12, 12, 12, 12, 10], start=1):
        ws.column_dimensions[get_column_letter(idx)].width = width

    # ---- Receipts sheet --------------------------------------------------
    ws2 = wb.create_sheet("Receipts")
    receipt_headers = [
        "Date", "Admission No", "Student", "Fee Type", "Term", "Academic Year",
        "Amount", "Method", "Reference", "Balance After", "Received By", "Note",
    ]
    ws2.append(receipt_headers)
    for cell in ws2[1]:
        cell.font = bold

    for payment, student, user in payment_rows:
        ws2.append([
            payment.payment_date.isoformat(),
            student.unique_key,
            f"{student.first_name} {student.last_name}",
            fee_type,
            fee.term,
            fee.academic_year,
            float(payment.amount),
            payment.method,
            payment.reference or "",
            float(payment.balance_after),
            user.full_name if user else "",
            payment.note or "",
        ])

    if payment_rows:
        ws2.append([])
        ws2.append(["", "", "TOTAL", "", "", "", total_paid])
        for cell in ws2[ws2.max_row]:
            cell.font = bold

    for idx, width in enumerate([12, 14, 26, 16, 10, 14, 12, 10, 16, 14, 22, 40], start=1):
        ws2.column_dimensions[get_column_letter(idx)].width = width

    output = BytesIO()
    wb.save(output)
    output.seek(0)
    filename = f"finance_{fee_type}_{class_name}_{fee.term}_{fee.academic_year}.xlsx"
    filename = filename.replace(" ", "_")
    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )
