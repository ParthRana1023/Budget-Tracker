-- v6 Phase 6 (plans/v6-handoff-plan.md D7, D8, D10, D13, D16, D17): trips. Re-runnable.
--
-- A trip groups expenses (transactions.trip_id). One active trip at a time (ended_at is null).
-- fund 'goal': trip spending draws the goal down, your share only, until it's empty; the rest counts
--   against safe to spend (D8). goal_cover on the expense is what the goal paid; from_goal is the
--   trip's goal while it paid anything. Drawn from the goal's sub-goals in order when it has any.
-- fund 'safe': trip spending counts against safe to spend, with trip_limit.
-- shares { name: amount }: what others owe you for an expense. Only your share (amount − Σ shares)
--   counts toward safe to spend, categories and reports; the bank (or cash) pays it all (D7).
-- repayment: a friend paying you back for a trip (payee = who). It raises the balance (or cash in
--   hand when payment_method is 'cash'; null = bank transfer) and isn't income.
-- money_move gains dest: null (as before: into this cycle's safe to spend), 'savings' or 'goal' (a
--   trip's leftover back in savings or moved to another goal: a ledger row that moves no cycle
--   money). source 'trip_leftover'.
-- Not converted on a base-currency switch (like transactions): trip_limit stays as typed.

create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  start_date date not null,
  end_date date not null,
  pre_from date not null,
  fund text not null check (fund in ('goal', 'safe')),
  goal_id uuid references public.savings_goals(id) on delete set null,
  trip_limit bigint check (trip_limit is null or trip_limit > 0),
  people text[] not null default '{}',
  destination text,
  currency text,
  kind text check (kind is null or kind in ('leisure', 'work', 'family', 'adventure')),
  notes text,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trips_dates_check check (end_date >= start_date and pre_from <= start_date),
  constraint trips_limit_check check (fund = 'goal' or trip_limit is not null)
);
create unique index if not exists idx_trips_one_active on public.trips(user_id) where ended_at is null;
alter table public.trips enable row level security;
drop policy if exists "Users can manage their own trips" on public.trips;
create policy "Users can manage their own trips" on public.trips
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

alter table public.transactions
  add column if not exists trip_id uuid references public.trips(id) on delete set null,
  add column if not exists shares jsonb,
  add column if not exists split_mode text,
  add column if not exists split_ratios jsonb,
  add column if not exists goal_cover bigint,
  add column if not exists dest text;
create index if not exists idx_transactions_trip on public.transactions(trip_id) where trip_id is not null;

alter table public.transactions drop constraint if exists transactions_type_check;
alter table public.transactions add constraint transactions_type_check
  check (type in ('expense', 'income', 'savings_transfer', 'reserve_transfer', 'card_payment', 'carry_over',
                  'money_move', 'cash_withdrawal', 'cash_correction', 'repayment'));
alter table public.transactions drop constraint if exists transactions_trip_check;
alter table public.transactions add constraint transactions_trip_check check (
  (shares is null or (type = 'expense' and jsonb_typeof(shares) = 'object' and split is null))
  and (split_mode is null or split_mode in ('equal', 'custom', 'ratio'))
  and (goal_cover is null or (from_goal is not null and goal_cover > 0 and goal_cover <= amount))
  and (dest is null or (type = 'money_move' and dest in ('savings', 'goal')))
  and (type <> 'repayment' or (trip_id is not null and payee is not null and category_id is null
                               and coalesce(payment_method, 'upi') in ('upi', 'cash')))
);

-- ---------------------------------------------------------------- the goal draw (D8)
-- Puts back what entry p_tx took from its trip's goal, then takes your share again, as much as the
-- goal holds. After the trip ended (its goal emptied), at most what it took before. Entries before
-- last cycle stay as they are (D10). A goal expense made outside trips (use_goal) is left alone.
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
    v_need := t.amount - coalesce((select sum(value::bigint) from jsonb_each_text(t.shares)), 0);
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

-- ---------------------------------------------------------------- add / edit a trip
-- p: { name, start_date, end_date, pre_from, fund, goal_id?, trip_limit?, people?, destination?,
-- currency?, kind?, notes? }. A new trip ends the active one first, without placing its leftover,
-- which stays in its goal (D16). Changing what a trip is paid from redraws its entries. Returns the id.
create or replace function public.save_trip(p_id uuid, p jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_old trips;
  v_id uuid;
  v_fund text := p->>'fund';
  v_goal uuid := case when p->>'fund' = 'goal' then nullif(p->>'goal_id', '')::uuid end;
  v_people text[] := coalesce((select array_agg(distinct btrim(x)) from jsonb_array_elements_text(coalesce(p->'people', '[]')) x
                                where btrim(x) <> ''), '{}');
  r record;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if coalesce(btrim(p->>'name'), '') = '' then raise exception 'Give the trip a name.'; end if;
  if (p->>'end_date')::date < (p->>'start_date')::date then raise exception 'The end date has to be on or after the start date.'; end if;
  if (p->>'pre_from')::date > (p->>'start_date')::date then raise exception 'Count bookings from a day on or before the start.'; end if;
  if v_fund = 'goal' and not exists (select 1 from savings_goals where id = v_goal and user_id = v_user) then
    raise exception 'Pick a goal to pay for it from.';
  end if;
  if v_fund = 'safe' and coalesce((p->>'trip_limit')::bigint, 0) <= 0 then raise exception 'Set a trip limit.'; end if;

  if p_id is null then
    update trips set ended_at = now(), updated_at = now() where user_id = v_user and ended_at is null;
    insert into trips (user_id, name, start_date, end_date, pre_from, fund, goal_id, trip_limit, people,
                       destination, currency, kind, notes)
    values (v_user, btrim(p->>'name'), (p->>'start_date')::date, (p->>'end_date')::date, (p->>'pre_from')::date,
            v_fund, v_goal, case when v_fund = 'safe' then (p->>'trip_limit')::bigint end, v_people,
            nullif(btrim(p->>'destination'), ''), nullif(p->>'currency', ''), nullif(p->>'kind', ''),
            nullif(btrim(p->>'notes'), ''))
    returning id into v_id;
    return v_id;
  end if;

  select * into v_old from trips where id = p_id and user_id = v_user for update;
  if not found then raise exception 'Trip not found'; end if;
  update trips set name = btrim(p->>'name'), start_date = (p->>'start_date')::date, end_date = (p->>'end_date')::date,
         pre_from = (p->>'pre_from')::date, fund = v_fund, goal_id = v_goal,
         trip_limit = case when v_fund = 'safe' then (p->>'trip_limit')::bigint end, people = v_people,
         destination = nullif(btrim(p->>'destination'), ''), currency = nullif(p->>'currency', ''),
         kind = nullif(p->>'kind', ''), notes = nullif(btrim(p->>'notes'), ''), updated_at = now()
   where id = p_id;
  if v_old.ended_at is null and (v_old.fund <> v_fund or v_old.goal_id is distinct from v_goal) then
    for r in select id from transactions where trip_id = p_id and type = 'expense' order by date, created_at, id loop
      perform trip_draw(r.id);
    end loop;
  end if;
  return p_id;
end;
$$;
grant execute on function public.save_trip(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------- add / edit a trip expense
-- p: { amount, date, category_id?, note, payee?, payment_method?, card_id?, original_amount?,
-- original_currency?, fx_rate?, fx_date?, shares?, split_mode?, split_ratios? }. p_id null adds.
-- Dated from the trip's booking start to its last day. Returns the id.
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
  v_shares jsonb := case when jsonb_typeof(p->'shares') = 'object' and p->'shares' <> '{}' then p->'shares' end;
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

  if p_id is null then
    insert into transactions (user_id, type, amount, date, category_id, note, payee, payment_method, card_id,
                              original_amount, original_currency, fx_rate, fx_date, trip_id, shares, split_mode, split_ratios)
    values (v_user, 'expense', v_amount, v_date, nullif(p->>'category_id', '')::uuid, btrim(p->>'note'),
            nullif(btrim(p->>'payee'), ''), nullif(p->>'payment_method', ''), nullif(p->>'card_id', '')::uuid,
            (p->>'original_amount')::bigint, nullif(p->>'original_currency', ''), (p->>'fx_rate')::numeric,
            nullif(p->>'fx_date', '')::date, p_trip, v_shares,
            case when v_shares is not null then nullif(p->>'split_mode', '') end,
            case when v_shares is not null and p->>'split_mode' = 'ratio' then p->'split_ratios' end)
    returning id into v_id;
  else
    -- Goal parts first: the new amount may be below what the goal paid.
    delete from goal_contributions where transaction_id = p_id and user_id = v_user and amount < 0;
    update transactions
       set amount = v_amount, date = v_date, category_id = nullif(p->>'category_id', '')::uuid, note = btrim(p->>'note'),
           payee = nullif(btrim(p->>'payee'), ''), payment_method = nullif(p->>'payment_method', ''),
           card_id = nullif(p->>'card_id', '')::uuid, original_amount = (p->>'original_amount')::bigint,
           original_currency = nullif(p->>'original_currency', ''), fx_rate = (p->>'fx_rate')::numeric,
           fx_date = nullif(p->>'fx_date', '')::date, trip_id = p_trip, shares = v_shares,
           split_mode = case when v_shares is not null then nullif(p->>'split_mode', '') end,
           split_ratios = case when v_shares is not null and p->>'split_mode' = 'ratio' then p->'split_ratios' end,
           from_goal = null, goal_cover = null, split = null, counts_from = null, updated_at = now()
     where id = p_id and user_id = v_user and type = 'expense' and trip_id is not distinct from p_trip
    returning id into v_id;
    if v_id is null then raise exception 'Expense not found'; end if;
  end if;
  perform trip_draw(v_id);
  return v_id;
end;
$$;
grant execute on function public.save_trip_expense(uuid, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------- bookings: tag / untag
-- Adds an expense to a trip (p_trip) or takes it off (null). An expense before last cycle can only
-- change its trip (D10) and keeps how it was paid. An expense paid from a goal or the reserve stays out.
create or replace function public.tag_trip(p_tx uuid, p_trip uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  t transactions;
  tr trips;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  select * into t from transactions where id = p_tx and user_id = v_user and type = 'expense';
  if not found then raise exception 'Expense not found'; end if;
  if p_trip is not null then
    select * into tr from trips where id = p_trip and user_id = v_user;
    if not found then raise exception 'Trip not found'; end if;
    if t.date < tr.pre_from or t.date > tr.end_date then raise exception 'That expense is outside the trip''s dates'; end if;
    if coalesce(t.from_reserve, false) or (t.from_goal is not null and t.goal_cover is null) then
      raise exception 'Paid from a goal or the reserve, so it can''t join a trip';
    end if;
  end if;
  update transactions set trip_id = p_trip where id = p_tx;
  perform trip_draw(p_tx);
end;
$$;
grant execute on function public.tag_trip(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- End trip
-- p_leftover: { savings, safe, goals: [{ goal_id, amount }] }, adding up to what the trip's goal still
-- holds (0 for a safe-to-spend trip). The goal and its sub-goals go to 0 (D17); safe → a money_move
-- into this cycle's safe to spend; savings and goal parts → money_move ledger rows (dest), goal parts
-- with a contribution to that goal (its first sub-goal when it has some). Rows carry external_id
-- 'trip:<id>' for undo_end_trip. p_today: the user's local date.
create or replace function public.end_trip(p_trip uuid, p_leftover jsonb, p_today date)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  tr trips;
  v_key text := 'trip:' || p_trip;
  v_savings bigint := coalesce((p_leftover->>'savings')::bigint, 0);
  v_safe bigint := coalesce((p_leftover->>'safe')::bigint, 0);
  v_leaves jsonb := '[]';
  v_held bigint := 0;
  v_anchor uuid;
  v_tx uuid;
  v_to uuid;
  g record;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  select * into tr from trips where id = p_trip and user_id = v_user for update;
  if not found then raise exception 'Trip not found'; end if;
  if tr.ended_at is not null then raise exception 'This trip has already ended'; end if;
  if tr.fund = 'goal' and tr.goal_id is not null then
    select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'held', l.held)), '[]'), coalesce(sum(greatest(l.held, 0)), 0)
      into v_leaves, v_held
      from (select x.id, coalesce(x.saved_before, 0)
                         + coalesce((select sum(c.amount) from goal_contributions c where c.goal_id = x.id), 0) as held
              from savings_goals x
             where x.user_id = v_user
               and ((x.id = tr.goal_id and not exists (select 1 from savings_goals k where k.parent_id = x.id))
                    or x.parent_id = tr.goal_id)) l;
  end if;
  if v_savings < 0 or v_safe < 0
     or exists (select 1 from jsonb_to_recordset(coalesce(p_leftover->'goals', '[]')) as x(goal_id uuid, amount bigint) where x.amount <= 0)
     or v_savings + v_safe + coalesce((select sum(x.amount) from jsonb_to_recordset(coalesce(p_leftover->'goals', '[]')) as x(goal_id uuid, amount bigint)), 0)
        <> v_held then
    raise exception 'The parts must add up to what''s left';
  end if;

  update trips set ended_at = now(), updated_at = now() where id = p_trip;
  if v_savings > 0 then
    insert into transactions (user_id, type, amount, date, note, source, dest, trip_id, external_id)
    values (v_user, 'money_move', v_savings, p_today, tr.name || ' leftover · to savings', 'trip_leftover', 'savings', p_trip, v_key)
    returning id into v_tx;
    v_anchor := coalesce(v_anchor, v_tx);
  end if;
  if v_safe > 0 then
    insert into transactions (user_id, type, amount, date, note, source, trip_id, external_id)
    values (v_user, 'money_move', v_safe, p_today, tr.name || ' leftover · to safe to spend', 'trip_leftover', p_trip, v_key)
    returning id into v_tx;
    v_anchor := coalesce(v_anchor, v_tx);
  end if;
  for g in select * from jsonb_to_recordset(coalesce(p_leftover->'goals', '[]')) as x(goal_id uuid, amount bigint) loop
    if not exists (select 1 from savings_goals where id = g.goal_id and user_id = v_user)
       or g.goal_id = tr.goal_id
       or exists (select 1 from jsonb_to_recordset(v_leaves) as l(id uuid, held bigint) where l.id = g.goal_id) then
      raise exception 'Pick another goal';
    end if;
    v_to := coalesce((select id from savings_goals where parent_id = g.goal_id order by created_at, id limit 1), g.goal_id);
    insert into transactions (user_id, type, amount, date, note, source, dest, trip_id, external_id)
    values (v_user, 'money_move', g.amount, p_today, tr.name || ' leftover · to ' || (select name from savings_goals where id = g.goal_id),
            'trip_leftover', 'goal', p_trip, v_key)
    returning id into v_tx;
    v_anchor := coalesce(v_anchor, v_tx);
    insert into goal_contributions (user_id, goal_id, transaction_id, amount, date) values (v_user, v_to, v_tx, g.amount, p_today);
  end loop;
  -- Empty the trip's goal; tied to the first row, so undo takes it back with them.
  insert into goal_contributions (user_id, goal_id, transaction_id, amount, date)
  select v_user, l.id, v_anchor, -l.held, p_today
    from jsonb_to_recordset(v_leaves) as l(id uuid, held bigint) where l.held > 0;
end;
$$;
grant execute on function public.end_trip(uuid, jsonb, date) to authenticated;

-- Undo (5s): the leftover's rows go (their goal rows with them) and the trip is active again.
create or replace function public.undo_end_trip(p_trip uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if exists (select 1 from trips where user_id = auth.uid() and ended_at is null and id <> p_trip) then
    raise exception 'Another trip is active now';
  end if;
  delete from transactions where user_id = auth.uid() and external_id = 'trip:' || p_trip;
  update trips set ended_at = null, updated_at = now() where id = p_trip and user_id = auth.uid();
  if not found then raise exception 'Trip not found'; end if;
end;
$$;
grant execute on function public.undo_end_trip(uuid) to authenticated;

-- ---------------------------------------------------------------- the lock
-- Same as 20261204000000_backdating, plus: an old entry may change its trip and nothing else (D10).
create or replace function public.guard_locked_entries()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_lock date;
begin
  -- Jobs (service role) run without a signed-in user; delete_my_account sets savefirst.bypass.
  if auth.uid() is null or current_setting('savefirst.bypass', true) = 'on' then return coalesce(new, old); end if;
  if tg_op <> 'INSERT' and old.source = 'rollover' then
    raise exception 'Payday''s leftover entries can''t be changed';
  end if;
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'trip_id' - 'updated_at') = (to_jsonb(old) - 'trip_id' - 'updated_at') then
    return new;
  end if;
  v_lock := locked_through(coalesce(new.user_id, old.user_id));
  -- By the day an entry counts from: early pay dated just before last cycle belongs to it.
  if v_lock is not null
     and ((tg_op <> 'DELETE' and coalesce(new.counts_from, new.date) <= v_lock)
          or (tg_op <> 'INSERT' and coalesce(old.counts_from, old.date) <= v_lock)) then
    raise exception 'Entries before last cycle can''t be changed';
  end if;
  return coalesce(new, old);
end;
$$;

-- ---------------------------------------------------------------- editing an entry
-- Same as 20261207000000_goal_use, plus: a trip expense keeps its shares within the amount and
-- redraws its goal (trip_draw) instead of the use-a-goal row.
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
  select shares into v_shares from public.transactions where id = p_transaction_id and user_id = auth.uid();
  if coalesce((select sum(value::bigint) from jsonb_each_text(v_shares)), 0) > p_amount then
    raise exception 'The shares add up to more than the amount';
  end if;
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

-- ---------------------------------------------------------------- export
-- Same as 20261208000000_investments, plus trips.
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
    'trips', coalesce((select jsonb_agg(to_jsonb(t) - 'user_id' order by t.start_date)
                         from trips t where t.user_id = v_user), '[]'),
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
