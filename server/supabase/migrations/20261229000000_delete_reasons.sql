-- v11: why people leave. Settings › Delete account offers optional reasons; delete_my_account
-- keeps only the reason key and the time in account_deletions, with no user id or email, so
-- nothing links it back to the deleted account. Keys match client/src/lib/settings.mjs
-- DELETE_REASONS. No client policies: nobody reads this from the app. Re-runnable.

create table if not exists public.account_deletions (
  id bigint generated always as identity primary key,
  reason text check (reason in ('stopped', 'other_app', 'effort', 'privacy', 'other')),
  deleted_at timestamptz not null default now()
);
alter table public.account_deletions enable row level security;

-- The old no-argument version would make a call without p_reason ambiguous.
drop function if exists public.delete_my_account();

create or replace function public.delete_my_account(p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  insert into public.account_deletions (reason)
  values (case when p_reason in ('stopped', 'other_app', 'effort', 'privacy', 'other') then p_reason end);
  perform set_config('savefirst.bypass', 'on', true);
  delete from auth.users where id = auth.uid();
  perform set_config('savefirst.bypass', 'off', true);
end;
$$;
revoke execute on function public.delete_my_account(text) from public, anon;
grant execute on function public.delete_my_account(text) to authenticated;
