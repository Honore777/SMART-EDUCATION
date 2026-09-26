"""
Reusable pagination helpers.

Large lists (students, payments, audit logs, discipline records) are paginated
so the UI stays fast on modest school hardware and slow networks.
"""
from typing import Generic, TypeVar, List, Sequence
from fastapi import Query
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.sql import Select
from sqlalchemy.ext.asyncio import AsyncSession

T = TypeVar("T")

MAX_PAGE_SIZE = 100


class PageParams(BaseModel):
    """Query parameters for a paginated request."""
    page: int = 1
    page_size: int = 25

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.page_size


def page_params(
    page: int = Query(1, ge=1, description="1-based page number"),
    page_size: int = Query(25, ge=1, le=MAX_PAGE_SIZE, description="Rows per page"),
) -> PageParams:
    """FastAPI dependency that validates pagination query parameters."""
    return PageParams(page=page, page_size=page_size)


class Page(BaseModel, Generic[T]):
    """Standard paginated envelope returned by list endpoints."""
    items: List[T]
    total: int
    page: int
    page_size: int
    total_pages: int
    has_next: bool
    has_prev: bool


def build_page(items: Sequence[T], total: int, params: PageParams) -> dict:
    """Assemble the pagination envelope as a plain dict."""
    total_pages = max(1, (total + params.page_size - 1) // params.page_size)
    return {
        "items": list(items),
        "total": total,
        "page": params.page,
        "page_size": params.page_size,
        "total_pages": total_pages,
        "has_next": params.page < total_pages,
        "has_prev": params.page > 1,
    }


async def paginate(db: AsyncSession, query: Select, params: PageParams) -> dict:
    """
    Run a COUNT then a LIMIT/OFFSET slice of the same query and return the
    standard pagination envelope.
    """
    count_query = select(func.count()).select_from(query.order_by(None).subquery())
    total = (await db.execute(count_query)).scalar() or 0
    result = await db.execute(query.limit(params.page_size).offset(params.offset))
    return build_page(result.scalars().all(), total, params)
