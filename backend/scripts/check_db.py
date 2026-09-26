"""Quick DB sanity check: table count, alembic stamp, and seeded rows."""
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine
from app.config import settings


async def main():
    engine = create_async_engine(settings.active_database_url)
    async with engine.connect() as conn:
        r = await conn.execute(
            text("select count(*) from information_schema.tables where table_schema='public'")
        )
        print("public tables:", r.scalar())

        try:
            r = await conn.execute(text("select version_num from alembic_version"))
            print("alembic version:", r.scalar())
        except Exception:
            print("alembic version: (no alembic_version table)")

        for table in ("schools", "users", "students", "classrooms", "academic_years"):
            try:
                r = await conn.execute(text(f"select count(*) from {table}"))
                print(f"{table}:", r.scalar())
            except Exception as e:
                print(f"{table}: missing ({e.__class__.__name__})")

    await engine.dispose()


asyncio.run(main())
