-- Result reminder emails.
--
-- Additive only. The academy's database is shared with the LASU, NA-game and
-- bachelor apps, so nothing here drops or rewrites existing objects.
--
-- 1. portal_students.email        where the result reminder goes
-- 2. portal_student_emails        a *login address* override, so a student can
--                                 keep a real address for sign-in while the
--                                 reminders go to a parent
-- 3. portal_reminders             one row per email attempt, so a result is
--                                 never announced twice and staff can see
--                                 what happened
--
-- Note on students.maknaz.local: that domain is synthetic. Student auth users
-- are given <student-id>@students.maknaz.local, which cannot receive mail.
-- Reminders must therefore use an address a human actually owns.

alter table public.portal_students
  add column if not exists email text;

comment on column public.portal_students.email is
  'Where result reminders are sent. NULL means the student has opted out.';

-- Kept separate from auth.users.email so reminders can go to a guardian
-- address without changing how the student signs in.
create table if not exists public.portal_student_emails (
  student_id  text primary key references public.portal_students(id) on delete cascade,
  login_email text not null,
  updated_at  timestamptz not null default now()
);

alter table public.portal_student_emails enable row level security;
-- No policies: only the service role (the API) reads or writes this.

-- Audit log + duplicate guard.
create table if not exists public.portal_reminders (
  id            uuid primary key default gen_random_uuid(),
  student_id    text not null references public.portal_students(id) on delete cascade,
  result_id     uuid references public.portal_results(id) on delete cascade,
  email         text not null,
  kind          text not null default 'new-result',
  status        text not null default 'pending',   -- pending | sent | failed | skipped
  provider_id   text,
  error         text,
  created_at    timestamptz not null default now(),
  sent_at       timestamptz
);

create index if not exists portal_reminders_student_idx
  on public.portal_reminders (student_id, created_at desc);

-- One reminder per result. This is what makes "send on save" idempotent:
-- if the same insert is retried, the duplicate is refused here rather than
-- emailing the student twice.
create unique index if not exists portal_reminders_one_per_result
  on public.portal_reminders (result_id)
  where result_id is not null and status in ('pending', 'sent');

alter table public.portal_reminders enable row level security;
-- No policies: staff read this through the API, which uses the service role.

-- New columns must be readable by the API (service role already bypasses RLS).
grant select, insert, update on public.portal_reminders to service_role;
grant select, insert, update on public.portal_student_emails to service_role;
