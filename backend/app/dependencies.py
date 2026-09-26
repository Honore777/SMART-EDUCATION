"""
Shared FastAPI dependencies: database session + tenant context + common auth helpers.
"""
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi import Depends
from app.database import AsyncSessionLocal, set_tenant
from app.auth import validate_token, TokenPayload


async def get_db(token: TokenPayload = Depends(validate_token)) -> AsyncSession:
    """
    Provides an async SQLAlchemy session scoped to the authenticated user's tenant.
    Also sets the Postgres `app.current_tenant` variable for Row Level Security.
    """
    session = AsyncSessionLocal()
    try:
        await set_tenant(session, token.tenant_id)
        yield session
    finally:
        await session.close()


async def get_current_token(token: TokenPayload = Depends(validate_token)) -> TokenPayload:
    """Returns the decoded JWT payload (useful when only the identity is needed)."""
    return token
