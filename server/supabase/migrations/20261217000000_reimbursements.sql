-- v7 handoff (Trips §7–10): reimbursements both ways. Re-runnable.
--
-- Someone else paid (trip expenses only): paid_by = who paid, my_share = your part of it. Only
--   my_share counts (toward safe to spend, the trip, categories and the goal draw); the bank and
--   cash don't move, so there's no payment method or card. A new payer joins trip.people.
-- repayment (money others paid you back) and settlement (new: money you paid back) are transfers,
--   never spending or income. payee = the person it's for; via = who handed the money over when
--   that's someone else; repays = the expense it's for (unlinked ones fill that person's oldest
--   open shares first). payment_method upi, cash, other (null reads as upi), or offset: netted
--   against what the other side owes, so no money moves.

alter table public.transactions
  add column if not exists paid_by text,
  add column if not exists my_share bigint,
  add column if not exists repays uuid references public.transactions(id) on delete set null,
  add column if not exists via text;

alter table public.transactions drop constraint if exists transactions_type_check;
alter table public.transactions add constraint transactions_type_check
  check (type in ('expense', 'income', 'savings_transfer', 'reserve_transfer', 'card_payment', 'carry_over',
                  'money_move', 'cash_withdrawal', 'cash_correction', 'repayment', 'settlement'));

-- offset: a netted repayment or settlement (no money moves).
alter table public.transactions drop constraint if exists transactions_payment_method_check;
alter table public.transactions add constraint transactions_payment_method_check
  check (payment_method in ('upi', 'debit_card', 'credit_card', 'cash', 'other', 'offset'));

alter table public.transactions drop constraint if exists transactions_trip_check;
alter table public.transactions add constraint transactions_trip_check check (
  (payment_method is distinct from 'offset' or type in ('repayment', 'settlement'))
  and (shares is null or (type = 'expense' and jsonb_typeof(shares) = 'object' and split is null))
  and (split_mode is null or split_mode in ('equal', 'custom', 'ratio'))
  and (goal_cover is null or (from_goal is not null and goal_cover > 0 and goal_cover <= amount))
  and (dest is null or (type = 'money_move' and dest in ('savings', 'goal')))
  and ((paid_by is null) = (my_share is null))
  and (paid_by is null or (type = 'expense' and trip_id is not null and btrim(paid_by) <> '' and shares is null
                           and split is null and payment_method is null and card_id is null
                           and my_share > 0 and my_share <= amount))
  and (repays is null or type in ('repayment', 'settlement'))
  and (via is null or (type in ('repayment', 'settlement') and btrim(via) <> ''))
  and (type not in ('repayment', 'settlement') or (trip_id is not null and payee is not null and category_id is null
                               and coalesce(payment_method, 'upi') in ('upi', 'cash', 'other', 'offset')))
);

-- ---------------------------------------------------------------- the goal draw
-- Same as 20261215000000_trips, except your share of an expense someone else paid is my_share.
create or replace function public.trip_draw(p_tx uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  t transactions;
  tr trips;
  v_lock date;
  v_old bigint;
  v_need bigint := 0;
  v_left bigint;
  v_take bigint;
  g record;
begin
  select * into t from transactions where id = p_tx and user_id = auth.uid() for update;
  if not found or (t.trip_id is null and t.goal_cover is null) then return; end if;
  v_lock := locked_through(t.user_id);
  if v_lock is not null and coalesce(t.counts_from, t.date) <= v_lock then return; end if;
  v_old := coalesce((select -sum(amount) from goal_contributions where transaction_id = p_tx), 0);
  delete from goal_contributions where transaction_id = p_tx;
  select * into tr from trips where id = t.trip_id;
  if found and t.type = 'expense' and tr.fund = 'goal' and tr.goal_id is not null and not coalesce(t.from_reserve, false) then
    v_need := case when t.paid_by is not null then t.my_share
                   else t.amount - coalesce((select sum(value::bigint) from jsonb_each_text(t.shares)), 0) end;
    if tr.ended_at is not null then v_need := least(v_need, v_old); end if;
  end if;
  v_left := greatest(v_need, 0);
  for g in
    select x.id, coalesce(x.saved_before, 0) + coalesce((select sum(c.amount) from goal_contributions c where c.goal_id = x.id), 0) as held
      from savings_goals x
     where x.user_id = t.user_id
       and ((x.id = tr.goal_id and not exists (select 1 from savings_goals k where k.parent_id = x.id))
            or x.parent_id = tr.goal_id)
     order by x.created_at, x.id
  loop
    exit when v_left <= 0;
    v_take := least(v_left, g.held);
    if v_take > 0 then
      insert into goal_contributions (user_id, goal_id, transaction_id, amount, date)
      values (t.user_id, g.id, p_tx, -v_take, t.date);
      v_left := v_left - v_take;
    end if;
  end loop;
  v_take := greatest(v_need, 0) - v_left;
  update transactions
     set from_goal = case when v_take > 0 then tr.goal_id end,
         goal_cover = case when v_take > 0 then v_take end
   where id = p_tx
     and (from_goal is distinct from case when v_take > 0 then tr.goal_id end
          or goal_cover is distinct from case when v_take > 0 then v_take end);
end;
$$;
grant execute on function public.trip_draw(uuid) to authenticated;

-- ---------------------------------------------------------------- add / edit a trip expense
-- Same as 20261215000000_trips, plus p.paid_by and p.my_share (someone else paid: no payment method,
-- card or shares; the payer joins the trip's people).
create or replace function public.save_trip_expense(p_id uuid, p_trip uuid, p jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  tr trips;
  v_id uuid;
  v_amount bigint := (p->>'amount')::bigint;
  v_date date := (p->>'date')::date;
  v_by text := nullif(btrim(p->>'paid_by'), '');
  v_mine bigint := case when nullif(btrim(p->>'paid_by'), '') is not null then (p->>'my_share')::bigint end;
  v_shares jsonb := case when nullif(btrim(p->>'paid_by'), '') is null and jsonb_typeof(p->'shares') = 'object'
                          and p->'shares' <> '{}' then p->'shares' end;
  v_pm text := case when nullif(btrim(p->>'paid_by'), '') is null then nullif(p->>'payment_method', '') end;
  v_card uuid := case when nullif(btrim(p->>'paid_by'), '') is null then nullif(p->>'card_id', '')::uuid end;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  select * into tr from trips where id = p_trip and user_id = v_user;
  if not found then raise exception 'Trip not found'; end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Amount must be positive'; end if;
  if v_date is null or v_date < tr.pre_from or v_date > tr.end_date then
    raise exception 'Pick a day from % to %', tr.pre_from, tr.end_date;
  end if;
  if coalesce(btrim(p->>'note'), '') = '' then raise exception 'Add a note.'; end if;
  if exists (select 1 from jsonb_each_text(v_shares) where value !~ '^[0-9]+$' or value::bigint <= 0)
     or coalesce((select sum(value::bigint) from jsonb_each_text(v_shares)), 0) > v_amount then
    raise exception 'The shares add up to more than the amount';
  end if;
  if v_by is not null and (v_mine is null or v_mine <= 0) then raise exception 'Enter your share of it.'; end if;
  if v_mine > v_amount then raise exception 'Your share can''t be more than the amount.'; end if;

  if p_id is null then
    insert into transactions (user_id, type, amount, date, category_id, note, payee, payment_method, card_id,
                              original_amount, original_currency, fx_rate, fx_date, trip_id, shares, split_mode, split_ratios,
                              paid_by, my_share)
    values (v_user, 'expense', v_amount, v_date, nullif(p->>'category_id', '')::uuid, btrim(p->>'note'),
            nullif(btrim(p->>'payee'), ''), v_pm, v_card,
            (p->>'original_amount')::bigint, nullif(p->>'original_currency', ''), (p->>'fx_rate')::numeric,
            nullif(p->>'fx_date', '')::date, p_trip, v_shares,
            case when v_shares is not null then nullif(p->>'split_mode', '') end,
            case when v_shares is not null and p->>'split_mode' = 'ratio' then p->'split_ratios' end,
            v_by, v_mine)
    returning id into v_id;
  else
    -- Goal parts first: the new amount may be below what the goal paid.
    delete from goal_contributions where transaction_id = p_id and user_id = v_user and amount < 0;
    update transactions
       set amount = v_amount, date = v_date, category_id = nullif(p->>'category_id', '')::uuid, note = btrim(p->>'note'),
           payee = nullif(btrim(p->>'payee'), ''), payment_method = v_pm, card_id = v_card,
           original_amount = (p->>'original_amount')::bigint,
           original_currency = nullif(p->>'original_currency', ''), fx_rate = (p->>'fx_rate')::numeric,
           fx_date = nullif(p->>'fx_date', '')::date, trip_id = p_trip, shares = v_shares,
           split_mode = case when v_shares is not null then nullif(p->>'split_mode', '') end,
           split_ratios = case when v_shares is not null and p->>'split_mode' = 'ratio' then p->'split_ratios' end,
           paid_by = v_by, my_share = v_mine,
           from_goal = null, goal_cover = null, split = null, counts_from = null, updated_at = now()
     where id = p_id and user_id = v_user and type = 'expense' and trip_id is not distinct from p_trip
    returning id into v_id;
    if v_id is null then raise exception 'Expense not found'; end if;
  end if;
  if v_by is not null and not (v_by = any(tr.people)) then
    update trips set people = array_append(people, v_by), updated_at = now() where id = p_trip;
  end if;
  perform trip_draw(v_id);
  return v_id;
end;
$$;
grant execute on function public.save_trip_expense(uuid, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------- editing an entry
-- Same as 20261215000000_trips, plus: an expense someone else paid keeps your share within the amount.
create or replace function public.update_financial_transaction(
  p_transaction_id uuid,
  p_amount bigint,
  p_date date,
  p_category_id uuid,
  p_note text
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_type text;
  v_goal uuid;
  v_trip uuid;
  v_shares jsonb;
  v_mine bigint;
  v_old bigint;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Amount must be positive'; end if;
  if p_date is null then raise exception 'Date is required'; end if;
  if p_category_id is not null and not exists (
    select 1 from public.categories where id = p_category_id and user_id = auth.uid()
  ) then
    raise exception 'Category not found';
  end if;
  select shares, my_share into v_shares, v_mine from public.transactions where id = p_transaction_id and user_id = auth.uid();
  if coalesce((select sum(value::bigint) from jsonb_each_text(v_shares)), 0) > p_amount then
    raise exception 'The shares add up to more than the amount';
  end if;
  if v_mine > p_amount then raise exception 'Your share can''t be more than the amount.'; end if;
  -- A trip expense's goal part is redrawn below; drop it first so a lower amount still fits.
  delete from public.goal_contributions g using public.transactions t
   where t.id = p_transaction_id and t.user_id = auth.uid() and t.goal_cover is not null
     and g.transaction_id = t.id and g.amount < 0;
  update public.transactions
     set from_goal = null, goal_cover = null
   where id = p_transaction_id and user_id = auth.uid() and goal_cover is not null;

  update public.transactions
     set amount = p_amount,
         date = p_date,
         category_id = p_category_id,
         note = p_note,
         -- keep 'counts toward next cycle' only while the new date is still 1-5 days before it
         counts_from = case when counts_from > p_date and counts_from <= p_date + 5 then counts_from end
   where id = p_transaction_id and user_id = auth.uid()
   returning type, from_goal, trip_id into v_type, v_goal, v_trip;
  if not found then raise exception 'Transaction not found'; end if;

  if v_trip is not null and v_type = 'expense' then
    perform public.trip_draw(p_transaction_id);
  elsif v_type = 'savings_transfer' then
    select sum(amount) into v_old from public.goal_contributions
     where transaction_id = p_transaction_id and user_id = auth.uid();
    if v_old > 0 then
      -- In proportion, rounded down; what rounding leaves goes to the biggest part.
      update public.goal_contributions set amount = amount * p_amount / v_old, date = p_date
       where transaction_id = p_transaction_id and user_id = auth.uid();
      update public.goal_contributions
         set amount = amount + p_amount - (select sum(amount) from public.goal_contributions
                                            where transaction_id = p_transaction_id and user_id = auth.uid())
       where id = (select id from public.goal_contributions
                    where transaction_id = p_transaction_id and user_id = auth.uid()
                    order by amount desc, id limit 1);
    end if;
  elsif v_goal is not null then
    -- Paid from a goal: the goal gives up the new amount.
    update public.goal_contributions set amount = -p_amount, date = p_date
     where transaction_id = p_transaction_id and user_id = auth.uid();
  elsif v_type = 'income' then
    update public.income_sources
       set amount = p_amount, received_date = p_date
     where transaction_id = p_transaction_id and user_id = auth.uid();
  end if;
end;
$$;
grant execute on function public.update_financial_transaction(uuid, bigint, date, uuid, text) to authenticated;

-- ---------------------------------------------------------------- Fix old entries
-- Same as 20261206000000_account_balance, except an expense someone else paid never moved the bank,
-- so it can't be fixed here.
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
              or (t.type = 'expense' and t.paid_by is null and coalesce(t.payment_method, '') <> 'credit_card')))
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
