-- v11 emails: account emails (welcome, policy changes) are logged once like the rest, and a
-- sign-in from a device the account hasn't used before is reported so the app can send the
-- "New sign-in" email. Re-runnable.

-- ---------------------------------------------------------------- notification_log kinds
-- 'account': welcome (ref 'welcome') and policy changes (ref 'policy:<version>').
alter table public.notification_log drop constraint if exists notification_log_kind_check;
alter table public.notification_log
  add constraint notification_log_kind_check check (kind in ('bill', 'weekly', 'account'));

-- ---------------------------------------------------------------- new-device sign-ins
-- As before, plus the answer: true when this successful sign-in comes from a browser (user
-- agent) with no earlier successful sign-in in the 90 days kept, on an account that has signed in
-- before (the very first sign-in is not "new"). Unknown emails still return false.
drop function if exists public.log_sign_in(text, text, boolean, text, text, uuid);
create function public.log_sign_in(
  p_email text,
  p_method text,
  p_success boolean,
  p_user_agent text default null,
  p_city text default null,
  p_session_id uuid default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_agent text := left(p_user_agent, 300);
  v_new boolean := false;
begin
  select id into v_user from auth.users where lower(email) = lower(btrim(p_email));
  if v_user is null then return false; end if;
  if p_success and v_agent is not null then
    v_new := exists (select 1 from public.sign_in_events where user_id = v_user and success)
      and not exists (
        select 1 from public.sign_in_events where user_id = v_user and success and user_agent = v_agent
      );
  end if;
  insert into public.sign_in_events (user_id, method, success, user_agent, city, session_id)
  values (v_user, p_method, p_success, v_agent, left(p_city, 80), p_session_id);
  delete from public.sign_in_events where user_id = v_user and created_at < now() - interval '90 days';
  return v_new;
end;
$$;
revoke execute on function public.log_sign_in(text, text, boolean, text, text, uuid) from public, anon, authenticated;
grant execute on function public.log_sign_in(text, text, boolean, text, text, uuid) to service_role;
