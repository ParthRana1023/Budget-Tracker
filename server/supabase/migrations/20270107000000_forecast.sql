-- v13 forecasting (plans/v13-forecast-plan.md Phase 5): suggestions and "looks like a monthly
-- payment" prompts the user turned down, so they sync across devices and the push job leaves them
-- out, and the two new push switches. Likely short before payday is on by default; monthly payment
-- found is off. Re-runnable.

-- ---------------------------------------------------------------- dismissed suggestions
-- kind: 'limit' / 'cut' (ref = category id, hidden for 3 cycles), 'season' (ref = '<category id>:
-- <YYYY-MM>', ~a year), 'recurring' (ref = the payment's note key, for good). How long each hides is
-- decided by the app (forecast.mjs hiddenKeys); dismissing again moves dismissed_on.
create table if not exists public.forecast_dismissals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('limit', 'cut', 'season', 'recurring')),
  ref text not null check (char_length(ref) between 1 and 200),
  dismissed_on date not null default current_date,
  constraint forecast_dismissals_user_kind_ref_key unique (user_id, kind, ref)
);
alter table public.forecast_dismissals enable row level security;
drop policy if exists "Users can manage their own dismissed suggestions" on public.forecast_dismissals;
create policy "Users can manage their own dismissed suggestions" on public.forecast_dismissals
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- push switches
alter table public.user_settings
  add column if not exists push_short boolean not null default true,
  add column if not exists push_recurring_found boolean not null default false;

-- ---------------------------------------------------------------- preferences
-- The v12 UI version plus the two forecast push switches.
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
                              'push_short', 'push_recurring_found',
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
                               'push_pace', 'push_price_up', 'push_debt', 'push_net_worth', 'push_short',
                               'push_recurring_found', 'quiet_hours_on'] loop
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
         push_short = coalesce((p_changes->>'push_short')::boolean, push_short),
         push_recurring_found = coalesce((p_changes->>'push_recurring_found')::boolean, push_recurring_found),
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
-- The v12 UI version plus dismissed suggestions.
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
    'dismissedSuggestions', coalesce((select jsonb_agg(to_jsonb(f) - 'user_id' order by f.dismissed_on)
                                        from forecast_dismissals f where f.user_id = v_user), '[]'),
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
