-- SaveFirst v5 Phase 3 (2026-12-02): use a reached goal's money (handoff §4 "Use this money").
-- Re-runnable.
--
-- An expense paid from a goal: transactions.from_goal, plus a negative goal_contributions row tied
-- to it (transaction_id, on delete cascade), so the goal holds less and deleting the expense puts
-- the money back. The expense stays out of safe to spend but shows in the ledger. A goal can be
-- used in parts, as long as each use is no more than it holds.

alter table public.transactions
  add column if not exists from_goal uuid references public.savings_goals(id) on delete set null;
alter table public.transactions drop constraint if exists transactions_from_goal_check;
alter table public.transactions add constraint transactions_from_goal_check
  check (from_goal is null or (type = 'expense' and not coalesce(from_reserve, false)));

-- p_expense: { amount, date, category_id, split?, note?, payee?, payment_method?, card_id?,
-- original_amount?, original_currency?, fx_rate?, fx_date? } (minor units). Returns the entry id.
create or replace function public.use_goal(p_goal_id uuid, p_expense jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_held bigint;
  v_amount bigint := (p_expense->>'amount')::bigint;
  v_date date := (p_expense->>'date')::date;
  v_id uuid;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if not exists (select 1 from savings_goals where id = p_goal_id and user_id = v_user) then
    raise exception 'Goal not found';
  end if;
  if exists (select 1 from savings_goals where parent_id = p_goal_id) then
    raise exception 'Use the money from a sub-goal instead';
  end if;
  if v_amount is null or v_amount <= 0 then raise exception 'Amount must be positive'; end if;
  if v_date is null then raise exception 'Date is required'; end if;
  perform 1 from savings_goals where id = p_goal_id for update;
  select coalesce(g.saved_before, 0) + coalesce((select sum(c.amount) from goal_contributions c where c.goal_id = g.id), 0)
    into v_held from savings_goals g where g.id = p_goal_id;
  if v_amount > v_held then raise exception 'That’s more than this goal holds'; end if;

  insert into transactions (user_id, type, amount, date, category_id, split, note, payee, payment_method, card_id,
                            original_amount, original_currency, fx_rate, fx_date, from_goal)
  values (v_user, 'expense', v_amount, v_date, nullif(p_expense->>'category_id', '')::uuid,
          case when jsonb_typeof(p_expense->'split') = 'array' then p_expense->'split' end,
          nullif(btrim(p_expense->>'note'), ''), nullif(btrim(p_expense->>'payee'), ''),
          nullif(p_expense->>'payment_method', ''), nullif(p_expense->>'card_id', '')::uuid,
          (p_expense->>'original_amount')::bigint, nullif(p_expense->>'original_currency', ''),
          (p_expense->>'fx_rate')::numeric, nullif(p_expense->>'fx_date', '')::date, p_goal_id)
  returning id into v_id;
  insert into goal_contributions (user_id, goal_id, transaction_id, amount, date)
  values (v_user, p_goal_id, v_id, -v_amount, v_date);
  return v_id;
end;
$$;
grant execute on function public.use_goal(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------- editing an entry
-- Same as 20261128000000_sub_goals, plus: an expense paid from a goal keeps its goal row in step.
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

  update public.transactions
     set amount = p_amount,
         date = p_date,
         category_id = p_category_id,
         note = p_note,
         -- keep 'counts toward next cycle' only while the new date is still 1-5 days before it
         counts_from = case when counts_from > p_date and counts_from <= p_date + 5 then counts_from end
   where id = p_transaction_id and user_id = auth.uid()
   returning type, from_goal into v_type, v_goal;
  if not found then raise exception 'Transaction not found'; end if;

  if v_type = 'savings_transfer' then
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
