-- v12: loans (debts), and four push nudges (plans/v12-handoff-plan.md D1, D4). Re-runnable.
-- A loan may link to the recurring bill that pays its EMI; EMI and extra payments are expense
-- entries with debt_id. What is still owed is worked out in client/src/lib/debts.mjs from the
-- schedule and those entries; nothing here stores a balance. update_preferences is the recaps
-- version plus the four nudge switches.

-- ---------------------------------------------------------------- loans
create table if not exists public.debts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  kind text not null default 'other'
    check (kind in ('home', 'car', 'bike', 'personal', 'education', 'gold', 'consumer', 'other')),
  principal bigint not null check (principal > 0),
  -- Yearly %, 0 for an interest-free (no-cost) EMI.
  rate numeric(6, 3) not null check (rate >= 0 and rate <= 100),
  tenure_months smallint not null check (tenure_months between 1 and 480),
  start_date date not null,
  -- The bank's EMI when it differs from the formula; null = worked out.
  emi bigint check (emi is null or emi > 0),
  recurring_item_id uuid,
  closed_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint debts_closed_check check (closed_on is null or closed_on >= start_date),
  constraint debts_id_user_key unique (id, user_id)
);
create index if not exists idx_debts_user on public.debts (user_id, start_date);
alter table public.debts enable row level security;
drop policy if exists "Users can manage their own debts" on public.debts;
create policy "Users can manage their own debts" on public.debts
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- links stay inside one account
-- Same as the security review: each link carries user_id, so it can only name this account's rows.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'recurring_items_id_user_key') then
    alter table public.recurring_items add constraint recurring_items_id_user_key unique (id, user_id);
  end if;
end;
$$;

alter table public.debts drop constraint if exists debts_recurring_item_id_fkey;
alter table public.debts add constraint debts_recurring_item_id_fkey
  foreign key (recurring_item_id, user_id) references public.recurring_items (id, user_id)
  on delete set null (recurring_item_id);

alter table public.transactions add column if not exists debt_id uuid;
alter table public.transactions drop constraint if exists transactions_debt_id_fkey;
alter table public.transactions add constraint transactions_debt_id_fkey
  foreign key (debt_id, user_id) references public.debts (id, user_id)
  on delete set null (debt_id);
-- Only money paid out can pay a loan.
alter table public.transactions drop constraint if exists transactions_debt_id_check;
alter table public.transactions add constraint transactions_debt_id_check
  check (debt_id is null or type = 'expense');
create index if not exists idx_transactions_debt on public.transactions (debt_id) where debt_id is not null;

-- ---------------------------------------------------------------- nudge switches
alter table public.user_settings
  add column if not exists push_pace boolean not null default true,
  add column if not exists push_price_up boolean not null default true,
  add column if not exists push_debt boolean not null default true,
  add column if not exists push_net_worth boolean not null default true;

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
  if p_changes ? 'category_alert_min'
     and (jsonb_typeof(p_changes->'category_alert_min') <> 'number'
          or (p_changes->>'category_alert_min')::numeric not between 0 and 100000000000
          or (p_changes->>'category_alert_min')::numeric <> trunc((p_changes->>'category_alert_min')::numeric)) then
    raise exception 'Enter a minimum amount of 0 or more';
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
