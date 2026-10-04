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

The frontend and backend deploy separately: Next.js to Vercel, FastAPI to a
container host (Render / Railway / Fly). Everything is env-driven — no code
changes are needed, only values.

### Backend env (Render / Railway / Fly)
| Variable | Production value |
|---|---|
| `DATABASE_MODE` | `production` |
| `DATABASE_URL` | Supabase pooled connection (asyncpg) |
| `SYNC_DATABASE_URL` | Same, without `+asyncpg` (for Alembic) |
| `SECRET_KEY` | Long random string — rotate from dev |
| `COOKIE_SECURE` | `true` (required over HTTPS) |
| `COOKIE_SAMESITE` | `none` — see below |
| `CORS_ORIGINS` | `https://your-app.vercel.app` (exact, no trailing slash) |
| `GOOGLE_APPLICATION_CREDENTIALS` | Path to `firebase-service-account.json` |

> **`COOKIE_SAMESITE` must be `none` when the frontend and backend are on
> different domains** (e.g. `*.vercel.app` calling `*.onrender.com`). The auth
> JWT travels in an HttpOnly cookie, and browsers refuse to send a `lax` cookie
> on a cross-site request — every call would 401 and login would appear to
> "succeed" then immediately bounce back. `none` also requires
> `COOKIE_SECURE=true`; the browser rejects `SameSite=None` without `Secure`.
>
> Keep `lax` only if you serve both from one domain (e.g. the API behind
> `yourdomain.com/api` via a proxy), which is the more secure arrangement.

Run migrations once per deploy: `alembic upgrade head`

### Frontend (Vercel)

This is a monorepo, so in the Vercel project settings set
**Root Directory = `frontend`**. Without it the build fails immediately —
Vercel looks for `package.json` at the repository root and finds the backend.

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_API_URL` | `https://your-api-domain/api/v1` (include `/api/v1`) |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | From Firebase Console → Web app config |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | ditto |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | ditto |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | ditto |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | ditto |
| `NEXT_PUBLIC_FIREBASE_VAPID_KEY` | Cloud Messaging → Web Push certificates |

`NEXT_PUBLIC_*` values are baked in at build time, so **redeploy after
changing any of them** — editing the variable alone changes nothing.

### Deploy order
1. Deploy the backend first; note its public URL.
2. Set `NEXT_PUBLIC_API_URL` on Vercel to that URL and deploy the frontend.
3. Go back and set `CORS_ORIGINS` on the backend to the Vercel URL, then
   restart it. (Step 3 needs a URL that only exists after step 2.)

### Push notifications checklist
1. Backend credentials, either way (the env var wins if both are set):
   - `FIREBASE_CREDENTIALS_JSON` — the whole service-account JSON as one env
     var, raw or base64. Best for hosting; the key never touches the repo.
   - `GOOGLE_APPLICATION_CREDENTIALS` — path to the JSON file. Best locally,
     or with a mounted secret file (`/etc/secrets/...` on Render).
2. `NEXT_PUBLIC_FIREBASE_*` set on the frontend host, then **redeploy**.
3. HTTPS — browsers refuse push permission on plain HTTP.
4. Add the frontend domain under Firebase Console → Authentication →
   Settings → Authorized domains.

Startup logs the source it used (`Firebase push initialized from ...`) and a
successful send logs the Firebase message id, so you can confirm delivery from
the server logs rather than guessing.

### First-run after deploy
1. `alembic upgrade head`
2. `POST /api/v1/auth/seed` with the `SECRET_KEY` as `master_key` to create the platform owner.
3. Schools self-register at `/register`.

## Tech stack

- **Frontend:** Next.js 14, React, TypeScript, Tailwind CSS, next-intl, Lucide icons
- **Backend:** FastAPI, SQLAlchemy 2.0 (async), Alembic, PyJWT, passlib
- **Database:** PostgreSQL 15+ (works with Supabase or self-hosted)
- **Notifications:** Firebase Cloud Messaging + optional Twilio SMS + Resend email
