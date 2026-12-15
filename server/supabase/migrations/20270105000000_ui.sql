-- v12 UI (plans/v12-ui-plan.md UI-0): what the Claude Design handoff needs from the schema.
-- Loans gain a lender and the EMIs paid before tracking; each logged EMI is a debt_payments row
-- (a linked bill entry makes its own by trigger); the payoff plan lives in user_settings; months
-- of net worth the user fills in by hand go in net_worth_months. Monthly net worth push is off by
-- default. Re-runnable.

-- ---------------------------------------------------------------- loans
alter table public.debts
  add column if not exists lender text,
  add column if not exists paid_before smallint not null default 0;
alter table public.debts drop constraint if exists debts_lender_check;
alter table public.debts add constraint debts_lender_check
  check (lender is null or char_length(btrim(lender)) between 1 and 80);
alter table public.debts drop constraint if exists debts_paid_before_check;
alter table public.debts add constraint debts_paid_before_check
  check (paid_before >= 0 and paid_before <= tenure_months);

-- ---------------------------------------------------------------- logged EMIs
-- One row per EMI paid: the k-th row (by date) is EMI number paid_before + k. `prepaid` is paid on
-- top that month and comes off the balance. A row made from a bill entry carries its
-- transaction_id and goes when the entry goes; a row logged on an unlinked loan has none.
create table if not exists public.debt_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  debt_id uuid not null,
  date date not null,
  amount bigint not null check (amount > 0),
  prepaid bigint not null default 0 check (prepaid >= 0),
  transaction_id uuid,
  created_at timestamptz not null default now(),
  constraint debt_payments_debt_id_fkey foreign key (debt_id, user_id)
    references public.debts (id, user_id) on delete cascade,
  constraint debt_payments_transaction_id_fkey foreign key (transaction_id, user_id)
    references public.transactions (id, user_id) on delete cascade
);
create index if not exists idx_debt_payments_debt on public.debt_payments (debt_id, date);
create unique index if not exists debt_payments_transaction_key
  on public.debt_payments (transaction_id) where transaction_id is not null;
alter table public.debt_payments enable row level security;
drop policy if exists "Users can manage their own debt payments" on public.debt_payments;
create policy "Users can manage their own debt payments" on public.debt_payments
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- An entry that pays a loan (debt_id, set by transactions_link_debt or by relink_debt_payments)
-- keeps one payment row in step: made on insert, moved or dropped when debt_id changes, and its
-- date and amount follow edits. Runs as the caller, so RLS keeps it to their own rows.
create or replace function public.sync_debt_payment()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.debt_id is not distinct from new.debt_id then
    if new.debt_id is not null then
      update public.debt_payments
         set date = new.date, amount = new.amount
       where transaction_id = new.id;
    end if;
    return null;
  end if;
  if tg_op = 'UPDATE' then
    delete from public.debt_payments where transaction_id = new.id;
  end if;
  if new.debt_id is not null then
    insert into public.debt_payments (user_id, debt_id, date, amount, transaction_id)
    values (new.user_id, new.debt_id, new.date, new.amount, new.id);
  end if;
  return null;
end;
$$;
drop trigger if exists transactions_sync_debt_payment on public.transactions;
create trigger transactions_sync_debt_payment after insert or update of debt_id, date, amount on public.transactions
  for each row execute function public.sync_debt_payment();

-- Entries linked before this table existed get their rows.
insert into public.debt_payments (user_id, debt_id, date, amount, transaction_id)
select t.user_id, t.debt_id, t.date, t.amount, t.id
  from public.transactions t
 where t.debt_id is not null
on conflict (transaction_id) where transaction_id is not null do nothing;

-- ---------------------------------------------------------------- payoff plan, net worth push
alter table public.user_settings
  add column if not exists payoff_extra bigint not null default 0,
  add column if not exists payoff_method text not null default 'avalanche';
alter table public.user_settings drop constraint if exists user_settings_payoff_extra_check;
alter table public.user_settings add constraint user_settings_payoff_extra_check check (payoff_extra >= 0);
alter table public.user_settings drop constraint if exists user_settings_payoff_method_check;
alter table public.user_settings add constraint user_settings_payoff_method_check
  check (payoff_method in ('avalanche', 'snowball'));
-- The handoff has the monthly net worth push off until turned on. No accounts yet, so all rows.
alter table public.user_settings alter column push_net_worth set default false;
update public.user_settings set push_net_worth = false where push_net_worth;

-- ---------------------------------------------------------------- months filled in by hand
-- Net worth history is worked out from entries; a month it can't work out (no bank figure) stays a
-- gap until the user fills it in here. Loans for that month still come from Debts.
create table if not exists public.net_worth_months (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  bank bigint not null,
  investments bigint not null default 0 check (investments >= 0),
  cash bigint not null default 0 check (cash >= 0),
  cards bigint not null default 0 check (cards >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint net_worth_months_user_month_key unique (user_id, month)
);
alter table public.net_worth_months enable row level security;
drop policy if exists "Users can manage their own net worth months" on public.net_worth_months;
create policy "Users can manage their own net worth months" on public.net_worth_months
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- preferences
-- The v12 version plus the payoff plan (extra a month and method).
create or replace function public.update_preferences(p_changes jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_name text := nullif(btrim(p_changes->>'display_name'), '');
  v_key text;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then raise exception 'Nothing to save'; end if;
  if exists (select 1 from jsonb_object_keys(p_changes) k
              where k not in ('theme', 'display_name', 'avatar_url', 'number_format', 'week_start',
                              'notify_due', 'notify_warn', 'notify_over', 'email_notifications', 'weekly_summary',
                              'push_bills', 'push_weekly', 'push_cards',
                              'push_category_alerts', 'category_alert_pct', 'category_alert_min', 'recaps',
                              'push_pace', 'push_price_up', 'push_debt', 'push_net_worth',
                              'payoff_extra', 'payoff_method',
                              'bill_reminder_days', 'quiet_hours_on', 'quiet_from', 'quiet_to', 'timezone')) then
    raise exception 'Unknown setting';
  end if;
  if p_changes ? 'theme' and p_changes->>'theme' is not null and p_changes->>'theme' not in ('dark', 'light', 'system') then
    raise exception 'Theme must be dark, light or system';
  end if;
  if char_length(v_name) > 80 then raise exception 'Name must be 80 characters or fewer'; end if;
  if p_changes ? 'number_format' and coalesce(p_changes->>'number_format', '') not in ('indian', 'international', 'european') then
    raise exception 'Number format must be indian, international or european';
  end if;
  if p_changes ? 'week_start' and coalesce(p_changes->>'week_start', '') not in ('0', '1') then
    raise exception 'Week start must be Sunday (0) or Monday (1)';
  end if;
  if char_length(p_changes->>'avatar_url') > 500 then raise exception 'Photo link is too long'; end if;
  foreach v_key in array array['notify_due', 'notify_warn', 'notify_over', 'email_notifications', 'weekly_summary',
                               'push_bills', 'push_weekly', 'push_cards', 'push_category_alerts', 'recaps',
                               'push_pace', 'push_price_up', 'push_debt', 'push_net_worth', 'quiet_hours_on'] loop
    if p_changes ? v_key and jsonb_typeof(p_changes->v_key) <> 'boolean' then raise exception 'Choose on or off'; end if;
  end loop;
  if p_changes ? 'category_alert_pct' and coalesce(p_changes->>'category_alert_pct', '') not in ('25', '40', '60') then
    raise exception 'Category alerts are at 25, 40 or 60 percent above usual';
  end if;
  foreach v_key in array array['category_alert_min', 'payoff_extra'] loop
    if p_changes ? v_key
       and (jsonb_typeof(p_changes->v_key) <> 'number'
            or (p_changes->>v_key)::numeric not between 0 and 100000000000
            or (p_changes->>v_key)::numeric <> trunc((p_changes->>v_key)::numeric)) then
      raise exception 'Enter an amount of 0 or more';
    end if;
  end loop;
  if p_changes ? 'payoff_method' and coalesce(p_changes->>'payoff_method', '') not in ('avalanche', 'snowball') then
    raise exception 'Payoff method must be avalanche or snowball';
  end if;
  if p_changes ? 'bill_reminder_days' and coalesce(p_changes->>'bill_reminder_days', '') not in ('1', '3', '7') then
    raise exception 'Bill reminders are 1, 3 or 7 days before';
  end if;
  foreach v_key in array array['quiet_from', 'quiet_to'] loop
    if p_changes ? v_key and coalesce(p_changes->>v_key, '') !~ '^([0-9]|1[0-9]|2[0-3])$' then
      raise exception 'Quiet hours must be whole hours';
    end if;
  end loop;
  if p_changes ? 'timezone' and not exists (select 1 from pg_timezone_names where name = p_changes->>'timezone') then
    raise exception 'Unknown time zone';
  end if;

  update public.user_settings
     set theme = case when p_changes ? 'theme' then p_changes->>'theme' else theme end,
         display_name = case when p_changes ? 'display_name' then v_name else display_name end,
         avatar_url = case when p_changes ? 'avatar_url' then nullif(p_changes->>'avatar_url', '') else avatar_url end,
         number_format = case when p_changes ? 'number_format' then p_changes->>'number_format' else number_format end,
         week_start = case when p_changes ? 'week_start' then (p_changes->>'week_start')::smallint else week_start end,
         notify_due = coalesce((p_changes->>'notify_due')::boolean, notify_due),
         notify_warn = coalesce((p_changes->>'notify_warn')::boolean, notify_warn),
         notify_over = coalesce((p_changes->>'notify_over')::boolean, notify_over),
         email_notifications = coalesce((p_changes->>'email_notifications')::boolean, email_notifications),
         weekly_summary = coalesce((p_changes->>'weekly_summary')::boolean, weekly_summary),
         push_bills = coalesce((p_changes->>'push_bills')::boolean, push_bills),
         push_weekly = coalesce((p_changes->>'push_weekly')::boolean, push_weekly),
         push_cards = coalesce((p_changes->>'push_cards')::boolean, push_cards),
         push_category_alerts = coalesce((p_changes->>'push_category_alerts')::boolean, push_category_alerts),
         category_alert_pct = coalesce((p_changes->>'category_alert_pct')::smallint, category_alert_pct),
         category_alert_min = coalesce((p_changes->>'category_alert_min')::bigint, category_alert_min),
         recaps = coalesce((p_changes->>'recaps')::boolean, recaps),
         push_pace = coalesce((p_changes->>'push_pace')::boolean, push_pace),
         push_price_up = coalesce((p_changes->>'push_price_up')::boolean, push_price_up),
         push_debt = coalesce((p_changes->>'push_debt')::boolean, push_debt),
         push_net_worth = coalesce((p_changes->>'push_net_worth')::boolean, push_net_worth),
         payoff_extra = coalesce((p_changes->>'payoff_extra')::bigint, payoff_extra),
         payoff_method = coalesce(p_changes->>'payoff_method', payoff_method),
         bill_reminder_days = coalesce((p_changes->>'bill_reminder_days')::smallint, bill_reminder_days),
         quiet_hours_on = coalesce((p_changes->>'quiet_hours_on')::boolean, quiet_hours_on),
         quiet_from = coalesce((p_changes->>'quiet_from')::smallint, quiet_from),
         quiet_to = coalesce((p_changes->>'quiet_to')::smallint, quiet_to),
         timezone = coalesce(p_changes->>'timezone', timezone),
         updated_at = now()
   where user_id = v_user;
  if not found then raise exception 'Settings not found'; end if;
end;
$$;
grant execute on function public.update_preferences(jsonb) to authenticated;

-- ---------------------------------------------------------------- data download
-- The v12 version plus logged EMIs and hand-filled net worth months.
create or replace function public.export_my_data()
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  return jsonb_build_object(
    'exportedAt', now(),
    'amountsIn', 'minor units', -- of `currency`: paise for INR, cents for USD, whole yen for JPY
    'currency', (select s.currency from user_settings s where s.user_id = v_user),
    'profile', (select jsonb_build_object('email', auth.jwt()->>'email', 'name', s.display_name,
                       'photo', s.avatar_url, 'memberSince', s.created_at)
                  from user_settings s where s.user_id = v_user),
    'plan', (select jsonb_build_object('salary', s.take_home_pay, 'payday', s.month_start_day,
                    'saveFirstPct', s.savings_pct,
                    'saveFirstAmount', s.savings_amount)
               from user_settings s where s.user_id = v_user),
    'planHistory', coalesce((select jsonb_agg(to_jsonb(p) - 'user_id' - 'id' order by p.created_at)
                               from plan_changes p where p.user_id = v_user), '[]'),
    'preferences', (select to_jsonb(s) - 'user_id' - 'take_home_pay' - 'month_start_day' - 'savings_pct' - 'savings_amount'
                              - 'display_name' - 'avatar_url'
                      from user_settings s where s.user_id = v_user),
    'categories', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' order by c.name)
                              from categories c where c.user_id = v_user), '[]'),
    'investments', coalesce((select jsonb_agg(to_jsonb(i) - 'user_id' order by i.start_date)
                               from investments i where i.user_id = v_user), '[]'),
    'investmentInterest', coalesce((select jsonb_agg(to_jsonb(i) - 'user_id' order by i.date)
                                      from investment_interest i where i.user_id = v_user), '[]'),
    'investmentValues', coalesce((select jsonb_agg(to_jsonb(v) - 'user_id' order by v.date)
                                    from investment_values v where v.user_id = v_user), '[]'),
    'loans', coalesce((select jsonb_agg(to_jsonb(d) - 'user_id' order by d.start_date)
                         from debts d where d.user_id = v_user), '[]'),
    'loanPayments', coalesce((select jsonb_agg(to_jsonb(p) - 'user_id' order by p.date)
                                from debt_payments p where p.user_id = v_user), '[]'),
    'netWorthMonths', coalesce((select jsonb_agg(to_jsonb(n) - 'user_id' order by n.month)
                                  from net_worth_months n where n.user_id = v_user), '[]'),
    'cards', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' order by c.created_at)
                         from credit_cards c where c.user_id = v_user), '[]'),
    'trips', coalesce((select jsonb_agg(to_jsonb(t) - 'user_id' order by t.start_date)
                         from trips t where t.user_id = v_user), '[]'),
    'people', coalesce((select jsonb_agg(to_jsonb(p) - 'user_id' order by p.name)
                          from people p where p.user_id = v_user), '[]'),
    'entries', coalesce((select jsonb_agg(to_jsonb(t) - 'user_id' order by t.date, t.created_at)
                           from transactions t where t.user_id = v_user), '[]'),
    'recurring', coalesce((select jsonb_agg(to_jsonb(r) - 'user_id' order by r.created_at)
                             from recurring_items r where r.user_id = v_user), '[]'),
    'goals', coalesce((select jsonb_agg(to_jsonb(g) - 'user_id' order by g.created_at)
                         from savings_goals g where g.user_id = v_user), '[]'),
    'goalContributions', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' order by c.date)
                                     from goal_contributions c where c.user_id = v_user), '[]'),
    'incomeOnHold', coalesce((select jsonb_agg(to_jsonb(i) - 'user_id' order by i.created_at)
                                from income_sources i where i.user_id = v_user and i.status = 'expected'), '[]')
  );
end;
$$;
grant execute on function public.export_my_data() to authenticated;
