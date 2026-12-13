-- v11: policy acceptance. Policy versions are the date the Terms and Privacy policy apply from
-- (client/src/components/site/DocPage.tsx POLICY_VERSION). Creating an account accepts the
-- policies then in force: handle_new_user records the time, and the version the email sign-up
-- form sends in user metadata (Google sign-ups carry none; the time stands for it). When the
-- policies change, the Dashboard notice calls accept_policy once read or dismissed. Re-runnable.

alter table public.user_settings
  add column if not exists policy_version date,
  add column if not exists policy_accepted_at timestamptz;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_version date;
begin
  -- A bad value in metadata must never block creating the account.
  begin
    v_version := (new.raw_user_meta_data->>'policy_version')::date;
  exception when others then
    v_version := null;
  end;
  insert into public.user_settings (user_id, currency, month_start_day, policy_version, policy_accepted_at)
  values (new.id, 'INR', 1, v_version, now())
  on conflict (user_id) do nothing;

  perform public.ensure_starter_categories(new.id);

  return new;
end;
$$;

create or replace function public.accept_policy(p_version date)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if p_version is null or p_version > current_date + 1 then raise exception 'Invalid policy version'; end if;
  update public.user_settings
     set policy_version = greatest(coalesce(policy_version, p_version), p_version),
         policy_accepted_at = now()
   where user_id = auth.uid();
end;
$$;
revoke execute on function public.accept_policy(date) from public, anon;
grant execute on function public.accept_policy(date) to authenticated;
