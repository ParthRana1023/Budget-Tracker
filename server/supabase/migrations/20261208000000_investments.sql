-- SaveFirst v5 Phase 4 (2026-12-02): investments (handoff §5, §6; decisions D1–D3). Re-runnable.
--
-- investments: one row per FD, RD, SIP… Kept apart from safe to spend. Money put in comes out of
-- savings and the bank (the app works it out from start_date, amount and monthly instalments);
-- closing brings closed_amount back, closed_gain of it recorded as income and split.
-- investment_interest: each interest payment. kept = left in the investment (grows its value);
-- otherwise it's income on that day (transactions, source 'interest'), split like leftover money:
-- to safe to spend, to savings (savings_transfer, source 'interest') and to goals. Every entry of
-- one payment shares external_id 'interest:<id>' so Undo takes them back together.

create table if not exists public.investments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('fd','rd','savings','ppf','porc','pomis','sfbrd','flexrd','frsb','mf','sip','stock','gold','reit','eqsav','baf','other')),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  amount bigint not null check (amount > 0),
  rate numeric(6, 3) check (rate is null or (rate > 0 and rate <= 100)),
  compound boolean not null default false,
  payout text not null default '' check (payout in ('', 'maturity', 'monthly', 'quarterly', 'halfyearly', 'yearly')),
  start_date date not null,
  maturity_date date,
  closed_on date,
  closed_amount bigint check (closed_amount >= 0),
  closed_gain bigint not null default 0 check (closed_gain >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint investments_maturity_check check (maturity_date is null or maturity_date > start_date),
  constraint investments_closed_check check ((closed_on is null) = (closed_amount is null)),
  -- Market-linked: no rate, no payouts, no end date. Savings accounts: no end date.
  constraint investments_kind_rules_check check (
    (kind not in ('mf','sip','stock','gold','reit','eqsav','baf') or (rate is null and payout = '' and maturity_date is null))
    and (kind <> 'savings' or maturity_date is null))
);
-- Added from the app without naming the user: it's the signed-in one.
alter table public.investments alter column user_id set default auth.uid();
create index if not exists idx_investments_user on public.investments (user_id, start_date);
alter table public.investments enable row level security;
drop policy if exists "Users can manage their own investments" on public.investments;
create policy "Users can manage their own investments" on public.investments
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists public.investment_interest (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  investment_id uuid not null references public.investments(id) on delete cascade,
  amount bigint not null check (amount > 0),
  date date not null,
  kept boolean not null default false,
  transaction_id uuid references public.transactions(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists idx_investment_interest on public.investment_interest (user_id, investment_id, date);
alter table public.investment_interest enable row level security;
drop policy if exists "Users can manage their own investment interest" on public.investment_interest;
create policy "Users can manage their own investment interest" on public.investment_interest
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

alter table public.transactions
  add column if not exists investment_id uuid references public.investments(id) on delete set null;

-- ---------------------------------------------------------------- placing money
-- Income of p_amount on p_date, then p_to's parts: { spend, savings, goals: [{ goal_id, amount }] },
-- adding up to p_amount. Each entry gets external_id p_key. Returns the income entry's id.
create or replace function public.place_investment_money(
  p_inv uuid, p_amount bigint, p_date date, p_note text, p_key text, p_to jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_income uuid;
  v_tx uuid;
  v_savings bigint := coalesce((p_to->>'savings')::bigint, 0);
  v_spend bigint := coalesce((p_to->>'spend')::bigint, 0);
  g record;
begin
  if v_savings < 0 or v_spend < 0
     or exists (select 1 from jsonb_to_recordset(coalesce(p_to->'goals', '[]')) as x(goal_id uuid, amount bigint) where x.amount <= 0)
     or v_savings + v_spend + coalesce((select sum(x.amount) from jsonb_to_recordset(coalesce(p_to->'goals', '[]')) as x(goal_id uuid, amount bigint)), 0) <> p_amount then
    raise exception 'The parts must add up to the amount';
  end if;
  insert into transactions (user_id, type, amount, date, note, source, investment_id, external_id)
  values (v_user, 'income', p_amount, p_date, p_note, 'interest', p_inv, p_key)
  returning id into v_income;
  if v_savings > 0 then
    insert into transactions (user_id, type, amount, date, note, source, investment_id, external_id)
    values (v_user, 'savings_transfer', v_savings, p_date, p_note || ' · to savings', 'interest', p_inv, p_key);
  end if;
  for g in select * from jsonb_to_recordset(coalesce(p_to->'goals', '[]')) as x(goal_id uuid, amount bigint) loop
    if not exists (select 1 from savings_goals where id = g.goal_id and user_id = v_user) then raise exception 'Savings goal not found'; end if;
    insert into transactions (user_id, type, amount, date, note, source, investment_id, external_id)
    values (v_user, 'savings_transfer', g.amount, p_date, p_note || ' · to a goal', 'interest', p_inv, p_key)
    returning id into v_tx;
    insert into goal_contributions (user_id, goal_id, transaction_id, amount, date)
    values (v_user, g.goal_id, v_tx, g.amount, p_date);
  end loop;
  return v_income;
end;
$$;
revoke execute on function public.place_investment_money(uuid, bigint, date, text, text, jsonb) from public, anon;
grant execute on function public.place_investment_money(uuid, bigint, date, text, text, jsonb) to authenticated;

-- ---------------------------------------------------------------- Record interest
-- p_to: { keep: true } leaves it in the investment; otherwise the parts as above. Returns the id.
create or replace function public.record_interest(p_inv uuid, p_amount bigint, p_date date, p_to jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v investments;
  v_id uuid := gen_random_uuid();
  v_tx uuid;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  select * into v from investments where id = p_inv and user_id = v_user for update;
  if not found then raise exception 'Investment not found'; end if;
  if v.kind in ('mf','sip','stock','gold','reit','eqsav','baf') then raise exception 'Market-linked investments have no interest to record'; end if;
  if v.closed_on is not null then raise exception 'This investment is closed'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the interest you received.'; end if;
  if p_date is null or p_date > current_date + 1 then raise exception 'Pick the date it arrived.'; end if;
  if p_date < v.start_date then raise exception 'Pick a day after the investment started.'; end if;
  if coalesce((p_to->>'keep')::boolean, false) then
    insert into investment_interest (id, user_id, investment_id, amount, date, kept)
    values (v_id, v_user, p_inv, p_amount, p_date, true);
  else
    v_tx := place_investment_money(p_inv, p_amount, p_date, v.name || ' interest', 'interest:' || v_id, p_to);
    insert into investment_interest (id, user_id, investment_id, amount, date, kept, transaction_id)
    values (v_id, v_user, p_inv, p_amount, p_date, false, v_tx);
  end if;
  return v_id;
end;
$$;
grant execute on function public.record_interest(uuid, bigint, date, jsonb) to authenticated;

-- Undo for record_interest: the payment and every entry it made.
create or replace function public.undo_interest(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  delete from transactions where user_id = auth.uid() and external_id = 'interest:' || p_id;
  delete from investment_interest where id = p_id and user_id = auth.uid();
end;
$$;
grant execute on function public.undo_interest(uuid) to authenticated;

-- ---------------------------------------------------------------- Close / mark matured
-- p_amount: what came back. Up to the value it goes back to savings (D1); above it, the gain is
-- income split by p_to. Below it, the loss simply never comes back.
create or replace function public.close_investment(p_inv uuid, p_date date, p_amount bigint, p_gain bigint, p_to jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v investments;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into v from investments where id = p_inv and user_id = auth.uid() for update;
  if not found then raise exception 'Investment not found'; end if;
  if v.closed_on is not null then raise exception 'This investment is already closed'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter how much came back.'; end if;
  if p_gain is null or p_gain < 0 or p_gain > p_amount then raise exception 'The gain can''t be more than what came back'; end if;
  if p_date is null or p_date > current_date + 1 or p_date < v.start_date then raise exception 'Pick the day it closed.'; end if;
  update investments set closed_on = p_date, closed_amount = p_amount, closed_gain = p_gain, updated_at = now()
   where id = p_inv;
  if p_gain > 0 then
    perform place_investment_money(p_inv, p_gain, p_date, v.name || ' gain', 'close:' || p_inv, p_to);
  end if;
end;
$$;
grant execute on function public.close_investment(uuid, date, bigint, bigint, jsonb) to authenticated;

-- Undo for close_investment.
create or replace function public.reopen_investment(p_inv uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  delete from transactions where user_id = auth.uid() and external_id = 'close:' || p_inv;
  update investments set closed_on = null, closed_amount = null, closed_gain = 0, updated_at = now()
   where id = p_inv and user_id = auth.uid();
end;
$$;
grant execute on function public.reopen_investment(uuid) to authenticated;

-- ---------------------------------------------------------------- export_my_data
-- Same as 20261205000000_savings_amount, plus investments and their interest.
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
-- Same as 20261206000000_account_balance, plus investments and their interest.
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
  select currency, currency_next, currency_from, take_home_pay, savings_amount, balance_amount, bank_amount into s from user_settings where user_id = v_user for update;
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

  -- Investments and their interest, in the new base.
  update investments set amount = greatest(1, round(amount * f)), closed_amount = round(closed_amount * f),
         closed_gain = round(closed_gain * f)
   where user_id = v_user;
  update investment_interest set amount = greatest(1, round(amount * f)) where user_id = v_user;

  -- The account balance and the last bank figure, in the new base.
  update user_settings set balance_amount = round(balance_amount * f), bank_amount = round(bank_amount * f)
   where user_id = v_user and (balance_amount is not null or bank_amount is not null);

  perform set_config('savefirst.set_base_currency', 'on', true);
  update user_settings set currency = s.currency_next, currency_next = null, currency_from = null, updated_at = now()
   where user_id = v_user;
  perform set_config('savefirst.set_base_currency', 'off', true);
  return true;
end;
$$;
grant execute on function public.apply_base_switch(numeric) to authenticated;
