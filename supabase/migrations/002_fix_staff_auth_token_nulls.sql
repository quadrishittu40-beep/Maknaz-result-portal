-- Repair auth.users rows created with raw SQL.
--
-- Background
-- ----------
-- GoTrue (Supabase Auth) scans the token columns of auth.users into Go
-- strings, which cannot hold SQL NULL. When those columns are NULL instead
-- of '' (the value their defaults produce), every password grant for that
-- user fails inside GoTrue with:
--
--   HTTP 500 {"code":500,"error_code":"unexpected_failure",
--             "msg":"Database error querying schema"}
--
-- The failure is per-row: a bogus email still returns a normal
-- 400 invalid_credentials, so the outage looks exactly like a wrong
-- password. That is what happened to the staff account, which was inserted
-- directly into auth.users rather than through the Admin API.
--
-- Creating auth users with `insert into auth.users (...)` skips column
-- defaults, so these columns end up NULL. Prefer the Admin API
-- (POST /auth/v1/admin/users) for new users; this migration repairs any
-- row that was created the other way.
--
-- Idempotent: coalesce only touches NULLs, so running it twice is a no-op.

update auth.users
set
  confirmation_token       = coalesce(confirmation_token, ''),
  email_change             = coalesce(email_change, ''),
  email_change_token_new   = coalesce(email_change_token_new, ''),
  email_change_token_current = coalesce(email_change_token_current, ''),
  recovery_token           = coalesce(recovery_token, ''),
  phone                    = coalesce(phone, ''),
  phone_change             = coalesce(phone_change, ''),
  phone_change_token       = coalesce(phone_change_token, ''),
  reauthentication_token   = coalesce(reauthentication_token, '')
where confirmation_token is null
   or email_change is null
   or email_change_token_new is null
   or email_change_token_current is null
   or recovery_token is null
   or phone is null
   or phone_change is null
   or phone_change_token is null
   or reauthentication_token is null;
