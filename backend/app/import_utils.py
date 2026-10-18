"""
Shared spreadsheet-import machinery.

Every bulk import (students, teachers, fee balances, …) follows the same
contract: read .xlsx/.csv into raw rows → auto-detect the header row and
column roles from header-name aliases (falling back to an operator-chosen
mapping) → produce canonical row dicts for preview → commit only approved
rows. Nothing here writes to the database.
"""

import csv
import io
import re
import unicodedata
from datetime import date, datetime


def normalise_header(value) -> str:
    # Strip again after collapsing punctuation — "  Reg No. " -> "reg no"
    return re.sub(r"[\s_.\-]+", " ", str(value or "").strip().lower()).strip()


def column_map(headers, aliases: dict[str, set]) -> dict[str, int]:
    """Map canonical field -> column index, using the caller's header aliases."""
    mapping: dict[str, int] = {}
    for idx, raw in enumerate(headers):
        norm = normalise_header(raw).replace(" ", "_")
        spaced = normalise_header(raw)
        for field, names in aliases.items():
            if norm in names or spaced in names:
                mapping.setdefault(field, idx)
    return mapping


def cell(row, idx) -> str:
    if idx is None or idx < 0 or idx >= len(row):
        return ""
    return str(row[idx] if row[idx] is not None else "").strip()


def parse_gender(raw: str, gender_map: dict[str, str] | None = None) -> str | None:
    if not raw:
        return None
    folded = unicodedata.normalize("NFKD", raw.strip().lower())
    folded = folded.encode("ascii", "ignore").decode()
    if gender_map:
        mapped = gender_map.get(folded) or gender_map.get(raw.strip().lower())
        return mapped or folded or None
    return folded or None


_DATE_FORMATS = ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d", "%m/%d/%Y")


def parse_dob(raw) -> date | None:
    if raw is None or str(raw).strip() == "":
        return None
    if isinstance(raw, datetime):
        return raw.date()
    if isinstance(raw, date):
        return raw
    text = str(raw).strip()
    for fmt in _DATE_FORMATS:
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


def read_sheet(filename: str, data: bytes) -> list[list]:
    """Read .xlsx or .csv into raw row lists."""
    lower = (filename or "").lower()
    if lower.endswith(".csv"):
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("latin-1", errors="replace")
        return [list(r) for r in csv.reader(io.StringIO(text))]
    if lower.endswith((".xlsx", ".xlsm")):
        try:
            from openpyxl import load_workbook
            wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
            ws = wb.active
            return [list(r) for r in ws.iter_rows(values_only=True)]
        except Exception:
            raise ValueError(
                "That Excel file could not be opened — please re-save it as .xlsx and try again."
            )
    raise ValueError("Please upload an .xlsx or .csv file.")


def detect_header(
    rows_raw: list[list], aliases: dict[str, set], required: tuple[str, ...]
) -> tuple[int | None, dict[str, int]]:
    """Find the header row (first row whose columns map to a required field)
    within the first 5 rows, and return its column map."""
    for i, row in enumerate(rows_raw[:5]):
        m = column_map(row, aliases)
        if any(f in m for f in required):
            return i, m
    return None, {}


def first_nonempty_row(rows_raw: list[list]) -> int:
    for i, row in enumerate(rows_raw[:10]):
        if any(cell(row, j) != "" for j in range(len(row))):
            return i
    return 0


def data_rows(rows_raw: list[list], header_idx: int):
    """Yield (spreadsheet row number, row) for each non-empty data row."""
    for ridx, row in enumerate(rows_raw[header_idx + 1 :], start=header_idx + 2):
        if all(cell(row, j) == "" for j in range(len(row))):
            continue
        yield ridx, row
