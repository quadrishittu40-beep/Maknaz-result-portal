-- =====================================================================
-- Maknazul 'Irfan Academy - Student Academic Records Portal
-- Migration 001: tables that match the front-end (a1.js ... a5.js)
--
-- This is ADDITIVE ONLY. It creates new tables and never touches the
-- existing mia_*, lasu_*, na_*, bachelor_*, students, sections or config
-- tables that other apps in this Supabase project depend on.
-- =====================================================================

-- ---------------------------------------------------------------- students
create table if not exists public.portal_students (
  id            text primary key,                       -- e.g. MIA-2026-0001
  auth_user_id  uuid unique references auth.users(id) on delete cascade,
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

create index if not exists portal_students_name_idx
  on public.portal_students (lower(name));

-- ---------------------------------------------------------------- results
create table if not exists public.portal_results (
  id               uuid primary key default gen_random_uuid(),
  student_id       text not null references public.portal_students(id) on delete cascade,
  session          text not null,
  term             text not null,
  class_name       text not null,
  subject          text not null,
  examination      text,
  total_questions  integer,
  correct_answers  integer,
  score            numeric not null,
  grade            text not null,
  date             timestamptz not null default now(),   -- issue date, fixed at insert
  author_id        uuid references auth.users(id),
  created_at       timestamptz not null default now()
);

create index if not exists portal_results_student_idx
  on public.portal_results (student_id, session, term, date desc);

-- ------------------------------------------------- student id generator
-- Sequential MIA-<year>-<0001> ids, so two staff members registering at
-- the same moment can never collide.
create sequence if not exists public.portal_student_seq start 1;

create or replace function public.portal_next_student_id()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  n bigint;
begin
  n := nextval('public.portal_student_seq');
  return 'MIA-' || to_char(now(), 'YYYY') || '-' || lpad(n::text, 4, '0');
end;
$$;

revoke all on function public.portal_next_student_id() from public, anon, authenticated;
grant execute on function public.portal_next_student_id() to service_role;

-- ---------------------------------------------------------------- RLS
alter table public.portal_students enable row level security;
alter table public.portal_results  enable row level security;

revoke all on public.portal_students, public.portal_results from anon;
grant select, insert, update on public.portal_students to authenticated;
grant select, insert on public.portal_results to authenticated;

-- Staff (admin / teacher) may read everything; a student may read only
-- their own row. These are defence-in-depth: the API uses the service role
-- and enforces authorisation in code, so a leaked anon key still cannot
-- reach student data through PostgREST.
drop policy if exists portal_student_read on public.portal_students;
create policy portal_student_read on public.portal_students
  for select to authenticated
  using (
    auth_user_id = (select auth.uid())
    or public.mia_role() in ('admin', 'teacher')
  );

drop policy if exists portal_result_read on public.portal_results;
create policy portal_result_read on public.portal_results
  for select to authenticated
  using (
    student_id in (
      select s.id from public.portal_students s
      where s.auth_user_id = (select auth.uid())
    )
    or public.mia_role() in ('admin', 'teacher')
  );
