-- SaveFirst v5 Phase 1 (2026-12-01): save first as a % of salary or a fixed amount each month
-- (handoff Settings.dc.html › Plan, Onboarding.dc.html › Savings). Re-runnable.
--
-- user_settings.savings_amount: the fixed amount saved first each cycle, in minor units of the
-- base currency; null = save first is savings_pct of the salary. Its history is the plan field
-- 'save_amt' (to_value null = back to % of salary), applied from this cycle or the next like the
-- other plan fields. Every user gets a 'save_amt' "Start" row (null), so a fixed amount chosen
-- for the next cycle doesn't reach this one.

alter table public.user_settings
  add column if not exists savings_amount bigint check (savings_amount is null or savings_amount > 0);

alter table public.plan_changes drop constraint if exists plan_changes_field_check;
alter table public.plan_changes add constraint plan_changes_field_check
  check (field in ('salary', 'payday', 'save_pct', 'currency', 'save_amt'));
alter table public.plan_changes drop constraint if exists plan_changes_value_check;
alter table public.plan_changes add constraint plan_changes_value_check check (
  (field = 'salary' and to_value >= 0)
  or (field = 'payday' and (to_value between 1 and 28 or to_value = 31))
  or (field = 'save_pct' and to_value between 0 and 100)
  or (field = 'currency' and public.is_supported_currency(to_text) and from_text is not null)
  or (field = 'save_amt' and (to_value is null or to_value > 0)));

insert into public.plan_changes (user_id, field, to_value, applies, effective_from, created_at)
select s.user_id, 'save_amt', null, 'start', coalesce(s.onboarded_at::date, current_date), coalesce(s.onboarded_at, now())
  from public.user_settings s
 where not exists (select 1 from public.plan_changes p where p.user_id = s.user_id and p.field = 'save_amt');

-- ---------------------------------------------------------------- update_plan
-- Same as 20261120000000_settings_v2, plus p_save_mode: null keeps it, 'pct' goes back to a %
-- of salary, 'amt' saves p_save_amt (minor units) first each cycle.
drop function if exists public.update_plan(bigint, smallint, smallint, text, date);
create or replace function public.update_plan(
  p_salary bigint default null,
  p_payday smallint default null,
  p_save_pct smallint default null,
  p_applies text default 'next',
  p_effective_from date default null,
  p_save_mode text default null,
  p_save_amt bigint default null
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  s public.user_settings;
  f record;
  v_amt bigint;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_applies is null or p_applies not in ('now', 'next') then raise exception 'Choose when the change applies'; end if;
  -- current_date is UTC: allow a day either side of the user's own today.
  if p_effective_from is null
     or (p_applies = 'next' and (p_effective_from < current_date or p_effective_from > current_date + 62))
     or (p_applies = 'now' and (p_effective_from > current_date + 1 or p_effective_from < current_date - 62)) then
    raise exception 'The change must start at this cycle or the next one';
  end if;
  if p_salary is not null and p_salary < 0 then raise exception 'Salary must be zero or more'; end if;
  if p_payday is not null and p_payday not between 1 and 28 and p_payday <> 31 then
    raise exception 'Pay day must be between 1 and 28, or 31 for the last day of the month';
  end if;
  if p_save_pct is not null and p_save_pct not between 0 and 100 then
    raise exception 'Savings must be between 0 and 100 percent';
  end if;
  if p_save_mode is not null and p_save_mode not in ('pct', 'amt') then raise exception 'Choose how savings are set'; end if;
  if p_save_mode = 'amt' and (p_save_amt is null or p_save_amt <= 0) then
    raise exception 'The amount to save first must be more than zero';
  end if;

  select * into s from public.user_settings where user_id = v_user for update;
  if not found then raise exception 'Settings not found'; end if;

  for f in
    select * from (values
      ('salary', s.take_home_pay, p_salary),
      ('payday', s.month_start_day::bigint, p_payday::bigint),
      ('save_pct', s.savings_pct::bigint, p_save_pct::bigint)) as t(field, from_value, to_value)
     where t.to_value is not null and t.to_value is distinct from t.from_value
  loop
    update public.plan_changes
       set superseded_at = statement_timestamp()
     where user_id = v_user and field = f.field and applies <> 'start'
       and superseded_at is null and effective_from >= p_effective_from;
    insert into public.plan_changes (user_id, field, from_value, to_value, applies, effective_from, created_at)
    values (v_user, f.field, f.from_value, f.to_value, p_applies, p_effective_from, statement_timestamp());
  end loop;

  -- The fixed amount (null = % of salary) is its own field: null is a value here.
  v_amt := case p_save_mode when 'amt' then p_save_amt when 'pct' then null else s.savings_amount end;
  if v_amt is distinct from s.savings_amount then
    update public.plan_changes
       set superseded_at = statement_timestamp()
     where user_id = v_user and field = 'save_amt' and applies <> 'start'
       and superseded_at is null and effective_from >= p_effective_from;
    insert into public.plan_changes (user_id, field, from_value, to_value, applies, effective_from, created_at)
    values (v_user, 'save_amt', s.savings_amount, v_amt, p_applies, p_effective_from, statement_timestamp());
  end if;

  update public.user_settings
     set take_home_pay = coalesce(p_salary, take_home_pay),
         month_start_day = coalesce(p_payday, month_start_day),
         savings_pct = coalesce(p_save_pct, savings_pct),
         savings_amount = v_amt,
         updated_at = now()
   where user_id = v_user;
end;
$$;
grant execute on function public.update_plan(bigint, smallint, smallint, text, date, text, bigint) to authenticated;

-- ---------------------------------------------------------------- undo_plan_change
-- Same as 20261126000000_base_currency_switch, plus the fixed amount.
create or replace function public.undo_plan_change()
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_at timestamptz;
  r record;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  perform 1 from public.user_settings where user_id = v_user for update;
  select max(created_at) into v_at from public.plan_changes
   where user_id = v_user and applies <> 'start' and from_text is null;
  if v_at is null or v_at < now() - interval '15 minutes' then raise exception 'Nothing to undo'; end if;

  for r in select field, from_value from public.plan_changes
            where user_id = v_user and created_at = v_at and applies <> 'start' and from_text is null
  loop
    update public.user_settings
       set take_home_pay = case when r.field = 'salary' then r.from_value else take_home_pay end,
           month_start_day = case when r.field = 'payday' then r.from_value::smallint else month_start_day end,
           savings_pct = case when r.field = 'save_pct' then r.from_value::smallint else savings_pct end,
           savings_amount = case when r.field = 'save_amt' then r.from_value else savings_amount end,
           updated_at = now()
     where user_id = v_user;
  end loop;
  update public.plan_changes set superseded_at = null
   where user_id = v_user and superseded_at = v_at and from_text is null;
  delete from public.plan_changes
   where user_id = v_user and created_at = v_at and applies <> 'start' and from_text is null;
end;
$$;
grant execute on function public.undo_plan_change() to authenticated;

-- ---------------------------------------------------------------- complete_onboarding
-- Same as 20261129000000_onboarding_goal, plus p_savings_amount (null = % of salary).
drop function if exists public.complete_onboarding(bigint, smallint, smallint, jsonb, jsonb, jsonb);
create or replace function public.complete_onboarding(
  p_take_home_pay bigint,
  p_pay_day smallint,
  p_savings_pct smallint,
  p_bills jsonb default '[]'::jsonb,
  p_categories jsonb default '[]'::jsonb,
  p_goal jsonb default null,
  p_savings_amount bigint default null
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_rows jsonb;
  r record;
  v_goal_name text := nullif(btrim(p_goal->>'name'), '');
  v_goal_target bigint;
  v_goal_date date;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_take_home_pay is not null and p_take_home_pay < 0 then raise exception 'Take-home pay must be zero or more'; end if;
  if p_pay_day is not null and p_pay_day not between 1 and 28 and p_pay_day <> 31 then
    raise exception 'Pay day must be between 1 and 28, or 31 for the last day of the month';
  end if;
  if p_savings_pct is not null and p_savings_pct not between 0 and 100 then raise exception 'Savings must be between 0 and 100 percent'; end if;
  if p_savings_amount is not null and p_savings_amount <= 0 then raise exception 'The amount to save first must be more than zero'; end if;
  if jsonb_typeof(coalesce(p_bills, '[]'::jsonb)) <> 'array' or jsonb_typeof(coalesce(p_categories, '[]'::jsonb)) <> 'array' then
    raise exception 'Bills and categories must be lists';
  end if;
  -- Optional first goal: { name, target, target_date? } (target in minor units of the base currency).
  if p_goal is not null then
    if jsonb_typeof(p_goal) <> 'object' or v_goal_name is null then raise exception 'Give the goal a name'; end if;
    begin
      v_goal_target := (p_goal->>'target')::bigint;
      v_goal_date := nullif(p_goal->>'target_date', '')::date;
    exception when others then
      raise exception 'Enter the goal''s target and month again';
    end;
    if v_goal_target is null or v_goal_target <= 0 then raise exception 'The goal''s target must be more than zero'; end if;
    if v_goal_date is not null and v_goal_date < (date_trunc('month', current_date) + interval '1 month')::date then
      raise exception 'Pick a target month after this one';
    end if;
  end if;

  -- One list of { name, type, amount, due_day } for both steps.
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_rows from (
    select btrim(e->>'name') as name, 'fixed' as type, (e->>'amount')::bigint as amount, (e->>'due_day')::smallint as due_day
      from jsonb_array_elements(coalesce(p_bills, '[]'::jsonb)) e
    union all
    select btrim(e->>'name'), 'flexible', coalesce((e->>'limit')::bigint, 0), null::smallint
      from jsonb_array_elements(coalesce(p_categories, '[]'::jsonb)) e
  ) x;

  if exists (select 1 from jsonb_to_recordset(v_rows) as t(name text) where coalesce(t.name, '') = '') then
    raise exception 'Every bill and category needs a name';
  end if;
  if exists (select 1 from jsonb_to_recordset(v_rows) as t(type text, amount bigint) where t.type = 'fixed' and (t.amount is null or t.amount <= 0)) then
    raise exception 'Bill amounts must be greater than zero';
  end if;
  if exists (select 1 from jsonb_to_recordset(v_rows) as t(type text, amount bigint) where t.type = 'flexible' and t.amount < 0) then
    raise exception 'Category limits must be zero or more';
  end if;
  if exists (select 1 from jsonb_to_recordset(v_rows) as t(due_day smallint) where t.due_day not between 1 and 28) then
    raise exception 'Due day must be between 1 and 28';
  end if;
  if exists (select 1 from jsonb_to_recordset(v_rows) as t(name text) group by lower(t.name) having count(*) > 1) then
    raise exception 'Each bill and category needs a different name';
  end if;

  insert into public.user_settings (user_id, take_home_pay, month_start_day, savings_pct, savings_amount, onboarded_at)
  values (v_user, p_take_home_pay, coalesce(p_pay_day, 1), p_savings_pct, p_savings_amount, now())
  on conflict (user_id) do update
    set take_home_pay = excluded.take_home_pay,
        month_start_day = excluded.month_start_day,
        savings_pct = excluded.savings_pct,
        savings_amount = excluded.savings_amount,
        onboarded_at = excluded.onboarded_at,
        updated_at = now();

  update public.categories set is_active = false, updated_at = now() where user_id = v_user;

  for r in select * from jsonb_to_recordset(v_rows) as t(name text, type text, amount bigint, due_day smallint) loop
    update public.categories
       set name = r.name, type = r.type, monthly_limit = r.amount, due_day = r.due_day,
           is_active = true, updated_at = now()
     where id = (select c.id from public.categories c
                  where c.user_id = v_user and lower(c.name) = lower(r.name)
                  order by c.created_at limit 1);
    if not found then
      insert into public.categories (user_id, name, type, monthly_limit, due_day)
      values (v_user, r.name, r.type, r.amount, r.due_day);
    end if;
  end loop;

  -- The plan starts over: history begins with the onboarding values ("Start" rows).
  delete from public.plan_changes where user_id = v_user;
  insert into public.plan_changes (user_id, field, to_value, applies, effective_from)
  select v_user, f.field, f.value, 'start', current_date
    from (values ('salary', p_take_home_pay), ('payday', coalesce(p_pay_day, 1)::bigint), ('save_pct', p_savings_pct::bigint),
                 ('save_amt', p_savings_amount)) as f(field, value)
   where f.value is not null or f.field = 'save_amt';

  -- The first goal. Onboarding again updates the goal of that name instead of adding a second one
  -- (only a plain goal: not a sub-goal, and not one with sub-goals, whose target is their sum).
  if p_goal is not null then
    update public.savings_goals g
       set target_amount = v_goal_target, target_date = v_goal_date,
           original_amount = null, original_currency = null, fx_rate = null, fx_date = null, updated_at = now()
     where g.id = (select x.id from public.savings_goals x
                    where x.user_id = v_user and lower(x.name) = lower(v_goal_name) and x.parent_id is null
                      and not exists (select 1 from public.savings_goals s where s.parent_id = x.id)
                    order by x.created_at limit 1);
    if not found then
      insert into public.savings_goals (user_id, name, target_amount, target_date)
      values (v_user, v_goal_name, v_goal_target, v_goal_date);
    end if;
  end if;
end;
$$;
grant execute on function public.complete_onboarding(bigint, smallint, smallint, jsonb, jsonb, jsonb, bigint) to authenticated;

-- ---------------------------------------------------------------- export_my_data
-- Same as 20261127000000_card_tracker, plus the fixed amount in the plan.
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
    'cards', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' order by c.created_at)
                         from credit_cards c where c.user_id = v_user), '[]'),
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

-- ---------------------------------------------------------------- apply_base_switch
-- Same as 20261127000000_card_tracker, plus the fixed amount saved first.
create or replace function public.apply_base_switch(p_rate numeric)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  s record;
  f numeric;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  select currency, currency_next, currency_from, take_home_pay, savings_amount into s from user_settings where user_id = v_user for update;
  if not found then raise exception 'Settings not found'; end if;
  if s.currency_next is null then return false; end if;
  -- One day of slack: the app follows the user's local date, the database UTC.
  if s.currency_from > current_date + 1 then raise exception 'The new base currency starts on %', s.currency_from; end if;
  if p_rate is null or p_rate <= 0 then raise exception 'Enter the exchange rate'; end if;

  -- old minor units -> new minor units at the rate
  f := p_rate * power(10::numeric, currency_digits(s.currency_next) - currency_digits(s.currency));

  -- Set in the old base: now foreign rows in it, priced for this cycle. (0 = "no limit" stays 0.)
  update recurring_items set original_amount = amount, original_currency = s.currency, fx_rate = p_rate,
         fx_date = s.currency_from, amount = greatest(1, round(amount * f))
   where user_id = v_user and original_currency is null;
  update categories set original_amount = monthly_limit, original_currency = s.currency, fx_rate = p_rate,
         fx_date = s.currency_from, monthly_limit = round(monthly_limit * f)
   where user_id = v_user and original_currency is null and monthly_limit > 0;
  update savings_goals set original_amount = target_amount, original_currency = s.currency, fx_rate = p_rate,
         fx_date = s.currency_from, target_amount = greatest(1, round(target_amount * f))
   where user_id = v_user and original_currency is null;
  -- Set in the new base: plain again.
  update recurring_items set amount = original_amount, original_amount = null, original_currency = null, fx_rate = null, fx_date = null
   where user_id = v_user and original_currency = s.currency_next;
  update categories set monthly_limit = original_amount, original_amount = null, original_currency = null, fx_rate = null, fx_date = null
   where user_id = v_user and original_currency = s.currency_next;
  update savings_goals set target_amount = original_amount, original_amount = null, original_currency = null, fx_rate = null, fx_date = null
   where user_id = v_user and original_currency = s.currency_next;
  -- In a third currency: re-priced against the new base on the next Dashboard load.
  update recurring_items set fx_date = null
   where user_id = v_user and original_currency is not null and original_currency not in (s.currency, s.currency_next);
  update categories set fx_date = null
   where user_id = v_user and original_currency is not null and original_currency not in (s.currency, s.currency_next);
  update savings_goals set fx_date = null
   where user_id = v_user and original_currency is not null and original_currency not in (s.currency, s.currency_next);

  -- Converted once: money already saved, income on hold, card opening balances, the salary
  -- (with a history row).
  update savings_goals set saved_before = round(saved_before * f) where user_id = v_user;
  update income_sources set amount = greatest(1, round(amount * f)) where user_id = v_user and status = 'expected';
  update credit_cards set opening_balance = round(opening_balance * f)
   where user_id = v_user and opening_balance > 0;
  if s.take_home_pay is not null then
    update user_settings set take_home_pay = round(take_home_pay * f) where user_id = v_user;
    update plan_changes set superseded_at = now()
     where user_id = v_user and field = 'salary' and applies <> 'start' and superseded_at is null
       and effective_from >= s.currency_from;
    insert into plan_changes (user_id, field, from_value, to_value, from_text, to_text, applies, effective_from)
    values (v_user, 'salary', s.take_home_pay, round(s.take_home_pay * f), s.currency, s.currency_next, 'now', s.currency_from);
  end if;

  -- A fixed amount saved first converts the same way, with its own history row.
  if s.savings_amount is not null then
    update user_settings set savings_amount = greatest(1, round(savings_amount * f)) where user_id = v_user;
    update plan_changes set superseded_at = now()
     where user_id = v_user and field = 'save_amt' and applies <> 'start' and superseded_at is null
       and effective_from >= s.currency_from;
    insert into plan_changes (user_id, field, from_value, to_value, from_text, to_text, applies, effective_from)
    values (v_user, 'save_amt', s.savings_amount, greatest(1, round(s.savings_amount * f)), s.currency, s.currency_next, 'now', s.currency_from);
  end if;

  perform set_config('savefirst.set_base_currency', 'on', true);
  update user_settings set currency = s.currency_next, currency_next = null, currency_from = null, updated_at = now()
   where user_id = v_user;
  perform set_config('savefirst.set_base_currency', 'off', true);
  return true;
end;
$$;
grant execute on function public.apply_base_switch(numeric) to authenticated;
