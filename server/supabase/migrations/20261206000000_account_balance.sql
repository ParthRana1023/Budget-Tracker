-- SaveFirst v5 Phase 2 (2026-12-01): account balance, checked against the bank (handoff 4, 4a).
-- Re-runnable.
--
-- user_settings.balance_amount / balance_as_of: what the bank showed on a day ("Add my balance").
-- The app tracks it from there: + income, − expenses not on a credit card, − card bill payments.
-- bank_amount / bank_date: the last figure checked against the bank. The gap is worked out live.
-- SaveFirst never adds a correction entry: a gap is closed by fixing amounts already logged
-- (fix_entries, one commit, Undo via restore_amounts) or by logging a missed entry.

alter table public.user_settings
  add column if not exists balance_amount bigint,
  add column if not exists balance_as_of date,
  add column if not exists bank_amount bigint,
  add column if not exists bank_date date;
alter table public.user_settings drop constraint if exists user_settings_balance_check;
alter table public.user_settings add constraint user_settings_balance_check check (
  (balance_amount is null) = (balance_as_of is null) and (bank_amount is null) = (bank_date is null)
  and coalesce(balance_amount, 0) >= 0 and coalesce(bank_amount, 0) >= 0);

-- ---------------------------------------------------------------- Add my balance
create or replace function public.set_balance(p_amount bigint, p_as_of date)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter what’s in your bank, even if it’s 0.'; end if;
  -- current_date is UTC: one day of slack for the user's own today.
  if p_as_of is null or p_as_of > current_date + 1 then raise exception 'Pick a day up to today.'; end if;
  update public.user_settings
     set balance_amount = p_amount, balance_as_of = p_as_of, updated_at = now()
   where user_id = auth.uid();
  if not found then raise exception 'Settings not found'; end if;
end;
$$;
grant execute on function public.set_balance(bigint, date) to authenticated;

-- ---------------------------------------------------------------- Check against my bank
create or replace function public.set_bank_figure(p_amount bigint, p_date date)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_as_of date;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select balance_as_of into v_as_of from public.user_settings where user_id = auth.uid() for update;
  if v_as_of is null then raise exception 'Add your balance first.'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter the balance your bank shows.'; end if;
  if p_date is null or p_date > current_date + 1 then raise exception 'Pick a day up to today.'; end if;
  if p_date < v_as_of then raise exception 'Pick a day on or after your balance date.'; end if;
  update public.user_settings
     set bank_amount = p_amount, bank_date = p_date, updated_at = now()
   where user_id = auth.uid();
end;
$$;
grant execute on function public.set_bank_figure(bigint, date) to authenticated;

-- ---------------------------------------------------------------- Fix old entries
-- What fix_entries may change, as it was: its Undo.
create or replace function public.entry_amounts(p_ids uuid[])
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'amount', amount, 'split', split)), '[]'::jsonb)
    from transactions where id = any(p_ids) and user_id = auth.uid()
$$;

-- p_changes: [{ id, amount }] in minor units. Only entries that move the bank balance: income,
-- expenses not on a credit card, card bill payments. All in one commit; the lock trigger keeps
-- it to this and last cycle. A split is rescaled by transaction_split; income on hold follows.
create or replace function public.fix_entries(p_changes jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_ids uuid[];
  v jsonb;
  r record;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if jsonb_typeof(coalesce(p_changes, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_changes) = 0 then
    raise exception 'Tick at least one entry to change.';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_changes) as c(id uuid, amount bigint)
              where c.amount is null or c.amount <= 0) then
    raise exception 'Enter an amount above 0 for each entry.';
  end if;
  select array_agg(c.id) into v_ids from jsonb_to_recordset(p_changes) as c(id uuid, amount bigint);
  if (select count(*) from transactions t
       where t.id = any(v_ids) and t.user_id = auth.uid()
         and (t.type in ('income', 'card_payment')
              or (t.type = 'expense' and coalesce(t.payment_method, '') <> 'credit_card')))
     <> (select count(distinct x) from unnest(v_ids) x) then
    raise exception 'Only income, expenses not on a card and card bill payments can be fixed here.';
  end if;

  v := entry_amounts(v_ids);
  for r in select * from jsonb_to_recordset(p_changes) as c(id uuid, amount bigint) loop
    update transactions set amount = r.amount where id = r.id and user_id = auth.uid();
    update income_sources set amount = r.amount where transaction_id = r.id and user_id = auth.uid();
  end loop;
  return v;
end;
$$;
grant execute on function public.fix_entries(jsonb) to authenticated;

-- Undo for fix_entries: puts each amount (and split) back as entry_amounts saw it.
create or replace function public.restore_amounts(p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  update transactions t set amount = r.amount, split = r.split
    from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as r(id uuid, amount bigint, split jsonb)
   where t.id = r.id and t.user_id = auth.uid();
  update income_sources i set amount = r.amount
    from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as r(id uuid, amount bigint)
   where i.transaction_id = r.id and i.user_id = auth.uid();
end;
$$;
grant execute on function public.restore_amounts(jsonb) to authenticated;

-- ---------------------------------------------------------------- apply_base_switch
-- Same as 20261205000000_savings_amount, plus the balance and bank figure.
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
