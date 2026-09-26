# SmartEducation

A professional, multi-tenant school management system built with **Next.js 14**, **FastAPI**, and **Supabase / PostgreSQL**.

It connects teachers, heads of class, finance, store keepers, librarians, disciplinarians, administrators, and parents in one place.

## Modules

- **Attendance** – teachers mark present/absent/late/excused; parents are notified instantly via push + SMS fallback.
- **Marks** – record quizzes, tests, and exams; see per-subject averages and simple strong/average/weak standing.
- **Finance** – fee structures, partial/full payments, cashbook/ledger, and Excel reports.
- **Stock** – track rice, beans, etc.; record in/out transactions; low-stock and simple usage forecasts.
- **Library** – catalog books, lend by student ID, track returns and overdue.
- **Discipline** – log incidents and notify parents for medium/high severity.
- **Reports** – export marks, attendance, and finance as Excel.
- **Parent portal** – parents log in to see their child’s attendance, marks, fees, library, and discipline.
- **Auth** – FastAPI JWT stored in an `HttpOnly` `Secure` `SameSite` cookie; Zustand keeps only non-sensitive user claims in the UI.
- **i18n** – English and Kinyarwanda (`/en`, `/rw`).
- **Multi-tenancy** – every table is scoped by `tenant_id`, ready for reselling to other schools.

## Folder structure

```
schoolsmartsystem/
├── backend/         # FastAPI + SQLAlchemy + Alembic
│   ├── app/
│   ├── alembic/
│   └── scripts/
└── frontend/        # Next.js 14 App Router + next-intl + Tailwind
    └── src/app/[locale]/...
```

## Quick start (local)

### 1. Database

Option A: start a local Postgres (port 5432) and create a database `smarteducation`.

Option B: use Supabase and copy the direct connection string.

### 2. Backend

```powershell
cd backend
python -m venv venv
.\venv\Scripts\activate
pip install -r requirements.txt

# Copy example env and edit it
copy .env.example .env
```

Fill in `DATABASE_URL`, `SYNC_DATABASE_URL`, and `SECRET_KEY` in `.env`.

Seed the demo school:

```powershell
python scripts/seed.py
```

> Default login: `admin@smarteducation.com` / `admin123` for tenant id `1`.

Run the API:

```powershell
uvicorn app.main:app --reload --port 8000
```

API docs: `http://localhost:8000/docs`

### 3. Frontend

```powershell
cd frontend
copy .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000/en/login`.

## Deploying to production

Everything is env-driven — no code changes needed, only values:

### Backend env (Render / Railway / Fly)
| Variable | Production value |
|---|---|
| `DATABASE_MODE` | `production` |
| `DATABASE_URL` | Supabase pooled connection (asyncpg) |
| `SYNC_DATABASE_URL` | Same, without `+asyncpg` (for Alembic) |
| `SECRET_KEY` | Long random string — rotate from dev |
| `COOKIE_SECURE` | `true` (required over HTTPS) |
| `COOKIE_SAMESITE` | `lax` |
| `CORS_ORIGINS` | `https://your-frontend-domain` |
| `GOOGLE_APPLICATION_CREDENTIALS` | Path to `firebase-service-account.json` |

Run migrations once per deploy: `alembic upgrade head`

### Frontend env (Vercel)
| Variable | Value |
|---|---|
| `NEXT_PUBLIC_API_URL` | `https://your-api-domain/api/v1` |
| `NEXT_PUBLIC_FIREBASE_*` | Web-app config + VAPID key from Firebase Console |

### Push notifications checklist
1. `backend/firebase-service-account.json` in place (never commit — it's gitignored).
2. `NEXT_PUBLIC_FIREBASE_*` set on the frontend host.
3. HTTPS — browsers refuse push permission on plain HTTP.

### First-run after deploy
1. `alembic upgrade head`
2. `POST /api/v1/auth/seed` with the `SECRET_KEY` as `master_key` to create the platform owner.
3. Schools self-register at `/register`.

## Tech stack

- **Frontend:** Next.js 14, React, TypeScript, Tailwind CSS, next-intl, Lucide icons
- **Backend:** FastAPI, SQLAlchemy 2.0 (async), Alembic, PyJWT, passlib
- **Database:** PostgreSQL 15+ (works with Supabase or self-hosted)
- **Notifications:** Firebase Cloud Messaging + optional Twilio SMS + Resend email
