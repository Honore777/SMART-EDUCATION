"""
Database engine and session management.

- Uses async PostgreSQL (asyncpg) for FastAPI.
- Sets PostgreSQL `app.current_tenant` local variable on every connection so
  Row Level Security policies can enforce multi-tenancy automatically.
"""
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import declarative_base
from sqlalchemy import text
from app.config import settings


Base = declarative_base()

engine = create_async_engine(
    settings.active_database_url,
    future=True,
    echo=False,
    pool_pre_ping=True,
)

AsyncSessionLocal = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autocommit=False,
    autoflush=False,
)


async def set_tenant(session: AsyncSession, tenant_id: int) -> None:
    """Tell Postgres which tenant this session belongs to for RLS.

    `SET` cannot take bind parameters, so we use set_config() with
    is_local=true, which is the parameterized equivalent of SET LOCAL.
    """
    await session.execute(
        text("SELECT set_config('app.current_tenant', :t, true)"),
        {"t": str(tenant_id)},
    )


async def get_db(tenant_id: int = 0):
    """FastAPI dependency that yields an async DB session with tenant context.

    In real endpoints the tenant_id is extracted from the authenticated user.
    """
    session = AsyncSessionLocal()
    try:
        await set_tenant(session, tenant_id)
        yield session
    finally:
        await session.close()
