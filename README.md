# Maknazul 'Irfan Academy — Student Academic Records Portal

Static front-end (`index.html`, `a1.js`–`a5.js`) plus a set of Vercel
serverless functions under `api/` that talk to Supabase.

Live at <https://maknaz-result-portal.vercel.app>

---

## Why the login was broken

The original front-end called `/api/login/staff`, `/api/login/student`,
`/api/students`, `/api/results` and `/api/me` against
`https://maknazul-irfan-portal.vercel.app`. **No backend implementing those
routes existed**, in this repo or any other, and the `mia_*` tables in
Supabase had never been written to. Both portals therefore failed with a red
message, because `fetch()` never got a response.

The API in this repo fixes that. It also fixes several bugs in the original
front-end: an error message written to a hidden element, a "current term"
that silently fell back to the previous term, results disappearing when a
row had no `id`, PDFs that could be generated from a previous user's cached
rows, and a grade that was unrelated to the score.

---

## Layout

| Path | Purpose |
|---|---|
| `index.html`, `style.css` | Markup and styling |
| `assets/` | Logo, app icons, signature, and the vendored PDF stack |
| `config.js` | `window.API_BASE` — leave `""` so calls stay same-origin |
| `a1.js` | API client, session handling, login |
| `a2.js` | Staff dashboard, student list, promote / graduate |
| `a3.js` | Register student, add result |
| `a4.js` | Result records, student portal, term selection |
| `a5.js` | PDF generation (calls `assets/pdf.js`) |
| `sw.js` | Service worker (offline shell) |
| `api/` | Serverless functions (see endpoints below) |
| `supabase/migrations/` | SQL for this portal's tables |
| `tests/` | Offline handler tests and an optional live E2E test |

## API

All endpoints return JSON. Staff endpoints require
`Authorization: Bearer <token>` from `/api/login/staff`.

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/api/login/staff` | — | `{ email, password }` → `{ token, name, role }` |
| POST | `/api/login/student` | — | `{ studentId, password }` → `{ token, student }` |
| GET | `/api/students` | staff | All students |
| POST | `/api/students` | staff | Register; password ≥ 6 chars |
| PUT | `/api/students/:id/promote` | staff | `{ className, session }` |
| PUT | `/api/students/:id/graduate` | staff | Sets status `Graduated` |
| GET | `/api/results` | staff | All results with student names |
| POST | `/api/results` | staff | Score and **grade are derived server-side** |
| GET | `/api/me` | student | Own record and results only |

### Grading scale

Derived on the server (`api/_lib.js`), never taken from the client:

| Score | Grade |
|---|---|
| 70–100 | A |
| 60–69 | B |
| 50–59 | C |
| 45–49 | D |
| 40–44 | E |
| 0–39 | F |

A teacher may enter either question counts or a percentage. If
`totalQuestions` and `correctAnswers` are supplied, the score is computed
from them and any client-sent score is ignored.

---

## Deploying

1. **Import the repo into Vercel** (this repo is currently served by
   `maknaz-result-portal.vercel.app`).
2. **Add environment variables** (Production, Preview and Development):

   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `SUPABASE_SERVICE_ROLE_KEY` | service_role key — server only |
   | `PORTAL_JWT_SECRET` | `openssl rand -hex 32` |

   The service-role key is powerful. It must never appear in client code,
   in this repo, or in chat.
3. **Redeploy.** The front-end and the API are then same-origin, so no CORS
   configuration is needed and a failed login reports the real reason.

## Database

Run `supabase/migrations/001_portal_schema.sql` once (it is additive and
does not touch the other tables in the shared project). It creates:

- `portal_students` — one row per student, `id` like `MIA-2026-0001`
- `portal_results` — one row per exam result
- `portal_next_student_id()` — collision-safe id generation
- RLS: a student can read only their own rows; staff read everything

### Creating a staff account

Staff need a Supabase Auth user **and** a row in `mia_accounts`:

```sql
-- 1. Dashboard -> Authentication -> Add user (email + password)
-- 2. Then link it:
insert into public.mia_accounts (user_id, display_name, role)
values ('<auth-user-uuid>', 'Teacher Name', 'admin');  -- or 'teacher'
```

## PDF generation

`assets/pdf.js` exposes `window.ResultPdf.build({ student, results, logo, signature, date })`
and returns a typed array that `a5.js` wraps in a `Blob`.

The PDF stack is vendored locally — `assets/jspdf.umd.min.js` (jsPDF 2.5.1),
`assets/jspdf.autotable.min.js` (AutoTable 3.8.2) and `assets/pdf.js` — and
loaded in that order. Nothing is fetched from a third-party host, so PDF
downloads work offline and cannot break when a CDN or old deployment goes
away.

Logo and signature are optional: a missing image produces the document
without it rather than failing the download.

## Tests

```bash
node tests/handlers.test.cjs     # API handlers, offline, no credentials
npm i --no-save jsdom
node tests/pdf.test.mjs          # PDF stack in a real DOM
```

The live end-to-end test additionally exercises the real database and
removes everything it creates:

```bash
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... PORTAL_JWT_SECRET=... \
TEST_STAFF_EMAIL=... TEST_STAFF_PASSWORD=... node tests/e2e.mjs
```

## Known gaps

- No rate limiting on `/api/login/*`. Failed logins are limited only by
  Supabase Auth's own throttling.
- `sw.js` caches the app shell; bump `CACHE` in `sw.js` when a shell file
  changes. API responses are never cached.
- Scores are stored to two decimal places; the front-end displays them as
  returned by the API.
