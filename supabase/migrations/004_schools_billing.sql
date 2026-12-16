-- =====================================================================
-- Maknaz Result Portal -> multi-tenant school SaaS
-- Migration 004: schools, memberships, subscriptions and payments
--
-- ADDITIVE ONLY, like migrations 001-003: it creates new tables and adds
-- nullable columns, and never touches the existing mia_*, lasu_*, na_*,
-- bachelor_*, students, sections or config tables that other apps in this
-- Supabase project depend on.
--
-- Tenancy model
-- -------------
--   portal_schools         one row per customer school
--   portal_school_members  which auth users belong to which school
--   portal_subscriptions   exactly one row per school (plan + billing state)
--   portal_payments        one row per Paystack transaction (history)
--
-- portal_students.school_id / portal_results.school_id are NULLABLE:
-- rows created before this migration (the original single-tenant academy)
-- keep NULL and stay visible to staff who are in no school. Rows written
-- by a school's staff are stamped with that school's id and only they can
-- see them. The API (service role) enforces this scoping in code.
-- =====================================================================

-- ---------------------------------------------------------------- schools
create table if not exists public.portal_schools (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  slug          text not null unique,
  address       text,
  phone         text,
  email         text,
  status        text not null default 'active',   -- active | suspended
  created_at    timestamptz not null default now()
);

alter table public.portal_schools enable row level security;
-- No policies: only the service role (the API) reads or writes this.

-- ---------------------------------------------------------------- members
-- One school per user for now: unique(user_id) makes that explicit.
create table if not exists public.portal_school_members (
  school_id     uuid not null references public.portal_schools(id) on delete cascade,
  user_id       uuid not null references auth.users(id) on delete cascade,
  role          text not null default 'admin',    -- admin | teacher
  created_at    timestamptz not null default now(),
  primary key (school_id, user_id),
  constraint portal_school_members_one_school unique (user_id)
);

create index if not exists portal_school_members_school_idx
  on public.portal_school_members (school_id);

alter table public.portal_school_members enable row level security;
-- No policies: only the service role (the API) reads or writes this.

-- ---------------------------------------------------------------- subscriptions
-- Exactly one row per school. Renewals update the row; portal_payments
-- keeps the history.
create table if not exists public.portal_subscriptions (
  school_id            uuid primary key references public.portal_schools(id) on delete cascade,
  plan                 text not null default 'starter',   -- starter | growth | premium
  status               text not null default 'trialing',  -- trialing | active | past_due | canceled
  trial_ends_at        timestamptz,
  current_period_end   timestamptz,
  amount_kobo          bigint not null default 0,
  paystack_customer_code text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

alter table public.portal_subscriptions enable row level security;
-- No policies: only the service role (the API) reads or writes this.

-- ---------------------------------------------------------------- payments
create table if not exists public.portal_payments (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.portal_schools(id) on delete cascade,
  reference     text not null unique,
  plan          text not null,
  amount_kobo   bigint not null,
  status        text not null default 'pending',   -- pending | paid | failed | abandoned
  channel       text,
  paystack_payload jsonb,
  created_at    timestamptz not null default now(),
  paid_at       timestamptz
);

create index if not exists portal_payments_school_idx
  on public.portal_payments (school_id, created_at desc);

alter table public.portal_payments enable row level security;
-- No policies: only the service role (the API) reads or writes this.

-- ---------------------------------------------------------------- tenancy columns
alter table public.portal_students
  add column if not exists school_id uuid references public.portal_schools(id) on delete cascade;

alter table public.portal_results
  add column if not exists school_id uuid references public.portal_schools(id) on delete cascade;

create index if not exists portal_students_school_idx
  on public.portal_students (school_id);

create index if not exists portal_results_school_idx
  on public.portal_results (school_id);

comment on column public.portal_students.school_id is
  'NULL = legacy single-tenant row; otherwise the owning school. Scoping is enforced by the API.';
comment on column public.portal_results.school_id is
  'NULL = legacy single-tenant row; otherwise the owning school. Scoping is enforced by the API.';

-- Service role bypasses RLS but still needs table grants on some setups.
grant select, insert, update, delete on public.portal_schools to service_role;
grant select, insert, update, delete on public.portal_school_members to service_role;
grant select, insert, update, delete on public.portal_subscriptions to service_role;
grant select, insert, update, delete on public.portal_payments to service_role;
