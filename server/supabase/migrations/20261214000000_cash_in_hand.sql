-- v6 Phase 5 (plans/v6-handoff-plan.md D4, D5, D13; handoff v6 §2, §4, §5): cash in hand.
--
-- user_settings.cash_amount / cash_as_of: what the wallet held when last counted. cash_seen: that
-- day's entries the count already includes. cash_from: the day tracking started (it doesn't move
-- with later counts): from then on cash spending and cash income leave the bank balance alone and
-- withdrawals come off it. cash_low: "Remind me when cash drops below" (0 = no reminder).
-- Cash income is an income entry with payment_method 'cash'.
alter table public.user_settings
  add column if not exists cash_amount bigint,
  add column if not exists cash_as_of date,
  add column if not exists cash_from date,
  add column if not exists cash_seen uuid[] not null default '{}',
  add column if not exists cash_low bigint;
alter table public.user_settings drop constraint if exists user_settings_cash_check;
alter table public.user_settings add constraint user_settings_cash_check check (
  (cash_amount is null) = (cash_as_of is null) and (cash_as_of is null) = (cash_from is null)
  and coalesce(cash_amount, 0) >= 0 and coalesce(cash_low, 0) >= 0);

-- cash_withdrawal: bank → cash, not spending. cash_correction: a count found more cash than
-- expected; it isn't income and doesn't change safe to spend.
alter table public.transactions drop constraint if exists transactions_type_check;
alter table public.transactions add constraint transactions_type_check
  check (type in ('expense', 'income', 'savings_transfer', 'reserve_transfer', 'card_payment', 'carry_over',
                  'money_move', 'cash_withdrawal', 'cash_correction'));
alter table public.transactions drop constraint if exists transactions_cash_check;
alter table public.transactions add constraint transactions_cash_check
  check (type not in ('cash_withdrawal', 'cash_correction') or (category_id is null and payment_method is null));

-- ---------------------------------------------------------------- Count my cash
-- p_gap = counted − expected (the app works expected out). Short: a cash expense "Unrecorded cash
-- spending" in p_category. Over: a cash_correction. Then the count becomes the new starting point:
-- every entry dated p_today so far is already in it. The first count (start tracking) has no gap.
-- Returns the entry it added, or null.
create or replace function public.count_cash(p_amount bigint, p_low bigint, p_today date, p_gap bigint default 0,
                                             p_category uuid default null)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_from date;
  v_id uuid;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter how much cash you have.'; end if;
  if p_low is not null and p_low < 0 then raise exception 'Enter a reminder amount of 0 or more.'; end if;
  -- current_date is UTC: one day of slack either way for the user's own today.
  if p_today is null or p_today > current_date + 1 or p_today < current_date - 1 then
    raise exception 'A count is for today.';
  end if;
  select cash_from into v_from from public.user_settings where user_id = v_user for update;
  if not found then raise exception 'Settings not found'; end if;
  if v_from is null and coalesce(p_gap, 0) <> 0 then raise exception 'Start tracking your cash first.'; end if;

  if p_gap < 0 then
    if p_category is null or not exists (select 1 from public.categories where id = p_category and user_id = v_user) then
      raise exception 'Pick where the cash went.';
    end if;
    insert into public.transactions (user_id, type, amount, date, note, category_id, payment_method)
    values (v_user, 'expense', -p_gap, p_today, 'Unrecorded cash spending', p_category, 'cash')
    returning id into v_id;
  elsif p_gap > 0 then
    insert into public.transactions (user_id, type, amount, date, note)
    values (v_user, 'cash_correction', p_gap, p_today, 'Cash correction')
    returning id into v_id;
  end if;

  update public.user_settings
     set cash_amount = p_amount, cash_as_of = p_today, cash_from = coalesce(cash_from, p_today),
         cash_seen = coalesce((select array_agg(id) from public.transactions where user_id = v_user and date = p_today), '{}'),
         cash_low = coalesce(p_low, cash_low), updated_at = now()
   where user_id = v_user;
  return v_id;
end;
$$;
grant execute on function public.count_cash(bigint, bigint, date, bigint, uuid) to authenticated;

-- ---------------------------------------------------------------- apply_base_switch
-- Same as 20261208000000_investments, plus cash in hand and its reminder.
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
  -- Cash in hand and its reminder, in the new base.
  update user_settings set cash_amount = round(cash_amount * f), cash_low = round(cash_low * f)
   where user_id = v_user and (cash_amount is not null or cash_low is not null);

  perform set_config('savefirst.set_base_currency', 'on', true);
  update user_settings set currency = s.currency_next, currency_next = null, currency_from = null, updated_at = now()
   where user_id = v_user;
  perform set_config('savefirst.set_base_currency', 'off', true);
  return true;
end;
$$;
grant execute on function public.apply_base_switch(numeric) to authenticated;

-- ---------------------------------------------------------------- record_received_income
-- Same as before, but returns the new entry's id: Record income marks cash income on it
-- (payment_method 'cash'), keeps what was typed in another currency, and offers Undo.
drop function if exists public.record_received_income(text, bigint, date, text, date);
create or replace function public.record_received_income(
  p_name text,
  p_amount bigint,
  p_date date default current_date,
  p_type text default 'salary',
  p_counts_from date default null
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_tx uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Income must be positive'; end if;
  if p_type not in ('salary', 'variable', 'other') then raise exception 'Invalid income type'; end if;
  if p_counts_from is not null and (p_counts_from <= coalesce(p_date, current_date) or p_counts_from > coalesce(p_date, current_date) + 5) then
    raise exception 'Income can only count toward a cycle that starts within 5 days';
  end if;

  insert into public.transactions(user_id, amount, type, date, note, source, counts_from)
  values(auth.uid(), p_amount, 'income', coalesce(p_date, current_date), 'Income: ' || p_name, 'manual', p_counts_from)
  returning id into v_tx;

  insert into public.income_sources(user_id, name, type, status, amount, received_date, transaction_id)
  values(auth.uid(), p_name, p_type, 'received', p_amount, coalesce(p_date, current_date), v_tx);
  return v_tx;
end;
$$;
grant execute on function public.record_received_income(text, bigint, date, text, date) to authenticated;
