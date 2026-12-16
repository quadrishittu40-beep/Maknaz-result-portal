# Maknaz Schools Portal

A **standalone SaaS product**: results, automatic grading and printable
report cards for Nigerian schools, with free trials and Paystack billing.

This app is completely separate from the private Maknazul 'Irfan student
results portal:

- its own database tables (`msp_*`, created by
  `supabase/migrations/001_maknaz_schools.sql`) — it never reads or writes
  the private `portal_*` / `mia_*` tables;
- its own sessions (`MSP_JWT_SECRET`), its own front end and its own API;
- deployable as its own Vercel project (Root Directory: `maknaz-schools/`).

---

## What schools get

| Feature | Detail |
|---|---|
| Student records | Register students, classes, sessions, guardians |
| Automatic grading | Question counts or percentage in; grade derived server-side |
| Result records | Searchable across the school |
| Report cards | Printable term report cards with totals, average, grade and **class position** |
| Free trial | 30 days, no card required |
| Billing | Paystack (card / transfer / USSD), per school per term |

## Pricing

Flat price per school per term (90 days), in `PLANS` in `api/_billing.js` —
the one source of truth for both the pricing page and what Paystack charges:

| Plan | Per term | Students |
|---|---|---|
| Starter | ₦30,000 | up to 150 |
| Growth | ₦60,000 | up to 500 |
| Premium | ₦100,000 | unlimited |

Writes (register student, add result) are blocked with `402` when the
subscription has lapsed (14-day grace after the term ends) and capped at
the plan's student limit. Reads always work.

## API

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/api/register` | — | Create a school + admin + free trial |
| POST | `/api/login` | — | Staff sign-in (session tied to the school) |
| GET | `/api/me` | staff | School, subscription state, usage |
| GET | `/api/students` | staff | The school's students |
| POST | `/api/students` | staff | Register a student (`GRACE-2026-0001` ids) |
| GET | `/api/results` | staff | The school's results with student names |
| POST | `/api/results` | staff | Score and grade derived server-side |
| GET | `/api/billing/plans` | — | Pricing table |
| POST | `/api/billing/checkout` | admin | Start a Paystack transaction |
| GET | `/api/billing/verify` | admin | Settle a payment after checkout |
| POST | `/api/billing/webhook` | Paystack | Payment events |

Every query is scoped to the school in the session token; one school can
never see or touch another's rows.

### Grading scale

| Score | Grade |
|---|---|
| 70–100 | A |
| 60–69 | B |
| 50–59 | C |
| 45–49 | D |
| 40–44 | E |
| 0–39 | F |

If `totalQuestions` and `correctAnswers` are supplied, the score is computed
from them and any client-sent score is ignored.

## Paystack flow

1. Admin picks a plan on `billing.html` → `POST /api/billing/checkout`
   stores a pending payment and returns Paystack's `authorization_url`.
2. Paystack redirects back to `billing.html?reference=...` →
   `GET /api/billing/verify` asks Paystack whether the charge really
   succeeded and for how much, then activates/extends the subscription.
   Idempotent — a reference settles exactly once.
3. Paystack also posts to `POST /api/billing/webhook`. `charge.*` events
   are settled through the same verify API (a forged webhook cannot
   activate anything); every other event type must carry a valid
   `x-paystack-signature` or it is refused with 401.

## Deploying (separate from the private portal!)

1. **Create a new Vercel project** from this repository with
   **Root Directory = `maknaz-schools/`** — do NOT reuse the private
   portal's project.
2. **Run** `supabase/migrations/001_maknaz_schools.sql` once on the
   Supabase project (it only creates new `msp_*` tables).
3. **Add environment variables** to the new project:

   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `SUPABASE_SERVICE_ROLE_KEY` | service_role key — server only |
   | `MSP_JWT_SECRET` | `openssl rand -hex 32` |
   | `PAYSTACK_SECRET_KEY` | *(optional)* Paystack secret key |
   | `BILLING_TRIAL_DAYS` / `BILLING_TERM_DAYS` | *(optional)* defaults 30 / 90 |

4. **Point the Paystack webhook** (dashboard → Settings → API Keys &
   Webhooks) at `https://<your-domain>/api/billing/webhook`.
5. Deploy.

## Tests

```bash
node tests/handlers.test.cjs   # every API handler, offline, no credentials
```

## Layout

| Path | Purpose |
|---|---|
| `index.html`, `app.js` | Landing + staff dashboard (students, results) |
| `signup.html`, `signup.js` | Pricing + school registration |
| `billing.html`, `billing.js` | Subscription + Paystack checkout |
| `report.html`, `report.js` | Printable report card with class position |
| `api/_lib.js` | Sessions, Supabase, grading (dependency-free) |
| `api/_billing.js` | Plans, subscription state, Paystack |
| `supabase/migrations/` | This app's `msp_*` tables |
| `tests/` | Offline handler tests |
