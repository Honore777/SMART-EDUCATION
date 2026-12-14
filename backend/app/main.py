"""
FastAPI application entry point.

All routers are mounted under `/api/v1` so the frontend calls a predictable
base path. CORS is enabled for local development.
"""
import asyncio
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from app.config import settings
from app.routers import (
    auth, users, schools, academic, students, attendance, marks,
    finance, stock, library, discipline, reports, dashboard, notifications,
    parents, enrollment, audit, platform, report_flow, timetable, accounting,
)
from app.subscription_watch import watch_subscriptions, notify_newly_expired
from app.database import AsyncSessionLocal


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Catch up on any school that lapsed while the server was down, then keep
    # watching hourly so the platform owner is pushed about new expiries.
    try:
        async with AsyncSessionLocal() as session:
            await notify_newly_expired(session)
    except Exception:
        pass
    watcher = asyncio.create_task(watch_subscriptions())
    yield
    watcher.cancel()


app = FastAPI(
    title=settings.app_name,
    description="Multi-tenant school management system backend",
    version="0.1.0",
    lifespan=lifespan,
)


# CORS: allow the Next.js frontend and any configured origins.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Mount all routers under /api/v1
prefix = "/api/v1"
app.include_router(auth.router, prefix=prefix)
app.include_router(users.router, prefix=prefix)
app.include_router(schools.router, prefix=prefix)
app.include_router(academic.router, prefix=prefix)
app.include_router(students.router, prefix=prefix)
app.include_router(attendance.router, prefix=prefix)
app.include_router(marks.router, prefix=prefix)
app.include_router(report_flow.router, prefix=prefix)
app.include_router(finance.router, prefix=prefix)
app.include_router(stock.router, prefix=prefix)
app.include_router(library.router, prefix=prefix)
app.include_router(discipline.router, prefix=prefix)
app.include_router(reports.router, prefix=prefix)
app.include_router(dashboard.router, prefix=prefix)
app.include_router(notifications.router, prefix=prefix)
app.include_router(parents.router, prefix=prefix)
app.include_router(enrollment.router, prefix=prefix)
app.include_router(audit.router, prefix=prefix)
app.include_router(platform.router, prefix=prefix)
app.include_router(timetable.router, prefix=prefix)
app.include_router(accounting.router, prefix=prefix)


# Student photos are normally served from the Supabase Storage CDN. When those
# credentials are absent the storage helper writes to `backend/uploads/`, so we
# expose that directory for local development.
UPLOAD_DIR = Path(__file__).resolve().parent.parent / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(UPLOAD_DIR)), name="uploads")


@app.middleware("http")
async def uploads_cache_headers(request, call_next):
    """
    Uploaded object names embed a unique hash, so files never change in place
    and can be cached long-term. Supabase Storage already sends its own CDN
    headers — this only affects the local /uploads fallback.
    """
    response = await call_next(request)
    if request.url.path.startswith("/uploads/") and response.status_code == 200:
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return response


@app.get("/")
async def root():
    return {
        "name": settings.app_name,
        "status": "ok",
        "docs": "/docs",
    }


@app.get("/health")
async def health():
    """Liveness + DB connectivity probe for smoke tests and uptime checks."""
    from sqlalchemy import text
    from app.database import engine

    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        db = "ok"
    except Exception:
        db = "unreachable"

    return {"status": "ok" if db == "ok" else "degraded", "database": db}
