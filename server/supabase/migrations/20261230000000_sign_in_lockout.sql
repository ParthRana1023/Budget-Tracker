-- v11: sign-in lockout for password and email-code sign-in (POST /api/auth/sign-in; email links
-- and Google are not covered). Every function is service role only.
-- Throttle: 5 failed tries for one email, or 20 from one IP, in 15 minutes -> "too many tries".
-- Lock: 10 failed tries for an existing account in 24 hours pauses its sign-in for 24 hours; the
-- route emails an unlock link (valid 1 hour) whose token is kept here only as a hash.
-- Failures older than a day are removed as new ones arrive. Re-runnable.

create table if not exists public.sign_in_failures (
  id bigint generated always as identity primary key,
  email_hash text not null,
  ip_hash text,
  created_at timestamptz not null default now()
);
alter table public.sign_in_failures enable row level security;
create index if not exists sign_in_failures_email_idx on public.sign_in_failures (email_hash, created_at);
create index if not exists sign_in_failures_ip_idx on public.sign_in_failures (ip_hash, created_at);

create table if not exists public.account_locks (
  user_id uuid primary key references auth.users (id) on delete cascade,
  locked_at timestamptz not null default now(),
  locked_until timestamptz not null,
  token_hash text not null,
  token_expires timestamptz not null
);
alter table public.account_locks enable row level security;

create or replace function public.sign_in_email_hash(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(lower(btrim(p_email)), 'UTF8')), 'hex');
$$;

-- 'locked', 'throttled' or 'ok', checked before Supabase sees the password.
create or replace function public.sign_in_gate(p_email text, p_ip_hash text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := public.sign_in_email_hash(p_email);
begin
  if exists (
    select 1 from public.account_locks l join auth.users u on u.id = l.user_id
     where lower(u.email) = lower(btrim(p_email)) and l.locked_until > now()
  ) then
    return 'locked';
  end if;
  if (select count(*) from public.sign_in_failures
        where email_hash = v_hash and created_at > now() - interval '15 minutes') >= 5
    or (p_ip_hash is not null and (select count(*) from public.sign_in_failures
        where ip_hash = p_ip_hash and created_at > now() - interval '15 minutes') >= 20)
  then
    return 'throttled';
  end if;
  return 'ok';
end;
$$;

-- Records a failed try. Returns 'locked' only when this try locks the account (the route then
-- sends the unlock email with the token whose hash is p_token_hash), else 'ok'.
create or replace function public.record_sign_in_failure(p_email text, p_ip_hash text, p_token_hash text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := public.sign_in_email_hash(p_email);
  v_user uuid;
begin
  insert into public.sign_in_failures (email_hash, ip_hash) values (v_hash, p_ip_hash);
  delete from public.sign_in_failures where created_at < now() - interval '1 day';
  select id into v_user from auth.users where lower(email) = lower(btrim(p_email));
  if v_user is null
    or (select count(*) from public.sign_in_failures
          where email_hash = v_hash and created_at > now() - interval '24 hours') < 10
    or exists (select 1 from public.account_locks where user_id = v_user and locked_until > now())
  then
    return 'ok';
  end if;
  insert into public.account_locks (user_id, locked_until, token_hash, token_expires)
  values (v_user, now() + interval '24 hours', p_token_hash, now() + interval '1 hour')
  on conflict (user_id) do update
    set locked_at = now(), locked_until = excluded.locked_until,
        token_hash = excluded.token_hash, token_expires = excluded.token_expires;
  return 'locked';
end;
$$;

-- Unlock link: clears the lock and the failures, and returns the email (for a reset-password
-- session), or null when the token is wrong, used or older than an hour.
create or replace function public.unlock_account(p_token_hash text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  delete from public.account_locks l
   using auth.users u
   where u.id = l.user_id and l.token_hash = p_token_hash and l.token_expires > now()
  returning u.email into v_email;
  if v_email is not null then
    delete from public.sign_in_failures where email_hash = public.sign_in_email_hash(v_email);
  end if;
  return v_email;
end;
$$;

-- A successful sign-in clears that email's failed tries.
create or replace function public.clear_sign_in_failures(p_email text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.sign_in_failures where email_hash = public.sign_in_email_hash(p_email);
$$;

revoke execute on function public.sign_in_email_hash(text) from public, anon, authenticated;
revoke execute on function public.sign_in_gate(text, text) from public, anon, authenticated;
revoke execute on function public.record_sign_in_failure(text, text, text) from public, anon, authenticated;
revoke execute on function public.unlock_account(text) from public, anon, authenticated;
revoke execute on function public.clear_sign_in_failures(text) from public, anon, authenticated;
grant execute on function public.sign_in_email_hash(text) to service_role;
grant execute on function public.sign_in_gate(text, text) to service_role;
grant execute on function public.record_sign_in_failure(text, text, text) to service_role;
grant execute on function public.unlock_account(text) to service_role;
grant execute on function public.clear_sign_in_failures(text) to service_role;
