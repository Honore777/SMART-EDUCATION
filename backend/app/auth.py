"""
Authentication helpers: password hashing, JWT encode/decode, and current user.
"""
from datetime import datetime, timedelta
from typing import Optional
import jwt
from passlib.context import CryptContext
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from pydantic import BaseModel
from app.config import settings


# OAuth2 scheme for Swagger docs and token extraction
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login", auto_error=False)


# Bcrypt password context
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")


# ---------------------------------------------------------------------------
# Pydantic token payload
# ---------------------------------------------------------------------------
class TokenPayload(BaseModel):
    """Decoded JWT content."""
    sub: str      # user id as string
    tenant_id: int
    role: str
    exp: int
    # True while the account still uses a temporary password set by an
    # admin/owner. Every endpoint except /auth/change-password and
    # /auth/logout rejects such tokens.
    mcp: bool = False


# ---------------------------------------------------------------------------
# Password utilities
# ---------------------------------------------------------------------------
def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Compare a plain password with its bcrypt hash."""
    return pwd_context.verify(plain_password, hashed_password)


def get_password_hash(password: str) -> str:
    """Hash a plain password for storage."""
    return pwd_context.hash(password)


# ---------------------------------------------------------------------------
# JWT utilities
# ---------------------------------------------------------------------------
def create_access_token(
    user_id: int,
    tenant_id: int,
    role: str,
    expires_delta: Optional[timedelta] = None,
    must_change_password: bool = False,
) -> str:
    """Create a JWT containing user identity, tenant, and role."""
    if expires_delta:
        expire = datetime.utcnow() + expires_delta
    else:
        expire = datetime.utcnow() + timedelta(minutes=settings.access_token_expire_minutes)

    payload = {
        "sub": str(user_id),
        "tenant_id": tenant_id,
        "role": role,
        "exp": expire,
        "mcp": must_change_password,
    }
    return jwt.encode(payload, settings.secret_key, algorithm="HS256")


def decode_access_token(token: str) -> TokenPayload:
    """Decode and validate a JWT; raise 401 on failure."""
    try:
        decoded = jwt.decode(token, settings.secret_key, algorithms=["HS256"])
        return TokenPayload(**decoded)
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token expired")
    except jwt.PyJWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")


# ---------------------------------------------------------------------------
# FastAPI dependencies
# ---------------------------------------------------------------------------
async def decode_request_token(
    request: Request,
    token: Optional[str] = Depends(oauth2_scheme),
) -> TokenPayload:
    """
    Extract and decode the caller's JWT without any policy checks.

    Used directly by endpoints that must remain reachable while a forced
    password change is pending (e.g. /auth/change-password itself).
    """
    if not token:
        token = request.cookies.get("access_token")
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    return decode_access_token(token)


async def validate_token(
    token: TokenPayload = Depends(decode_request_token),
) -> TokenPayload:
    """Dependency that returns the decoded token or raises 401/403."""
    if token.mcp:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You must set a new password before continuing",
        )
    return token


# ---------------------------------------------------------------------------
# Role-based access control
# ---------------------------------------------------------------------------
class RoleChecker:
    """Reusable dependency to restrict endpoints to one or more roles."""
    def __init__(self, *allowed_roles: str):
        self.allowed_roles = set(allowed_roles)

    def __call__(self, token: TokenPayload = Depends(validate_token)) -> TokenPayload:
        if token.role not in self.allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to perform this action",
            )
        return token
