-- =====================================================================
-- Maknaz Schools Portal — standalone SaaS for school results & billing
-- Migration 001: the app's own tables, prefixed msp_
--
-- This app is SEPARATE from the private Maknazul 'Irfan result portal.
-- It creates only new msp_* tables and never reads, writes or touches
-- the portal_*, mia_* or any other tables in this Supabase project.
-- Deploy it as its own Vercel project (root directory: maknaz-schools/).
-- =====================================================================

-- ---------------------------------------------------------------- schools
create table if not exists public.msp_schools (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  slug          text not null unique,
  address       text,
  phone         text,
  email         text,
  status        text not null default 'active',   -- active | suspended
  created_at    timestamptz not null default now()
);

alter table public.msp_schools enable row level security;
-- No policies: only the service role (the API) reads or writes this.

-- ---------------------------------------------------------------- staff
-- Staff (admins and teachers) belong to exactly one school. Roles live
-- here, so this app never needs the shared mia_accounts table.
create table if not exists public.msp_staff (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  school_id     uuid not null references public.msp_schools(id) on delete cascade,
  display_name  text not null,
  role          text not null default 'teacher',  -- admin | teacher
  created_at    timestamptz not null default now()
);

create index if not exists msp_staff_school_idx on public.msp_staff (school_id);

alter table public.msp_staff enable row level security;
-- No policies: only the service role (the API) reads or writes this.

-- ---------------------------------------------------------------- students
-- No student logins in this app: schools manage everything, and report
-- cards are printed or shared. IDs look like GRACE-2026-0001.
create table if not exists public.msp_students (
  id            text primary key,
  school_id     uuid not null references public.msp_schools(id) on delete cascade,
  name          text not null,
  date_of_birth date,
  gender        text,
  class_name    text not null,
  session       text not null,
  guardian      text,
  phone         text,
  status        text not null default 'Active',
  created_at    timestamptz not null default now()
);

create index if not exists msp_students_school_idx on public.msp_students (school_id);
create index if not exists msp_students_name_idx on public.msp_students (lower(name));

alter table public.msp_students enable row level security;

-- ---------------------------------------------------------------- results
create table if not exists public.msp_results (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.msp_schools(id) on delete cascade,
  student_id       text not null references public.msp_students(id) on delete cascade,
  session          text not null,
  term             text not null,
  class_name       text not null,
  subject          text not null,
  examination      text,
  total_questions  integer,
  correct_answers  integer,
  score            numeric not null,
  grade            text not null,
  date             timestamptz not null default now(),
  author_id        uuid references auth.users(id),
  created_at       timestamptz not null default now()
);

create index if not exists msp_results_student_idx
  on public.msp_results (student_id, session, term, date desc);
create index if not exists msp_results_school_idx
  on public.msp_results (school_id);

alter table public.msp_results enable row level security;

-- ------------------------------------------------- student id generator
-- Sequential <PREFIX>-<year>-<0001> ids per school prefix, collision-safe.
create sequence if not exists public.msp_student_seq start 1;

create or replace function public.msp_next_student_id(prefix text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  n bigint;
begin
  n := nextval('public.msp_student_seq');
  return upper(prefix) || '-' || to_char(now(), 'YYYY') || '-' || lpad(n::text, 4, '0');
end;
$$;

revoke all on function public.msp_next_student_id(text) from public, anon, authenticated;
grant execute on function public.msp_next_student_id(text) to service_role;

-- ---------------------------------------------------------------- subscriptions
-- Exactly one row per school; renewals update it. msp_payments keeps history.
create table if not exists public.msp_subscriptions (
  school_id            uuid primary key references public.msp_schools(id) on delete cascade,
  plan                 text not null default 'starter',   -- starter | growth | premium
  status               text not null default 'trialing',  -- trialing | active | past_due | canceled
  trial_ends_at        timestamptz,
  current_period_end   timestamptz,
  amount_kobo          bigint not null default 0,
  paystack_customer_code text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

alter table public.msp_subscriptions enable row level security;

-- ---------------------------------------------------------------- payments
create table if not exists public.msp_payments (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.msp_schools(id) on delete cascade,
  reference     text not null unique,
  plan          text not null,
  amount_kobo   bigint not null,
  status        text not null default 'pending',   -- pending | paid | failed | abandoned
  channel       text,
  paystack_payload jsonb,
  created_at    timestamptz not null default now(),
  paid_at       timestamptz
);

create index if not exists msp_payments_school_idx
  on public.msp_payments (school_id, created_at desc);

alter table public.msp_payments enable row level security;

-- Service role bypasses RLS but still needs table grants on some setups.
grant select, insert, update, delete on public.msp_schools to service_role;
grant select, insert, update, delete on public.msp_staff to service_role;
grant select, insert, update, delete on public.msp_students to service_role;
grant select, insert, update, delete on public.msp_results to service_role;
grant select, insert, update, delete on public.msp_subscriptions to service_role;
grant select, insert, update, delete on public.msp_payments to service_role;
