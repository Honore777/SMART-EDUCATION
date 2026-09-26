"""
Academic year resolution.

Almost every operation (attendance, marks, fees, rosters) is scoped to a school
year. Rather than making every caller pass the year explicitly, modules resolve
the tenant's active year through this helper.
"""
from datetime import date
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.models import AcademicYear


def default_year_label(today: date | None = None) -> str:
    """
    Fallback label when a school has not created any academic year yet.

    Rwandan primary schools open in the first term of the calendar year, so a
    year that starts in January is labelled "2026-2027" only from September.
    """
    today = today or date.today()
    if today.month >= 9:
        return f"{today.year}-{today.year + 1}"
    return f"{today.year - 1}-{today.year}"


async def resolve_active_year(db: AsyncSession, tenant_id: int) -> str:
    """Return the tenant's active academic year label, or a sensible default."""
    result = await db.execute(
        select(AcademicYear).where(
            AcademicYear.tenant_id == tenant_id,
            AcademicYear.is_active == True,
        )
    )
    year = result.scalars().first()
    if year:
        return year.year
    return default_year_label()


async def get_active_year_row(db: AsyncSession, tenant_id: int) -> AcademicYear | None:
    """Return the active AcademicYear row itself, when one exists."""
    result = await db.execute(
        select(AcademicYear).where(
            AcademicYear.tenant_id == tenant_id,
            AcademicYear.is_active == True,
        )
    )
    return result.scalars().first()
