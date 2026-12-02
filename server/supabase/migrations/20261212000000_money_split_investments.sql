-- v6 Phase 3 (plans/v6-handoff-plan.md D13, D18, D19): interest and closing placed with Money Split.
--
-- money_move: money moved from savings into this cycle's safe to spend (amount > 0). It isn't income
-- and doesn't touch the bank. source says why: 'investment_closed' for now.
alter table public.transactions drop constraint if exists transactions_type_check;
alter table public.transactions add constraint transactions_type_check
  check (type in ('expense', 'income', 'savings_transfer', 'reserve_transfer', 'card_payment', 'carry_over', 'money_move'));

-- ---------------------------------------------------------------- Record interest
-- p_to: { keep: true } keeps it all in the investment; otherwise { kept, spend, savings, goals } adding
-- up to p_amount. The kept part stays in the investment; the rest is income placed as before
-- (place_investment_money). A kept part next to placed ones shares the income entry, so Undo
-- (undo_interest, deleting that entry) takes both. Returns the id.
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
  v_kept bigint := case when coalesce((p_to->>'keep')::boolean, false) then p_amount
                        else coalesce((p_to->>'kept')::bigint, 0) end;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  select * into v from investments where id = p_inv and user_id = v_user for update;
  if not found then raise exception 'Investment not found'; end if;
  if v.kind in ('mf','sip','stock','gold','reit','eqsav','baf') then raise exception 'Market-linked investments have no interest to record'; end if;
  if v.closed_on is not null then raise exception 'This investment is closed'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the interest you received.'; end if;
  if p_date is null or p_date > current_date + 1 then raise exception 'Pick the date it arrived.'; end if;
  if p_date < v.start_date then raise exception 'Pick a day after the investment started.'; end if;
  if v_kept < 0 or v_kept > p_amount then raise exception 'The parts must add up to the amount'; end if;
  if v_kept = p_amount then
    insert into investment_interest (id, user_id, investment_id, amount, date, kept)
    values (v_id, v_user, p_inv, p_amount, p_date, true);
    return v_id;
  end if;
  v_tx := place_investment_money(p_inv, p_amount - v_kept, p_date, v.name || ' interest', 'interest:' || v_id,
                                 p_to - 'kept' - 'keep');
  insert into investment_interest (id, user_id, investment_id, amount, date, kept, transaction_id)
  values (v_id, v_user, p_inv, p_amount - v_kept, p_date, false, v_tx);
  if v_kept > 0 then
    insert into investment_interest (user_id, investment_id, amount, date, kept, transaction_id)
    values (v_user, p_inv, v_kept, p_date, true, v_tx);
  end if;
  return v_id;
end;
$$;
grant execute on function public.record_interest(uuid, bigint, date, jsonb) to authenticated;

-- ---------------------------------------------------------------- Close / mark matured
-- p_amount came back. The gain (above what was put in) is income placed by p_to, as before. What
-- was put in returns to savings, except p_moves: { spend, goals: [{ goal_id, amount }] } moves part
-- of it on, into this cycle's safe to spend (a money_move) or into goals (a goal contribution that
-- isn't this cycle's savings). Every entry carries external_id 'close:<id>' for reopen_investment.
drop function if exists public.close_investment(uuid, date, bigint, bigint, jsonb);
create or replace function public.close_investment(
  p_inv uuid, p_date date, p_amount bigint, p_gain bigint, p_to jsonb, p_moves jsonb default null
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v investments;
  v_key text := 'close:' || p_inv;
  v_spend bigint := coalesce((p_moves->>'spend')::bigint, 0);
  v_tx uuid;
  g record;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  select * into v from investments where id = p_inv and user_id = v_user for update;
  if not found then raise exception 'Investment not found'; end if;
  if v.closed_on is not null then raise exception 'This investment is already closed'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter how much came back.'; end if;
  if p_gain is null or p_gain < 0 or p_gain > p_amount then raise exception 'The gain can''t be more than what came back'; end if;
  if p_date is null or p_date > current_date + 1 or p_date < v.start_date then raise exception 'Pick the day it closed.'; end if;
  if v_spend < 0
     or exists (select 1 from jsonb_to_recordset(coalesce(p_moves->'goals', '[]')) as x(goal_id uuid, amount bigint) where x.amount <= 0)
     or v_spend + coalesce((select sum(x.amount) from jsonb_to_recordset(coalesce(p_moves->'goals', '[]')) as x(goal_id uuid, amount bigint)), 0)
        > p_amount - p_gain then
    raise exception 'The parts must add up to the amount';
  end if;
  update investments set closed_on = p_date, closed_amount = p_amount, closed_gain = p_gain, updated_at = now()
   where id = p_inv;
  if p_gain > 0 then
    perform place_investment_money(p_inv, p_gain, p_date, v.name || ' gain', v_key, p_to);
  end if;
  if v_spend > 0 then
    insert into transactions (user_id, type, amount, date, note, source, investment_id, external_id)
    values (v_user, 'money_move', v_spend, p_date, v.name || ' closed · to safe to spend', 'investment_closed', p_inv, v_key);
  end if;
  for g in select * from jsonb_to_recordset(coalesce(p_moves->'goals', '[]')) as x(goal_id uuid, amount bigint) loop
    if not exists (select 1 from savings_goals where id = g.goal_id and user_id = v_user) then raise exception 'Savings goal not found'; end if;
    insert into transactions (user_id, type, amount, date, note, source, investment_id, external_id)
    values (v_user, 'savings_transfer', g.amount, p_date, v.name || ' closed · to a goal', 'investment_closed', p_inv, v_key)
    returning id into v_tx;
    insert into goal_contributions (user_id, goal_id, transaction_id, amount, date)
    values (v_user, g.goal_id, v_tx, g.amount, p_date);
  end loop;
end;
$$;
grant execute on function public.close_investment(uuid, date, bigint, bigint, jsonb, jsonb) to authenticated;
