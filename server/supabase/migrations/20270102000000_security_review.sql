-- Security review fixes (plans/security-review-plan.md). Re-runnable.

-- ---------------------------------------------------------------- a lock stops passwords only
-- Anyone could lock any account for 24 hours with ten wrong passwords, and only a real account
-- ever answered "locked". Now the 24-hour pause (an account lock, or ten failed tries at that
-- email in a day, whether or not the account exists) refuses passwords only: an email code, Google
-- or a reset link still signs the owner in, since each proves they hold the inbox. The route
-- answers "locked" and "throttled" alike.
drop function if exists public.sign_in_gate(text, text);
create or replace function public.sign_in_gate(p_email text, p_ip_hash text, p_method text default 'password')
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := public.sign_in_email_hash(p_email);
begin
  if p_method = 'password' and (
    exists (
      select 1 from public.account_locks l join auth.users u on u.id = l.user_id
       where lower(u.email) = lower(btrim(p_email)) and l.locked_until > now()
    )
    or (select count(*) from public.sign_in_failures
          where email_hash = v_hash and created_at > now() - interval '24 hours') >= 10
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
revoke execute on function public.sign_in_gate(text, text, text) from public, anon, authenticated;
grant execute on function public.sign_in_gate(text, text, text) to service_role;

-- ---------------------------------------------------------------- push endpoints stay with their device
-- save_push_subscription gave an existing endpoint to whoever sent it. It now moves only when the
-- keys match too, which only the browser that made the subscription knows (signing in to another
-- account on the same device).
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' or char_length(p_endpoint) > 1000 then
    raise exception 'This browser gave an invalid push address';
  end if;
  if coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' or char_length(p_p256dh) > 200 or char_length(p_auth) > 100 then
    raise exception 'This browser gave invalid push keys';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device_label)
  values (v_user, p_endpoint, p_p256dh, p_auth, left(nullif(btrim(p_label), ''), 120))
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        device_label = excluded.device_label,
        created_at = now()
    where push_subscriptions.user_id = excluded.user_id
       or (push_subscriptions.p256dh = excluded.p256dh and push_subscriptions.auth = excluded.auth);
  if not found then raise exception 'This device gets notifications for another account'; end if;
end;
$$;

-- ---------------------------------------------------------------- links stay inside one account
-- RLS checks a row's own user_id, but a link such as transactions.category_id could name another
-- account's row. Each link now includes user_id, so it can only point at the same account's rows.
-- "on delete set null (col)" clears just the link, never user_id (Postgres 15+).
do $$
declare
  p text;
  r record;
begin
  foreach p in array array['transactions', 'credit_cards', 'categories', 'savings_goals', 'investments', 'trips'] loop
    if not exists (select 1 from pg_constraint where conname = p || '_id_user_key') then
      execute format('alter table public.%I add constraint %I unique (id, user_id)', p, p || '_id_user_key');
    end if;
  end loop;

  for r in
    select * from (values
      ('income_sources', 'transaction_id', 'transactions', 'cascade'),
      ('transactions', 'card_id', 'credit_cards', 'no action'),
      ('transactions', 'category_id', 'categories', 'set null (category_id)'),
      ('transactions', 'from_goal', 'savings_goals', 'set null (from_goal)'),
      ('transactions', 'investment_id', 'investments', 'set null (investment_id)'),
      ('transactions', 'repays', 'transactions', 'set null (repays)'),
      ('transactions', 'trip_id', 'trips', 'set null (trip_id)'),
      ('savings_goals', 'parent_id', 'savings_goals', 'cascade'),
      ('goal_contributions', 'goal_id', 'savings_goals', 'cascade'),
      ('goal_contributions', 'transaction_id', 'transactions', 'cascade'),
      ('recurring_items', 'card_id', 'credit_cards', 'no action'),
      ('recurring_items', 'category_id', 'categories', 'set null (category_id)'),
      ('investment_interest', 'investment_id', 'investments', 'cascade'),
      ('investment_interest', 'transaction_id', 'transactions', 'cascade'),
      ('trips', 'goal_id', 'savings_goals', 'set null (goal_id)'),
      ('investment_values', 'investment_id', 'investments', 'cascade'),
      ('bank_drafts', 'card_id', 'credit_cards', 'set null (card_id)'),
      ('bank_drafts', 'transaction_id', 'transactions', 'set null (transaction_id)')
    ) as t(tbl, col, parent, on_delete)
  loop
    execute format('alter table public.%I drop constraint if exists %I', r.tbl, r.tbl || '_' || r.col || '_fkey');
    execute format(
      'alter table public.%I add constraint %I foreign key (%I, user_id) references public.%I (id, user_id) on delete %s',
      r.tbl, r.tbl || '_' || r.col || '_fkey', r.col, r.parent, r.on_delete);
  end loop;
end;
$$;
