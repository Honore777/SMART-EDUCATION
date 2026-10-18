"""
Student management.

The student master record is the single source of truth for a child's identity.
Only the school office (admin / head of class) may create or rename a student;
every other module (finance, library, discipline, marks) must look the student up
through the autosuggest search so names can never diverge between departments.
"""
import csv
import io
import json
import re
import zipfile
from datetime import date, datetime
from fastapi import (
    APIRouter, Depends, HTTPException, Query, Request, UploadFile, File, Form,
)
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy import func, or_
from app.auth import RoleChecker, TokenPayload
from app.dependencies import get_db, get_current_token
from app.models import (
    Student, Classroom, ClassEnrollment, EnrollmentStatus,
    ParentStudent, UserRole,
)
from app import schemas
from app.audit import record_audit
from app.pagination import PageParams, page_params, paginate, build_page
from app.storage import upload_student_photo, delete_student_photo
from app.academic_year import resolve_active_year
from app.scoping import visible_classroom_ids, STAFF_ROLES
from app import import_utils as iu


router = APIRouter(prefix="/students", tags=["Students"])

OFFICE_ROLES = ("owner", "admin", "head_of_class")
# Any role that needs to *find* a student in order to do its own job.
LOOKUP_ROLES = STAFF_ROLES


async def _is_head_of_own_class(token: TokenPayload, classroom_id: int, db: AsyncSession) -> bool:
    """Check whether the current token is head of the requested classroom."""
    result = await db.execute(
        select(Classroom).where(
            Classroom.id == classroom_id,
            Classroom.head_of_class_id == int(token.sub),
        )
    )
    return result.scalar_one_or_none() is not None


async def _guardian_counts(db: AsyncSession, student_ids: list[int]) -> dict[int, int]:
    """How many active guardians each student has, for the 'link parent' hint."""
    if not student_ids:
        return {}
    result = await db.execute(
        select(ParentStudent.student_id, func.count(ParentStudent.id))
        .where(
            ParentStudent.student_id.in_(student_ids),
            ParentStudent.active == True,
        )
        .group_by(ParentStudent.student_id)
    )
    return {row[0]: row[1] for row in result.all()}


# ---------------------------------------------------------------------------
# Autosuggest search
# ---------------------------------------------------------------------------
@router.get("/search", response_model=list[schemas.StudentSuggestion])
async def search_students(
    q: str = Query("", description="Name or admission number fragment"),
    classroom_id: int | None = None,
    academic_year: str | None = None,
    limit: int = Query(10, ge=1, le=25),
    include_inactive: bool = False,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*LOOKUP_ROLES)),
):
    """
    Rich autosuggest used everywhere a student must be selected.

    Returns the student's full name, admission number, current class, academic
    year, and photo (when one has been uploaded) so the operator can visually
    confirm they picked the right child before recording money or discipline.
    """
    year = academic_year or await resolve_active_year(db, token.tenant_id)

    query = (
        select(Student, Classroom, ClassEnrollment)
        .join(ClassEnrollment, (ClassEnrollment.student_id == Student.id)
              & (ClassEnrollment.academic_year == year)
              & (ClassEnrollment.status == EnrollmentStatus.ACTIVE), isouter=True)
        .join(Classroom, Classroom.id == ClassEnrollment.classroom_id, isouter=True)
        .where(Student.tenant_id == token.tenant_id)
    )

    if not include_inactive:
        query = query.where(Student.active == True)

    term = q.strip()
    if term:
        pattern = f"%{term.lower()}%"
        query = query.where(
            or_(
                func.lower(Student.first_name).like(pattern),
                func.lower(Student.last_name).like(pattern),
                func.lower(Student.unique_key).like(pattern),
                func.lower(Student.first_name + " " + Student.last_name).like(pattern),
            )
        )

    # A teacher searching for a student only ever finds children in the classes
    # they teach or head. Office/finance/welfare roles search school-wide.
    allowed = await visible_classroom_ids(db, token)
    if allowed is not None:
        query = query.where(ClassEnrollment.classroom_id.in_(allowed or {0}))

    if classroom_id:
        if allowed is not None and classroom_id not in allowed:
            raise HTTPException(
                status_code=403, detail="You can only view classes you teach or head."
            )
        query = query.where(ClassEnrollment.classroom_id == classroom_id)

    query = query.order_by(Student.first_name, Student.last_name).limit(limit)
    rows = (await db.execute(query)).all()

    counts = await _guardian_counts(db, [r[0].id for r in rows])

    return [
        schemas.StudentSuggestion(
            id=student.id,
            unique_key=student.unique_key,
            full_name=f"{student.first_name} {student.last_name}",
            gender=student.gender,
            photo_url=student.photo_url,
            classroom_id=classroom.id if classroom else student.classroom_id,
            classroom_name=classroom.name if classroom else None,
            level=classroom.level if classroom else None,
            academic_year=enrollment.academic_year if enrollment else year,
            enrollment_status=enrollment.status.value if enrollment else None,
            guardian_count=counts.get(student.id, 0),
        )
        for student, classroom, enrollment in rows
    ]


# ---------------------------------------------------------------------------
# Create / list / read
# ---------------------------------------------------------------------------
@router.post("", response_model=schemas.StudentOut, status_code=201)
async def create_student(
    payload: schemas.StudentCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*OFFICE_ROLES)),
):
    """
    Register a new student master record and enroll them in a class for the
    active academic year.

    No parent account is created here. The head of class issues a parent access
    code afterwards so the real guardian can self-register with their own
    password (see `/parents/codes`).
    """
    if token.role == UserRole.HEAD_OF_CLASS.value:
        if not await _is_head_of_own_class(token, payload.classroom_id, db):
            raise HTTPException(status_code=403, detail="You are not head of this class")

    classroom = await db.get(Classroom, payload.classroom_id)
    if not classroom or classroom.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Classroom not found")

    existing = await db.execute(
        select(Student).where(
            Student.unique_key == payload.unique_key,
            Student.tenant_id == token.tenant_id,
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(
            status_code=400,
            detail=f"Admission number '{payload.unique_key}' is already in use",
        )

    # Duplicate-name guard: one child must not end up with two records. Names
    # repeat legitimately (siblings, common names), so this warns — it does
    # not block — and `force` confirms the operator has checked.
    if not payload.force:
        full = f"{payload.first_name.strip()} {payload.last_name.strip()}".lower()
        dupes = await db.execute(
            select(Student).where(
                Student.tenant_id == token.tenant_id,
                Student.active == True,
                func.lower(
                    func.concat(Student.first_name, " ", Student.last_name)
                ) == full,
            )
        )
        matches = dupes.scalars().all()
        if matches:
            listing = "; ".join(
                f"{m.first_name} {m.last_name} ({m.unique_key})" for m in matches
            )
            raise HTTPException(
                status_code=409,
                detail=f"Possible duplicate: {listing} already exist(s). "
                       f"If this is a different child, resubmit with force=true.",
            )

    data = payload.model_dump(exclude={"parent_id", "force"})
    student = Student(**data, tenant_id=token.tenant_id)
    db.add(student)
    await db.flush()

    year = classroom.academic_year or await resolve_active_year(db, token.tenant_id)
    db.add(ClassEnrollment(
        tenant_id=token.tenant_id,
        student_id=student.id,
        classroom_id=classroom.id,
        academic_year=year,
        status=EnrollmentStatus.ACTIVE,
        enrolled_at=date.today(),
        created_by_id=int(token.sub),
    ))

    await record_audit(
        db, token, action="student.create",
        entity_type="student", entity_id=student.id,
        summary=f"Registered {student.first_name} {student.last_name} "
                f"({student.unique_key}) into {classroom.name} for {year}",
        request=request,
    )

    await db.commit()
    await db.refresh(student)
    return student


@router.get("")
async def list_students(
    classroom_id: int | None = None,
    academic_year: str | None = None,
    q: str | None = None,
    include_inactive: bool = False,
    params: PageParams = Depends(page_params),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*STAFF_ROLES)),
):
    """
    Paginated student list.

    Teachers and heads of class only ever see children in the classes they
    teach or head — a P1/P2 teacher cannot read P5 records. Parents use the
    /parents/me/children portal instead of the school roster.
    """
    year = academic_year or await resolve_active_year(db, token.tenant_id)

    query = select(Student).where(Student.tenant_id == token.tenant_id)
    if not include_inactive:
        query = query.where(Student.active == True)

    allowed = await visible_classroom_ids(db, token)
    if allowed is not None and classroom_id and classroom_id not in allowed:
        raise HTTPException(
            status_code=403, detail="You can only view classes you teach or head."
        )

    scope_ids = [classroom_id] if classroom_id else (
        list(allowed) if allowed is not None else None
    )
    if scope_ids is not None:
        enrolled = select(ClassEnrollment.student_id).where(
            ClassEnrollment.classroom_id.in_(scope_ids or [0]),
            ClassEnrollment.academic_year == year,
            ClassEnrollment.status == EnrollmentStatus.ACTIVE,
        )
        query = query.where(Student.id.in_(enrolled))

    if q:
        pattern = f"%{q.strip().lower()}%"
        query = query.where(
            or_(
                func.lower(Student.first_name).like(pattern),
                func.lower(Student.last_name).like(pattern),
                func.lower(Student.unique_key).like(pattern),
            )
        )

    query = query.order_by(Student.first_name, Student.last_name)
    return await paginate(db, query, params)


# ---------------------------------------------------------------------------
# Bulk import (Excel / CSV) — onboarding & yearly intake
#
# Flow: pick class → upload file → preview rows with per-row status → the
# operator resolves every flagged row → commit writes only approved rows.
# Nothing is ever written during preview, and a re-uploaded file flags every
# row as a duplicate instead of double-creating.
# ---------------------------------------------------------------------------
IMPORT_ROLES = OFFICE_ROLES + ("head_of_studies",)

_STUDENT_ALIASES = {
    "first_name": {
        "first_name", "firstname", "first name", "given_name", "given name",
        "given names", "prenom", "prénom",
    },
    "last_name": {
        "last_name", "lastname", "last name", "surname", "family_name",
        "family name", "nom", "nom de famille",
    },
    "full_name": {"name", "names", "full_name", "full name", "student name", "student", "amazina"},
    "gender": {"gender", "sex", "sexe", "igitsina"},
    "date_of_birth": {
        "date_of_birth", "dob", "birth_date", "birth date", "date of birth",
        "date_de_naissance", "date de naissance", "amavuko", "yaravutse",
        "itariki y amavuko", "itariki yamavuko", "itariki y'amavuko",
    },
    "unique_key": {
        "unique_key", "admission_no", "admission no", "admission number",
        "reg_no", "registration_no", "student_no", "student id", "matricule",
    },
    "parent_phone": {"parent_phone", "parent phone", "guardian_phone", "phone", "telephone"},
}

_GENDER_MAP = {
    "m": "male", "male": "male", "boy": "male", "g": "male", "garcon": "male",
    "f": "female", "female": "female", "girl": "female", "fille": "female",
}

_NAME_REQUIRED = ("first_name", "full_name")


def _parse_spreadsheet(
    filename: str,
    data: bytes,
    mapping: dict[str, int] | None = None,
    header_row: int | None = None,
) -> list[dict]:
    """Read .xlsx or .csv into a list of canonical student row dicts."""
    rows_raw = iu.read_sheet(filename, data)
    if not rows_raw:
        raise ValueError("The file is empty — no student rows were found.")

    if mapping is not None:
        header_idx = header_row if header_row is not None else iu.first_nonempty_row(rows_raw)
        colmap = {k: v for k, v in mapping.items() if v is not None and v >= 0}
    else:
        header_idx, colmap = iu.detect_header(rows_raw, _STUDENT_ALIASES, _NAME_REQUIRED)
        if header_idx is None:
            raise ValueError("no name column detected")

    parsed: list[dict] = []
    for ridx, row in iu.data_rows(rows_raw, header_idx):
        first = iu.cell(row, colmap.get("first_name", -1))
        last = iu.cell(row, colmap.get("last_name", -1))
        full = iu.cell(row, colmap.get("full_name", -1))
        if full and not first and not last:
            parts = full.split()
            first, last = parts[0], " ".join(parts[1:])
        dob_raw = row[colmap["date_of_birth"]] if "date_of_birth" in colmap and colmap["date_of_birth"] < len(row) else None
        dob = iu.parse_dob(dob_raw)
        parsed.append({
            "row_index": ridx,
            "first_name": first,
            "last_name": last,
            "gender": iu.parse_gender(iu.cell(row, colmap.get("gender", -1)), _GENDER_MAP),
            "date_of_birth": dob,
            "dob_unreadable": dob is None and str(dob_raw or "").strip() != "",
            "unique_key": iu.cell(row, colmap.get("unique_key", -1)) or None,
        })
    if not parsed:
        raise ValueError("No student rows were found below the header row.")
    return parsed


def _next_suggested_key(taken: set[str], start: int) -> str:
    # `taken` holds lowercase keys; reserve lowercase but return the display form.
    n = start
    while f"s-{n:04d}" in taken:
        n += 1
    taken.add(f"s-{n:04d}")
    return f"S-{n:04d}"


async def _import_guard(
    db: AsyncSession, token: TokenPayload, classroom_id: int
) -> Classroom:
    classroom = await db.get(Classroom, classroom_id)
    if not classroom or classroom.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Classroom not found")
    if token.role == UserRole.HEAD_OF_CLASS.value:
        if not await _is_head_of_own_class(token, classroom_id, db):
            raise HTTPException(status_code=403, detail="You are not head of this class")
    return classroom


@router.get("/import/template")
async def import_template(
    token: TokenPayload = Depends(RoleChecker(*IMPORT_ROLES)),
):
    """Downloadable .xlsx import template with the expected columns."""
    from openpyxl import Workbook

    wb = Workbook()
    ws = wb.active
    ws.title = "Students"
    ws.append(["admission_no", "first_name", "last_name", "gender", "date_of_birth", "parent_phone"])
    ws.append(["", "Aline", "Mukamana", "F", "2016-03-14", ""])
    for col, width in zip("ABCDEF", (14, 16, 16, 10, 16, 16)):
        ws.column_dimensions[col].width = width

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="student-import-template.xlsx"'},
    )


@router.get("/export")
async def export_class_list(
    classroom_id: int = Query(...),
    academic_year: str | None = None,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*IMPORT_ROLES, "finance")),
):
    """Download the keyed class list (admission numbers + names) — the sheet
    other departments fill in (fee balances, photo filenames) and upload back.
    Matching downstream is by admission number, never by name."""
    classroom = await _import_guard(db, token, classroom_id)
    year = academic_year or classroom.academic_year or await resolve_active_year(db, token.tenant_id)

    rows = (await db.execute(
        select(Student)
        .join(ClassEnrollment, ClassEnrollment.student_id == Student.id)
        .where(
            ClassEnrollment.classroom_id == classroom_id,
            ClassEnrollment.academic_year == year,
            ClassEnrollment.status == EnrollmentStatus.ACTIVE,
        )
        .order_by(Student.first_name, Student.last_name)
    )).scalars().all()

    from openpyxl import Workbook
    wb = Workbook()
    ws = wb.active
    ws.title = classroom.name
    ws.append(["admission_no", "first_name", "last_name", "gender"])
    for s in rows:
        ws.append([s.unique_key, s.first_name, s.last_name, s.gender or ""])
    for col, width in zip("ABCD", (16, 18, 18, 10)):
        ws.column_dimensions[col].width = width

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    safe = re.sub(r"[^A-Za-z0-9]+", "-", classroom.name).strip("-")
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{safe}-{year}-students.xlsx"'},
    )


async def _preview_rows(
    db: AsyncSession, token: TokenPayload, parsed: list[dict], classroom_id: int, year: str
) -> schemas.ImportPreviewResult:
    # One pass over the school's students — cheap at school scale.
    existing = (await db.execute(
        select(Student).where(Student.tenant_id == token.tenant_id)
    )).scalars().all()
    by_key = {s.unique_key.lower(): s for s in existing}
    by_name: dict[str, list[Student]] = {}
    for s in existing:
        by_name.setdefault(f"{s.first_name} {s.last_name}".strip().lower(), []).append(s)

    enrolled = set((await db.execute(
        select(ClassEnrollment.student_id).where(
            ClassEnrollment.classroom_id == classroom_id,
            ClassEnrollment.academic_year == year,
            ClassEnrollment.status == EnrollmentStatus.ACTIVE,
        )
    )).scalars().all())

    taken_keys = set(by_key)
    seq = 1
    while f"s-{seq:04d}" in taken_keys:
        seq += 1

    rows: list[schemas.ImportRowPreview] = []
    counts = {"new": 0, "existing": 0, "duplicates": 0, "invalid": 0}
    file_keys: set[str] = set()

    for raw in parsed:
        first = (raw["first_name"] or "").strip()
        last = (raw["last_name"] or "").strip()
        key = raw["unique_key"]
        row = schemas.ImportRowPreview(
            row_index=raw["row_index"], first_name=first or None,
            last_name=last or None, gender=raw["gender"],
            date_of_birth=raw["date_of_birth"], unique_key=key,
            status="new",
        )
        if not first or not last:
            row.status = "invalid"
            row.message = "Missing first or last name"
            counts["invalid"] += 1
            rows.append(row)
            continue

        if key:
            if key.lower() in file_keys:
                row.status = "invalid"
                row.message = f"Admission number {key} appears twice in the file"
                counts["invalid"] += 1
                rows.append(row)
                continue
            file_keys.add(key.lower())
            match = by_key.get(key.lower())
            if match:
                row.status = "existing"
                row.matched_student_id = match.id
                row.matched_student = f"{match.first_name} {match.last_name} ({match.unique_key})"
                row.message = (
                    "Already on this class list"
                    if match.id in enrolled
                    else "Admission number already exists — link or skip"
                )
                counts["existing"] += 1
                rows.append(row)
                continue
        else:
            row.suggested_key = _next_suggested_key(taken_keys, seq)
            seq = int(row.suggested_key.split("-")[1]) + 1

        name_dupes = [
            s for s in by_name.get(f"{first} {last}".lower(), [])
            if not key or s.unique_key.lower() != key.lower()
        ]
        if name_dupes:
            m = name_dupes[0]
            row.status = "duplicate"
            row.matched_student_id = m.id
            row.matched_student = f"{m.first_name} {m.last_name} ({m.unique_key})"
            row.message = "Same name already exists — a different child, or the same student?"
            counts["duplicates"] += 1
        else:
            counts["new"] += 1
        if raw.get("dob_unreadable"):
            note = "Date of birth not understood — left blank"
            row.message = f"{row.message} · {note}" if row.message else note
        rows.append(row)

    return schemas.ImportPreviewResult(classroom_id=classroom_id, rows=rows, **counts)


@router.post("/import/preview", response_model=schemas.ImportPreviewResult)
async def import_preview(
    classroom_id: int = Form(...),
    file: UploadFile = File(...),
    mapping: str | None = Form(None),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*IMPORT_ROLES)),
):
    """Parse an uploaded class list and return a per-row preview. Writes nothing.

    Auto-detects columns from header names; when that fails it returns
    needs_mapping=True plus the raw headers and sample rows so the UI can
    offer a manual column mapper, then this is called again with `mapping`
    (JSON: field -> column index).
    """
    classroom = await _import_guard(db, token, classroom_id)
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="The uploaded file is empty")

    try:
        rows_raw = iu.read_sheet(file.filename or "", data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not rows_raw:
        raise HTTPException(status_code=400, detail="The file is empty — no student rows were found.")

    overrides: dict[str, int] | None = None
    if mapping:
        try:
            overrides = {
                k: int(v) for k, v in json.loads(mapping).items()
                if v is not None and int(v) >= 0
            }
        except (ValueError, TypeError):
            raise HTTPException(status_code=400, detail="Invalid column mapping")

    header_idx, auto_map = iu.detect_header(rows_raw, _STUDENT_ALIASES, _NAME_REQUIRED)
    display_idx = header_idx if header_idx is not None else iu.first_nonempty_row(rows_raw)
    headers = [iu.cell(rows_raw[display_idx], j) for j in range(len(rows_raw[display_idx]))]
    sample_rows = [
        [iu.cell(r, j)[:30] for j in range(min(len(r), 8))]
        for r in rows_raw[display_idx + 1:display_idx + 5]
    ]
    # field -> column index, for prefilling the mapper UI
    auto_map_fields = dict(auto_map)

    if overrides is None and header_idx is None:
        return schemas.ImportPreviewResult(
            classroom_id=classroom_id, rows=[], new=0, existing=0,
            duplicates=0, invalid=0, headers=headers, sample_rows=sample_rows,
            auto_map=auto_map_fields, needs_mapping=True,
        )

    try:
        parsed = _parse_spreadsheet(file.filename or "", data, mapping=overrides, header_row=header_idx)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    result = await _preview_rows(
        db, token, parsed, classroom_id,
        classroom.academic_year or await resolve_active_year(db, token.tenant_id),
    )
    result.headers = headers
    result.sample_rows = sample_rows
    result.auto_map = auto_map_fields
    return result


@router.post("/import/commit", response_model=schemas.ImportCommitResult)
async def import_commit(
    payload: schemas.ImportCommitRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*IMPORT_ROLES)),
):
    """Write the operator-approved rows: create new students, link existing
    ones into this class for the year, or skip. Server-side validation runs
    again — a tampered preview cannot inject rows."""
    classroom = await _import_guard(db, token, payload.classroom_id)
    year = classroom.academic_year or await resolve_active_year(db, token.tenant_id)

    existing = (await db.execute(
        select(Student).where(Student.tenant_id == token.tenant_id)
    )).scalars().all()
    by_key = {s.unique_key.lower(): s for s in existing}
    by_id = {s.id: s for s in existing}
    taken_keys = set(by_key)
    seq = 1
    while f"s-{seq:04d}" in taken_keys:
        seq += 1

    result = schemas.ImportCommitResult(created=0, linked=0, skipped=0, failed=[])
    created_names = 0

    for row in payload.rows:
        if row.action == "skip":
            result.skipped += 1
            continue

        if row.action == "link":
            target = by_id.get(row.link_student_id or -1)
            if not target:
                result.failed.append(schemas.ImportFailure(
                    row_index=row.row_index,
                    name=f"{row.first_name or ''} {row.last_name or ''}".strip() or "?",
                    reason="The student to link was not found",
                ))
                continue
            already = (await db.execute(
                select(ClassEnrollment).where(
                    ClassEnrollment.student_id == target.id,
                    ClassEnrollment.academic_year == year,
                    ClassEnrollment.status == EnrollmentStatus.ACTIVE,
                )
            )).scalar_one_or_none()
            if already:
                if already.classroom_id == classroom.id:
                    result.skipped += 1
                    continue
                already.status = EnrollmentStatus.TRANSFERRED
                already.left_at = date.today()
            db.add(ClassEnrollment(
                tenant_id=token.tenant_id,
                student_id=target.id,
                classroom_id=classroom.id,
                academic_year=year,
                status=EnrollmentStatus.ACTIVE,
                enrolled_at=date.today(),
                created_by_id=int(token.sub),
            ))
            target.classroom_id = classroom.id
            target.active = True
            result.linked += 1
            continue

        first = (row.first_name or "").strip()
        last = (row.last_name or "").strip()
        if not first or not last:
            result.failed.append(schemas.ImportFailure(
                row_index=row.row_index, name=first or last or "?",
                reason="Missing first or last name",
            ))
            continue

        key = (row.unique_key or "").strip() or _next_suggested_key(taken_keys, seq)
        if key.lower() in by_key:
            result.failed.append(schemas.ImportFailure(
                row_index=row.row_index, name=f"{first} {last}",
                reason=f"Admission number {key} is already in use",
            ))
            continue
        taken_keys.add(key.lower())

        student = Student(
            tenant_id=token.tenant_id,
            unique_key=key,
            first_name=first,
            last_name=last,
            gender=row.gender or None,
            date_of_birth=row.date_of_birth,
            classroom_id=classroom.id,
        )
        db.add(student)
        await db.flush()
        by_key[key.lower()] = student
        db.add(ClassEnrollment(
            tenant_id=token.tenant_id,
            student_id=student.id,
            classroom_id=classroom.id,
            academic_year=year,
            status=EnrollmentStatus.ACTIVE,
            enrolled_at=date.today(),
            created_by_id=int(token.sub),
        ))
        by_id[student.id] = student
        result.created += 1
        created_names += 1

    await record_audit(
        db, token, action="student.import",
        entity_type="classroom", entity_id=classroom.id,
        summary=(
            f"Imported students into {classroom.name} for {year}: "
            f"{result.created} created, {result.linked} linked, "
            f"{result.skipped} skipped, {len(result.failed)} failed"
        ),
        request=request,
    )
    await db.commit()
    return result


@router.get("/{student_id}", response_model=schemas.StudentOut)
async def get_student(
    student_id: int,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(get_current_token),
):
    student = await db.get(Student, student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    if token.role == UserRole.PARENT.value:
        link = await db.execute(
            select(ParentStudent).where(
                ParentStudent.student_id == student_id,
                ParentStudent.parent_id == int(token.sub),
                ParentStudent.active == True,
            )
        )
        if not link.scalar_one_or_none():
            raise HTTPException(status_code=403, detail="This is not your child")

    # A class-scoped teacher may only open a child in one of their classes.
    allowed = await visible_classroom_ids(db, token)
    if allowed is not None:
        enrolled = await db.execute(
            select(ClassEnrollment.classroom_id).where(
                ClassEnrollment.student_id == student_id,
                ClassEnrollment.status == EnrollmentStatus.ACTIVE,
            )
        )
        their_classes = {row[0] for row in enrolled.all()}
        if student.classroom_id:
            their_classes.add(student.classroom_id)
        if not (their_classes & allowed):
            raise HTTPException(
                status_code=403,
                detail="This student is not in a class you teach or head.",
            )

    return student


@router.patch("/{student_id}", response_model=schemas.StudentOut)
async def update_student(
    student_id: int,
    payload: schemas.StudentUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*OFFICE_ROLES)),
):
    """Correct a student's details. Names are deliberately office-only."""
    student = await db.get(Student, student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        return student

    for field, value in changes.items():
        setattr(student, field, value)

    await record_audit(
        db, token, action="student.update",
        entity_type="student", entity_id=student.id,
        summary=f"Updated {student.first_name} {student.last_name}: "
                + ", ".join(f"{k}={v}" for k, v in changes.items()),
        request=request,
    )

    await db.commit()
    await db.refresh(student)
    return student


# ---------------------------------------------------------------------------
# Bulk photo import — zip of images named <admission_no>.<ext>
#
# Same preview→commit contract: preview lists which filenames match students;
# commit re-reads the zip and stores each matched photo. Matching is by
# admission number only — filenames are never trusted to carry names.
# ---------------------------------------------------------------------------
_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
_IMAGE_TYPES = {
    ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".png": "image/png", ".webp": "image/webp",
}


def _read_photo_zip(data: bytes) -> tuple[dict[str, tuple[str, bytes, str]], list[str]]:
    """admission-key (lower) -> (filename, bytes, content_type), plus a list of
    filenames dropped because the same admission number appeared twice."""
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise ValueError("That is not a zip file — compress the photos into a .zip first.")

    out: dict[str, tuple[str, bytes, str]] = {}
    dupes: list[str] = []
    for name in zf.namelist():
        base = name.rsplit("/", 1)[-1]  # ignore folders inside the zip
        stem, dot, ext = base.rpartition(".")
        if not dot or f".{ext.lower()}" not in _IMAGE_EXTS or not stem.strip():
            continue
        key = stem.strip().lower()
        if key in out:
            dupes.append(base)
            continue
        out[key] = (base, zf.read(name), _IMAGE_TYPES[f".{ext.lower()}"])
    return out, dupes


async def _photo_matches(
    db: AsyncSession, token: TokenPayload, photos: dict, dupes: list[str] | None = None
) -> schemas.PhotoPreviewResult:
    students = (await db.execute(
        select(Student).where(Student.tenant_id == token.tenant_id)
    )).scalars().all()
    by_key = {s.unique_key.lower(): s for s in students}

    matched, unmatched = [], []
    for key, (filename, _data, _ct) in photos.items():
        student = by_key.get(key)
        row = schemas.PhotoMatchRow(
            filename=filename, admission_no=key,
            status="matched" if student else "unmatched",
            student_id=student.id if student else None,
            student_name=f"{student.first_name} {student.last_name}" if student else None,
            message=(
                "Will replace existing photo" if student and student.photo_url
                else None if student else "No student with this admission number"
            ),
        )
        (matched if student else unmatched).append(row)
    for fname in dupes or []:
        unmatched.append(schemas.PhotoMatchRow(
            filename=fname, admission_no="", status="duplicate",
            message="Duplicate admission number inside the zip — the first file was kept",
        ))
    return schemas.PhotoPreviewResult(
        matched=matched, unmatched=unmatched,
        matched_count=len(matched), unmatched_count=len(unmatched),
    )


@router.post("/photos/preview", response_model=schemas.PhotoPreviewResult)
async def photos_preview(
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*OFFICE_ROLES)),
):
    """Preview a photo zip: every image matched to a student by filename =
    admission number. Writes nothing."""
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="The uploaded file is empty")
    try:
        photos, dupes = _read_photo_zip(data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not photos:
        raise HTTPException(
            status_code=400,
            detail="No usable photos found — name each image <admission number>.jpg inside the zip.",
        )
    return await _photo_matches(db, token, photos, dupes)


@router.post("/photos/commit", response_model=schemas.PhotoCommitResult)
async def photos_commit(
    request: Request,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*OFFICE_ROLES)),
):
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="The uploaded file is empty")
    try:
        photos, _dupes = _read_photo_zip(data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    students = (await db.execute(
        select(Student).where(Student.tenant_id == token.tenant_id)
    )).scalars().all()
    by_key = {s.unique_key.lower(): s for s in students}

    result = schemas.PhotoCommitResult(uploaded=0, failed=[])
    for key, (filename, blob, content_type) in photos.items():
        student = by_key.get(key)
        if not student:
            continue  # preview already told the operator this file has no match
        try:
            url = await upload_student_photo(
                tenant_id=token.tenant_id,
                student_key=student.unique_key,
                data=blob,
                content_type=content_type,
            )
        except (ValueError, RuntimeError) as exc:
            result.failed.append(schemas.ImportFailure(
                row_index=0, name=filename, reason=str(exc),
            ))
            continue
        student.photo_url = url
        result.uploaded += 1

    await record_audit(
        db, token, action="student.photos.import",
        entity_type="student", entity_id=None,
        summary=f"Bulk photo import: {result.uploaded} photos attached, {len(result.failed)} failed",
        request=request,
    )
    await db.commit()
    return result


# ---------------------------------------------------------------------------
# Passport photo
# ---------------------------------------------------------------------------
@router.post("/{student_id}/photo", response_model=schemas.StudentOut)
async def upload_photo(
    student_id: int,
    request: Request,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*OFFICE_ROLES)),
):
    """
    Attach an optional passport photo. Stored in the object-storage bucket, not
    in the database, and surfaced in autosuggest results afterwards.
    """
    student = await db.get(Student, student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="The uploaded file is empty")

    try:
        url = await upload_student_photo(
            tenant_id=token.tenant_id,
            student_key=student.unique_key,
            data=data,
            content_type=file.content_type or "image/jpeg",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc))

    previous = student.photo_url
    student.photo_url = url

    await record_audit(
        db, token, action="student.photo.upload",
        entity_type="student", entity_id=student.id,
        summary=f"Uploaded photo for {student.first_name} {student.last_name}",
        request=request,
    )

    await db.commit()
    await db.refresh(student)

    if previous and previous != url:
        await delete_student_photo(previous)

    return student


@router.delete("/{student_id}/photo", response_model=schemas.StudentOut)
async def remove_photo(
    student_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    token: TokenPayload = Depends(RoleChecker(*OFFICE_ROLES)),
):
    student = await db.get(Student, student_id)
    if not student or student.tenant_id != token.tenant_id:
        raise HTTPException(status_code=404, detail="Student not found")

    previous = student.photo_url
    student.photo_url = None

    await record_audit(
        db, token, action="student.photo.delete",
        entity_type="student", entity_id=student.id,
        summary=f"Removed photo for {student.first_name} {student.last_name}",
        request=request,
    )

    await db.commit()
    await db.refresh(student)
    await delete_student_photo(previous)
    return student
