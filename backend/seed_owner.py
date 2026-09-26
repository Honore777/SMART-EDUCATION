"""
One-time bootstrap: create the platform owner account.

Run from the backend directory:

    python seed_owner.py

Prompts for email, full name, and password (hidden input). Writes directly to
the database — the API server does not need to be running.
"""
import asyncio
import getpass
import sys

from sqlalchemy.future import select

from app.database import AsyncSessionLocal
from app.auth import get_password_hash
from app.models import User, UserRole


async def main() -> int:
    print("=== SmartEducation — platform owner setup ===\n")

    email = input("Email: ").strip().lower()
    if not email or "@" not in email:
        print("A valid email is required.")
        return 1

    full_name = input("Full name: ").strip()
    if not full_name:
        print("Full name is required.")
        return 1

    password = getpass.getpass("Password (min 8 chars): ")
    if len(password) < 8:
        print("Password must be at least 8 characters.")
        return 1

    confirm = getpass.getpass("Confirm password: ")
    if password != confirm:
        print("Passwords do not match.")
        return 1

    async with AsyncSessionLocal() as session:
        existing = await session.execute(
            select(User).where(User.role == UserRole.PLATFORM_OWNER)
        )
        if existing.scalar_one_or_none():
            print("\nA platform owner already exists. Nothing was changed.")
            return 1

        taken = await session.execute(select(User).where(User.email == email))
        if taken.scalar_one_or_none():
            print(f"\n{email} is already registered. Nothing was changed.")
            return 1

        owner = User(
            tenant_id=None,
            email=email,
            full_name=full_name,
            hashed_password=get_password_hash(password),
            role=UserRole.PLATFORM_OWNER,
            is_active=True,
        )
        session.add(owner)
        await session.commit()

    print(f"\nPlatform owner created: {email}")
    print("Sign in at /login — you will land on the Platform console.")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
