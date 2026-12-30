-- SaveFirst: full database setup in one script (generated from migrations/).
-- Drops everything the app created in public, then builds it again from scratch, so it
-- can be run any number of times. Runs in one transaction: any error rolls everything back.
-- Leaves out 20261117000000_budget_plans.sql; the app no longer uses budget plans.
-- Keep in step with server/supabase/migrations: append each new migration before the final
-- commit, without its own begin/commit (that would end the one transaction early).

begin;

-- Start from scratch: drop every app table, view and function in public, and the signup
-- trigger. Objects owned by extensions are left alone. THIS DELETES ALL APP DATA.
drop trigger if exists on_auth_user_created on auth.users;
drop trigger if exists on_auth_password_changed on auth.users;
do $$
declare
  r record;
begin
  for r in
    select c.relname, c.relkind from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
       and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
  loop
    if r.relkind in ('v', 'm') then
      execute format('drop %s view if exists public.%I cascade', case r.relkind when 'm' then 'materialized' else '' end, r.relname);
    else
      execute format('drop table if exists public.%I cascade', r.relname);
    end if;
  end loop;
  for r in
    select p.oid::regprocedure as sig from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('drop function if exists %s cascade', r.sig);
  end loop;
end $$;

-- ============================================================
-- 20261103000000_budget_tracker_schema.sql
-- ============================================================

-- Baseline schema. server/supabase/migrations is the only source of database changes.
create extension if not exists "uuid-ossp";

create table public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  currency text not null default 'INR',
  month_start_day smallint not null default 1 check (month_start_day between 1 and 28),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.user_settings enable row level security;
create policy "Users can view their own settings" on public.user_settings for select using (auth.uid() = user_id);
create policy "Users can insert their own settings" on public.user_settings for insert with check (auth.uid() = user_id);
create policy "Users can update their own settings" on public.user_settings for update using (auth.uid() = user_id);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  type text not null check (type in ('fixed', 'flexible')),
  monthly_limit bigint not null default 0,
  icon text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.categories enable row level security;
create policy "Users can manage their own categories" on public.categories for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table public.income_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  type text not null check (type in ('salary', 'variable', 'other')),
  status text not null default 'expected' check (status in ('expected', 'received')),
  amount bigint not null,
  expected_date date,
  received_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.income_sources enable row level security;
create policy "Users can manage their own income sources" on public.income_sources for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category_id uuid references public.categories(id) on delete set null,
  amount bigint not null,
  type text not null check (type in ('expense', 'income', 'savings_transfer')),
  date date not null default current_date,
  note text,
  source text not null default 'manual',
  external_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_transactions_user_date on public.transactions(user_id, date);
create index idx_transactions_category on public.transactions(category_id);
create unique index idx_transactions_recurring_month on public.transactions (user_id, external_id) where external_id like 'recurring:%';
alter table public.transactions enable row level security;
create policy "Users can manage their own transactions" on public.transactions for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  target_amount bigint not null,
  target_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.savings_goals enable row level security;
create policy "Users can manage their own savings goals" on public.savings_goals for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table public.goal_contributions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  goal_id uuid not null references public.savings_goals(id) on delete cascade,
  transaction_id uuid references public.transactions(id) on delete set null,
  amount bigint not null,
  date date not null default current_date,
  created_at timestamptz not null default now()
);
alter table public.goal_contributions enable row level security;
create policy "Users can manage their own goal contributions" on public.goal_contributions for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table public.recurring_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  amount bigint not null check (amount > 0),
  type text not null check (type in ('expense', 'income')),
  category_id uuid references public.categories(id) on delete set null,
  day_of_month smallint not null check (day_of_month between 1 and 28),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.recurring_items enable row level security;
create policy "Users can manage their own recurring items" on public.recurring_items for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Canonical starter categories.
--
-- ensure_starter_categories(user) is the single source of truth for the 13
-- starter categories. It is idempotent and safe to run any number of times:
--   1. Renames the two legacy labels ("EMI & Loans", "Transport & Fuel") to the
--      canonical ones, but ONLY when the canonical label is not already in use
--      for that user (otherwise the user would end up with duplicates).
--   2. Inserts any starter category the user does not already have, matched on
--      name (case-insensitive) so a category the user re-typed is never
--      duplicated. Starter limits are 0 = "no limit set yet".
--
-- It is SECURITY INVOKER on purpose: when an authenticated user calls it, row
-- level security restricts it to their own rows. The signup trigger and the
-- backfill below run as the table owner, which is why they can seed any user.
create or replace function public.ensure_starter_categories(p_user_id uuid default auth.uid())
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_inserted integer;
begin
  if p_user_id is null then
    raise exception 'Not authenticated';
  end if;

  update public.categories c
     set name = 'EMI / Loans'
   where c.user_id = p_user_id and c.name = 'EMI & Loans' and c.type = 'fixed'
     and not exists (
       select 1 from public.categories x
        where x.user_id = p_user_id and lower(x.name) = 'emi / loans'
     );

  update public.categories c
     set name = 'Transport / Fuel'
   where c.user_id = p_user_id and c.name = 'Transport & Fuel' and c.type = 'flexible'
     and not exists (
       select 1 from public.categories x
        where x.user_id = p_user_id and lower(x.name) = 'transport / fuel'
     );

  insert into public.categories (user_id, name, type, monthly_limit)
  select p_user_id, s.name, s.type, 0
    from (values
      ('Rent / Housing', 'fixed'), ('Utilities & Bills', 'fixed'), ('EMI / Loans', 'fixed'),
      ('Insurance', 'fixed'), ('Subscriptions', 'fixed'),
      ('Groceries', 'flexible'), ('Food & Dining Out', 'flexible'), ('Transport / Fuel', 'flexible'),
      ('Shopping', 'flexible'), ('Entertainment', 'flexible'), ('Health', 'flexible'),
      ('Travel', 'flexible'), ('Miscellaneous', 'flexible')
    ) as s(name, type)
   where not exists (
     select 1 from public.categories c
      where c.user_id = p_user_id and lower(c.name) = lower(s.name)
   );

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

-- New users get the same starter set through the same function.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.user_settings (user_id, currency, month_start_day)
  values (new.id, 'INR', 1)
  on conflict (user_id) do nothing;

  perform public.ensure_starter_categories(new.id);

  insert into public.savings_goals (user_id, name, target_amount)
  values (new.id, 'Emergency Fund', 10000000);

  return new;
end;
$$;


create trigger on_auth_user_created after insert on auth.users for each row execute procedure public.handle_new_user();

-- Backfill every existing user (idempotent: a second run changes nothing).
select public.ensure_starter_categories(id) from auth.users;

create or replace function public.post_recurring_item(p_item_id uuid, p_date date default current_date)
returns void language plpgsql security invoker as $$
declare item public.recurring_items;
begin
  select * into item from public.recurring_items where id = p_item_id and user_id = auth.uid() and active;
  if not found then raise exception 'Recurring item not found'; end if;
  insert into public.transactions (user_id, category_id, amount, type, date, note, source, external_id)
  values (auth.uid(), item.category_id, item.amount, item.type, p_date, 'Recurring: ' || item.name, 'recurring', 'recurring:' || item.id || ':' || to_char(p_date, 'YYYY-MM'));
  if item.type = 'income' then
    insert into public.income_sources (user_id, name, type, status, amount, received_date)
    values (auth.uid(), item.name, 'salary', 'received', item.amount, p_date);
  end if;
end;
$$;

create or replace function public.record_received_income(p_name text, p_amount bigint, p_date date default current_date, p_type text default 'salary')
returns void language plpgsql security invoker as $$
begin
  insert into public.income_sources (user_id, name, type, status, amount, received_date)
  values (auth.uid(), p_name, p_type, 'received', p_amount, p_date);
  insert into public.transactions (user_id, amount, type, date, note, source)
  values (auth.uid(), p_amount, 'income', p_date, 'Income: ' || p_name, 'manual');
end;
$$;

create or replace function public.record_goal_contribution(p_goal_id uuid, p_amount bigint, p_date date, p_note text)
returns void language plpgsql security invoker as $$
declare v_tx uuid;
begin
  insert into public.transactions(user_id, amount, type, date, note, source)
  values(auth.uid(), p_amount, 'savings_transfer', p_date, p_note, 'manual') returning id into v_tx;
  insert into public.goal_contributions(user_id, goal_id, transaction_id, amount, date)
  values(auth.uid(), p_goal_id, v_tx, p_amount, p_date);
end;
$$;

-- allocate_windfall hardening:
--   * validates amounts up front;
--   * only an income source that is still 'expected' can be allocated, so a
--     double submit / retry / second tab cannot double-count the windfall;
--   * stays atomic: any later failure (e.g. an unknown goal id) rolls back the
--     income status update, the savings transfer and the income transaction together.
create or replace function public.allocate_windfall(p_income_id uuid, p_goal_id uuid, p_savings bigint, p_total bigint, p_date date, p_note text)
returns void language plpgsql security invoker set search_path = public as $$
declare v_tx uuid;
begin
  if p_total is null or p_total <= 0 then
    raise exception 'Windfall total must be positive';
  end if;
  if p_savings is null or p_savings < 0 or p_savings > p_total then
    raise exception 'Savings allocation must be between 0 and the windfall total';
  end if;
  if p_savings > 0 and p_goal_id is null then
    raise exception 'A savings goal is required when allocating savings';
  end if;

  update public.income_sources set status = 'received', received_date = p_date
   where id = p_income_id and user_id = auth.uid() and status = 'expected';
  if not found then raise exception 'Income source not found or already received'; end if;

  if p_savings > 0 then
    insert into public.transactions(user_id, amount, type, date, note, source)
    values(auth.uid(), p_savings, 'savings_transfer', p_date, 'Windfall savings allocation', 'manual') returning id into v_tx;
    insert into public.goal_contributions(user_id, goal_id, transaction_id, amount, date)
    values(auth.uid(), p_goal_id, v_tx, p_savings, p_date);
  end if;

  insert into public.transactions(user_id, amount, type, date, note, source)
  values(auth.uid(), p_total, 'income', p_date, p_note, 'manual');
end $$;

-- Recurring income/expenses v2: optional auto-record day, record-with-recurring,
-- automatic end-of-day recording, and undo.
--
-- Safe to run on a fresh database (after the baseline) and as an upgrade on top of
-- the previous recurring_items schema. Idempotent.

-- 1. Schema ---------------------------------------------------------------
-- day_of_month is now OPTIONAL: NULL = "suggest only, never auto-record".
alter table public.recurring_items alter column day_of_month drop not null;
alter table public.recurring_items drop constraint if exists recurring_items_day_of_month_check;
alter table public.recurring_items add constraint recurring_items_day_of_month_check
  check (day_of_month is null or day_of_month between 1 and 28);

-- First month the schedule is live. Auto-recording never goes back before it.
alter table public.recurring_items add column if not exists starts_on date not null default current_date;
-- Months the user undid ('YYYY-MM'). Remembered so an undone occurrence is not re-recorded.
alter table public.recurring_items add column if not exists undone_months text[] not null default '{}';
-- Income schedules keep the income type (salary / variable / other) the user chose.
alter table public.recurring_items add column if not exists income_type text not null default 'salary';
alter table public.recurring_items drop constraint if exists recurring_items_income_type_check;
alter table public.recurring_items add constraint recurring_items_income_type_check
  check (income_type in ('salary', 'variable', 'other'));

-- Links an income row to the recurring occurrence that created it, so undo removes both rows.
alter table public.income_sources add column if not exists external_id text;
create unique index if not exists idx_income_sources_external
  on public.income_sources (user_id, external_id) where external_id is not null;

-- 2. Post one occurrence (used by the automatic recorder) -------------------
-- Return type changes from void to the new transaction id, hence drop + create.
drop function if exists public.post_recurring_item(uuid, date);
create function public.post_recurring_item(p_item_id uuid, p_date date default current_date)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  item public.recurring_items;
  v_key text;
  v_tx uuid;
begin
  select * into item from public.recurring_items
   where id = p_item_id and user_id = auth.uid() and active;
  if not found then raise exception 'Recurring item not found'; end if;

  v_key := 'recurring:' || item.id || ':' || to_char(p_date, 'YYYY-MM');

  insert into public.transactions (user_id, category_id, amount, type, date, note, source, external_id)
  values (auth.uid(), case when item.type = 'expense' then item.category_id end, item.amount, item.type,
          p_date, 'Recurring: ' || item.name, 'recurring', v_key)
  returning id into v_tx;

  if item.type = 'income' then
    insert into public.income_sources (user_id, name, type, status, amount, received_date, external_id)
    values (auth.uid(), item.name, item.income_type, 'received', item.amount, p_date, v_key);
  end if;

  return v_tx;
end;
$$;

-- 3. Record an entry the user is typing in NOW, tied to a recurring item ----
-- Used by the expense / income pop-ups when the "recurring" box is ticked or a
-- recurring suggestion was picked. One atomic call: it creates (or updates) the
-- schedule AND records this month's transaction, so the automatic recorder does
-- not add a duplicate. The schedule itself is NOT counted anywhere.
create or replace function public.record_entry_with_recurring(
  p_type text,
  p_amount bigint,
  p_date date,
  p_category_id uuid,
  p_note text,
  p_item_id uuid default null,
  p_make_recurring boolean default false,
  p_day smallint default null,
  p_update_item boolean default false,
  p_income_type text default 'salary'
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  item public.recurring_items;
  v_item uuid;
  v_name text := nullif(btrim(p_note), '');
  v_cat_name text;
  v_key text;
  v_tx uuid;
begin
  if p_type is null or p_type not in ('expense', 'income') then
    raise exception 'Type must be expense or income';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero';
  end if;
  if p_date is null then
    raise exception 'A date is required';
  end if;
  if p_day is not null and (p_day < 1 or p_day > 28) then
    raise exception 'Day of month must be between 1 and 28';
  end if;
  if p_income_type is null or p_income_type not in ('salary', 'variable', 'other') then
    raise exception 'Invalid income type';
  end if;
  if p_item_id is null and not coalesce(p_make_recurring, false) then
    raise exception 'Nothing recurring to record';
  end if;

  if p_type = 'expense' then
    select c.name into v_cat_name from public.categories c where c.id = p_category_id;
    if v_cat_name is null then raise exception 'Category not found'; end if;
    v_name := coalesce(v_name, v_cat_name);
  elsif v_name is null then
    raise exception 'An income name is required';
  end if;

  if p_item_id is null then
    insert into public.recurring_items (user_id, name, amount, type, category_id, day_of_month, income_type, starts_on)
    values (auth.uid(), v_name, p_amount, p_type, case when p_type = 'expense' then p_category_id end,
            p_day, p_income_type, p_date)
    returning id into v_item;
  else
    select * into item from public.recurring_items where id = p_item_id and user_id = auth.uid();
    if not found then raise exception 'Recurring item not found'; end if;
    if item.type <> p_type then raise exception 'Recurring item is a different type'; end if;
    v_item := item.id;

    if coalesce(p_update_item, false) then
      update public.recurring_items
         set name = v_name,
             amount = p_amount,
             category_id = case when p_type = 'expense' then p_category_id end,
             day_of_month = p_day,
             income_type = case when p_type = 'income' then p_income_type else income_type end
       where id = v_item;
    end if;
  end if;

  v_key := 'recurring:' || v_item || ':' || to_char(p_date, 'YYYY-MM');

  -- A second manual record for the same month hits the unique index (23505) and
  -- rolls the whole call back, including any schedule update above.
  insert into public.transactions (user_id, category_id, amount, type, date, note, source, external_id)
  values (auth.uid(), case when p_type = 'expense' then p_category_id end, p_amount, p_type, p_date,
          case when p_type = 'income' then 'Income: ' || v_name else nullif(btrim(p_note), '') end,
          'manual', v_key)
  returning id into v_tx;

  if p_type = 'income' then
    insert into public.income_sources (user_id, name, type, status, amount, received_date, external_id)
    values (auth.uid(), v_name, p_income_type, 'received', p_amount, p_date, v_key);
  end if;

  return v_tx;
end;
$$;

-- 4. Automatic recorder ------------------------------------------------------
-- Records every occurrence whose day has ENDED (occurrence date < today) and that
-- is not already recorded or undone. Each is dated on its scheduled day, not on
-- the day this runs. Returns what it recorded so the app can show an alert.
--   * only schedules with a day set are auto-recorded;
--   * catches up at most the last 3 months (this one and the 2 before) so a very
--     old start date can never flood the books;
--   * safe to call repeatedly or from two tabs at once.
create or replace function public.process_due_recurring(p_today date default current_date)
returns table (
  transaction_id uuid,
  item_id uuid,
  item_name text,
  item_type text,
  amount_paise bigint,
  occurred_on date
)
language plpgsql
security invoker
set search_path = public
as $$
declare
  item public.recurring_items;
  m date;
  occ date;
  v_month text;
  v_key text;
  v_tx uuid;
begin
  if p_today is null then
    raise exception 'Invalid date';
  end if;

  for item in
    select * from public.recurring_items r
     where r.user_id = auth.uid() and r.active and r.day_of_month is not null
     order by r.created_at, r.id
  loop
    m := greatest(date_trunc('month', item.starts_on)::date, (date_trunc('month', p_today) - interval '2 months')::date);

    while m <= date_trunc('month', p_today)::date loop
      occ := m + (item.day_of_month - 1);
      v_month := to_char(m, 'YYYY-MM');
      v_key := 'recurring:' || item.id || ':' || v_month;

      if occ < p_today
         and not (v_month = any (item.undone_months))
         and not exists (select 1 from public.transactions t where t.user_id = auth.uid() and t.external_id = v_key)
      then
        begin
          v_tx := public.post_recurring_item(item.id, occ);
          transaction_id := v_tx;
          item_id := item.id;
          item_name := item.name;
          item_type := item.type;
          amount_paise := item.amount;
          occurred_on := occ;
          return next;
        exception when unique_violation then
          null; -- another tab recorded it first: nothing to do
        end;
      end if;

      m := (m + interval '1 month')::date;
    end loop;
  end loop;
end;
$$;

-- 5. Undo an automatically recorded occurrence -------------------------------
-- Removes the transaction (and the income row for income) and remembers the month
-- so the recorder does not put it back. Only automatic ('recurring') records can be undone.
create or replace function public.undo_recurring_post(p_transaction_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  tx public.transactions;
  v_item uuid;
  v_month text;
begin
  select * into tx from public.transactions
   where id = p_transaction_id and user_id = auth.uid()
     and source = 'recurring' and external_id like 'recurring:%';
  if not found then raise exception 'Nothing to undo'; end if;

  v_item := split_part(tx.external_id, ':', 2)::uuid;
  v_month := split_part(tx.external_id, ':', 3);

  delete from public.transactions where id = tx.id;
  if tx.type = 'income' then
    delete from public.income_sources where user_id = auth.uid() and external_id = tx.external_id;
  end if;

  update public.recurring_items
     set undone_months = array_append(undone_months, v_month)
   where id = v_item and user_id = auth.uid() and not (v_month = any (undone_months));
end;
$$;


-- ============================================================
-- 20261108000000_financial_integrity.sql
-- ============================================================

-- Keep transaction history, income sources and savings contributions linked.
-- This migration is safe for existing databases; legacy rows are backfilled only
-- when there is exactly one unambiguous matching income source.
alter table public.income_sources
  add column if not exists transaction_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'income_sources_transaction_id_fkey'
      and conrelid = 'public.income_sources'::regclass
  ) then
    alter table public.income_sources
      add constraint income_sources_transaction_id_fkey
      foreign key (transaction_id) references public.transactions(id) on delete cascade;
  end if;
end $$;

create unique index if not exists idx_income_sources_transaction
  on public.income_sources(transaction_id) where transaction_id is not null;

-- A transfer transaction and its contribution are one financial event.
alter table public.goal_contributions
  drop constraint if exists goal_contributions_transaction_id_fkey;
alter table public.goal_contributions
  add constraint goal_contributions_transaction_id_fkey
  foreign key (transaction_id) references public.transactions(id) on delete cascade;

drop policy if exists "Users can manage their own goal contributions" on public.goal_contributions;
create policy "Users can manage their own goal contributions"
  on public.goal_contributions
  for all
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.savings_goals g
      where g.id = goal_id and g.user_id = auth.uid()
    )
  );

-- Link old recurring income rows, where the stable occurrence key is available.
update public.income_sources i
set transaction_id = t.id
from public.transactions t
where i.transaction_id is null
  and i.external_id is not null
  and t.user_id = i.user_id
  and t.external_id = i.external_id
  and t.type = 'income';

-- Backfill manual income only if the note/date/amount identifies one unique row.
with candidates as (
  select i.id as income_id, t.id as transaction_id
  from public.income_sources i
  join public.transactions t
    on t.user_id = i.user_id
   and t.type = 'income'
   and t.amount = i.amount
   and t.date = i.received_date
   and t.note = 'Income: ' || i.name
  where i.transaction_id is null
    and i.status = 'received'
),
unique_income_matches as (
  select income_id, transaction_id
  from candidates
  where income_id in (
    select income_id from candidates group by income_id having count(*) = 1
  )
  and transaction_id in (
    select transaction_id from candidates group by transaction_id having count(*) = 1
  )
)
update public.income_sources i
set transaction_id = m.transaction_id
from unique_income_matches m
where i.id = m.income_id;

-- Contributions must belong to a goal owned by the authenticated user.
create or replace function public.record_goal_contribution(
  p_goal_id uuid,
  p_amount bigint,
  p_date date default current_date,
  p_note text default null
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_tx uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Contribution must be positive'; end if;
  if not exists (
    select 1 from public.savings_goals
    where id = p_goal_id and user_id = auth.uid()
  ) then
    raise exception 'Savings goal not found';
  end if;

  insert into public.transactions(user_id, amount, type, date, note, source)
  values(auth.uid(), p_amount, 'savings_transfer', coalesce(p_date, current_date), p_note, 'manual')
  returning id into v_tx;

  insert into public.goal_contributions(user_id, goal_id, transaction_id, amount, date)
  values(auth.uid(), p_goal_id, v_tx, p_amount, coalesce(p_date, current_date));
end;
$$;

-- Link each newly received income row to its transaction. The FK cascades a
-- transaction deletion to the corresponding income source.
create or replace function public.record_received_income(
  p_name text,
  p_amount bigint,
  p_date date default current_date,
  p_type text default 'salary'
)
returns void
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

  insert into public.transactions(user_id, amount, type, date, note, source)
  values(auth.uid(), p_amount, 'income', coalesce(p_date, current_date), 'Income: ' || p_name, 'manual')
  returning id into v_tx;

  insert into public.income_sources(user_id, name, type, status, amount, received_date, transaction_id)
  values(auth.uid(), p_name, p_type, 'received', p_amount, coalesce(p_date, current_date), v_tx);
end;
$$;

-- Keep the automatic recurring occurrence and its income source linked.
-- The previous migration declared this function as RETURNS void.
drop function if exists public.post_recurring_item(uuid, date);
create function public.post_recurring_item(p_item_id uuid, p_date date default current_date)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  item public.recurring_items;
  v_key text;
  v_tx uuid;
begin
  select * into item from public.recurring_items
   where id = p_item_id and user_id = auth.uid() and active;
  if not found then raise exception 'Recurring item not found'; end if;

  v_key := 'recurring:' || item.id || ':' || to_char(p_date, 'YYYY-MM');
  insert into public.transactions(user_id, category_id, amount, type, date, note, source, external_id)
  values(auth.uid(), case when item.type = 'expense' then item.category_id end,
         item.amount, item.type, p_date, 'Recurring: ' || item.name, 'recurring', v_key)
  returning id into v_tx;

  if item.type = 'income' then
    insert into public.income_sources(user_id, name, type, status, amount, received_date, external_id, transaction_id)
    values(auth.uid(), item.name, item.income_type, 'received', item.amount, p_date, v_key, v_tx);
  end if;

  return v_tx;
end;
$$;

-- Associate windfall's income transaction with its source for future edits/deletes.
create or replace function public.allocate_windfall(
  p_income_id uuid,
  p_goal_id uuid,
  p_savings bigint,
  p_total bigint,
  p_date date,
  p_note text
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_tx uuid;
  v_income_type text;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if p_total is null or p_total <= 0 or p_savings is null or p_savings < 0 or p_savings > p_total then
    raise exception 'Invalid windfall allocation';
  end if;

  update public.income_sources
     set status = 'received', received_date = p_date
   where id = p_income_id and user_id = auth.uid()
   returning type into v_income_type;
  if not found then raise exception 'Income source not found'; end if;

  if p_savings > 0 and p_goal_id is null then
    raise exception 'Select a savings goal for the savings allocation';
  end if;
  if p_savings > 0 and p_goal_id is not null then
    if not exists (select 1 from public.savings_goals where id = p_goal_id and user_id = auth.uid()) then
      raise exception 'Savings goal not found';
    end if;
    insert into public.transactions(user_id, amount, type, date, note, source)
    values(auth.uid(), p_savings, 'savings_transfer', p_date, 'Windfall savings allocation', 'manual')
    returning id into v_tx;
    insert into public.goal_contributions(user_id, goal_id, transaction_id, amount, date)
    values(auth.uid(), p_goal_id, v_tx, p_savings, p_date);
  end if;

  insert into public.transactions(user_id, amount, type, date, note, source)
  values(auth.uid(), p_total, 'income', p_date, p_note, 'manual')
  returning id into v_tx;

  update public.income_sources
     set transaction_id = v_tx, amount = p_total
   where id = p_income_id and user_id = auth.uid();
end;
$$;


-- Edit the parent transaction and all linked financial records atomically.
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
         note = p_note
   where id = p_transaction_id and user_id = auth.uid()
   returning type into v_type;
  if not found then raise exception 'Transaction not found'; end if;

  if v_type = 'savings_transfer' then
    update public.goal_contributions
       set amount = p_amount, date = p_date
     where transaction_id = p_transaction_id and user_id = auth.uid();
  elsif v_type = 'income' then
    update public.income_sources
       set amount = p_amount, received_date = p_date
     where transaction_id = p_transaction_id and user_id = auth.uid();
  end if;
end;
$$;


-- Link income rows created by the "record with recurring" flow.
create or replace function public.record_entry_with_recurring(
  p_type text,
  p_amount bigint,
  p_date date,
  p_category_id uuid,
  p_note text,
  p_item_id uuid default null,
  p_make_recurring boolean default false,
  p_day smallint default null,
  p_update_item boolean default false,
  p_income_type text default 'salary'
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  item public.recurring_items;
  v_item uuid;
  v_name text := nullif(btrim(p_note), '');
  v_cat_name text;
  v_key text;
  v_tx uuid;
begin
  if p_type is null or p_type not in ('expense', 'income') then
    raise exception 'Type must be expense or income';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero';
  end if;
  if p_date is null then
    raise exception 'A date is required';
  end if;
  if p_day is not null and (p_day < 1 or p_day > 28) then
    raise exception 'Day of month must be between 1 and 28';
  end if;
  if p_income_type is null or p_income_type not in ('salary', 'variable', 'other') then
    raise exception 'Invalid income type';
  end if;
  if p_item_id is null and not coalesce(p_make_recurring, false) then
    raise exception 'Nothing recurring to record';
  end if;

  if p_type = 'expense' then
    select c.name into v_cat_name from public.categories c where c.id = p_category_id;
    if v_cat_name is null then raise exception 'Category not found'; end if;
    v_name := coalesce(v_name, v_cat_name);
  elsif v_name is null then
    raise exception 'An income name is required';
  end if;

  if p_item_id is null then
    insert into public.recurring_items (user_id, name, amount, type, category_id, day_of_month, income_type, starts_on)
    values (auth.uid(), v_name, p_amount, p_type, case when p_type = 'expense' then p_category_id end,
            p_day, p_income_type, p_date)
    returning id into v_item;
  else
    select * into item from public.recurring_items where id = p_item_id and user_id = auth.uid();
    if not found then raise exception 'Recurring item not found'; end if;
    if item.type <> p_type then raise exception 'Recurring item is a different type'; end if;
    v_item := item.id;

    if coalesce(p_update_item, false) then
      update public.recurring_items
         set name = v_name,
             amount = p_amount,
             category_id = case when p_type = 'expense' then p_category_id end,
             day_of_month = p_day,
             income_type = case when p_type = 'income' then p_income_type else income_type end
       where id = v_item;
    end if;
  end if;

  v_key := 'recurring:' || v_item || ':' || to_char(p_date, 'YYYY-MM');

  -- A second manual record for the same month hits the unique index (23505) and
  -- rolls the whole call back, including any schedule update above.
  insert into public.transactions (user_id, category_id, amount, type, date, note, source, external_id)
  values (auth.uid(), case when p_type = 'expense' then p_category_id end, p_amount, p_type, p_date,
          case when p_type = 'income' then 'Income: ' || v_name else nullif(btrim(p_note), '') end,
          'manual', v_key)
  returning id into v_tx;

  if p_type = 'income' then
    insert into public.income_sources (user_id, name, type, status, amount, received_date, external_id, transaction_id)
    values (auth.uid(), v_name, p_income_type, 'received', p_amount, p_date, v_key, v_tx);
  end if;

  return v_tx;
end;
$$;

create or replace function public.undo_recurring_post(p_transaction_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  tx public.transactions;
  v_item uuid;
  v_month text;
begin
  select * into tx from public.transactions
   where id = p_transaction_id and user_id = auth.uid()
     and source in ('recurring', 'manual') and external_id like 'recurring:%';
  if not found then raise exception 'Nothing to undo'; end if;

  v_item := split_part(tx.external_id, ':', 2)::uuid;
  v_month := split_part(tx.external_id, ':', 3);

  delete from public.transactions where id = tx.id;
  -- The income_sources.transaction_id FK cascades the linked income source.
  delete from public.income_sources
   where user_id = auth.uid() and external_id = tx.external_id;

  update public.recurring_items
     set undone_months = array_append(undone_months, v_month)
   where id = v_item and user_id = auth.uid()
     and not (v_month = any (undone_months));
end;
$$;


-- ============================================================
-- 20261118000000_savefirst_redesign.sql
-- ============================================================

-- SaveFirst redesign (design handoff): data the new screens need.
--   * Onboarding answers: take-home pay, savings %, pay day, fixed bills with due days,
--     flexible categories with optional limits, saved atomically by complete_onboarding().
--   * Annual bills reserve: windfalls can put money aside (type 'reserve_transfer'),
--     and expenses can be paid from it (from_reserve) without touching safe-to-spend.
--   * Payee on transactions (Reports "Top payees").
--   * Recurring items never record themselves any more: process_due_recurring() is
--     removed; a due item is added only when the user taps Record. skip_month holds
--     "Skip this month" ('YYYY-MM').
-- Amounts are paise (bigint), like the rest of the schema. Additive except the
-- dropped auto-record function.

-- ---------------------------------------------------------------- columns
alter table public.user_settings
  add column if not exists take_home_pay bigint check (take_home_pay is null or take_home_pay >= 0),
  add column if not exists savings_pct smallint check (savings_pct is null or savings_pct between 0 and 100),
  add column if not exists onboarded_at timestamptz;

-- Due day of a fixed bill (1-28, like recurring items). Null = no set day.
alter table public.categories
  add column if not exists due_day smallint check (due_day is null or due_day between 1 and 28);

alter table public.transactions
  add column if not exists payee text check (payee is null or char_length(payee) <= 120),
  add column if not exists from_reserve boolean not null default false;
alter table public.transactions drop constraint if exists transactions_type_check;
alter table public.transactions add constraint transactions_type_check
  check (type in ('expense', 'income', 'savings_transfer', 'reserve_transfer'));
alter table public.transactions drop constraint if exists transactions_from_reserve_check;
alter table public.transactions add constraint transactions_from_reserve_check
  check (not from_reserve or type = 'expense');

-- "Already saved" when a goal is created: an opening balance, not a transfer, so it never
-- touches this cycle's safe to spend. Progress = saved_before + contributions.
alter table public.savings_goals
  add column if not exists saved_before bigint not null default 0 check (saved_before >= 0);

alter table public.recurring_items
  add column if not exists skip_month text check (skip_month is null or skip_month ~ '^\d{4}-(0[1-9]|1[0-2])$');

-- ---------------------------------------------------------------- signup
-- New users still get settings and the starter categories, but no starter savings
-- goal: the dashboard shows what the user sets up in onboarding (design handoff).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.user_settings (user_id, currency, month_start_day)
  values (new.id, 'INR', 1)
  on conflict (user_id) do nothing;

  perform public.ensure_starter_categories(new.id);

  return new;
end;
$$;

-- ---------------------------------------------------------------- recurring: manual only
drop function if exists public.process_due_recurring(date);

-- ---------------------------------------------------------------- windfall with reserve
-- Split a received windfall: p_savings to a goal, p_reserve to the annual bills reserve,
-- the rest stays in safe to spend. Both parts are marked source = 'windfall' so the
-- app keeps them apart from the regular monthly savings target. Also restores the baseline's checks that the
-- financial_integrity rewrite lost: only an EXPECTED income can be allocated (no double
-- counting on a second submit) and the specific error messages.
drop function if exists public.allocate_windfall(uuid, uuid, bigint, bigint, date, text);
create or replace function public.allocate_windfall(
  p_income_id uuid,
  p_goal_id uuid,
  p_savings bigint,
  p_total bigint,
  p_date date,
  p_note text,
  p_reserve bigint default 0
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_tx uuid;
  v_income_type text;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if p_total is null or p_total <= 0 then
    raise exception 'Windfall total must be positive';
  end if;
  if p_savings is null or p_savings < 0 or p_savings > p_total then
    raise exception 'Savings allocation must be between 0 and the windfall total';
  end if;
  if p_reserve is null or p_reserve < 0 or p_savings + p_reserve > p_total then
    raise exception 'Reserve allocation must be between 0 and what is left after savings';
  end if;
  if p_savings > 0 and p_goal_id is null then
    raise exception 'A savings goal is required when allocating savings';
  end if;

  update public.income_sources
     set status = 'received', received_date = p_date
   where id = p_income_id and user_id = auth.uid() and status = 'expected'
   returning type into v_income_type;
  if not found then raise exception 'Income source not found or already received'; end if;

  if p_savings > 0 then
    if not exists (select 1 from public.savings_goals where id = p_goal_id and user_id = auth.uid()) then
      raise exception 'Savings goal not found';
    end if;
    insert into public.transactions(user_id, amount, type, date, note, source)
    values(auth.uid(), p_savings, 'savings_transfer', p_date, 'Windfall savings allocation', 'windfall')
    returning id into v_tx;
    insert into public.goal_contributions(user_id, goal_id, transaction_id, amount, date)
    values(auth.uid(), p_goal_id, v_tx, p_savings, p_date);
  end if;

  if p_reserve > 0 then
    insert into public.transactions(user_id, amount, type, date, note, source)
    values(auth.uid(), p_reserve, 'reserve_transfer', p_date, 'Annual & irregular bills reserve', 'windfall');
  end if;

  insert into public.transactions(user_id, amount, type, date, note, source)
  values(auth.uid(), p_total, 'income', p_date, p_note, 'manual')
  returning id into v_tx;

  update public.income_sources
     set transaction_id = v_tx, amount = p_total
   where id = p_income_id and user_id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------- onboarding
-- Saves the five onboarding steps in one go. Every step is optional ("nothing blocks"):
--   p_take_home_pay / p_savings_pct: null = "Add later"; p_pay_day: null = day 1.
--   p_bills:      [{ "name": text, "amount": paise > 0, "due_day": 1-28 | null }] -> active fixed categories
--   p_categories: [{ "name": text, "limit": paise >= 0 | null }]                  -> active flexible categories
-- Every other category of the user is switched off (kept, so nothing is lost); names
-- match existing categories case-insensitively. Safe to run again.
create or replace function public.complete_onboarding(
  p_take_home_pay bigint,
  p_pay_day smallint,
  p_savings_pct smallint,
  p_bills jsonb default '[]'::jsonb,
  p_categories jsonb default '[]'::jsonb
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
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_take_home_pay is not null and p_take_home_pay < 0 then raise exception 'Take-home pay must be zero or more'; end if;
  if p_pay_day is not null and p_pay_day not between 1 and 28 then raise exception 'Pay day must be between 1 and 28'; end if;
  if p_savings_pct is not null and p_savings_pct not between 0 and 100 then raise exception 'Savings must be between 0 and 100 percent'; end if;
  if jsonb_typeof(coalesce(p_bills, '[]'::jsonb)) <> 'array' or jsonb_typeof(coalesce(p_categories, '[]'::jsonb)) <> 'array' then
    raise exception 'Bills and categories must be lists';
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

  insert into public.user_settings (user_id, take_home_pay, month_start_day, savings_pct, onboarded_at)
  values (v_user, p_take_home_pay, coalesce(p_pay_day, 1), p_savings_pct, now())
  on conflict (user_id) do update
    set take_home_pay = excluded.take_home_pay,
        month_start_day = excluded.month_start_day,
        savings_pct = excluded.savings_pct,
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
end;
$$;

grant execute on function public.allocate_windfall(uuid, uuid, bigint, bigint, date, text, bigint) to authenticated;
grant execute on function public.complete_onboarding(bigint, smallint, smallint, jsonb, jsonb) to authenticated;

-- ============================================================
-- 20261119000000_cycle_settings.sql
-- ============================================================

-- Pay-day cycle fixes and Settings backend (plan of 2026-11-19). One file, built up phase by phase.

-- ---------------------------------------------------------------- phase 1: recurring key per cycle
-- A recurring entry's unique key was 'recurring:<item>:<YYYY-MM of its date>'. With a pay day
-- other than the 1st, one cycle spans two calendar months, so the previous cycle's entry
-- recorded late and this cycle's entry could share a calendar month and clash on the unique
-- index. The app now passes p_cycle_key: the start date ('YYYY-MM-DD') of the cycle the
-- entry's date falls in (a date, not a month: after a pay-day change two cycles can start in
-- the same month). Null keeps the old calendar-month key.
drop function if exists public.record_entry_with_recurring(text, bigint, date, uuid, text, uuid, boolean, smallint, boolean, text);
drop function if exists public.record_entry_with_recurring(text, bigint, date, uuid, text, uuid, boolean, smallint, boolean, text, text);
create or replace function public.record_entry_with_recurring(
  p_type text,
  p_amount bigint,
  p_date date,
  p_category_id uuid,
  p_note text,
  p_item_id uuid default null,
  p_make_recurring boolean default false,
  p_day smallint default null,
  p_update_item boolean default false,
  p_income_type text default 'salary',
  p_cycle_key text default null,
  p_counts_from date default null -- phase 3: early income counted toward the next cycle
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  item public.recurring_items;
  v_item uuid;
  v_name text := nullif(btrim(p_note), '');
  v_cat_name text;
  v_key text;
  v_tx uuid;
begin
  if p_type is null or p_type not in ('expense', 'income') then
    raise exception 'Type must be expense or income';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero';
  end if;
  if p_date is null then
    raise exception 'A date is required';
  end if;
  if p_day is not null and (p_day < 1 or p_day > 28) then
    raise exception 'Day of month must be between 1 and 28';
  end if;
  if p_income_type is null or p_income_type not in ('salary', 'variable', 'other') then
    raise exception 'Invalid income type';
  end if;
  if p_item_id is null and not coalesce(p_make_recurring, false) then
    raise exception 'Nothing recurring to record';
  end if;
  if p_counts_from is not null and p_type <> 'income' then
    raise exception 'Only income can count toward the next cycle';
  end if;
  if p_counts_from is not null and (p_counts_from <= p_date or p_counts_from > p_date + 5) then
    raise exception 'Income can only count toward a cycle that starts within 5 days';
  end if;
  if p_cycle_key is not null and p_cycle_key !~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$' then
    raise exception 'Invalid cycle';
  end if;

  if p_type = 'expense' then
    select c.name into v_cat_name from public.categories c where c.id = p_category_id;
    if v_cat_name is null then raise exception 'Category not found'; end if;
    v_name := coalesce(v_name, v_cat_name);
  elsif v_name is null then
    raise exception 'An income name is required';
  end if;

  if p_item_id is null then
    insert into public.recurring_items (user_id, name, amount, type, category_id, day_of_month, income_type, starts_on)
    values (auth.uid(), v_name, p_amount, p_type, case when p_type = 'expense' then p_category_id end,
            p_day, p_income_type, p_date)
    returning id into v_item;
  else
    select * into item from public.recurring_items where id = p_item_id and user_id = auth.uid();
    if not found then raise exception 'Recurring item not found'; end if;
    if item.type <> p_type then raise exception 'Recurring item is a different type'; end if;
    v_item := item.id;

    if coalesce(p_update_item, false) then
      update public.recurring_items
         set name = v_name,
             amount = p_amount,
             category_id = case when p_type = 'expense' then p_category_id end,
             day_of_month = p_day,
             income_type = case when p_type = 'income' then p_income_type else income_type end
       where id = v_item;
    end if;
  end if;

  v_key := 'recurring:' || v_item || ':' || coalesce(p_cycle_key, to_char(p_date, 'YYYY-MM'));

  -- A second manual record for the same month hits the unique index (23505) and
  -- rolls the whole call back, including any schedule update above.
  insert into public.transactions (user_id, category_id, amount, type, date, note, source, external_id, counts_from)
  values (auth.uid(), case when p_type = 'expense' then p_category_id end, p_amount, p_type, p_date,
          case when p_type = 'income' then 'Income: ' || v_name else nullif(btrim(p_note), '') end,
          'manual', v_key, p_counts_from)
  returning id into v_tx;

  if p_type = 'income' then
    insert into public.income_sources (user_id, name, type, status, amount, received_date, external_id, transaction_id)
    values (auth.uid(), v_name, p_income_type, 'received', p_amount, p_date, v_key, v_tx);
  end if;

  return v_tx;
end;
$$;

grant execute on function public.record_entry_with_recurring(text, bigint, date, uuid, text, uuid, boolean, smallint, boolean, text, text, date) to authenticated;

-- ---------------------------------------------------------------- phase 2: pay-day model
-- Pay day is 1-28, or 31 = the last day of every month (30 Nov, 28/29 Feb, ...).
alter table public.user_settings drop constraint if exists user_settings_month_start_day_check;
alter table public.user_settings add constraint user_settings_month_start_day_check
  check (month_start_day between 1 and 28 or month_start_day = 31);

-- "Skip this month" now holds the skipped cycle's start date (see p_cycle_key above).
alter table public.recurring_items drop constraint if exists recurring_items_skip_month_check;
-- Existing skips ('YYYY-MM', the cycle's start month) become that cycle's start date: the
-- month plus the user's pay day (capped at the month's last day). Rows already converted
-- are left alone, so this can run again.
update public.recurring_items r
   set skip_month = to_char(least(to_date(r.skip_month || '-01', 'YYYY-MM-DD') + (s.month_start_day - 1),
                                  (to_date(r.skip_month || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date),
                            'YYYY-MM-DD')
  from public.user_settings s
 where s.user_id = r.user_id and r.skip_month ~ '^\d{4}-(0[1-9]|1[0-2])$';
alter table public.recurring_items add constraint recurring_items_skip_month_check
  check (skip_month is null or skip_month ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$');

-- Pay-day history. user_settings.month_start_day is the pay day from onboarding; each row
-- here changes it from effective_from (a cycle start: the next pay date under the old pay
-- day), so past cycles keep their dates. References user_settings so the app can embed it
-- in the settings query. The app works the cycles out from this (client lib/periods.mjs).
create table if not exists public.pay_day_changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.user_settings(user_id) on delete cascade,
  pay_day smallint not null check (pay_day between 1 and 28 or pay_day = 31),
  effective_from date not null,
  created_at timestamptz not null default now(),
  unique (user_id, effective_from)
);
alter table public.pay_day_changes enable row level security;
drop policy if exists "Users can manage their own pay day changes" on public.pay_day_changes;
create policy "Users can manage their own pay day changes" on public.pay_day_changes
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Onboarding accepts pay day 31 (last day of the month).
create or replace function public.complete_onboarding(
  p_take_home_pay bigint,
  p_pay_day smallint,
  p_savings_pct smallint,
  p_bills jsonb default '[]'::jsonb,
  p_categories jsonb default '[]'::jsonb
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
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_take_home_pay is not null and p_take_home_pay < 0 then raise exception 'Take-home pay must be zero or more'; end if;
  if p_pay_day is not null and p_pay_day not between 1 and 28 and p_pay_day <> 31 then
    raise exception 'Pay day must be between 1 and 28, or 31 for the last day of the month';
  end if;
  if p_savings_pct is not null and p_savings_pct not between 0 and 100 then raise exception 'Savings must be between 0 and 100 percent'; end if;
  if jsonb_typeof(coalesce(p_bills, '[]'::jsonb)) <> 'array' or jsonb_typeof(coalesce(p_categories, '[]'::jsonb)) <> 'array' then
    raise exception 'Bills and categories must be lists';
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

  insert into public.user_settings (user_id, take_home_pay, month_start_day, savings_pct, onboarded_at)
  values (v_user, p_take_home_pay, coalesce(p_pay_day, 1), p_savings_pct, now())
  on conflict (user_id) do update
    set take_home_pay = excluded.take_home_pay,
        month_start_day = excluded.month_start_day,
        savings_pct = excluded.savings_pct,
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
end;
$$;

-- ---------------------------------------------------------------- phase 3: early income
-- Salary that lands a few days before pay day (a weekend or holiday) can count toward the
-- cycle that starts on pay day. counts_from is that cycle's start date; the entry keeps its
-- real date. The app counts an entry in the cycle of coalesce(counts_from, date). Only income,
-- and only 1-5 days before the cycle starts (the app checks it is exactly a cycle start).
alter table public.transactions add column if not exists counts_from date;
alter table public.transactions drop constraint if exists transactions_counts_from_check;
alter table public.transactions add constraint transactions_counts_from_check
  check (counts_from is null or (type = 'income' and counts_from > date and counts_from <= date + 5));

-- record_entry_with_recurring takes p_counts_from (see phase 1 above).
drop function if exists public.record_received_income(text, bigint, date, text);
create or replace function public.record_received_income(
  p_name text,
  p_amount bigint,
  p_date date default current_date,
  p_type text default 'salary',
  p_counts_from date default null
)
returns void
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
end;
$$;

grant execute on function public.record_received_income(text, bigint, date, text, date) to authenticated;

-- Editing an entry's date drops counts_from once it no longer fits.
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
   returning type into v_type;
  if not found then raise exception 'Transaction not found'; end if;

  if v_type = 'savings_transfer' then
    update public.goal_contributions
       set amount = p_amount, date = p_date
     where transaction_id = p_transaction_id and user_id = auth.uid();
  elsif v_type = 'income' then
    update public.income_sources
       set amount = p_amount, received_date = p_date
     where transaction_id = p_transaction_id and user_id = auth.uid();
  end if;
end;
$$;

-- ---------------------------------------------------------------- phase 5: settings backend
-- Theme follows the user across devices. Null = not chosen yet (the app keeps its local choice).
alter table public.user_settings
  add column if not exists theme text check (theme is null or theme in ('dark', 'light', 'system'));

-- Settings screen save. Every argument is optional: null leaves that setting unchanged.
-- A new pay day starts at the next cycle: p_pay_day_from is that cycle's start date, which
-- the app works out from the pay-day schedule (client lib/settings.mjs nextCycleStart).
-- A pending change (not yet in force) is replaced; choosing the pay day already in force
-- cancels it.
create or replace function public.update_settings(
  p_take_home_pay bigint default null,
  p_savings_pct smallint default null,
  p_theme text default null,
  p_pay_day smallint default null,
  p_pay_day_from date default null
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_current smallint;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_take_home_pay is not null and p_take_home_pay < 0 then raise exception 'Take-home pay must be zero or more'; end if;
  if p_savings_pct is not null and p_savings_pct not between 0 and 100 then raise exception 'Savings must be between 0 and 100 percent'; end if;
  if p_theme is not null and p_theme not in ('dark', 'light', 'system') then raise exception 'Theme must be dark, light or system'; end if;
  if p_pay_day is not null then
    if p_pay_day not between 1 and 28 and p_pay_day <> 31 then
      raise exception 'Pay day must be between 1 and 28, or 31 for the last day of the month';
    end if;
    -- current_date is UTC: allow a day either side of the user's own today.
    if p_pay_day_from is null or p_pay_day_from < current_date or p_pay_day_from > current_date + 62 then
      raise exception 'A new pay day starts at the next cycle';
    end if;
  end if;

  update public.user_settings
     set take_home_pay = coalesce(p_take_home_pay, take_home_pay),
         savings_pct = coalesce(p_savings_pct, savings_pct),
         theme = coalesce(p_theme, theme),
         updated_at = now()
   where user_id = v_user;
  if not found then raise exception 'Settings not found'; end if;

  if p_pay_day is not null then
    delete from public.pay_day_changes where user_id = v_user and effective_from >= p_pay_day_from;
    select coalesce(
      (select c.pay_day from public.pay_day_changes c
        where c.user_id = v_user and c.effective_from < p_pay_day_from
        order by c.effective_from desc limit 1),
      (select s.month_start_day from public.user_settings s where s.user_id = v_user))
      into v_current;
    if v_current <> p_pay_day then
      insert into public.pay_day_changes (user_id, pay_day, effective_from) values (v_user, p_pay_day, p_pay_day_from);
    end if;
  end if;
end;
$$;

grant execute on function public.update_settings(bigint, smallint, text, smallint, date) to authenticated;

-- Delete my account: removes the signed-in user; every table cascades from auth.users.
-- security definer so it may touch auth.users, but it only ever deletes auth.uid().
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ============================================================
-- 20261120000000_settings_v2.sql
-- ============================================================

-- SaveFirst v2 (design handoff v2, 2026-11-20): effective-dated plan changes for salary,
-- payday and save-first %, plan history, profile and display preferences.
-- Amounts are paise. Re-runnable.

-- ---------------------------------------------------------------- plan history
-- Every change to salary, payday or save-first %, kept for the Plan history list.
--   applies 'start' = the onboarding value; 'now' = from the start of the cycle it was made
--   in; 'next' = from the next cycle start. effective_from is that cycle start ('start' rows:
--   the day of onboarding). superseded_at is set when a newer change replaces this one before
--   or as it takes effect; superseded rows stay in the history but no longer apply.
-- The app works out each cycle's dates and plan from the rows that apply (lib/plan.mjs).
create table if not exists public.plan_changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.user_settings(user_id) on delete cascade,
  field text not null check (field in ('salary', 'payday', 'save_pct')),
  from_value bigint,
  to_value bigint not null,
  applies text not null check (applies in ('start', 'now', 'next')),
  effective_from date not null,
  superseded_at timestamptz,
  created_at timestamptz not null default now(),
  constraint plan_changes_value_check check (
    (field = 'salary' and to_value >= 0)
    or (field = 'payday' and (to_value between 1 and 28 or to_value = 31))
    or (field = 'save_pct' and to_value between 0 and 100))
);
create index if not exists idx_plan_changes_user on public.plan_changes (user_id, field, effective_from);
alter table public.plan_changes enable row level security;
drop policy if exists "Users can manage their own plan history" on public.plan_changes;
create policy "Users can manage their own plan history" on public.plan_changes
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- pay_day_changes (next-cycle payday only) is folded into plan_changes.
do $$
begin
  if to_regclass('public.pay_day_changes') is not null then
    insert into public.plan_changes (user_id, field, to_value, applies, effective_from, created_at)
    select c.user_id, 'payday', c.pay_day, 'next', c.effective_from, c.created_at
      from public.pay_day_changes c
     where not exists (select 1 from public.plan_changes p
                        where p.user_id = c.user_id and p.field = 'payday' and p.effective_from = c.effective_from);
    drop table public.pay_day_changes;
  end if;
end $$;

-- Every account gets "Start" rows from its current values.
insert into public.plan_changes (user_id, field, to_value, applies, effective_from, created_at)
select s.user_id, f.field, f.value, 'start', s.created_at::date, s.created_at
  from public.user_settings s
 cross join lateral (values ('salary', s.take_home_pay), ('payday', s.month_start_day::bigint), ('save_pct', s.savings_pct::bigint)) as f(field, value)
 where f.value is not null
   and not exists (select 1 from public.plan_changes p where p.user_id = s.user_id and p.field = f.field and p.applies = 'start');

-- ---------------------------------------------------------------- profile and preferences
alter table public.user_settings
  add column if not exists display_name text check (display_name is null or char_length(display_name) between 1 and 80),
  add column if not exists avatar_url text check (avatar_url is null or char_length(avatar_url) <= 500),
  add column if not exists number_format text not null default 'indian'
    check (number_format in ('indian', 'international', 'european')),
  add column if not exists week_start smallint not null default 1 check (week_start in (0, 1)); -- 0 Sunday, 1 Monday

-- Profile photos: avatars/<user id>/<file>. Public read (unguessable paths), owner write.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists "Users can upload their own avatar" on storage.objects;
create policy "Users can upload their own avatar" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "Users can replace their own avatar" on storage.objects;
create policy "Users can replace their own avatar" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "Users can remove their own avatar" on storage.objects;
create policy "Users can remove their own avatar" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------- preferences save
-- Replaces update_settings (its payday part wrote pay_day_changes). p_changes holds only the
-- keys to change: theme, display_name, avatar_url, number_format, week_start. A key set to
-- null clears it where that is allowed (name, photo, theme).
drop function if exists public.update_settings(bigint, smallint, text, smallint, date);
create or replace function public.update_preferences(p_changes jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_name text := nullif(btrim(p_changes->>'display_name'), '');
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then raise exception 'Nothing to save'; end if;
  if exists (select 1 from jsonb_object_keys(p_changes) k
              where k not in ('theme', 'display_name', 'avatar_url', 'number_format', 'week_start')) then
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

  update public.user_settings
     set theme = case when p_changes ? 'theme' then p_changes->>'theme' else theme end,
         display_name = case when p_changes ? 'display_name' then v_name else display_name end,
         avatar_url = case when p_changes ? 'avatar_url' then nullif(p_changes->>'avatar_url', '') else avatar_url end,
         number_format = case when p_changes ? 'number_format' then p_changes->>'number_format' else number_format end,
         week_start = case when p_changes ? 'week_start' then (p_changes->>'week_start')::smallint else week_start end,
         updated_at = now()
   where user_id = v_user;
  if not found then raise exception 'Settings not found'; end if;
end;
$$;
grant execute on function public.update_preferences(jsonb) to authenticated;

-- ---------------------------------------------------------------- plan save
-- "Apply from when?" in Settings: salary, payday and save-first % together. Null leaves a
-- field unchanged; a field equal to its current value is skipped. p_effective_from is the
-- current cycle start ('now') or the next cycle start ('next'), worked out by the app from
-- the pay-day schedule. A new change supersedes older changes to the same field that start
-- on or after it, so the newest decision wins. user_settings keeps the latest chosen values.
-- Rows written (and superseded) by one call share its statement timestamp: undo_plan_change
-- uses it to take the whole call back.
create or replace function public.update_plan(
  p_salary bigint default null,
  p_payday smallint default null,
  p_save_pct smallint default null,
  p_applies text default 'next',
  p_effective_from date default null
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

  update public.user_settings
     set take_home_pay = coalesce(p_salary, take_home_pay),
         month_start_day = coalesce(p_payday, month_start_day),
         savings_pct = coalesce(p_save_pct, savings_pct),
         updated_at = now()
   where user_id = v_user;
end;
$$;
grant execute on function public.update_plan(bigint, smallint, smallint, text, date) to authenticated;

-- Undo in the "Plan updated" toast: takes back the latest update_plan call (its rows share one
-- statement timestamp), puts back the values it replaced and the pending changes it superseded.
-- Only within 15 minutes, so an old decision can't be undone by accident.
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
  select max(created_at) into v_at from public.plan_changes where user_id = v_user and applies <> 'start';
  if v_at is null or v_at < now() - interval '15 minutes' then raise exception 'Nothing to undo'; end if;

  for r in select field, from_value from public.plan_changes
            where user_id = v_user and created_at = v_at and applies <> 'start'
  loop
    update public.user_settings
       set take_home_pay = case when r.field = 'salary' then r.from_value else take_home_pay end,
           month_start_day = case when r.field = 'payday' then r.from_value::smallint else month_start_day end,
           savings_pct = case when r.field = 'save_pct' then r.from_value::smallint else savings_pct end,
           updated_at = now()
     where user_id = v_user;
  end loop;
  update public.plan_changes set superseded_at = null where user_id = v_user and superseded_at = v_at;
  delete from public.plan_changes where user_id = v_user and created_at = v_at and applies <> 'start';
end;
$$;
grant execute on function public.undo_plan_change() to authenticated;

-- ---------------------------------------------------------------- onboarding writes "Start" rows
create or replace function public.complete_onboarding(
  p_take_home_pay bigint,
  p_pay_day smallint,
  p_savings_pct smallint,
  p_bills jsonb default '[]'::jsonb,
  p_categories jsonb default '[]'::jsonb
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
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_take_home_pay is not null and p_take_home_pay < 0 then raise exception 'Take-home pay must be zero or more'; end if;
  if p_pay_day is not null and p_pay_day not between 1 and 28 and p_pay_day <> 31 then
    raise exception 'Pay day must be between 1 and 28, or 31 for the last day of the month';
  end if;
  if p_savings_pct is not null and p_savings_pct not between 0 and 100 then raise exception 'Savings must be between 0 and 100 percent'; end if;
  if jsonb_typeof(coalesce(p_bills, '[]'::jsonb)) <> 'array' or jsonb_typeof(coalesce(p_categories, '[]'::jsonb)) <> 'array' then
    raise exception 'Bills and categories must be lists';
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

  insert into public.user_settings (user_id, take_home_pay, month_start_day, savings_pct, onboarded_at)
  values (v_user, p_take_home_pay, coalesce(p_pay_day, 1), p_savings_pct, now())
  on conflict (user_id) do update
    set take_home_pay = excluded.take_home_pay,
        month_start_day = excluded.month_start_day,
        savings_pct = excluded.savings_pct,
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
    from (values ('salary', p_take_home_pay), ('payday', coalesce(p_pay_day, 1)::bigint), ('save_pct', p_savings_pct::bigint)) as f(field, value)
   where f.value is not null;
end;
$$;

-- ============================================================
-- 20261121000000_account_v2.sql
-- ============================================================

-- SaveFirst v2, part 2 (design handoff v2, 2026-11-21): notification preferences, sign-in
-- history, signed-in devices, "Download all my data" and CSV import. Amounts are paise.
-- Re-runnable. The email job's schedule (pg_cron + pg_net) lives in server/supabase/cron/,
-- because it needs the project's URL and key.

-- ---------------------------------------------------------------- notification preferences
-- Toggles for Notices on the Dashboard and (hidden in the app for now) email. Quiet hours are
-- local hours in `timezone`; no email goes out inside them.
alter table public.user_settings
  add column if not exists notify_due boolean not null default true,
  add column if not exists notify_warn boolean not null default true,
  add column if not exists notify_over boolean not null default true,
  add column if not exists email_notifications boolean not null default false,
  add column if not exists weekly_summary boolean not null default false,
  add column if not exists bill_reminder_days smallint not null default 3 check (bill_reminder_days in (1, 3, 7)),
  add column if not exists quiet_hours_on boolean not null default true,
  add column if not exists quiet_from smallint not null default 22 check (quiet_from between 0 and 23),
  add column if not exists quiet_to smallint not null default 8 check (quiet_to between 0 and 23),
  add column if not exists timezone text not null default 'Asia/Kolkata' check (char_length(timezone) <= 64);

-- Emails already sent, so an hourly job never sends the same one twice.
create table if not exists public.notification_log (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('bill', 'weekly')),
  ref text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, kind, ref)
);
alter table public.notification_log enable row level security;
-- No policies: only the email job (service role) reads and writes it.

-- ---------------------------------------------------------------- preferences save
-- Every preference that saves on its own (Settings, Account). Only the keys passed change.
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
  foreach v_key in array array['notify_due', 'notify_warn', 'notify_over', 'email_notifications', 'weekly_summary', 'quiet_hours_on'] loop
    if p_changes ? v_key and jsonb_typeof(p_changes->v_key) <> 'boolean' then raise exception 'Choose on or off'; end if;
  end loop;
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

-- ---------------------------------------------------------------- sign-in history
-- Written by the app's sign-in routes (service role), read by the user. City comes from the
-- host's geo header; no IP address is kept.
create table if not exists public.sign_in_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  method text not null check (method in ('password', 'google', 'code', 'link')),
  success boolean not null,
  user_agent text check (char_length(user_agent) <= 300),
  city text check (char_length(city) <= 80),
  session_id uuid
);
create index if not exists idx_sign_in_events_user on public.sign_in_events (user_id, created_at desc);
alter table public.sign_in_events enable row level security;
drop policy if exists "Users can read their own sign-in history" on public.sign_in_events;
create policy "Users can read their own sign-in history" on public.sign_in_events
  for select using (auth.uid() = user_id);

-- Records one attempt for the account with this email (unknown emails are ignored, so the
-- response never reveals whether an account exists). Keeps 90 days. Service role only.
create or replace function public.log_sign_in(
  p_email text,
  p_method text,
  p_success boolean,
  p_user_agent text default null,
  p_city text default null,
  p_session_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  select id into v_user from auth.users where lower(email) = lower(btrim(p_email));
  if v_user is null then return; end if;
  insert into public.sign_in_events (user_id, method, success, user_agent, city, session_id)
  values (v_user, p_method, p_success, left(p_user_agent, 300), left(p_city, 80), p_session_id);
  delete from public.sign_in_events where user_id = v_user and created_at < now() - interval '90 days';
end;
$$;
revoke execute on function public.log_sign_in(text, text, boolean, text, text, uuid) from public, anon, authenticated;
grant execute on function public.log_sign_in(text, text, boolean, text, text, uuid) to service_role;

-- ---------------------------------------------------------------- signed-in devices
-- The signed-in user's sessions, newest activity first, with the city of the sign-in that
-- started each one. `current` marks the session making the request.
create or replace function public.list_my_sessions()
returns table (id uuid, user_agent text, city text, created_at timestamptz, last_active timestamptz, current boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.user_agent,
         (select e.city from public.sign_in_events e where e.session_id = s.id and e.success
           order by e.created_at desc limit 1),
         s.created_at,
         greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'utc'),
         s.id = nullif(auth.jwt()->>'session_id', '')::uuid
    from auth.sessions s
   where s.user_id = auth.uid() and (s.not_after is null or s.not_after > now())
   order by 5 desc;
$$;
revoke execute on function public.list_my_sessions() from public, anon;
grant execute on function public.list_my_sessions() to authenticated;

-- Signs one other device out (its refresh tokens go with the session). Not the current one:
-- that is the Sign out button.
create or replace function public.revoke_my_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if p_session_id = nullif(auth.jwt()->>'session_id', '')::uuid then
    raise exception 'Use Sign out for this device';
  end if;
  delete from auth.sessions where id = p_session_id and user_id = auth.uid();
  if not found then raise exception 'Device not found'; end if;
end;
$$;
revoke execute on function public.revoke_my_session(uuid) from public, anon;
grant execute on function public.revoke_my_session(uuid) to authenticated;

-- ---------------------------------------------------------------- download all my data
-- One JSON document with everything the account holds (Settings › Data).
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
    'amountsIn', 'paise',
    'currency', 'INR',
    'profile', (select jsonb_build_object('email', auth.jwt()->>'email', 'name', s.display_name,
                       'photo', s.avatar_url, 'memberSince', s.created_at)
                  from user_settings s where s.user_id = v_user),
    'plan', (select jsonb_build_object('salary', s.take_home_pay, 'payday', s.month_start_day,
                    'saveFirstPct', s.savings_pct)
               from user_settings s where s.user_id = v_user),
    'planHistory', coalesce((select jsonb_agg(to_jsonb(p) - 'user_id' - 'id' order by p.created_at)
                               from plan_changes p where p.user_id = v_user), '[]'),
    'preferences', (select to_jsonb(s) - 'user_id' - 'take_home_pay' - 'month_start_day' - 'savings_pct'
                              - 'display_name' - 'avatar_url'
                      from user_settings s where s.user_id = v_user),
    'categories', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' order by c.name)
                              from categories c where c.user_id = v_user), '[]'),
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

-- ---------------------------------------------------------------- CSV import
-- Entries checked in the app's preview (lib/csvImport.mjs): [{date, type, category, amount, note}],
-- type expense or income, amount in paise, category a name (expenses only). All rows go in or
-- none do. Exact duplicates (same date, type, category, amount and note, already saved or
-- earlier in the file) are skipped. Returns {added, duplicates}.
create or replace function public.import_transactions(p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  r jsonb;
  v_date date;
  v_type text;
  v_amount bigint;
  v_note text;
  v_cat uuid;
  v_added int := 0;
  v_dupes int := 0;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Nothing to import';
  end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'Import at most 5,000 entries at a time'; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    v_type := r->>'type';
    if v_type is null or v_type not in ('expense', 'income') then
      raise exception 'Only expenses and income can be imported';
    end if;
    begin
      v_date := (r->>'date')::date;
      v_amount := (r->>'amount')::bigint;
    exception when others then
      raise exception 'Every entry needs a date and an amount';
    end;
    if v_date is null or v_amount is null or v_amount <= 0 then raise exception 'Every entry needs a date and an amount'; end if;
    v_note := nullif(left(btrim(r->>'note'), 500), '');
    v_cat := null;
    if v_type = 'expense' and nullif(btrim(r->>'category'), '') is not null then
      select id into v_cat from categories
       where user_id = v_user and lower(name) = lower(btrim(r->>'category'))
       order by is_active desc limit 1;
      if v_cat is null then raise exception 'No category called %', btrim(r->>'category'); end if;
    end if;

    if exists (select 1 from transactions t
                where t.user_id = v_user and t.date = v_date and t.type = v_type and t.amount = v_amount
                  and t.category_id is not distinct from v_cat and coalesce(t.note, '') = coalesce(v_note, '')) then
      v_dupes := v_dupes + 1;
    else
      insert into transactions (user_id, category_id, amount, type, date, note, source)
      values (v_user, v_cat, v_amount, v_type, v_date, v_note, 'import');
      v_added := v_added + 1;
    end if;
  end loop;
  return jsonb_build_object('added', v_added, 'duplicates', v_dupes);
end;
$$;
grant execute on function public.import_transactions(jsonb) to authenticated;

-- ============================================================
-- 20261122000000_drop_undo_recurring_post.sql
-- ============================================================

-- Clean-up (2026-11-22): undo_recurring_post was replaced by deleting the entry directly
-- (the app's Undo); nothing calls it any more.
drop function if exists public.undo_recurring_post(uuid);

-- ============================================================
-- 20261123000000_push_notifications.sql
-- ============================================================

-- SaveFirst Phase 2 (2026-11-23): Web Push notifications. Re-runnable.
-- A device gets push only after its user taps "Turn on" in Settings › Notifications, which
-- saves its subscription here. The hourly send-notifications job reads these rows with the
-- service role and deletes any the push service reports gone (410/404).

-- ---------------------------------------------------------------- push preferences
-- Which kinds of push a user gets on their subscribed devices. Nothing is sent without a
-- subscription, so these can default on. Email preferences stay off by default.
alter table public.user_settings
  add column if not exists push_bills boolean not null default true,
  add column if not exists push_weekly boolean not null default true;

-- ---------------------------------------------------------------- subscriptions
-- One row per browser/device. The endpoint is unique: when a second account turns push on in
-- the same browser, the row moves to that account (see save_push_subscription).
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) between 1 and 200),
  auth text not null check (char_length(auth) between 1 and 100),
  device_label text check (char_length(device_label) <= 120),
  created_at timestamptz not null default now()
);
create index if not exists idx_push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
-- Users read and remove their own rows. No insert/update policy: saving goes through
-- save_push_subscription, so an endpoint can move between accounts safely.
drop policy if exists "Users can read their own push subscriptions" on public.push_subscriptions;
create policy "Users can read their own push subscriptions" on public.push_subscriptions
  for select using (auth.uid() = user_id);
drop policy if exists "Users can delete their own push subscriptions" on public.push_subscriptions;
create policy "Users can delete their own push subscriptions" on public.push_subscriptions
  for delete using (auth.uid() = user_id);

create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' or char_length(p_endpoint) > 1000 then
    raise exception 'This browser gave an invalid push address';
  end if;
  if coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' or char_length(p_p256dh) > 200 or char_length(p_auth) > 100 then
    raise exception 'This browser gave invalid push keys';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device_label)
  values (v_user, p_endpoint, p_p256dh, p_auth, left(nullif(btrim(p_label), ''), 120))
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        device_label = excluded.device_label,
        created_at = now();
end;
$$;
revoke execute on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

-- ---------------------------------------------------------------- preferences save
-- Same as 20261121000000_account_v2, plus push_bills and push_weekly.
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
                              'push_bills', 'push_weekly',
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
                               'push_bills', 'push_weekly', 'quiet_hours_on'] loop
    if p_changes ? v_key and jsonb_typeof(p_changes->v_key) <> 'boolean' then raise exception 'Choose on or off'; end if;
  end loop;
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

-- ============================================================
-- 20261124000000_payment_methods.sql
-- ============================================================

-- SaveFirst Phase 3 (2026-11-24): how an expense was paid. Re-runnable.
-- A tag for tracking and reports only: safe-to-spend math never reads it. Null = not recorded.

alter table public.transactions
  add column if not exists payment_method text;
alter table public.recurring_items
  add column if not exists payment_method text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'transactions_payment_method_check') then
    alter table public.transactions add constraint transactions_payment_method_check
      check (payment_method in ('upi', 'debit_card', 'credit_card', 'cash', 'other'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'recurring_items_payment_method_check') then
    alter table public.recurring_items add constraint recurring_items_payment_method_check
      check (payment_method in ('upi', 'debit_card', 'credit_card', 'cash', 'other'));
  end if;
end;
$$;

-- ---------------------------------------------------------------- recurring default
-- An entry posted from a recurring item (external_id 'recurring:<item id>:<cycle>') takes the
-- item's default method unless one was given. Covers every posting path: the app's
-- record_entry_with_recurring and any older RPC that inserts recurring entries.
create or replace function public.default_payment_method()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.payment_method is null and new.external_id ~ '^recurring:[0-9a-f-]{36}:' then
    select r.payment_method into new.payment_method
      from recurring_items r
     where r.id = split_part(new.external_id, ':', 2)::uuid and r.user_id = new.user_id;
  end if;
  return new;
end;
$$;
drop trigger if exists transactions_default_payment_method on public.transactions;
create trigger transactions_default_payment_method before insert on public.transactions
  for each row execute procedure public.default_payment_method();

-- ---------------------------------------------------------------- CSV import
-- Same as 20261121000000_account_v2, plus an optional payment_method per row (one of the five
-- keys, or null). Duplicate detection ignores it, as before.
create or replace function public.import_transactions(p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  r jsonb;
  v_date date;
  v_type text;
  v_amount bigint;
  v_note text;
  v_cat uuid;
  v_method text;
  v_added int := 0;
  v_dupes int := 0;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Nothing to import';
  end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'Import at most 5,000 entries at a time'; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    v_type := r->>'type';
    if v_type is null or v_type not in ('expense', 'income') then
      raise exception 'Only expenses and income can be imported';
    end if;
    begin
      v_date := (r->>'date')::date;
      v_amount := (r->>'amount')::bigint;
    exception when others then
      raise exception 'Every entry needs a date and an amount';
    end;
    if v_date is null or v_amount is null or v_amount <= 0 then raise exception 'Every entry needs a date and an amount'; end if;
    v_note := nullif(left(btrim(r->>'note'), 500), '');
    v_method := case when v_type = 'expense' then nullif(btrim(r->>'payment_method'), '') end;
    if v_method is not null and v_method not in ('upi', 'debit_card', 'credit_card', 'cash', 'other') then
      raise exception 'Unknown payment method %', v_method;
    end if;
    v_cat := null;
    if v_type = 'expense' and nullif(btrim(r->>'category'), '') is not null then
      select id into v_cat from categories
       where user_id = v_user and lower(name) = lower(btrim(r->>'category'))
       order by is_active desc limit 1;
      if v_cat is null then raise exception 'No category called %', btrim(r->>'category'); end if;
    end if;

    if exists (select 1 from transactions t
                where t.user_id = v_user and t.date = v_date and t.type = v_type and t.amount = v_amount
                  and t.category_id is not distinct from v_cat and coalesce(t.note, '') = coalesce(v_note, '')) then
      v_dupes := v_dupes + 1;
    else
      insert into transactions (user_id, category_id, amount, type, date, note, source, payment_method)
      values (v_user, v_cat, v_amount, v_type, v_date, v_note, 'import', v_method);
      v_added := v_added + 1;
    end if;
  end loop;
  return jsonb_build_object('added', v_added, 'duplicates', v_dupes);
end;
$$;
grant execute on function public.import_transactions(jsonb) to authenticated;

-- ============================================================
-- 20261125000000_multicurrency.sql
-- ============================================================

-- SaveFirst Phase 4 (2026-11-25): base currency and foreign-currency amounts. Re-runnable.
--
-- Every `amount` / `monthly_limit` / `target_amount` stays in the user's base currency
-- (user_settings.currency), in its minor units, so all existing math is untouched. A foreign row
-- also keeps what was typed: original_amount (minor units of original_currency), the rate used
-- (base units per 1 foreign unit, fx_rate) and the cycle start that rate belongs to (fx_date).
-- Null original_currency = typed in the base currency. Rates come from the app's /api/rates
-- (Frankfurter, ECB) and are cached in fx_rates.

-- ---------------------------------------------------------------- currencies
-- The 30 currencies Frankfurter covers. Minor-unit digits match Intl in the app
-- (client/src/lib/money.mjs ZERO_DECIMAL; its unit test checks the two agree).
create or replace function public.currency_digits(p_currency text)
returns int
language sql
immutable
as $$ select case when p_currency in ('HUF', 'IDR', 'ISK', 'JPY', 'KRW') then 0 else 2 end $$;

create or replace function public.is_supported_currency(p_currency text)
returns boolean
language sql
immutable
as $$
  select p_currency in ('AUD', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'HUF', 'IDR', 'ILS',
                        'INR', 'ISK', 'JPY', 'KRW', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'RON', 'SEK', 'SGD',
                        'THB', 'TRY', 'USD', 'ZAR')
$$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'user_settings_currency_check') then
    alter table public.user_settings add constraint user_settings_currency_check
      check (public.is_supported_currency(currency));
  end if;
end;
$$;

-- ---------------------------------------------------------------- rate cache
-- One rate per pair and cycle start, shared by everyone. Written only by the app's server
-- (service role); readable by signed-in users.
create table if not exists public.fx_rates (
  quote text not null check (public.is_supported_currency(quote)),
  base text not null check (public.is_supported_currency(base)),
  rate_date date not null,
  rate numeric(20, 10) not null check (rate > 0),
  ecb_date date,
  fetched_at timestamptz not null default now(),
  primary key (quote, base, rate_date)
);
alter table public.fx_rates enable row level security;
drop policy if exists "Signed-in users can read rates" on public.fx_rates;
create policy "Signed-in users can read rates" on public.fx_rates for select to authenticated using (true);

-- ---------------------------------------------------------------- original amounts
do $$
declare
  t text;
begin
  foreach t in array array['transactions', 'recurring_items', 'categories', 'savings_goals'] loop
    execute format('alter table public.%I
      add column if not exists original_amount bigint check (original_amount > 0),
      add column if not exists original_currency text check (original_currency is null or public.is_supported_currency(original_currency)),
      add column if not exists fx_rate numeric(20, 10) check (fx_rate > 0),
      add column if not exists fx_date date', t);
    if not exists (select 1 from pg_constraint where conname = t || '_original_check') then
      execute format('alter table public.%I add constraint %I check (
        (original_currency is null and original_amount is null and fx_rate is null)
        or (original_currency is not null and original_amount is not null and fx_rate is not null))', t, t || '_original_check');
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------- recurring defaults
-- Same as 20261124000000_payment_methods, plus: an entry posted from a foreign-currency item at
-- the item's (current) base amount also takes the item's original amount and rate.
create or replace function public.default_payment_method()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  item record;
begin
  if new.external_id ~ '^recurring:[0-9a-f-]{36}:' then
    select r.payment_method, r.amount, r.original_amount, r.original_currency, r.fx_rate, r.fx_date into item
      from recurring_items r
     where r.id = split_part(new.external_id, ':', 2)::uuid and r.user_id = new.user_id;
    if found then
      if new.payment_method is null then new.payment_method := item.payment_method; end if;
      if new.original_currency is null and item.original_currency is not null and new.amount = item.amount then
        new.original_amount := item.original_amount;
        new.original_currency := item.original_currency;
        new.fx_rate := item.fx_rate;
        new.fx_date := item.fx_date;
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------- base currency
-- Changes only through set_base_currency, which keeps the numbers people typed and enforces
-- the lock. A direct update of user_settings.currency is refused.
create or replace function public.guard_base_currency()
returns trigger
language plpgsql
as $$
begin
  if new.currency is distinct from old.currency and coalesce(current_setting('savefirst.set_base_currency', true), '') <> 'on' then
    raise exception 'Change the base currency in Settings';
  end if;
  return new;
end;
$$;
drop trigger if exists user_settings_guard_currency on public.user_settings;
create trigger user_settings_guard_currency before update of currency on public.user_settings
  for each row execute procedure public.guard_base_currency();

-- Allowed until the first entry. Amounts keep their typed value: ₹95,000 becomes $95,000, and
-- between currencies with different decimals the minor units are rescaled (95,000 stays 95,000).
-- Foreign rows lose their rate date, so the app re-prices them for the new base.
create or replace function public.set_base_currency(p_currency text)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_old text;
  f numeric;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if not is_supported_currency(p_currency) then raise exception 'Unsupported currency'; end if;
  select currency into v_old from user_settings where user_id = v_user for update;
  if not found then raise exception 'Settings not found'; end if;
  if v_old = p_currency then return; end if;
  if exists (select 1 from transactions where user_id = v_user) then
    raise exception 'The base currency is locked after your first entry';
  end if;

  f := power(10::numeric, currency_digits(p_currency) - currency_digits(v_old));
  if f <> 1 then
    update user_settings set take_home_pay = round(take_home_pay * f) where user_id = v_user;
    update categories set monthly_limit = round(monthly_limit * f) where user_id = v_user;
    update income_sources set amount = greatest(1, round(amount * f)) where user_id = v_user;
    update savings_goals set target_amount = greatest(1, round(target_amount * f)), saved_before = round(saved_before * f)
     where user_id = v_user;
    update goal_contributions set amount = greatest(1, round(amount * f)) where user_id = v_user;
    update recurring_items set amount = greatest(1, round(amount * f)) where user_id = v_user;
    update plan_changes set from_value = round(from_value * f), to_value = round(to_value * f)
     where user_id = v_user and field = 'salary';
  end if;

  -- Rows typed in the new base currency become plain; other foreign rows wait for a new rate.
  update recurring_items set amount = original_amount, original_amount = null, original_currency = null, fx_rate = null, fx_date = null
   where user_id = v_user and original_currency = p_currency;
  update categories set monthly_limit = original_amount, original_amount = null, original_currency = null, fx_rate = null, fx_date = null
   where user_id = v_user and original_currency = p_currency;
  update savings_goals set target_amount = original_amount, original_amount = null, original_currency = null, fx_rate = null, fx_date = null
   where user_id = v_user and original_currency = p_currency;
  update recurring_items set fx_date = null where user_id = v_user and original_currency is not null;
  update categories set fx_date = null where user_id = v_user and original_currency is not null;
  update savings_goals set fx_date = null where user_id = v_user and original_currency is not null;

  perform set_config('savefirst.set_base_currency', 'on', true);
  update user_settings set currency = p_currency, updated_at = now() where user_id = v_user;
  perform set_config('savefirst.set_base_currency', 'off', true);
end;
$$;
grant execute on function public.set_base_currency(text) to authenticated;

-- ---------------------------------------------------------------- data download
-- Same as 20261121000000_account_v2, with the real currency instead of 'INR'.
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
                    'saveFirstPct', s.savings_pct)
               from user_settings s where s.user_id = v_user),
    'planHistory', coalesce((select jsonb_agg(to_jsonb(p) - 'user_id' - 'id' order by p.created_at)
                               from plan_changes p where p.user_id = v_user), '[]'),
    'preferences', (select to_jsonb(s) - 'user_id' - 'take_home_pay' - 'month_start_day' - 'savings_pct'
                              - 'display_name' - 'avatar_url'
                      from user_settings s where s.user_id = v_user),
    'categories', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' order by c.name)
                              from categories c where c.user_id = v_user), '[]'),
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

-- ============================================================
-- 20261126000000_base_currency_switch.sql
-- ============================================================

-- SaveFirst v3 (2026-11-26): the base currency can change after the first entry. Re-runnable.
--
-- With entries, a new base is saved as pending and switches at the next cycle start (like a
-- payday change), so a cycle never mixes two bases. Every entry records the base it was made in
-- (transactions.base_currency), so older cycles stay as recorded. At the switch,
-- apply_base_switch(rate) turns what was set in the old base (bills, category limits, goal
-- targets) into foreign rows priced at that cycle's rate, and converts the salary, money already
-- saved toward goals and income on hold once. Entries never change.

-- ---------------------------------------------------------------- pending switch
alter table public.user_settings
  add column if not exists currency_next text check (currency_next is null or public.is_supported_currency(currency_next)),
  add column if not exists currency_from date;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'user_settings_currency_next_check') then
    alter table public.user_settings add constraint user_settings_currency_next_check
      check ((currency_next is null) = (currency_from is null));
  end if;
end;
$$;

-- ---------------------------------------------------------------- plan history: currency rows
alter table public.plan_changes
  add column if not exists from_text text,
  add column if not exists to_text text;
alter table public.plan_changes alter column to_value drop not null;
alter table public.plan_changes drop constraint if exists plan_changes_field_check;
alter table public.plan_changes add constraint plan_changes_field_check
  check (field in ('salary', 'payday', 'save_pct', 'currency'));
alter table public.plan_changes drop constraint if exists plan_changes_value_check;
alter table public.plan_changes add constraint plan_changes_value_check check (
  (field = 'salary' and to_value >= 0)
  or (field = 'payday' and (to_value between 1 and 28 or to_value = 31))
  or (field = 'save_pct' and to_value between 0 and 100)
  or (field = 'currency' and public.is_supported_currency(to_text) and from_text is not null));

-- ---------------------------------------------------------------- each entry's base
alter table public.transactions add column if not exists base_currency text;
update public.transactions t set base_currency = s.currency
  from public.user_settings s where s.user_id = t.user_id and t.base_currency is null;
alter table public.transactions alter column base_currency set not null;

-- The base in effect on the day an entry counts (counts_from for early income, else its date).
create or replace function public.stamp_base_currency()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  s record;
begin
  select currency, currency_next, currency_from into s from user_settings where user_id = new.user_id;
  if not found then return new; end if;
  new.base_currency := case
    when s.currency_next is not null and coalesce(new.counts_from, new.date) >= s.currency_from then s.currency_next
    else s.currency end;
  return new;
end;
$$;
drop trigger if exists transactions_stamp_base_currency on public.transactions;
create trigger transactions_stamp_base_currency before insert or update of date, counts_from on public.transactions
  for each row execute procedure public.stamp_base_currency();

-- ---------------------------------------------------------------- choosing a new base
-- No entries: applies now, as before (amounts keep their typed value). With entries: saved as
-- pending from p_from (the next cycle start, worked out by the app); the current base again
-- cancels a pending switch; a new p_from moves it (a payday change moved the next cycle).
drop function if exists public.set_base_currency(text);
create or replace function public.set_base_currency(p_currency text, p_from date default null)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_old text;
  v_next text;
  f numeric;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if not is_supported_currency(p_currency) then raise exception 'Unsupported currency'; end if;
  select currency, currency_next into v_old, v_next from user_settings where user_id = v_user for update;
  if not found then raise exception 'Settings not found'; end if;

  if exists (select 1 from transactions where user_id = v_user) then
    if p_currency = v_old then
      -- Keep the current base: drop a pending switch and its history row.
      if v_next is not null then
        update user_settings set currency_next = null, currency_from = null, updated_at = now() where user_id = v_user;
        update plan_changes set superseded_at = now()
         where user_id = v_user and field = 'currency' and superseded_at is null and effective_from > current_date;
      end if;
      return;
    end if;
    if p_from is null then raise exception 'Choose when the new base currency starts'; end if;
    if p_from <= current_date or p_from > current_date + 62 then
      raise exception 'A new base currency starts with the next cycle';
    end if;
    update plan_changes set superseded_at = now()
     where user_id = v_user and field = 'currency' and superseded_at is null and effective_from > current_date;
    insert into plan_changes (user_id, field, from_text, to_text, applies, effective_from)
    values (v_user, 'currency', v_old, p_currency, 'next', p_from);
    update user_settings set currency_next = p_currency, currency_from = p_from, updated_at = now() where user_id = v_user;
    return;
  end if;

  if v_old = p_currency then return; end if;
  f := power(10::numeric, currency_digits(p_currency) - currency_digits(v_old));
  if f <> 1 then
    update user_settings set take_home_pay = round(take_home_pay * f) where user_id = v_user;
    update categories set monthly_limit = round(monthly_limit * f) where user_id = v_user;
    update income_sources set amount = greatest(1, round(amount * f)) where user_id = v_user;
    update savings_goals set target_amount = greatest(1, round(target_amount * f)), saved_before = round(saved_before * f)
     where user_id = v_user;
    update goal_contributions set amount = greatest(1, round(amount * f)) where user_id = v_user;
    update recurring_items set amount = greatest(1, round(amount * f)) where user_id = v_user;
    update plan_changes set from_value = round(from_value * f), to_value = round(to_value * f)
     where user_id = v_user and field = 'salary';
  end if;
  update recurring_items set amount = original_amount, original_amount = null, original_currency = null, fx_rate = null, fx_date = null
   where user_id = v_user and original_currency = p_currency;
  update categories set monthly_limit = original_amount, original_amount = null, original_currency = null, fx_rate = null, fx_date = null
   where user_id = v_user and original_currency = p_currency;
  update savings_goals set target_amount = original_amount, original_amount = null, original_currency = null, fx_rate = null, fx_date = null
   where user_id = v_user and original_currency = p_currency;
  update recurring_items set fx_date = null where user_id = v_user and original_currency is not null;
  update categories set fx_date = null where user_id = v_user and original_currency is not null;
  update savings_goals set fx_date = null where user_id = v_user and original_currency is not null;

  perform set_config('savefirst.set_base_currency', 'on', true);
  update user_settings set currency = p_currency, currency_next = null, currency_from = null, updated_at = now()
   where user_id = v_user;
  perform set_config('savefirst.set_base_currency', 'off', true);
end;
$$;
grant execute on function public.set_base_currency(text, date) to authenticated;

-- ---------------------------------------------------------------- the switch
-- Runs once the new cycle has started (the app calls it with that cycle's rate: units of the new
-- base for 1 of the old). Returns false when there's nothing to do (idempotent).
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
  select currency, currency_next, currency_from, take_home_pay into s from user_settings where user_id = v_user for update;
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

  -- Converted once: money already saved, income on hold, the salary (with a history row).
  update savings_goals set saved_before = round(saved_before * f) where user_id = v_user;
  update income_sources set amount = greatest(1, round(amount * f)) where user_id = v_user and status = 'expected';
  if s.take_home_pay is not null then
    update user_settings set take_home_pay = round(take_home_pay * f) where user_id = v_user;
    update plan_changes set superseded_at = now()
     where user_id = v_user and field = 'salary' and applies <> 'start' and superseded_at is null
       and effective_from >= s.currency_from;
    insert into plan_changes (user_id, field, from_value, to_value, from_text, to_text, applies, effective_from)
    values (v_user, 'salary', s.take_home_pay, round(s.take_home_pay * f), s.currency, s.currency_next, 'now', s.currency_from);
  end if;

  perform set_config('savefirst.set_base_currency', 'on', true);
  update user_settings set currency = s.currency_next, currency_next = null, currency_from = null, updated_at = now()
   where user_id = v_user;
  perform set_config('savefirst.set_base_currency', 'off', true);
  return true;
end;
$$;
grant execute on function public.apply_base_switch(numeric) to authenticated;

-- ---------------------------------------------------------------- plan Undo
-- Same as settings_v2, but only plan edits (salary, payday, save first) are undone: a currency
-- row, and the salary row a base switch writes, carry from_text and are never "undone".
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

-- ============================================================
-- 20261127000000_card_tracker.sql
-- ============================================================
-- SaveFirst v4 (2026-11-27): credit card tracker, one or more cards. Re-runnable.
--
-- Card spend still counts against safe to spend on the day it happens. The tracker only shows
-- what is owed on each card (lib/cards.mjs). Marking a bill paid is a card_payment entry, a
-- transfer like reserve_transfer: never spending, never in a category, never touching safe to
-- spend. Removing a card archives it: its entries stay in history but it's no longer tracked.
-- (Rewritten 2026-11-26 for handoff v4: the earlier single-card user_settings columns and
-- set_card_tracker are dropped below, for databases that ran the first version.)

-- ---------------------------------------------------------------- cards
-- Statement and due days are days of the month: 1-28, or 31 for the month's last day.
-- opening_balance: owed before the user started logging, in minor units of the base currency.
-- No delete policy: the app archives a card (archived_at) so its history keeps pointing at it.
create table if not exists public.credit_cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  statement_day smallint not null check (statement_day between 1 and 28 or statement_day = 31),
  due_day smallint not null check (due_day between 1 and 28 or due_day = 31),
  opening_balance bigint not null default 0 check (opening_balance >= 0),
  reminders boolean not null default true,
  created_at timestamptz not null default now(),
  archived_at timestamptz
);
-- Names are unique among a user's cards in use (an archived name can be used again).
create unique index if not exists credit_cards_user_name_key
  on public.credit_cards (user_id, lower(name)) where archived_at is null;
alter table public.credit_cards enable row level security;
drop policy if exists "Users can view their own cards" on public.credit_cards;
create policy "Users can view their own cards" on public.credit_cards for select using (auth.uid() = user_id);
drop policy if exists "Users can add their own cards" on public.credit_cards;
create policy "Users can add their own cards" on public.credit_cards for insert with check (auth.uid() = user_id);
drop policy if exists "Users can update their own cards" on public.credit_cards;
create policy "Users can update their own cards" on public.credit_cards
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- card on entries
alter table public.transactions add column if not exists card_id uuid references public.credit_cards(id);
alter table public.recurring_items add column if not exists card_id uuid references public.credit_cards(id);
create index if not exists idx_transactions_card on public.transactions (card_id) where card_id is not null;

-- ---------------------------------------------------------------- earlier single-card version
-- A database that ran the first version keeps its data: the single card in user_settings becomes
-- a "Credit card" row, and its card spend (from card_tracking_since) and card payments are tagged
-- with it. The old columns are read only while they exist, so a re-run skips that part. Any card
-- payment still without a card (no tracker was set) gets a "Credit card" on the 1st / 18th, to
-- edit later, so the card_payment check below always holds.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'user_settings' and column_name = 'card_statement_day') then
    insert into public.credit_cards (user_id, name, statement_day, due_day, opening_balance, reminders)
    select s.user_id, 'Credit card',
           case when s.card_statement_day > 28 then 31 else s.card_statement_day end,
           case when s.card_due_day > 28 then 31 else s.card_due_day end,
           s.card_opening_balance, s.card_remind_days is not null
      from public.user_settings s
     where s.card_statement_day is not null
       and not exists (select 1 from public.credit_cards c where c.user_id = s.user_id);
    update public.transactions t
       set card_id = c.id
      from public.credit_cards c, public.user_settings s
     where c.user_id = t.user_id and s.user_id = t.user_id and c.archived_at is null and t.card_id is null
       and s.card_tracking_since is not null
       and (t.type = 'card_payment'
            or (t.type = 'expense' and t.payment_method = 'credit_card' and t.date >= s.card_tracking_since));
  end if;
end;
$$;
insert into public.credit_cards (user_id, name, statement_day, due_day)
select distinct t.user_id, 'Credit card', 1::smallint, 18::smallint
  from public.transactions t
 where t.type = 'card_payment' and t.card_id is null
   and not exists (select 1 from public.credit_cards c where c.user_id = t.user_id and c.archived_at is null);
update public.transactions t
   set card_id = (select c.id from public.credit_cards c
                   where c.user_id = t.user_id and c.archived_at is null
                   order by c.created_at limit 1)
 where t.type = 'card_payment' and t.card_id is null;

alter table public.user_settings drop constraint if exists user_settings_card_check;
alter table public.user_settings
  drop column if exists card_statement_day,
  drop column if exists card_due_day,
  drop column if exists card_tracking_since,
  drop column if exists card_opening_balance,
  drop column if exists card_remind_days;
drop function if exists public.set_card_tracker(smallint, smallint, date, bigint, smallint);

alter table public.transactions drop constraint if exists transactions_type_check;
alter table public.transactions add constraint transactions_type_check
  check (type in ('expense', 'income', 'savings_transfer', 'reserve_transfer', 'card_payment'));
alter table public.transactions drop constraint if exists transactions_card_payment_check;
alter table public.transactions add constraint transactions_card_payment_check
  check (type <> 'card_payment' or (amount > 0 and category_id is null and payment_method is null and card_id is not null));
-- A card only on credit-card spend and card payments.
alter table public.transactions drop constraint if exists transactions_card_check;
alter table public.transactions add constraint transactions_card_check
  check (card_id is null or type = 'card_payment' or (type = 'expense' and payment_method = 'credit_card'));
alter table public.recurring_items drop constraint if exists recurring_items_card_check;
alter table public.recurring_items add constraint recurring_items_card_check
  check (card_id is null or (type = 'expense' and payment_method = 'credit_card'));

-- Picks the card when none is given and the user has exactly one in use (Log expense hides
-- "Which card" then; imports and posted recurring items get it too). Drops the card when an
-- entry stops being credit-card spend. Refuses another user's card, and a card payment with no
-- card. Named so it runs after transactions_default_payment_method (BEFORE triggers run in name
-- order), which fills a posted recurring entry's method and card first.
create or replace function public.set_entry_card()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_only uuid;
begin
  if new.type = 'card_payment' or (new.type = 'expense' and new.payment_method = 'credit_card') then
    if new.card_id is null then
      select min(c.id::text)::uuid into v_only from credit_cards c
       where c.user_id = new.user_id and c.archived_at is null
      having count(*) = 1;
      new.card_id := v_only;
    elsif not exists (select 1 from credit_cards c where c.id = new.card_id and c.user_id = new.user_id) then
      raise exception 'Unknown card';
    end if;
    if new.type = 'card_payment' and new.card_id is null then
      raise exception 'Choose which card this bill was for';
    end if;
  else
    new.card_id := null;
  end if;
  return new;
end;
$$;
drop trigger if exists transactions_set_card on public.transactions;
create trigger transactions_set_card before insert or update of type, payment_method, card_id on public.transactions
  for each row execute procedure public.set_entry_card();
drop trigger if exists recurring_items_set_card on public.recurring_items;
create trigger recurring_items_set_card before insert or update of type, payment_method, card_id on public.recurring_items
  for each row execute procedure public.set_entry_card();

-- Same as 20261125000000_multicurrency, plus: a posted recurring entry also takes the item's card.
create or replace function public.default_payment_method()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  item record;
begin
  if new.external_id ~ '^recurring:[0-9a-f-]{36}:' then
    select r.payment_method, r.card_id, r.amount, r.original_amount, r.original_currency, r.fx_rate, r.fx_date into item
      from recurring_items r
     where r.id = split_part(new.external_id, ':', 2)::uuid and r.user_id = new.user_id;
    if found then
      if new.payment_method is null then new.payment_method := item.payment_method; end if;
      if new.card_id is null and new.payment_method is not distinct from item.payment_method then
        new.card_id := item.card_id;
      end if;
      if new.original_currency is null and item.original_currency is not null and new.amount = item.amount then
        new.original_amount := item.original_amount;
        new.original_currency := item.original_currency;
        new.fx_rate := item.fx_rate;
        new.fx_date := item.fx_date;
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------- card bill push
-- Settings › Notifications › Card bills (push only): 3 days before and on each card's due day.
alter table public.user_settings add column if not exists push_cards boolean not null default true;

-- Same as 20261123000000_push_notifications, plus push_cards.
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
                               'push_bills', 'push_weekly', 'push_cards', 'quiet_hours_on'] loop
    if p_changes ? v_key and jsonb_typeof(p_changes->v_key) <> 'boolean' then raise exception 'Choose on or off'; end if;
  end loop;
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
-- Same as 20261125000000_multicurrency, plus the cards (entries already carry card_id).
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
                    'saveFirstPct', s.savings_pct)
               from user_settings s where s.user_id = v_user),
    'planHistory', coalesce((select jsonb_agg(to_jsonb(p) - 'user_id' - 'id' order by p.created_at)
                               from plan_changes p where p.user_id = v_user), '[]'),
    'preferences', (select to_jsonb(s) - 'user_id' - 'take_home_pay' - 'month_start_day' - 'savings_pct'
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

-- ---------------------------------------------------------------- CSV import
-- Same as 20261124000000_payment_methods, plus card_payment rows (a bank statement's card bill
-- line). A card payment has no category and no payment method; set_entry_card gives it (and
-- card spend) the user's card when there is only one, and refuses a card payment otherwise.
create or replace function public.import_transactions(p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  r jsonb;
  v_date date;
  v_type text;
  v_amount bigint;
  v_note text;
  v_cat uuid;
  v_method text;
  v_added int := 0;
  v_dupes int := 0;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Nothing to import';
  end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'Import at most 5,000 entries at a time'; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    v_type := r->>'type';
    if v_type is null or v_type not in ('expense', 'income', 'card_payment') then
      raise exception 'Only expenses, income and card payments can be imported';
    end if;
    begin
      v_date := (r->>'date')::date;
      v_amount := (r->>'amount')::bigint;
    exception when others then
      raise exception 'Every entry needs a date and an amount';
    end;
    if v_date is null or v_amount is null or v_amount <= 0 then raise exception 'Every entry needs a date and an amount'; end if;
    v_note := nullif(left(btrim(r->>'note'), 500), '');
    v_method := case when v_type = 'expense' then nullif(btrim(r->>'payment_method'), '') end;
    if v_method is not null and v_method not in ('upi', 'debit_card', 'credit_card', 'cash', 'other') then
      raise exception 'Unknown payment method %', v_method;
    end if;
    v_cat := null;
    if v_type = 'expense' and nullif(btrim(r->>'category'), '') is not null then
      select id into v_cat from categories
       where user_id = v_user and lower(name) = lower(btrim(r->>'category'))
       order by is_active desc limit 1;
      if v_cat is null then raise exception 'No category called %', btrim(r->>'category'); end if;
    end if;

    if exists (select 1 from transactions t
                where t.user_id = v_user and t.date = v_date and t.type = v_type and t.amount = v_amount
                  and t.category_id is not distinct from v_cat and coalesce(t.note, '') = coalesce(v_note, '')) then
      v_dupes := v_dupes + 1;
    else
      insert into transactions (user_id, category_id, amount, type, date, note, source, payment_method)
      values (v_user, v_cat, v_amount, v_type, v_date, v_note, 'import', v_method);
      v_added := v_added + 1;
    end if;
  end loop;
  return jsonb_build_object('added', v_added, 'duplicates', v_dupes);
end;
$$;
grant execute on function public.import_transactions(jsonb) to authenticated;

-- ---------------------------------------------------------------- base switch
-- Same as 20261126000000_base_currency_switch, plus each card's opening balance, converted once
-- like money already saved. Card entries keep their own base_currency, as every entry does.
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
  select currency, currency_next, currency_from, take_home_pay into s from user_settings where user_id = v_user for update;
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

  perform set_config('savefirst.set_base_currency', 'on', true);
  update user_settings set currency = s.currency_next, currency_next = null, currency_from = null, updated_at = now()
   where user_id = v_user;
  perform set_config('savefirst.set_base_currency', 'off', true);
  return true;
end;
$$;
grant execute on function public.apply_base_switch(numeric) to authenticated;

-- ============================================================
-- 20261128000000_sub_goals.sql
-- ============================================================
-- SaveFirst v4 (2026-11-28): sub-goals. Re-runnable.
--
-- A goal can have sub-goals, one level deep. A main goal's target is the sum of its sub-goals'
-- targets (and, for a goal set in a foreign currency, of their original amounts). Money goes
-- only into sub-goals: a main goal takes no contributions and no "already saved". A goal that
-- already holds money is split with split_goal, which moves that money into the sub-goal the user
-- picks. Sub-goals share the main goal's currency. Deleting a main goal deletes its sub-goals (and,
-- as for any goal, their contributions).

alter table public.savings_goals
  add column if not exists parent_id uuid references public.savings_goals(id) on delete cascade;
create index if not exists idx_savings_goals_parent on public.savings_goals(parent_id) where parent_id is not null;

-- ---------------------------------------------------------------- shape and sums
-- Before a goal row is written: checks a new or moved sub-goal, and keeps a main goal's target
-- equal to the sum of its sub-goals (whatever the update tried to set).
create or replace function public.goal_shape()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  p record;
  v_sum bigint;
  v_orig bigint;
begin
  if new.parent_id is not null and (tg_op = 'INSERT' or new.parent_id is distinct from old.parent_id) then
    if new.parent_id = new.id then raise exception 'A goal can''t be its own sub-goal'; end if;
    select * into p from savings_goals where id = new.parent_id;
    if not found or p.user_id <> new.user_id then raise exception 'Main goal not found'; end if;
    if p.parent_id is not null then raise exception 'Sub-goals can''t have sub-goals of their own'; end if;
    if tg_op = 'UPDATE' and exists (select 1 from savings_goals where parent_id = new.id) then
      raise exception 'A goal with sub-goals can''t become a sub-goal';
    end if;
    -- split_goal moves the money right after; anything else would leave it on the main goal.
    if coalesce(current_setting('savefirst.split_goal', true), '') <> 'on'
       and not exists (select 1 from savings_goals where parent_id = p.id)
       and (p.saved_before > 0 or exists (select 1 from goal_contributions where goal_id = p.id)) then
      raise exception 'This goal already holds money: choose which sub-goal it goes to';
    end if;
    -- shortcut: checked when a sub-goal is added or moved, not on later edits (a base switch
    -- re-prices main and sub-goals in one statement); the app fixes a sub-goal's currency.
    if new.original_currency is distinct from p.original_currency then
      raise exception 'A sub-goal uses its main goal''s currency (%)', coalesce(p.original_currency, 'the base currency');
    end if;
  end if;

  if tg_op = 'UPDATE' and exists (select 1 from savings_goals where parent_id = new.id) then
    if new.saved_before > 0 then raise exception 'Add money to a sub-goal instead'; end if;
    select sum(target_amount), sum(original_amount) into v_sum, v_orig from savings_goals where parent_id = new.id;
    new.target_amount := v_sum;
    if new.original_currency is not null then new.original_amount := coalesce(v_orig, new.original_amount); end if;
  end if;
  return new;
end;
$$;
drop trigger if exists savings_goals_shape on public.savings_goals;
create trigger savings_goals_shape before insert or update on public.savings_goals
  for each row execute procedure public.goal_shape();

-- After a sub-goal changes: touch its main goal (old and new, if it moved), so goal_shape works the
-- sum out again. Row triggers fire at the end of the statement, so a base switch that re-prices
-- every goal in one update sums the already re-priced sub-goals.
create or replace function public.goal_parent_sum()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op <> 'INSERT' and old.parent_id is not null then
    update savings_goals set updated_at = now() where id = old.parent_id;
  end if;
  if tg_op <> 'DELETE' and new.parent_id is not null
     and (tg_op = 'INSERT' or new.parent_id is distinct from old.parent_id) then
    update savings_goals set updated_at = now() where id = new.parent_id;
  end if;
  return null;
end;
$$;
drop trigger if exists savings_goals_parent_sum on public.savings_goals;
create trigger savings_goals_parent_sum after insert or update of parent_id, target_amount, original_amount or delete
  on public.savings_goals
  for each row execute procedure public.goal_parent_sum();

-- ---------------------------------------------------------------- money only into sub-goals
-- Covers record_goal_contribution, allocate_windfall and direct inserts: the whole call fails, so
-- its savings transfer is rolled back too.
create or replace function public.contribution_to_leaf()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if exists (select 1 from savings_goals where parent_id = new.goal_id) then
    raise exception 'Add money to a sub-goal instead';
  end if;
  return new;
end;
$$;
drop trigger if exists goal_contributions_leaf on public.goal_contributions;
create trigger goal_contributions_leaf before insert or update of goal_id on public.goal_contributions
  for each row execute procedure public.contribution_to_leaf();

-- ---------------------------------------------------------------- split_goal
-- Adds sub-goals to a goal, the first time or later. p_sub_goals: [{ name, target_amount,
-- target_date?, original_amount?, saved_before? }]: target_amount in the base currency as the app
-- works it out, original_amount (in the main goal's currency) when the main goal is set in a foreign
-- one; sub-goals take the main goal's currency and rate.
-- Money the goal already holds is shared out by the app (lib/goalSplit.mjs: equally, by target or as
-- the user chooses) and passed as an exact plan: saved_before per sub-goal, and p_contributions
-- [{ id, parts: [amount per sub-goal, in p_sub_goals order] }] for every contribution of the goal.
-- Nothing may be lost or made up: the saved_before shares add up to the goal's, and each
-- contribution's parts to its amount. A split contribution keeps its transfer and date, so each
-- sub-goal's pace stays true. Returns the new sub-goals' ids, in order.
drop function if exists public.split_goal(uuid, jsonb, int);
create or replace function public.split_goal(p_goal_id uuid, p_sub_goals jsonb, p_contributions jsonb default '[]')
returns uuid[]
language plpgsql
security invoker
set search_path = public
as $$
declare
  p savings_goals;
  r jsonb;
  c record;
  n int;
  i int;
  v_ids uuid[] := '{}';
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into p from savings_goals where id = p_goal_id and user_id = auth.uid() for update;
  if not found then raise exception 'Goal not found'; end if;
  if p.parent_id is not null then raise exception 'Sub-goals can''t have sub-goals of their own'; end if;
  if p_sub_goals is null or jsonb_typeof(p_sub_goals) <> 'array' or jsonb_array_length(p_sub_goals) = 0 then
    raise exception 'Add at least one sub-goal';
  end if;
  n := jsonb_array_length(p_sub_goals);

  -- The plan must move exactly what the goal holds: no money lost, none made up.
  if coalesce(jsonb_typeof(p_contributions), '') <> 'array'
     or exists (select 1 from jsonb_array_elements(p_sub_goals) e where coalesce((e->>'saved_before')::bigint, 0) < 0)
     or (select coalesce(sum((e->>'saved_before')::bigint), 0) from jsonb_array_elements(p_sub_goals) e) <> p.saved_before
     or (select count(*) from goal_contributions where goal_id = p.id) <> jsonb_array_length(p_contributions)
     or (select count(distinct e->>'id') from jsonb_array_elements(p_contributions) e) <> jsonb_array_length(p_contributions) then
    raise exception 'The money already saved doesn''t add up';
  end if;
  for r in select * from jsonb_array_elements(p_contributions) loop
    select * into c from goal_contributions where id = (r->>'id')::uuid and goal_id = p.id;
    if not found or coalesce(jsonb_typeof(r->'parts'), '') <> 'array' or jsonb_array_length(r->'parts') <> n
       or exists (select 1 from jsonb_array_elements_text(r->'parts') x where x::bigint < 0)
       or (select sum(x::bigint) from jsonb_array_elements_text(r->'parts') x) <> c.amount then
      raise exception 'The money already saved doesn''t add up';
    end if;
  end loop;

  -- Off the main goal first: once it has sub-goals, it can't hold "already saved".
  if p.saved_before > 0 then update savings_goals set saved_before = 0 where id = p.id; end if;

  perform set_config('savefirst.split_goal', 'on', true);
  for r in select * from jsonb_array_elements(p_sub_goals) loop
    if coalesce(btrim(r->>'name'), '') = '' then raise exception 'Every sub-goal needs a name'; end if;
    if coalesce((r->>'target_amount')::bigint, 0) <= 0
       or (p.original_currency is not null and coalesce((r->>'original_amount')::bigint, 0) <= 0) then
      raise exception 'Sub-goal targets must be more than zero';
    end if;
    insert into savings_goals (user_id, name, target_amount, target_date, parent_id, saved_before,
                               original_amount, original_currency, fx_rate, fx_date)
    values (auth.uid(), btrim(r->>'name'), (r->>'target_amount')::bigint, nullif(r->>'target_date', '')::date, p.id,
            coalesce((r->>'saved_before')::bigint, 0),
            case when p.original_currency is not null then (r->>'original_amount')::bigint end,
            p.original_currency, p.fx_rate, p.fx_date)
    returning id into v_id;
    v_ids := v_ids || v_id;
  end loop;
  perform set_config('savefirst.split_goal', 'off', true);

  -- Each contribution becomes one row per sub-goal that gets a part of it (same transfer and date).
  for r in select * from jsonb_array_elements(p_contributions) loop
    select * into c from goal_contributions where id = (r->>'id')::uuid;
    for i in 1..n loop
      if (r->'parts'->>(i - 1))::bigint > 0 then
        insert into goal_contributions (user_id, goal_id, transaction_id, amount, date, created_at)
        values (c.user_id, v_ids[i], c.transaction_id, (r->'parts'->>(i - 1))::bigint, c.date, c.created_at);
      end if;
    end loop;
    delete from goal_contributions where id = c.id;
  end loop;
  return v_ids;
end;
$$;
grant execute on function public.split_goal(uuid, jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------- editing a split transfer
-- Same as the previous update_financial_transaction, except a savings transfer split across
-- sub-goals (several contribution rows) is re-shared in proportion, so its rows still add up to
-- the new amount.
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
   returning type into v_type;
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
  elsif v_type = 'income' then
    update public.income_sources
       set amount = p_amount, received_date = p_date
     where transaction_id = p_transaction_id and user_id = auth.uid();
  end if;
end;
$$;

-- ============================================================
-- 20261129000000_onboarding_goal.sql
-- ============================================================
-- SaveFirst v4 (2026-11-29): an optional first goal in onboarding (step 3, after Savings). Re-runnable.
--
-- Same as complete_onboarding in 20261120000000_settings_v2, plus p_goal: { name, target,
-- target_date? }. Skipping the step sends null and creates no goal; a setup left half-way saves
-- nothing, because everything is saved by this one call on the last step.

drop function if exists public.complete_onboarding(bigint, smallint, smallint, jsonb, jsonb);
create or replace function public.complete_onboarding(
  p_take_home_pay bigint,
  p_pay_day smallint,
  p_savings_pct smallint,
  p_bills jsonb default '[]'::jsonb,
  p_categories jsonb default '[]'::jsonb,
  p_goal jsonb default null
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

  insert into public.user_settings (user_id, take_home_pay, month_start_day, savings_pct, onboarded_at)
  values (v_user, p_take_home_pay, coalesce(p_pay_day, 1), p_savings_pct, now())
  on conflict (user_id) do update
    set take_home_pay = excluded.take_home_pay,
        month_start_day = excluded.month_start_day,
        savings_pct = excluded.savings_pct,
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
    from (values ('salary', p_take_home_pay), ('payday', coalesce(p_pay_day, 1)::bigint), ('save_pct', p_savings_pct::bigint)) as f(field, value)
   where f.value is not null;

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
grant execute on function public.complete_onboarding(bigint, smallint, smallint, jsonb, jsonb, jsonb) to authenticated;

-- ============================================================
-- 20261130000000_goal_tools.sql
-- ============================================================
-- SaveFirst v4 (2026-11-30): goal tools for handoff v4 §2 / §2b / §9. Re-runnable.
--
-- unsplit_goal: Undo for a split. The sub-goals' money goes back onto the main goal and the sub-goals
--   are removed, so the goal is as it was before split_goal.
-- delete_goal: deletes a goal (and its sub-goals and their contributions) and returns what it removed,
--   so the app can offer Undo. Past savings transfers stay in the ledger, as before.
-- restore_rows: puts a snapshot back (goals, then goal contributions), for that Undo.
--   shortcut: goals and contributions only; the ledger tools (Step 4) add transactions.

-- ---------------------------------------------------------------- unsplit_goal
-- p_target_amount / p_original_amount: the main goal's own target before the split (the app has it).
-- Each sub-goal's contributions are merged back per transfer and date, so a transfer split across
-- sub-goals becomes one contribution again.
create or replace function public.unsplit_goal(p_goal_id uuid, p_target_amount bigint, p_original_amount bigint default null)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  p savings_goals;
  v_saved bigint;
  v_rows jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into p from savings_goals where id = p_goal_id and user_id = auth.uid() for update;
  if not found then raise exception 'Goal not found'; end if;
  if not exists (select 1 from savings_goals where parent_id = p.id) then raise exception 'This goal has no sub-goals'; end if;
  if p_target_amount is null or p_target_amount <= 0
     or (p.original_currency is not null and coalesce(p_original_amount, 0) <= 0) then
    raise exception 'The goal''s target must be more than zero';
  end if;

  select coalesce(sum(saved_before), 0) into v_saved from savings_goals where parent_id = p.id;
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into v_rows from (
    select c.transaction_id, sum(c.amount) as amount, c.date, min(c.created_at) as created_at
      from goal_contributions c join savings_goals g on g.id = c.goal_id
     where g.parent_id = p.id
     group by c.transaction_id, c.date
  ) x;

  -- Sub-goals go first (their contributions with them): a goal with sub-goals takes no money.
  delete from savings_goals where parent_id = p.id;
  update savings_goals
     set saved_before = v_saved,
         target_amount = p_target_amount,
         original_amount = case when original_currency is not null then p_original_amount end
   where id = p.id;
  insert into goal_contributions (user_id, goal_id, transaction_id, amount, date, created_at)
  select p.user_id, p.id, (e->>'transaction_id')::uuid, (e->>'amount')::bigint, (e->>'date')::date, (e->>'created_at')::timestamptz
    from jsonb_array_elements(v_rows) e;
end;
$$;
grant execute on function public.unsplit_goal(uuid, bigint, bigint) to authenticated;

-- ---------------------------------------------------------------- delete_goal
-- Returns { savings_goals: [...], goal_contributions: [...] }: every row it deletes, main goal first.
create or replace function public.delete_goal(p_goal_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if not exists (select 1 from savings_goals where id = p_goal_id and user_id = auth.uid()) then
    raise exception 'Goal not found';
  end if;
  select jsonb_build_object(
    'savings_goals', coalesce((
      select jsonb_agg(to_jsonb(g) order by g.parent_id is not null, g.created_at)
        from savings_goals g
       where g.user_id = auth.uid() and (g.id = p_goal_id or g.parent_id = p_goal_id)), '[]'::jsonb),
    'goal_contributions', coalesce((
      select jsonb_agg(to_jsonb(c))
        from goal_contributions c join savings_goals g on g.id = c.goal_id
       where c.user_id = auth.uid() and (g.id = p_goal_id or g.parent_id = p_goal_id)), '[]'::jsonb)
  ) into v;
  delete from savings_goals where id = p_goal_id and user_id = auth.uid();
  return v;
end;
$$;
grant execute on function public.delete_goal(uuid) to authenticated;

-- ---------------------------------------------------------------- restore_rows
-- Re-inserts a snapshot as it was (same ids and dates), always as the signed-in user. Goals without a
-- main goal in the snapshot go first, then sub-goals, then contributions, one row at a time so each
-- goal trigger sees the rows before it. All or nothing.
create or replace function public.restore_rows(p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  e jsonb;
  v_me jsonb := jsonb_build_object('user_id', auth.uid());
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if jsonb_typeof(p_rows) is distinct from 'object' then raise exception 'Nothing to restore'; end if;
  for e in
    select x from jsonb_array_elements(coalesce(p_rows->'savings_goals', '[]'::jsonb)) x
     order by x->>'parent_id' is not null
  loop
    insert into savings_goals select (jsonb_populate_record(null::savings_goals, e || v_me)).*;
  end loop;
  for e in select x from jsonb_array_elements(coalesce(p_rows->'goal_contributions', '[]'::jsonb)) x loop
    insert into goal_contributions select (jsonb_populate_record(null::goal_contributions, e || v_me)).*;
  end loop;
end;
$$;
grant execute on function public.restore_rows(jsonb) to authenticated;

-- ============================================================
-- 20261201000000_ledger_tools.sql
-- ============================================================
-- SaveFirst v4 (2026-12-01): ledger tools for handoff v4 §6 / §7. Re-runnable.
--
-- Split expenses: transactions.split = [{ category_id, amount }] (2-5 parts, base minor units, one
--   category each, adding up to the amount). category_id keeps the first part's category for older
--   queries; every spend total sums each part into its own category (lib/split.mjs categoryParts).
--   A new amount rescales the parts (the last part absorbs rounding); a new category ends the split.
-- Bulk edit: bulk_set_category, bulk_set_method and bulk_delete, one transaction each, each
--   returning what it changed so restore_fields / restore_rows can undo it.

alter table public.transactions add column if not exists split jsonb;

-- True when p_split is a valid split of p_amount. Bad JSON values raise instead of returning false.
create or replace function public.split_is_valid(p_split jsonb, p_amount bigint)
returns boolean
language sql
immutable
set search_path = public
as $$
  select jsonb_typeof(p_split) = 'array'
     and jsonb_array_length(p_split) between 2 and 5
     and not exists (
       select 1 from jsonb_array_elements(p_split) e
        where jsonb_typeof(e) <> 'object'
           or coalesce(e->>'category_id', '') = ''
           or coalesce((e->>'amount')::numeric, 0) <= 0
           or (e->>'amount')::numeric <> trunc((e->>'amount')::numeric))
     and (select count(distinct e->>'category_id') from jsonb_array_elements(p_split) e) = jsonb_array_length(p_split)
     and (select sum((e->>'amount')::numeric) from jsonb_array_elements(p_split) e) = p_amount
$$;

alter table public.transactions drop constraint if exists transactions_split_check;
alter table public.transactions add constraint transactions_split_check
  check (split is null or (type = 'expense' and not coalesce(from_reserve, false) and public.split_is_valid(split, amount)));

-- Before a row is written: an edit keeps the split in step (new amount: rescaled; new category,
-- type or a reserve payment: no split), and a split row's categories must be the user's own.
create or replace function public.transaction_split()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_e jsonb;
  v_parts jsonb := '[]'::jsonb;
  v_n int;
  v_i int := 0;
  v_used bigint := 0;
  v_a bigint;
begin
  if tg_op = 'UPDATE' and new.split is not null and new.split is not distinct from old.split then
    if new.type <> 'expense' or coalesce(new.from_reserve, false) or new.category_id is distinct from old.category_id then
      new.split := null;
    elsif new.amount <> old.amount then
      v_n := jsonb_array_length(new.split);
      for v_e in select x from jsonb_array_elements(new.split) x loop
        v_i := v_i + 1;
        v_a := case when v_i = v_n then new.amount - v_used
                    else floor((v_e->>'amount')::numeric * new.amount / old.amount)::bigint end;
        v_used := v_used + v_a;
        v_parts := v_parts || jsonb_build_array(jsonb_set(v_e, '{amount}', to_jsonb(v_a)));
      end loop;
      new.split := v_parts;
    end if;
  end if;
  if new.split is not null and jsonb_typeof(new.split) = 'array' then
    if exists (
      select 1 from jsonb_array_elements(new.split) e
       where not exists (select 1 from categories c
                          where c.id::text = e->>'category_id' and c.user_id = new.user_id)
    ) then
      raise exception 'Category not found';
    end if;
    new.category_id := (new.split->0->>'category_id')::uuid;
  end if;
  return new;
end;
$$;
drop trigger if exists transactions_split on public.transactions;
create trigger transactions_split before insert or update on public.transactions
  for each row execute procedure public.transaction_split();

-- ---------------------------------------------------------------- bulk edit
-- What a bulk change may touch, as it was: the undo for bulk_set_category and bulk_set_method.
create or replace function public.ledger_fields(p_ids uuid[])
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'category_id', category_id, 'split', split,
                                               'payment_method', payment_method, 'card_id', card_id)), '[]'::jsonb)
    from transactions where id = any(p_ids) and user_id = auth.uid()
$$;

-- Moves the selected expenses (not reserve payments) to one category; any split ends.
create or replace function public.bulk_set_category(p_ids uuid[], p_category_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_ids uuid[];
  v jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if not exists (select 1 from categories where id = p_category_id and user_id = auth.uid()) then
    raise exception 'Category not found';
  end if;
  select array_agg(id) into v_ids from transactions
   where id = any(p_ids) and user_id = auth.uid() and type = 'expense' and not coalesce(from_reserve, false);
  v := ledger_fields(coalesce(v_ids, '{}'));
  update transactions set category_id = p_category_id, split = null where id = any(v_ids);
  return v;
end;
$$;

-- Sets how the selected expenses were paid (p_card_id: which card, for credit_card).
create or replace function public.bulk_set_method(p_ids uuid[], p_method text, p_card_id uuid default null)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_ids uuid[];
  v jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select array_agg(id) into v_ids from transactions
   where id = any(p_ids) and user_id = auth.uid() and type = 'expense';
  v := ledger_fields(coalesce(v_ids, '{}'));
  update transactions
     set payment_method = p_method,
         card_id = case when p_method = 'credit_card' then p_card_id end
   where id = any(v_ids);
  return v;
end;
$$;

-- Undo for the two above: puts each row's fields back as ledger_fields saw them.
create or replace function public.restore_fields(p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  update transactions t
     set category_id = r.category_id, split = r.split, payment_method = r.payment_method, card_id = r.card_id
    from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb))
         as r(id uuid, category_id uuid, split jsonb, payment_method text, card_id uuid)
   where t.id = r.id and t.user_id = auth.uid();
end;
$$;

-- Deletes the selected entries; returns them with their linked income sources and goal
-- contributions (deleted with them), for restore_rows.
create or replace function public.bulk_delete(p_ids uuid[])
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select jsonb_build_object(
    'transactions', coalesce((select jsonb_agg(to_jsonb(t)) from transactions t
                               where t.id = any(p_ids) and t.user_id = auth.uid()), '[]'::jsonb),
    'income_sources', coalesce((select jsonb_agg(to_jsonb(i)) from income_sources i
                                 where i.transaction_id = any(p_ids) and i.user_id = auth.uid()), '[]'::jsonb),
    'goal_contributions', coalesce((select jsonb_agg(to_jsonb(c)) from goal_contributions c
                                     where c.transaction_id = any(p_ids) and c.user_id = auth.uid()), '[]'::jsonb)
  ) into v;
  delete from transactions where id = any(p_ids) and user_id = auth.uid();
  return v;
end;
$$;

grant execute on function public.ledger_fields(uuid[]) to authenticated;
grant execute on function public.bulk_set_category(uuid[], uuid) to authenticated;
grant execute on function public.bulk_set_method(uuid[], text, uuid) to authenticated;
grant execute on function public.restore_fields(jsonb) to authenticated;
grant execute on function public.bulk_delete(uuid[]) to authenticated;

-- ---------------------------------------------------------------- restore_rows
-- Same as in 20261130000000_goal_tools, plus transactions and income sources (bulk_delete's
-- snapshot). Order: goals, transactions, income sources, goal contributions.
create or replace function public.restore_rows(p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  e jsonb;
  v_me jsonb := jsonb_build_object('user_id', auth.uid());
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if jsonb_typeof(p_rows) is distinct from 'object' then raise exception 'Nothing to restore'; end if;
  for e in
    select x from jsonb_array_elements(coalesce(p_rows->'savings_goals', '[]'::jsonb)) x
     order by x->>'parent_id' is not null
  loop
    insert into savings_goals select (jsonb_populate_record(null::savings_goals, e || v_me)).*;
  end loop;
  for e in select x from jsonb_array_elements(coalesce(p_rows->'transactions', '[]'::jsonb)) x loop
    insert into transactions select (jsonb_populate_record(null::transactions, e || v_me)).*;
  end loop;
  for e in select x from jsonb_array_elements(coalesce(p_rows->'income_sources', '[]'::jsonb)) x loop
    insert into income_sources select (jsonb_populate_record(null::income_sources, e || v_me)).*;
  end loop;
  for e in select x from jsonb_array_elements(coalesce(p_rows->'goal_contributions', '[]'::jsonb)) x loop
    insert into goal_contributions select (jsonb_populate_record(null::goal_contributions, e || v_me)).*;
  end loop;
end;
$$;
grant execute on function public.restore_rows(jsonb) to authenticated;

-- ============================================================
-- 20261202000000_cycle_rollover.sql
-- ============================================================
-- SaveFirst v4 (2026-12-02): end-of-cycle review and rollover (handoff v4 §8, as agreed in
-- plans/v4-handoff-plan.md). Re-runnable.
--
-- The cycle's leftover (the old cycle's real safe to spend at payday, when above 0) is placed in full:
-- carry + savings + goals = leftover. The review (cycle_reviews) saves the split as proportions
-- (basis points adding up to 10000) and any limit changes; at payday the cycle-rollover job applies
-- them to the actual leftover (apply_cycle_rollover) and records what it did (cycle_rollovers), which
-- the Dashboard shows once. No review for a cycle: the last review's split, else carry it all.
--
-- Carry: one carry_over entry dated the old cycle's last day, counting from the next cycle's first
-- day (counts_from): it lowers the old cycle's safe to spend and raises the new one's.
-- Savings and goals: savings transfers with source 'rollover' (goals with a contribution), which
-- count outside the savings target, like windfall savings.

-- ---------------------------------------------------------------- carry_over entries
alter table public.transactions drop constraint if exists transactions_type_check;
alter table public.transactions add constraint transactions_type_check
  check (type in ('expense', 'income', 'savings_transfer', 'reserve_transfer', 'card_payment', 'carry_over'));
alter table public.transactions drop constraint if exists transactions_counts_from_check;
alter table public.transactions add constraint transactions_counts_from_check
  check (counts_from is null
         or (type = 'income' and counts_from > date and counts_from <= date + 5)
         or (type = 'carry_over' and counts_from = date + 1));
alter table public.transactions drop constraint if exists transactions_carry_over_check;
alter table public.transactions add constraint transactions_carry_over_check
  check (type <> 'carry_over' or (amount > 0 and counts_from is not null and category_id is null and payment_method is null));

-- ---------------------------------------------------------------- reviews
create table if not exists public.cycle_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- The last day of the cycle reviewed.
  cycle_end date not null,
  -- { carry, savings, goals: [{ goal_id, share }] } in basis points, adding up to 10000.
  rule jsonb not null,
  -- Limit changes for the next cycle: [{ category_id, monthly_limit }].
  limits jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, cycle_end)
);

create or replace function public.rollover_rule_ok(p_rule jsonb)
returns boolean
language sql
immutable
set search_path = public
as $$
  select jsonb_typeof(p_rule) = 'object'
     and coalesce((p_rule->>'carry')::int, 0) >= 0
     and coalesce((p_rule->>'savings')::int, 0) >= 0
     and jsonb_typeof(coalesce(p_rule->'goals', '[]'::jsonb)) = 'array'
     and not exists (select 1 from jsonb_array_elements(coalesce(p_rule->'goals', '[]'::jsonb)) g
                      where coalesce(g->>'goal_id', '') = '' or coalesce((g->>'share')::int, 0) <= 0)
     and coalesce((p_rule->>'carry')::int, 0) + coalesce((p_rule->>'savings')::int, 0)
       + coalesce((select sum((g->>'share')::int) from jsonb_array_elements(coalesce(p_rule->'goals', '[]'::jsonb)) g), 0) = 10000
$$;
alter table public.cycle_reviews drop constraint if exists cycle_reviews_rule_check;
alter table public.cycle_reviews add constraint cycle_reviews_rule_check check (public.rollover_rule_ok(rule));
alter table public.cycle_reviews drop constraint if exists cycle_reviews_limits_check;
alter table public.cycle_reviews add constraint cycle_reviews_limits_check check (jsonb_typeof(limits) = 'array');

alter table public.cycle_reviews enable row level security;
drop policy if exists "Users manage their own cycle reviews" on public.cycle_reviews;
create policy "Users manage their own cycle reviews" on public.cycle_reviews
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- what payday did
create table if not exists public.cycle_rollovers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  cycle_end date not null,
  leftover bigint not null check (leftover >= 0),
  carried bigint not null default 0 check (carried >= 0),
  saved bigint not null default 0 check (saved >= 0),
  -- [{ goal_id, amount }]
  to_goals jsonb not null default '[]'::jsonb,
  rule_source text not null check (rule_source in ('review', 'last', 'default')),
  limits_applied int not null default 0,
  seen_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, cycle_end)
);
alter table public.cycle_rollovers enable row level security;
drop policy if exists "Users read their own rollovers" on public.cycle_rollovers;
create policy "Users read their own rollovers" on public.cycle_rollovers
  for select using (auth.uid() = user_id);
-- The Dashboard notice marks it seen; nothing else is changed by the user.
drop policy if exists "Users mark their own rollovers seen" on public.cycle_rollovers;
create policy "Users mark their own rollovers seen" on public.cycle_rollovers
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke insert, update, delete on public.cycle_rollovers from authenticated;
grant select on public.cycle_rollovers to authenticated;
grant update (seen_at) on public.cycle_rollovers to authenticated;

-- ---------------------------------------------------------------- apply_cycle_rollover
-- Run by the cycle-rollover job (service role) once per user and cycle: records the rollover and
-- places the leftover as worked out by the app (lib/rollover.mjs), then applies the review's limits
-- (p_limits: the review's own, never a reused one). A second call for the same cycle does nothing
-- and returns false. Every part must be placed: carry + savings + goals = leftover.
create or replace function public.apply_cycle_rollover(
  p_user uuid,
  p_cycle_end date,
  p_leftover bigint,
  p_carried bigint,
  p_saved bigint,
  p_goals jsonb,
  p_rule_source text,
  p_limits jsonb default '[]'::jsonb,
  p_note text default null
)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  g jsonb;
  v_tx uuid;
  v_n int := 0;
begin
  if p_leftover < 0 or p_carried < 0 or p_saved < 0
     or exists (select 1 from jsonb_array_elements(coalesce(p_goals, '[]'::jsonb)) e where (e->>'amount')::bigint <= 0)
     or p_carried + p_saved + coalesce((select sum((e->>'amount')::bigint) from jsonb_array_elements(coalesce(p_goals, '[]'::jsonb)) e), 0) <> p_leftover then
    raise exception 'The leftover doesn''t add up';
  end if;

  insert into cycle_rollovers (user_id, cycle_end, leftover, carried, saved, to_goals, rule_source)
  values (p_user, p_cycle_end, p_leftover, p_carried, p_saved, coalesce(p_goals, '[]'::jsonb), p_rule_source)
  on conflict (user_id, cycle_end) do nothing;
  if not found then return false; end if;

  if p_carried > 0 then
    insert into transactions (user_id, type, amount, date, counts_from, note, source)
    values (p_user, 'carry_over', p_carried, p_cycle_end, p_cycle_end + 1, p_note, 'rollover');
  end if;
  if p_saved > 0 then
    insert into transactions (user_id, type, amount, date, note, source)
    values (p_user, 'savings_transfer', p_saved, p_cycle_end, p_note, 'rollover');
  end if;
  for g in select x from jsonb_array_elements(coalesce(p_goals, '[]'::jsonb)) x loop
    if not exists (select 1 from savings_goals where id = (g->>'goal_id')::uuid and user_id = p_user) then
      raise exception 'Goal not found';
    end if;
    insert into transactions (user_id, type, amount, date, note, source)
    values (p_user, 'savings_transfer', (g->>'amount')::bigint, p_cycle_end, p_note, 'rollover')
    returning id into v_tx;
    insert into goal_contributions (user_id, goal_id, transaction_id, amount, date)
    values (p_user, (g->>'goal_id')::uuid, v_tx, (g->>'amount')::bigint, p_cycle_end);
  end loop;

  update categories c
     set monthly_limit = (l->>'monthly_limit')::bigint
    from jsonb_array_elements(coalesce(p_limits, '[]'::jsonb)) l
   where c.id = (l->>'category_id')::uuid and c.user_id = p_user and (l->>'monthly_limit')::bigint >= 0;
  get diagnostics v_n = row_count;
  update cycle_rollovers set limits_applied = v_n where user_id = p_user and cycle_end = p_cycle_end;
  return true;
end;
$$;
revoke execute on function public.apply_cycle_rollover(uuid, date, bigint, bigint, bigint, jsonb, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.apply_cycle_rollover(uuid, date, bigint, bigint, bigint, jsonb, text, jsonb, text) to service_role;

-- ============================================================
-- 20261203000000_card_required.sql
-- ============================================================
-- SaveFirst v5 Phase 0a (plans/v5-handoff-plan.md): every credit-card expense names its card.
-- Re-runnable.
--
-- Until now set_entry_card filled the card only when the user had exactly one live card; with none,
-- or with several and no choice, card spend was saved untagged and counted toward no bill. Now it
-- is refused, the same way an untagged card payment already was. Recurring items follow the same
-- rule. CSV import takes an optional card_id per row (the app asks which card when the file has
-- credit-card rows without one).

-- ---------------------------------------------------------------- existing untagged card spend
-- Hosted data is test data: give untagged card spend the user's only card (live first, else any);
-- with no card or several, the method becomes 'other' (set_entry_card then clears the card).
with only_card as (
  select user_id,
         coalesce(case when count(*) filter (where archived_at is null) = 1
                       then min(id::text) filter (where archived_at is null) end,
                  case when count(*) = 1 then min(id::text) end)::uuid as card_id
    from public.credit_cards
   group by user_id
)
update public.transactions t
   set card_id = o.card_id
  from only_card o
 where o.user_id = t.user_id and o.card_id is not null
   and t.type = 'expense' and t.payment_method = 'credit_card' and t.card_id is null;
update public.transactions
   set payment_method = 'other'
 where type = 'expense' and payment_method = 'credit_card' and card_id is null;

with only_card as (
  select user_id,
         coalesce(case when count(*) filter (where archived_at is null) = 1
                       then min(id::text) filter (where archived_at is null) end,
                  case when count(*) = 1 then min(id::text) end)::uuid as card_id
    from public.credit_cards
   group by user_id
)
update public.recurring_items r
   set card_id = o.card_id
  from only_card o
 where o.user_id = r.user_id and o.card_id is not null
   and r.type = 'expense' and r.payment_method = 'credit_card' and r.card_id is null;
update public.recurring_items
   set payment_method = 'other'
 where type = 'expense' and payment_method = 'credit_card' and card_id is null;

-- ---------------------------------------------------------------- set_entry_card
-- Same as 20261127000000_card_tracker, plus: credit-card spend with no card (none given and not
-- exactly one live card to fill in) is refused. A card given explicitly may be an archived one, so
-- history and recurring items on an archived card keep working.
create or replace function public.set_entry_card()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_only uuid;
begin
  if new.type = 'card_payment' or (new.type = 'expense' and new.payment_method = 'credit_card') then
    if new.card_id is null then
      select min(c.id::text)::uuid into v_only from credit_cards c
       where c.user_id = new.user_id and c.archived_at is null
      having count(*) = 1;
      new.card_id := v_only;
    elsif not exists (select 1 from credit_cards c where c.id = new.card_id and c.user_id = new.user_id) then
      raise exception 'Unknown card';
    end if;
    if new.card_id is null then
      if new.type = 'card_payment' then raise exception 'Choose which card this bill was for'; end if;
      raise exception 'Choose which card this was on';
    end if;
  else
    new.card_id := null;
  end if;
  return new;
end;
$$;
drop trigger if exists transactions_set_card on public.transactions;
create trigger transactions_set_card before insert or update of type, payment_method, card_id on public.transactions
  for each row execute procedure public.set_entry_card();
drop trigger if exists recurring_items_set_card on public.recurring_items;
create trigger recurring_items_set_card before insert or update of type, payment_method, card_id on public.recurring_items
  for each row execute procedure public.set_entry_card();

-- ---------------------------------------------------------------- CSV import
-- Same as 20261127000000_card_tracker, plus an optional card_id per row for credit-card spend and
-- card payments (set_entry_card checks it is the user's).
create or replace function public.import_transactions(p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  r jsonb;
  v_date date;
  v_type text;
  v_amount bigint;
  v_note text;
  v_cat uuid;
  v_method text;
  v_card uuid;
  v_added int := 0;
  v_dupes int := 0;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Nothing to import';
  end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'Import at most 5,000 entries at a time'; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    v_type := r->>'type';
    if v_type is null or v_type not in ('expense', 'income', 'card_payment') then
      raise exception 'Only expenses, income and card payments can be imported';
    end if;
    begin
      v_date := (r->>'date')::date;
      v_amount := (r->>'amount')::bigint;
    exception when others then
      raise exception 'Every entry needs a date and an amount';
    end;
    if v_date is null or v_amount is null or v_amount <= 0 then raise exception 'Every entry needs a date and an amount'; end if;
    v_note := nullif(left(btrim(r->>'note'), 500), '');
    v_method := case when v_type = 'expense' then nullif(btrim(r->>'payment_method'), '') end;
    if v_method is not null and v_method not in ('upi', 'debit_card', 'credit_card', 'cash', 'other') then
      raise exception 'Unknown payment method %', v_method;
    end if;
    begin
      v_card := case when v_type = 'card_payment' or v_method = 'credit_card'
                     then nullif(btrim(r->>'card_id'), '')::uuid end;
    exception when others then
      raise exception 'Unknown card';
    end;
    v_cat := null;
    if v_type = 'expense' and nullif(btrim(r->>'category'), '') is not null then
      select id into v_cat from categories
       where user_id = v_user and lower(name) = lower(btrim(r->>'category'))
       order by is_active desc limit 1;
      if v_cat is null then raise exception 'No category called %', btrim(r->>'category'); end if;
    end if;

    if exists (select 1 from transactions t
                where t.user_id = v_user and t.date = v_date and t.type = v_type and t.amount = v_amount
                  and t.category_id is not distinct from v_cat and coalesce(t.note, '') = coalesce(v_note, '')) then
      v_dupes := v_dupes + 1;
    else
      insert into transactions (user_id, category_id, amount, type, date, note, source, payment_method, card_id)
      values (v_user, v_cat, v_amount, v_type, v_date, v_note, 'import', v_method, v_card);
      v_added := v_added + 1;
    end if;
  end loop;
  return jsonb_build_object('added', v_added, 'duplicates', v_dupes);
end;
$$;
grant execute on function public.import_transactions(jsonb) to authenticated;


-- ============================================================
-- 20261204000000_backdating.sql
-- ============================================================
-- SaveFirst v5 Phase 0b (plans/v5-handoff-plan.md): entries may be dated in the previous cycle;
-- anything older is locked. Re-runnable.
--
-- Approach A: once a cycle's leftover was placed at payday (apply_cycle_rollover), that split is
-- never redone. A later add, edit or delete in that cycle changes this cycle's safe to spend by the
-- same amount instead. The app works the difference out (rollover.mjs lastCycleChange) by building
-- the old cycle twice, from its entries now and from the entries as they were at payday, with the
-- same categories, plan and recurring items, so only entry changes count. That snapshot is stored
-- here (cycle_rollovers.entries).
--
-- The lock: the previous cycle starts the day after the second-latest rollover's cycle_end, so an
-- entry dated on or before that day can't be added, changed or deleted by the user. With fewer
-- than two rollovers (a new account) nothing is locked. Jobs (no signed-in user) and account
-- deletion are not checked. Payday's own carry and savings rows can't be changed by the user either: changing
-- them would move money between the two cycles without anything being spent.

-- ---------------------------------------------------------------- the payday snapshot
alter table public.cycle_rollovers add column if not exists entries jsonb not null default '[]'::jsonb;

-- Rows that can bear on a cycle: its own dates plus early pay and carry dated up to 6 days before
-- its first day. Cycles are at most about two months long, so 70 days before its last day covers
-- them; extra older rows are ignored by the model.
create or replace function public.cycle_entries(p_user uuid, p_cycle_end date)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.date, t.created_at), '[]'::jsonb)
    from transactions t
   where t.user_id = p_user and t.date between p_cycle_end - 70 and p_cycle_end
$$;
revoke execute on function public.cycle_entries(uuid, date) from public, anon, authenticated;
grant execute on function public.cycle_entries(uuid, date) to service_role;

-- Rollovers made before this migration: their snapshot is today's entries, so nothing changes.
update public.cycle_rollovers r
   set entries = public.cycle_entries(r.user_id, r.cycle_end)
 where r.entries = '[]'::jsonb;

-- Same as 20261202000000_cycle_rollover, plus: the cycle's entries (with payday's own rows) are
-- kept on the rollover.
create or replace function public.apply_cycle_rollover(
  p_user uuid,
  p_cycle_end date,
  p_leftover bigint,
  p_carried bigint,
  p_saved bigint,
  p_goals jsonb,
  p_rule_source text,
  p_limits jsonb default '[]'::jsonb,
  p_note text default null
)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  g jsonb;
  v_tx uuid;
  v_n int := 0;
begin
  if p_leftover < 0 or p_carried < 0 or p_saved < 0
     or exists (select 1 from jsonb_array_elements(coalesce(p_goals, '[]'::jsonb)) e where (e->>'amount')::bigint <= 0)
     or p_carried + p_saved + coalesce((select sum((e->>'amount')::bigint) from jsonb_array_elements(coalesce(p_goals, '[]'::jsonb)) e), 0) <> p_leftover then
    raise exception 'The leftover doesn''t add up';
  end if;

  insert into cycle_rollovers (user_id, cycle_end, leftover, carried, saved, to_goals, rule_source)
  values (p_user, p_cycle_end, p_leftover, p_carried, p_saved, coalesce(p_goals, '[]'::jsonb), p_rule_source)
  on conflict (user_id, cycle_end) do nothing;
  if not found then return false; end if;

  if p_carried > 0 then
    insert into transactions (user_id, type, amount, date, counts_from, note, source)
    values (p_user, 'carry_over', p_carried, p_cycle_end, p_cycle_end + 1, p_note, 'rollover');
  end if;
  if p_saved > 0 then
    insert into transactions (user_id, type, amount, date, note, source)
    values (p_user, 'savings_transfer', p_saved, p_cycle_end, p_note, 'rollover');
  end if;
  for g in select x from jsonb_array_elements(coalesce(p_goals, '[]'::jsonb)) x loop
    if not exists (select 1 from savings_goals where id = (g->>'goal_id')::uuid and user_id = p_user) then
      raise exception 'Goal not found';
    end if;
    insert into transactions (user_id, type, amount, date, note, source)
    values (p_user, 'savings_transfer', (g->>'amount')::bigint, p_cycle_end, p_note, 'rollover')
    returning id into v_tx;
    insert into goal_contributions (user_id, goal_id, transaction_id, amount, date)
    values (p_user, (g->>'goal_id')::uuid, v_tx, (g->>'amount')::bigint, p_cycle_end);
  end loop;

  update categories c
     set monthly_limit = (l->>'monthly_limit')::bigint
    from jsonb_array_elements(coalesce(p_limits, '[]'::jsonb)) l
   where c.id = (l->>'category_id')::uuid and c.user_id = p_user and (l->>'monthly_limit')::bigint >= 0;
  get diagnostics v_n = row_count;
  update cycle_rollovers set limits_applied = v_n, entries = cycle_entries(p_user, p_cycle_end)
   where user_id = p_user and cycle_end = p_cycle_end;
  return true;
end;
$$;
revoke execute on function public.apply_cycle_rollover(uuid, date, bigint, bigint, bigint, jsonb, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.apply_cycle_rollover(uuid, date, bigint, bigint, bigint, jsonb, text, jsonb, text) to service_role;

-- ---------------------------------------------------------------- the lock
-- The last locked day for a user (the second-latest rollover's cycle_end), or null.
create or replace function public.locked_through(p_user uuid)
returns date
language sql
stable
security invoker
set search_path = public
as $$
  select cycle_end from cycle_rollovers where user_id = p_user order by cycle_end desc offset 1 limit 1
$$;
grant execute on function public.locked_through(uuid) to authenticated, service_role;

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
drop trigger if exists transactions_guard_locked on public.transactions;
create trigger transactions_guard_locked before insert or update or delete on public.transactions
  for each row execute procedure public.guard_locked_entries();

-- Same as 20261119000000_cycle_settings, plus: the cascade passes the lock.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  perform set_config('savefirst.bypass', 'on', true);
  delete from auth.users where id = auth.uid();
  perform set_config('savefirst.bypass', 'off', true);
end;
$$;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;


-- ============================================================
-- 20261204100000_import_cards.sql
-- ============================================================
-- SaveFirst v5 Phase 0 (plans/v5-handoff-plan.md, handoff §7): CSV import with a Cards step.
-- Re-runnable.
--
-- import_transactions(p_rows, p_cards): p_cards are new credit cards made in the Cards step
-- ([{ key, name, statement_day, due_day }]); a row names its card with card_id (a card the user
-- has) or card_new (a key into p_cards). Cards and entries go in together, or nothing does.
-- Imported entries may be older than last cycle (the file is history): the import passes the lock
-- for its own inserts; those entries are then read-only like any other old entry.

drop function if exists public.import_transactions(jsonb);

create or replace function public.import_transactions(p_rows jsonb, p_cards jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  r jsonb;
  c jsonb;
  v_date date;
  v_type text;
  v_amount bigint;
  v_note text;
  v_cat uuid;
  v_method text;
  v_card uuid;
  v_new jsonb := '{}'::jsonb;
  v_id uuid;
  v_added int := 0;
  v_dupes int := 0;
  v_cards int := 0;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Nothing to import';
  end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'Import at most 5,000 entries at a time'; end if;

  for c in select * from jsonb_array_elements(coalesce(p_cards, '[]'::jsonb)) loop
    if nullif(btrim(c->>'key'), '') is null then raise exception 'Every new card needs a key'; end if;
    insert into credit_cards (user_id, name, statement_day, due_day)
    values (v_user, btrim(c->>'name'), (c->>'statement_day')::smallint, (c->>'due_day')::smallint)
    returning id into v_id;
    v_new := v_new || jsonb_build_object(c->>'key', v_id);
    v_cards := v_cards + 1;
  end loop;

  perform set_config('savefirst.bypass', 'on', true);
  for r in select * from jsonb_array_elements(p_rows) loop
    v_type := r->>'type';
    if v_type is null or v_type not in ('expense', 'income', 'card_payment') then
      raise exception 'Only expenses, income and card payments can be imported';
    end if;
    begin
      v_date := (r->>'date')::date;
      v_amount := (r->>'amount')::bigint;
    exception when others then
      raise exception 'Every entry needs a date and an amount';
    end;
    if v_date is null or v_amount is null or v_amount <= 0 then raise exception 'Every entry needs a date and an amount'; end if;
    v_note := nullif(left(btrim(r->>'note'), 500), '');
    v_method := case when v_type = 'expense' then nullif(btrim(r->>'payment_method'), '') end;
    if v_method is not null and v_method not in ('upi', 'debit_card', 'credit_card', 'cash', 'other') then
      raise exception 'Unknown payment method %', v_method;
    end if;
    v_card := null;
    if v_type = 'card_payment' or v_method = 'credit_card' then
      if nullif(btrim(r->>'card_new'), '') is not null then
        if not v_new ? (r->>'card_new') then raise exception 'Unknown card'; end if;
        v_card := (v_new->>(r->>'card_new'))::uuid;
      else
        begin
          v_card := nullif(btrim(r->>'card_id'), '')::uuid;
        exception when others then
          raise exception 'Unknown card';
        end;
      end if;
    end if;
    v_cat := null;
    if v_type = 'expense' and nullif(btrim(r->>'category'), '') is not null then
      select id into v_cat from categories
       where user_id = v_user and lower(name) = lower(btrim(r->>'category'))
       order by is_active desc limit 1;
      if v_cat is null then raise exception 'No category called %', btrim(r->>'category'); end if;
    end if;

    if exists (select 1 from transactions t
                where t.user_id = v_user and t.date = v_date and t.type = v_type and t.amount = v_amount
                  and t.category_id is not distinct from v_cat and coalesce(t.note, '') = coalesce(v_note, '')) then
      v_dupes := v_dupes + 1;
    else
      insert into transactions (user_id, category_id, amount, type, date, note, source, payment_method, card_id)
      values (v_user, v_cat, v_amount, v_type, v_date, v_note, 'import', v_method, v_card);
      v_added := v_added + 1;
    end if;
  end loop;
  perform set_config('savefirst.bypass', 'off', true);
  return jsonb_build_object('added', v_added, 'duplicates', v_dupes, 'cards', v_cards);
end;
$$;
grant execute on function public.import_transactions(jsonb, jsonb) to authenticated;


-- ============================================================
-- 20261205000000_savings_amount.sql
-- ============================================================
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

-- ============================================================
-- 20261206000000_account_balance.sql
-- ============================================================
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

-- ============================================================
-- 20261207000000_goal_use.sql
-- ============================================================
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

-- ============================================================
-- 20261207100000_goal_from_savings.sql
-- ============================================================
-- SaveFirst v5 (2026-12-02): add money to a goal from savings already held (earlier cycles).
-- Re-runnable.
--
-- record_goal_contribution gains p_from: 'cycle' (default, as before: a savings transfer that
-- counts toward this cycle's savings, and above the save-first amount comes off safe to spend)
-- or 'held' (savings from earlier cycles moved into the goal: a savings transfer with source
-- 'held_savings', shown in the ledger but leaving this cycle's figures and safe to spend alone).

drop function if exists public.record_goal_contribution(uuid, bigint, date, text);
create or replace function public.record_goal_contribution(
  p_goal_id uuid,
  p_amount bigint,
  p_date date default current_date,
  p_note text default null,
  p_from text default 'cycle'
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_tx uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Contribution must be positive'; end if;
  if coalesce(p_from, '') not in ('cycle', 'held') then raise exception 'Choose where the money comes from'; end if;
  if not exists (
    select 1 from public.savings_goals
    where id = p_goal_id and user_id = auth.uid()
  ) then
    raise exception 'Savings goal not found';
  end if;

  insert into public.transactions(user_id, amount, type, date, note, source)
  values(auth.uid(), p_amount, 'savings_transfer', coalesce(p_date, current_date), p_note,
         case when p_from = 'held' then 'held_savings' else 'manual' end)
  returning id into v_tx;

  insert into public.goal_contributions(user_id, goal_id, transaction_id, amount, date)
  values(auth.uid(), p_goal_id, v_tx, p_amount, coalesce(p_date, current_date));
end;
$$;
grant execute on function public.record_goal_contribution(uuid, bigint, date, text, text) to authenticated;

-- ============================================================
-- 20261208000000_investments.sql
-- ============================================================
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

-- ================================================================ 20261209000000_delete_investment.sql
-- Delete an investment as if it was never added: every entry its interest or closing made
-- (goal contributions go with them, on delete cascade), its interest rows, then the investment.
-- Money moving into or out of it is worked out from the row, so that goes too.
create or replace function public.delete_investment(p_inv uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if not exists (select 1 from investments where id = p_inv and user_id = auth.uid()) then
    raise exception 'Investment not found';
  end if;
  delete from transactions where user_id = auth.uid() and investment_id = p_inv;
  delete from investments where id = p_inv and user_id = auth.uid();
end;
$$;
grant execute on function public.delete_investment(uuid) to authenticated;

-- ================================================================ 20261210000000_remove_variable_reserve.sql
-- v5 §8 removals: variable pay, expected (on hold) income, Allocate windfall and the annual bills
-- reserve. Income is Salary or Other income, always received.
-- Old rows stay readable: received variable pay becomes other income, and past reserve_transfer /
-- from_reserve / windfall entries are kept (cycleModel still counts them, so history doesn't shift).

-- Income on hold never counted anywhere, and hosted data is test data: delete it.
delete from public.income_sources where status = 'expected';
update public.income_sources set type = 'other' where type = 'variable';
update public.recurring_items set income_type = 'other' where income_type = 'variable';

alter table public.income_sources alter column status set default 'received';
alter table public.income_sources drop constraint if exists income_sources_status_check;
alter table public.income_sources add constraint income_sources_status_check check (status = 'received');
alter table public.income_sources drop constraint if exists income_sources_type_check;
alter table public.income_sources add constraint income_sources_type_check check (type in ('salary', 'other'));
alter table public.recurring_items drop constraint if exists recurring_items_income_type_check;
alter table public.recurring_items add constraint recurring_items_income_type_check
  check (income_type in ('salary', 'other'));

-- The only thing that made reserve rows and received held income.
drop function if exists public.allocate_windfall(uuid, uuid, bigint, bigint, date, text, bigint);
drop function if exists public.allocate_windfall(uuid, uuid, bigint, bigint, date, text);

-- ================================================================ 20261211000000_bank_checked_at.sql
-- SaveFirst v5 (2026-12-02): when the bank figure was entered. Re-runnable.
--
-- The gap with the bank compares the bank figure with the entries the bank had seen: dated before
-- bank_date, or on it and logged by bank_checked_at. Entries logged after a check no longer show
-- as a gap.

alter table public.user_settings add column if not exists bank_checked_at timestamptz;
-- Checks saved before this: the last settings change is the best guess at when.
update public.user_settings set bank_checked_at = updated_at
 where bank_date is not null and bank_checked_at is null;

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
     set bank_amount = p_amount, bank_date = p_date, bank_checked_at = now(), updated_at = now()
   where user_id = auth.uid();
end;
$$;
grant execute on function public.set_bank_figure(bigint, date) to authenticated;

-- ================================================================ 20261212000000_money_split_investments.sql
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

-- ================================================================ 20261213000000_ledger_day_order.sql
-- v6 Phase 4 (plans/v6-handoff-plan.md D6): the ledger's order within a day.
--
-- day_pos: an entry's place among its day's entries, from 1. Null = never placed: those sit above
-- the placed ones, newest first (client/src/lib/dayOrder.mjs). It moves no money, so it isn't one
-- of the fields "Edited after payday" looks at.
alter table public.transactions add column if not exists day_pos int;

-- reorder_day: p_ids, in their new order, become positions 1..n on p_date. Every id must be the
-- caller's entry dated p_date, once. Entries of that day left out keep their place. The lock
-- (guard_locked_entries) refuses closed cycles and payday's own rows, so the whole call fails.
create or replace function public.reorder_day(p_date date, p_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_n int := coalesce(array_length(p_ids, 1), 0);
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if v_n = 0 then return; end if;
  if (select count(distinct i) from unnest(p_ids) as i) <> v_n then
    raise exception 'Each entry can appear once';
  end if;
  if (select count(*) from transactions where id = any(p_ids) and user_id = v_user and date = p_date) <> v_n then
    raise exception 'Entry not found';
  end if;
  update transactions t set day_pos = x.pos
    from unnest(p_ids) with ordinality as x(id, pos)
   where t.id = x.id and t.day_pos is distinct from x.pos::int;
end;
$$;
grant execute on function public.reorder_day(date, uuid[]) to authenticated;

-- ================================================================ 20261214000000_cash_in_hand.sql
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

-- ================================================================ 20261215000000_trips.sql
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

-- ================================================================ 20261216000000_trips_planned.sql
-- v6 handoff update (§7 "Multiple trips and auto-activation"): several open trips, planned ahead.
-- Re-runnable.
--
-- A trip's status comes from its dates (upcoming, active, finished); nothing has to switch it on, so
-- no cron. Open trips (ended_at null) can't overlap, so an expense always lands in one. Replaces D16:
-- a new trip no longer ends the active one. Cancel trip deletes a trip that hasn't been ended; its
-- entries go back to regular spending (their goal draw is put back), and restore_trip undoes that.

drop index if exists public.idx_trips_one_active;

-- The open trip (other than p_except) whose dates meet start..end, as the user-facing message.
create or replace function public.trip_overlap(p_start date, p_end date, p_except uuid)
returns text
language sql
stable
security invoker
set search_path = public
as $$
  select 'These dates overlap with ' || name || ' (' || to_char(start_date, 'FMDD Mon') || ' – '
         || to_char(end_date, 'FMDD Mon') || '). Trips can''t overlap, so expenses always land in one.'
    from trips
   where user_id = auth.uid() and ended_at is null and id is distinct from p_except
     and start_date <= p_end and end_date >= p_start
   order by start_date
   limit 1;
$$;
grant execute on function public.trip_overlap(date, date, uuid) to authenticated;

-- ---------------------------------------------------------------- add / edit a trip
-- p: { name, start_date, end_date, pre_from, fund, goal_id?, trip_limit?, people?, destination?,
-- currency?, kind?, notes? }. Refuses dates that overlap another open trip. Changing what an open
-- trip is paid from redraws its entries. Returns the id.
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
  v_clash text;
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
  if p_id is not null then
    select * into v_old from trips where id = p_id and user_id = v_user for update;
    if not found then raise exception 'Trip not found'; end if;
  end if;
  if p_id is null or v_old.ended_at is null then
    v_clash := trip_overlap((p->>'start_date')::date, (p->>'end_date')::date, p_id);
    if v_clash is not null then raise exception '%', v_clash; end if;
  end if;

  if p_id is null then
    insert into trips (user_id, name, start_date, end_date, pre_from, fund, goal_id, trip_limit, people,
                       destination, currency, kind, notes)
    values (v_user, btrim(p->>'name'), (p->>'start_date')::date, (p->>'end_date')::date, (p->>'pre_from')::date,
            v_fund, v_goal, case when v_fund = 'safe' then (p->>'trip_limit')::bigint end, v_people,
            nullif(btrim(p->>'destination'), ''), nullif(p->>'currency', ''), nullif(p->>'kind', ''),
            nullif(btrim(p->>'notes'), ''))
    returning id into v_id;
    return v_id;
  end if;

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

-- ---------------------------------------------------------------- Cancel trip
-- Deletes a trip that hasn't ended. Its expenses go back to regular spending (the goal draw put
-- back); repayments lose the trip with it. Returns what restore_trip needs to undo it.
create or replace function public.cancel_trip(p_trip uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  tr trips;
  v_ids jsonb;
  r record;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  select * into tr from trips where id = p_trip and user_id = v_user for update;
  if not found then raise exception 'Trip not found'; end if;
  if tr.ended_at is not null then raise exception 'This trip has already ended'; end if;
  select coalesce(jsonb_agg(id), '[]') into v_ids from transactions where trip_id = p_trip and user_id = v_user;
  for r in select id from transactions where trip_id = p_trip and user_id = v_user and type = 'expense' loop
    update transactions set trip_id = null where id = r.id;
    perform trip_draw(r.id);
  end loop;
  delete from trips where id = p_trip;
  return jsonb_build_object('trip', to_jsonb(tr), 'entries', v_ids);
end;
$$;
grant execute on function public.cancel_trip(uuid) to authenticated;

-- Undo of cancel_trip: the trip back as it was, its entries on it again (and drawn again).
create or replace function public.restore_trip(p jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  tr trips := jsonb_populate_record(null::trips, p->'trip');
  v_clash text;
  r record;
begin
  if v_user is null or tr.user_id is distinct from v_user then raise exception 'Not authenticated'; end if;
  v_clash := trip_overlap(tr.start_date, tr.end_date, tr.id);
  if v_clash is not null then raise exception '%', v_clash; end if;
  insert into trips select tr.*;
  for r in
    select t.id, t.type from transactions t
     where t.user_id = v_user and t.trip_id is null
       and t.id in (select (x #>> '{}')::uuid from jsonb_array_elements(coalesce(p->'entries', '[]')) x)
     order by t.date, t.created_at, t.id
  loop
    update transactions set trip_id = tr.id where id = r.id;
    if r.type = 'expense' then perform trip_draw(r.id); end if;
  end loop;
end;
$$;
grant execute on function public.restore_trip(jsonb) to authenticated;

-- ---------------------------------------------------------------- Undo of End trip
-- The leftover's rows go (their goal rows with them) and the trip is open again, unless another open
-- trip took its dates meanwhile.
create or replace function public.undo_end_trip(p_trip uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  tr trips;
  v_clash text;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into tr from trips where id = p_trip and user_id = auth.uid();
  if not found then raise exception 'Trip not found'; end if;
  v_clash := trip_overlap(tr.start_date, tr.end_date, p_trip);
  if v_clash is not null then raise exception '%', v_clash; end if;
  delete from transactions where user_id = auth.uid() and external_id = 'trip:' || p_trip;
  update trips set ended_at = null, updated_at = now() where id = p_trip;
end;
$$;
grant execute on function public.undo_end_trip(uuid) to authenticated;

-- ================================================================ 20261217000000_reimbursements.sql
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

-- ================================================================ 20261218000000_everyday_reimbursements.sql
-- v7 handoff update (Dashboard: money others owe you). Re-runnable.
--
-- A repayment no longer needs a trip: money paid back for an everyday expense split with people
-- (shares), linked to it with repays or spread over that person's oldest open shares.
-- Settlements and expenses someone else paid don't need one either: the app only makes them on a
-- trip (decision D), but a cancelled trip leaves its entries behind (trip_id set null), which the
-- old rule refused.

alter table public.transactions drop constraint if exists transactions_trip_check;
alter table public.transactions add constraint transactions_trip_check check (
  (payment_method is distinct from 'offset' or type in ('repayment', 'settlement'))
  and (shares is null or (type = 'expense' and jsonb_typeof(shares) = 'object' and split is null))
  and (split_mode is null or split_mode in ('equal', 'custom', 'ratio'))
  and (goal_cover is null or (from_goal is not null and goal_cover > 0 and goal_cover <= amount))
  and (dest is null or (type = 'money_move' and dest in ('savings', 'goal')))
  and ((paid_by is null) = (my_share is null))
  and (paid_by is null or (type = 'expense' and btrim(paid_by) <> '' and shares is null
                           and split is null and payment_method is null and card_id is null
                           and my_share > 0 and my_share <= amount))
  and (repays is null or type in ('repayment', 'settlement'))
  and (via is null or (type in ('repayment', 'settlement') and btrim(via) <> ''))
  and (type not in ('repayment', 'settlement') or (payee is not null and category_id is null
                               and coalesce(payment_method, 'upi') in ('upi', 'cash', 'other', 'offset')))
);

-- ================================================================ 20261219000000_delete_with_repayments.sql
-- Deleting an expense takes its repayments with it (as if it had never been logged), and the
-- Ledger's Undo on a person's payment takes only that expense's part of it. Re-runnable.
--
-- bulk_delete: p_shrink [{ id, amount }] lowers repayments / settlements that only partly went to
--   what's deleted (the app works out which, lib/trips.mjs paymentsFor). The snapshot has those
--   rows as they were, so restore_rows puts them back.
-- restore_rows: rows a payment points at (repays) go in first, and a row that's still there (one
--   that was only lowered) gets its old amount back.

drop function if exists public.bulk_delete(uuid[]);
create or replace function public.bulk_delete(p_ids uuid[], p_shrink jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v jsonb;
  v_shrink uuid[];
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if jsonb_typeof(coalesce(p_shrink, '[]'::jsonb)) <> 'array' then raise exception 'Nothing to change'; end if;
  select coalesce(array_agg(c.id), '{}') into v_shrink
    from jsonb_to_recordset(coalesce(p_shrink, '[]'::jsonb)) as c(id uuid, amount bigint);
  if exists (select 1 from jsonb_to_recordset(coalesce(p_shrink, '[]'::jsonb)) as c(id uuid, amount bigint)
              where c.amount is null or c.amount <= 0
                 or not exists (select 1 from transactions t where t.id = c.id and t.user_id = auth.uid()
                                   and t.type in ('repayment', 'settlement') and c.amount < t.amount)) then
    raise exception 'Only a payment back can be lowered, and only below what it was.';
  end if;
  select jsonb_build_object(
    'transactions', coalesce((select jsonb_agg(to_jsonb(t)) from transactions t
                               where (t.id = any(p_ids) or t.id = any(v_shrink)) and t.user_id = auth.uid()), '[]'::jsonb),
    'income_sources', coalesce((select jsonb_agg(to_jsonb(i)) from income_sources i
                                 where i.transaction_id = any(p_ids) and i.user_id = auth.uid()), '[]'::jsonb),
    'goal_contributions', coalesce((select jsonb_agg(to_jsonb(c)) from goal_contributions c
                                     where c.transaction_id = any(p_ids) and c.user_id = auth.uid()), '[]'::jsonb)
  ) into v;
  delete from transactions where id = any(p_ids) and user_id = auth.uid();
  update transactions t set amount = c.amount, updated_at = now()
    from jsonb_to_recordset(coalesce(p_shrink, '[]'::jsonb)) as c(id uuid, amount bigint)
   where t.id = c.id and t.user_id = auth.uid();
  return v;
end;
$$;
grant execute on function public.bulk_delete(uuid[], jsonb) to authenticated;

create or replace function public.restore_rows(p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  e jsonb;
  v_me jsonb := jsonb_build_object('user_id', auth.uid());
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if jsonb_typeof(p_rows) is distinct from 'object' then raise exception 'Nothing to restore'; end if;
  for e in
    select x from jsonb_array_elements(coalesce(p_rows->'savings_goals', '[]'::jsonb)) x
     order by x->>'parent_id' is not null
  loop
    insert into savings_goals select (jsonb_populate_record(null::savings_goals, e || v_me)).*;
  end loop;
  for e in
    select x from jsonb_array_elements(coalesce(p_rows->'transactions', '[]'::jsonb)) x
     order by x->>'repays' is not null
  loop
    insert into transactions select (jsonb_populate_record(null::transactions, e || v_me)).*
      on conflict (id) do update set amount = excluded.amount, updated_at = now()
      where transactions.user_id = auth.uid() and transactions.type in ('repayment', 'settlement');
  end loop;
  for e in select x from jsonb_array_elements(coalesce(p_rows->'income_sources', '[]'::jsonb)) x loop
    insert into income_sources select (jsonb_populate_record(null::income_sources, e || v_me)).*;
  end loop;
  for e in select x from jsonb_array_elements(coalesce(p_rows->'goal_contributions', '[]'::jsonb)) x loop
    insert into goal_contributions select (jsonb_populate_record(null::goal_contributions, e || v_me)).*;
  end loop;
end;
$$;
grant execute on function public.restore_rows(jsonb) to authenticated;

-- ================================================================ 20261220000000_set_shares.sql
-- Forgive the rest (Record reimbursement): someone paid back a rounded or smaller amount and you
-- let the rest go, so their share drops to what they paid and the difference is yours. Re-runnable.
--
-- set_shares([{ id, shares, split_mode?, split_ratios? } | { id, my_share }]): new shares for expenses
--   you paid (null or {} = nobody owes you any of it; without split_mode the split becomes custom
--   amounts), or your new share of one someone else paid (you paid them back a rounded amount and
--   they let the rest go). A trip expense's goal draw follows your new share. Returns the rows as
--   they were, for Undo.

create or replace function public.set_shares(p jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  r record;
  t transactions;
  v_old jsonb := '[]'::jsonb;
  v_shares jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if jsonb_typeof(coalesce(p, 'null'::jsonb)) <> 'array' then raise exception 'Nothing to change'; end if;
  for r in select * from jsonb_to_recordset(p) as c(id uuid, shares jsonb, split_mode text, split_ratios jsonb, my_share bigint) loop
    select * into t from transactions where id = r.id and user_id = auth.uid() for update;
    if found and t.type = 'expense' and t.paid_by is not null and r.my_share is not null then
      if r.my_share <= 0 or r.my_share > t.amount then raise exception 'Your share can''t be more than the amount.'; end if;
      v_old := v_old || jsonb_build_array(jsonb_build_object('id', t.id, 'my_share', t.my_share));
      update transactions set my_share = r.my_share, updated_at = now() where id = t.id;
      if t.trip_id is not null then perform trip_draw(t.id); end if;
      continue;
    end if;
    if not found or t.type <> 'expense' or t.paid_by is not null then raise exception 'Expense not found'; end if;
    v_shares := case when jsonb_typeof(r.shares) = 'object' and r.shares <> '{}' then r.shares end;
    if exists (select 1 from jsonb_each_text(v_shares) where value !~ '^[0-9]+$' or value::bigint <= 0)
       or coalesce((select sum(value::bigint) from jsonb_each_text(v_shares)), 0) > t.amount then
      raise exception 'The shares add up to more than the amount';
    end if;
    v_old := v_old || jsonb_build_array(jsonb_build_object(
      'id', t.id, 'shares', t.shares, 'split_mode', t.split_mode, 'split_ratios', t.split_ratios));
    update transactions
       set shares = v_shares,
           split_mode = case when v_shares is null then null else coalesce(r.split_mode, 'custom') end,
           split_ratios = case when v_shares is not null and r.split_mode = 'ratio' then r.split_ratios end,
           updated_at = now()
     where id = t.id;
    if t.trip_id is not null then perform trip_draw(t.id); end if;
  end loop;
  return v_old;
end;
$$;
grant execute on function public.set_shares(jsonb) to authenticated;

-- v7 follow-up: someone pays more than is owed, either way. Re-runnable.
--
-- The part past what's owed is either spread over others (plain rows with via, as before) or kept
-- as one row marked extra:
--   repayment 'owe'   they paid you extra and you owe it back (paid off by settlements);
--   repayment 'keep'  they paid you extra and it's yours (raises the balance; nobody owes anything);
--   settlement 'owe'  you paid them extra and they owe it back (paid off by repayments).
-- An extra row covers no share. repays only ties it to the expense it was recorded from, so deleting
-- that expense deletes it too; nobody handed it over for someone else (no via).

alter table public.transactions add column if not exists extra text;

alter table public.transactions drop constraint if exists transactions_extra_check;
alter table public.transactions add constraint transactions_extra_check check (
  extra is null
  or ((extra = 'owe' and type in ('repayment', 'settlement')) or (extra = 'keep' and type = 'repayment'))
     and via is null and coalesce(payment_method, 'upi') <> 'offset'
);

-- Deleting an expense that an extra was recorded from asks what happens to the extra (the app
-- passes p_detach [{ id, extra }]): it stays, no longer tied to the expense, as 'owe' or 'keep'.
-- One you chose to remove is just in p_ids. The snapshot has these rows as they were, and
-- restore_rows puts their tie and kind back on Undo.
drop function if exists public.bulk_delete(uuid[], jsonb);
create or replace function public.bulk_delete(p_ids uuid[], p_shrink jsonb default '[]'::jsonb,
                                              p_detach jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v jsonb;
  v_shrink uuid[];
  v_detach uuid[];
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if jsonb_typeof(coalesce(p_shrink, '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_detach, '[]'::jsonb)) <> 'array' then raise exception 'Nothing to change'; end if;
  select coalesce(array_agg(c.id), '{}') into v_shrink
    from jsonb_to_recordset(coalesce(p_shrink, '[]'::jsonb)) as c(id uuid, amount bigint);
  select coalesce(array_agg(c.id), '{}') into v_detach
    from jsonb_to_recordset(coalesce(p_detach, '[]'::jsonb)) as c(id uuid, extra text);
  if exists (select 1 from jsonb_to_recordset(coalesce(p_shrink, '[]'::jsonb)) as c(id uuid, amount bigint)
              where c.amount is null or c.amount <= 0
                 or not exists (select 1 from transactions t where t.id = c.id and t.user_id = auth.uid()
                                   and t.type in ('repayment', 'settlement') and c.amount < t.amount)) then
    raise exception 'Only a payment back can be lowered, and only below what it was.';
  end if;
  if exists (select 1 from jsonb_to_recordset(coalesce(p_detach, '[]'::jsonb)) as c(id uuid, extra text)
              where not exists (select 1 from transactions t where t.id = c.id and t.user_id = auth.uid()
                                   and t.extra is not null and t.repays = any(p_ids))) then
    raise exception 'Only an extra tied to what''s deleted can be kept.';
  end if;
  select jsonb_build_object(
    'transactions', coalesce((select jsonb_agg(to_jsonb(t)) from transactions t
                               where (t.id = any(p_ids) or t.id = any(v_shrink) or t.id = any(v_detach))
                                 and t.user_id = auth.uid()), '[]'::jsonb),
    'income_sources', coalesce((select jsonb_agg(to_jsonb(i)) from income_sources i
                                 where i.transaction_id = any(p_ids) and i.user_id = auth.uid()), '[]'::jsonb),
    'goal_contributions', coalesce((select jsonb_agg(to_jsonb(c)) from goal_contributions c
                                     where c.transaction_id = any(p_ids) and c.user_id = auth.uid()), '[]'::jsonb)
  ) into v;
  -- Untie first: repays would only go null on delete, and the kind may change (the check applies).
  update transactions t set repays = null, extra = c.extra, updated_at = now()
    from jsonb_to_recordset(coalesce(p_detach, '[]'::jsonb)) as c(id uuid, extra text)
   where t.id = c.id and t.user_id = auth.uid();
  delete from transactions where id = any(p_ids) and user_id = auth.uid();
  update transactions t set amount = c.amount, updated_at = now()
    from jsonb_to_recordset(coalesce(p_shrink, '[]'::jsonb)) as c(id uuid, amount bigint)
   where t.id = c.id and t.user_id = auth.uid();
  return v;
end;
$$;
grant execute on function public.bulk_delete(uuid[], jsonb, jsonb) to authenticated;

create or replace function public.restore_rows(p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  e jsonb;
  v_me jsonb := jsonb_build_object('user_id', auth.uid());
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if jsonb_typeof(p_rows) is distinct from 'object' then raise exception 'Nothing to restore'; end if;
  for e in
    select x from jsonb_array_elements(coalesce(p_rows->'savings_goals', '[]'::jsonb)) x
     order by x->>'parent_id' is not null
  loop
    insert into savings_goals select (jsonb_populate_record(null::savings_goals, e || v_me)).*;
  end loop;
  for e in
    select x from jsonb_array_elements(coalesce(p_rows->'transactions', '[]'::jsonb)) x
     order by x->>'repays' is not null
  loop
    insert into transactions select (jsonb_populate_record(null::transactions, e || v_me)).*
      on conflict (id) do update set amount = excluded.amount, repays = excluded.repays,
                                     extra = excluded.extra, updated_at = now()
      where transactions.user_id = auth.uid() and transactions.type in ('repayment', 'settlement');
  end loop;
  for e in select x from jsonb_array_elements(coalesce(p_rows->'income_sources', '[]'::jsonb)) x loop
    insert into income_sources select (jsonb_populate_record(null::income_sources, e || v_me)).*;
  end loop;
  for e in select x from jsonb_array_elements(coalesce(p_rows->'goal_contributions', '[]'::jsonb)) x loop
    insert into goal_contributions select (jsonb_populate_record(null::goal_contributions, e || v_me)).*;
  end loop;
end;
$$;
grant execute on function public.restore_rows(jsonb) to authenticated;

-- ================================================================ 20261222000000_people_v8.sql
-- v8 handoff (plans/v8-handoff-plan.md): People, recurring splits, investment values. Re-runnable.
--
-- People (D1): who owes what stays in transactions, keyed by name (shares, paid_by, payee, via).
--   The people table only holds what transactions can't: someone added before anything is split,
--   a note, and names kept apart from a near match. Balances are never stored.
-- Recurring splits (D2, D5): recurring_items.split, months as cycle keys (the cycle's start date,
--   like skip_month). Recording a split item gives the entry shares (you pay) or makes it an
--   expense someone else paid (paid_by, my_share = your share).
-- One payment for several items (D3): one repayment / settlement row per item, sharing pay_group.
-- Investments (D6): values entered for market-linked ones, what happens at maturity for the
--   projection, and PPF's monthly contribution.

-- ---------------------------------------------------------------- people
create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60 and lower(btrim(name)) <> 'you'),
  note text not null default '' check (char_length(note) <= 500),
  -- Lower-cased names this person was kept separate from (the merge suggestion won't come back).
  kept_apart text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists idx_people_name on public.people (user_id, lower(btrim(name)));
alter table public.people enable row level security;
drop policy if exists "Users can manage their own people" on public.people;
create policy "Users can manage their own people" on public.people
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- one payment, several items
alter table public.transactions add column if not exists pay_group uuid;
create index if not exists idx_transactions_pay_group on public.transactions (user_id, pay_group) where pay_group is not null;
alter table public.transactions drop constraint if exists transactions_pay_group_check;
alter table public.transactions add constraint transactions_pay_group_check
  check (pay_group is null or type in ('repayment', 'settlement'));

-- ---------------------------------------------------------------- recurring splits
-- split: { dir: 'me' | 'them', mode: 'equal' | 'custom' | 'ratio', ratios?: { name: n },
--          people: [name], shares: { name: minor }, mine: minor, start: cycle key,
--          end?: cycle key (not split from then), paused?: [cycle key],
--          changes?: [{ from: cycle key, shares, mine }] }
-- 'them': people is the one person who pays the bill, mine is what you owe them each time.
create or replace function public.rec_split_ok(s jsonb, p_amount bigint)
returns boolean
language sql
immutable
set search_path = public
as $$
  select s is null or (
    jsonb_typeof(s) = 'object'
    and s->>'dir' in ('me', 'them')
    and coalesce(s->>'mode', 'equal') in ('equal', 'custom', 'ratio')
    and jsonb_typeof(s->'people') = 'array'
    and jsonb_array_length(s->'people') between 1 and 10
    and (s->>'dir' = 'me' or jsonb_array_length(s->'people') = 1)
    and jsonb_typeof(s->'shares') = 'object'
    and coalesce(s->>'start', '') ~ '^\d{4}-\d{2}-\d{2}$'
    and (s->>'end' is null or s->>'end' ~ '^\d{4}-\d{2}-\d{2}$')
    and (s->'paused' is null or jsonb_typeof(s->'paused') = 'array')
    and (s->'changes' is null or jsonb_typeof(s->'changes') = 'array')
    and coalesce(s->>'mine', '') ~ '^\d+$'
    and not exists (select 1 from jsonb_each_text(s->'shares') e where e.value !~ '^\d+$' or e.value::bigint <= 0)
    and case when s->>'dir' = 'them'
             then (s->>'mine')::bigint between 1 and p_amount
             else coalesce((select sum(e.value::bigint) from jsonb_each_text(s->'shares') e), 0) between 1 and p_amount end
  );
$$;

alter table public.recurring_items add column if not exists split jsonb;
alter table public.recurring_items drop constraint if exists recurring_items_split_check;
alter table public.recurring_items add constraint recurring_items_split_check
  check (split is null or (type = 'expense' and rec_split_ok(split, amount)));

-- What a split item's entry for cycle p_cycle is split as: null when it isn't (no split, before
-- it starts, from its end, or that cycle paused), else { dir, people, mode, ratios, shares, mine }
-- with the shares of the latest change from on or before p_cycle.
create or replace function public.rec_split_for(s jsonb, p_cycle text)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select case
    when s is null or p_cycle < s->>'start' or (s->>'end' is not null and p_cycle >= s->>'end')
         or coalesce(s->'paused', '[]'::jsonb) ? p_cycle then null
    else jsonb_build_object('dir', s->>'dir', 'people', s->'people', 'mode', s->'mode', 'ratios', s->'ratios')
         || coalesce((select jsonb_build_object('shares', c->'shares', 'mine', c->'mine')
                        from jsonb_array_elements(coalesce(s->'changes', '[]'::jsonb)) c
                       where c->>'from' <= p_cycle
                       order by c->>'from' desc limit 1),
                     jsonb_build_object('shares', s->'shares', 'mine', s->'mine'))
  end;
$$;

-- Same as 20261124000000_payment_methods, except an expense someone else paid gets no method.
create or replace function public.default_payment_method()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.payment_method is null and new.paid_by is null and new.external_id ~ '^recurring:[0-9a-f-]{36}:' then
    select r.payment_method into new.payment_method
      from recurring_items r
     where r.id = split_part(new.external_id, ':', 2)::uuid and r.user_id = new.user_id;
  end if;
  return new;
end;
$$;

-- Same as 20261119000000_cycle_settings, plus:
--   p_split   saved on a new recurring item (Log expense: Repeat with Others owe me, so dir 'me').
--   p_shares  this entry's shares, overriding the item's split ({} = not split this time); for an
--             item you pay that has no set day, where you check the split each time.
-- Without p_shares, the item's split for the cycle (rec_split_for) applies: 'me' gives the entry
-- shares, 'them' makes it an expense the other person paid, with your share as my_share.
drop function if exists public.record_entry_with_recurring(text, bigint, date, uuid, text, uuid, boolean, smallint, boolean, text, text, date);
create or replace function public.record_entry_with_recurring(
  p_type text,
  p_amount bigint,
  p_date date,
  p_category_id uuid,
  p_note text,
  p_item_id uuid default null,
  p_make_recurring boolean default false,
  p_day smallint default null,
  p_update_item boolean default false,
  p_income_type text default 'salary',
  p_cycle_key text default null,
  p_counts_from date default null,
  p_shares jsonb default null,
  p_split jsonb default null
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  item public.recurring_items;
  v_item uuid;
  v_name text := nullif(btrim(p_note), '');
  v_cat_name text;
  v_key text;
  v_tx uuid;
  v_split jsonb;
  v_shares jsonb;
  v_mode text;
  v_ratios jsonb;
  v_paid_by text;
  v_mine bigint;
begin
  if p_type is null or p_type not in ('expense', 'income') then
    raise exception 'Type must be expense or income';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero';
  end if;
  if p_date is null then
    raise exception 'A date is required';
  end if;
  if p_day is not null and (p_day < 1 or p_day > 28) then
    raise exception 'Day of month must be between 1 and 28';
  end if;
  if p_income_type is null or p_income_type not in ('salary', 'variable', 'other') then
    raise exception 'Invalid income type';
  end if;
  if p_item_id is null and not coalesce(p_make_recurring, false) then
    raise exception 'Nothing recurring to record';
  end if;
  if p_counts_from is not null and p_type <> 'income' then
    raise exception 'Only income can count toward the next cycle';
  end if;
  if p_counts_from is not null and (p_counts_from <= p_date or p_counts_from > p_date + 5) then
    raise exception 'Income can only count toward a cycle that starts within 5 days';
  end if;
  if p_cycle_key is not null and p_cycle_key !~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$' then
    raise exception 'Invalid cycle';
  end if;
  if (p_shares is not null or p_split is not null) and p_type <> 'expense' then
    raise exception 'Only an expense can be split';
  end if;
  if p_split is not null and (p_item_id is not null or p_split->>'dir' <> 'me' or not rec_split_ok(p_split, p_amount)) then
    raise exception 'That split doesn''t work';
  end if;

  if p_type = 'expense' then
    select c.name into v_cat_name from public.categories c where c.id = p_category_id;
    if v_cat_name is null then raise exception 'Category not found'; end if;
    v_name := coalesce(v_name, v_cat_name);
  elsif v_name is null then
    raise exception 'An income name is required';
  end if;

  if p_item_id is null then
    insert into public.recurring_items (user_id, name, amount, type, category_id, day_of_month, income_type, starts_on, split)
    values (auth.uid(), v_name, p_amount, p_type, case when p_type = 'expense' then p_category_id end,
            p_day, p_income_type, p_date, p_split)
    returning * into item;
    v_item := item.id;
  else
    select * into item from public.recurring_items where id = p_item_id and user_id = auth.uid();
    if not found then raise exception 'Recurring item not found'; end if;
    if item.type <> p_type then raise exception 'Recurring item is a different type'; end if;
    v_item := item.id;

    if coalesce(p_update_item, false) then
      update public.recurring_items
         set name = v_name,
             amount = p_amount,
             category_id = case when p_type = 'expense' then p_category_id end,
             day_of_month = p_day,
             income_type = case when p_type = 'income' then p_income_type else income_type end
       where id = v_item
       returning * into item;
    end if;
  end if;

  v_key := 'recurring:' || v_item || ':' || coalesce(p_cycle_key, to_char(p_date, 'YYYY-MM'));

  if p_type = 'expense' then
    v_split := rec_split_for(item.split, coalesce(p_cycle_key, to_char(p_date, 'YYYY-MM-DD')));
    if p_shares is not null then
      if jsonb_typeof(p_shares) <> 'object' then raise exception 'That split doesn''t work'; end if;
      if p_shares <> '{}'::jsonb then
        v_shares := p_shares;
        v_mode := coalesce(v_split->>'mode', 'custom');
        v_ratios := case when v_mode = 'ratio' then v_split->'ratios' end;
      end if;
    elsif v_split->>'dir' = 'me' then
      v_shares := v_split->'shares';
      v_mode := coalesce(v_split->>'mode', 'equal');
      v_ratios := case when v_mode = 'ratio' then v_split->'ratios' end;
    elsif v_split->>'dir' = 'them' then
      v_paid_by := v_split->'people'->>0;
      v_mine := (v_split->>'mine')::bigint;
      if v_mine > p_amount then raise exception 'Your share can''t be more than the amount.'; end if;
    end if;
    if exists (select 1 from jsonb_each_text(v_shares) e where e.value !~ '^\d+$' or e.value::bigint <= 0)
       or coalesce((select sum(e.value::bigint) from jsonb_each_text(v_shares) e), 0) > p_amount then
      raise exception 'The shares add up to more than the amount';
    end if;
  end if;

  -- A second manual record for the same month hits the unique index (23505) and
  -- rolls the whole call back, including any schedule update above.
  insert into public.transactions (user_id, category_id, amount, type, date, note, source, external_id, counts_from,
                                   shares, split_mode, split_ratios, paid_by, my_share)
  values (auth.uid(), case when p_type = 'expense' then p_category_id end, p_amount, p_type, p_date,
          case when p_type = 'income' then 'Income: ' || v_name else nullif(btrim(p_note), '') end,
          'manual', v_key, p_counts_from,
          v_shares, case when v_shares is not null then v_mode end, v_ratios, v_paid_by, v_mine)
  returning id into v_tx;

  if p_type = 'income' then
    insert into public.income_sources (user_id, name, type, status, amount, received_date, external_id, transaction_id)
    values (auth.uid(), v_name, p_income_type, 'received', p_amount, p_date, v_key, v_tx);
  end if;

  return v_tx;
end;
$$;
grant execute on function public.record_entry_with_recurring(text, bigint, date, uuid, text, uuid, boolean, smallint, boolean, text, text, date, jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------- merging two people
-- merge_people(keep, drop): everything under `drop` moves to `keep`: shares (amounts added up when
-- an expense has both), paid_by, payee, via, trip people, recurring splits, and the people row
-- (the note too, when `keep` has none). Only names change, never amounts, so entries from locked
-- cycles are renamed as well. Returns the rows as they were, for undo_merge_people.
create or replace function public.merge_people(p_keep text, p_drop text)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  k text := btrim(p_keep);
  d text := btrim(p_drop);
  v jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if k = '' or d = '' or lower(k) = lower(d) or lower(k) = 'you' or lower(d) = 'you' then
    raise exception 'Pick two different people';
  end if;
  select jsonb_build_object(
    'transactions', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'shares', t.shares, 'paid_by', t.paid_by,
                                                                 'payee', t.payee, 'via', t.via))
                                from transactions t
                               where t.user_id = auth.uid()
                                 and (t.shares ? d or t.paid_by = d or t.payee = d or t.via = d)), '[]'::jsonb),
    'trips', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'people', x.people))
                         from trips x where x.user_id = auth.uid() and d = any(x.people)), '[]'::jsonb),
    'recurring_items', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'split', r.split))
                                   from recurring_items r
                                  where r.user_id = auth.uid() and r.split is not null and r.split->'people' ? d), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(to_jsonb(p)) from people p
                         where p.user_id = auth.uid() and lower(btrim(p.name)) in (lower(k), lower(d))), '[]'::jsonb)
  ) into v;

  perform set_config('savefirst.bypass', 'on', true);
  update transactions t
     set shares = case when t.shares ? d
                       then (t.shares - d - k) || jsonb_build_object(k, coalesce((t.shares->>k)::bigint, 0) + (t.shares->>d)::bigint)
                       else t.shares end,
         paid_by = case when t.paid_by = d then k else t.paid_by end,
         payee = case when t.payee = d then k else t.payee end,
         -- Paid back for themselves under the other name: not "via" anyone any more.
         via = case when t.via = d then nullif(k, case when t.payee = d then k else t.payee end)
                    when t.via = k and t.payee = d then null
                    else t.via end,
         updated_at = now()
   where t.user_id = auth.uid() and (t.shares ? d or t.paid_by = d or t.payee = d or t.via = d);
  update trips x
     set people = (select array_agg(distinct case when n = d then k else n end) from unnest(x.people) n),
         updated_at = now()
   where x.user_id = auth.uid() and d = any(x.people);
  update recurring_items r
     set split = r.split
       || jsonb_build_object('people', (select jsonb_agg(distinct case when n = d then k else n end)
                                          from jsonb_array_elements_text(r.split->'people') n))
       || jsonb_build_object('shares', (select coalesce(jsonb_object_agg(n, a), '{}'::jsonb) from (
            select case when e.key = d then k else e.key end n, sum(e.value::bigint) a
              from jsonb_each_text(r.split->'shares') e group by 1) s))
   where r.user_id = auth.uid() and r.split is not null and r.split->'people' ? d;
  perform set_config('savefirst.bypass', 'off', true);

  if exists (select 1 from people where user_id = auth.uid() and lower(btrim(name)) = lower(k)) then
    update people p
       set note = case when p.note = '' then coalesce((select q.note from people q where q.user_id = auth.uid()
                                                          and lower(btrim(q.name)) = lower(d)), '') else p.note end,
           updated_at = now()
     where p.user_id = auth.uid() and lower(btrim(p.name)) = lower(k);
    delete from people where user_id = auth.uid() and lower(btrim(name)) = lower(d);
  else
    update people set name = k, updated_at = now() where user_id = auth.uid() and lower(btrim(name)) = lower(d);
  end if;
  return v;
end;
$$;
grant execute on function public.merge_people(text, text) to authenticated;

-- Undo a merge: put back the rows merge_people returned.
create or replace function public.undo_merge_people(p jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  e jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'Nothing to restore'; end if;
  perform set_config('savefirst.bypass', 'on', true);
  update transactions t
     set shares = c.shares, paid_by = c.paid_by, payee = c.payee, via = c.via, updated_at = now()
    from jsonb_to_recordset(coalesce(p->'transactions', '[]'::jsonb)) as c(id uuid, shares jsonb, paid_by text, payee text, via text)
   where t.id = c.id and t.user_id = auth.uid();
  update trips x set people = c.people, updated_at = now()
    from jsonb_to_recordset(coalesce(p->'trips', '[]'::jsonb)) as c(id uuid, people text[])
   where x.id = c.id and x.user_id = auth.uid();
  update recurring_items r set split = c.split
    from jsonb_to_recordset(coalesce(p->'recurring_items', '[]'::jsonb)) as c(id uuid, split jsonb)
   where r.id = c.id and r.user_id = auth.uid();
  perform set_config('savefirst.bypass', 'off', true);
  -- The two people rows as they were (merging deleted or renamed one, and may have set a note).
  delete from people
   where user_id = auth.uid()
     and lower(btrim(name)) in (select lower(btrim(x->>'name')) from jsonb_array_elements(coalesce(p->'people', '[]'::jsonb)) x);
  for e in select x from jsonb_array_elements(coalesce(p->'people', '[]'::jsonb)) x loop
    insert into people select (jsonb_populate_record(null::people, e || jsonb_build_object('user_id', auth.uid()))).*;
  end loop;
end;
$$;
grant execute on function public.undo_merge_people(jsonb) to authenticated;

-- ---------------------------------------------------------------- investments
alter table public.investments add column if not exists on_mature text not null default 'payout';
alter table public.investments add column if not exists contrib bigint;
alter table public.investments drop constraint if exists investments_on_mature_check;
alter table public.investments add constraint investments_on_mature_check check (on_mature in ('payout', 'renew'));
alter table public.investments drop constraint if exists investments_contrib_check;
alter table public.investments add constraint investments_contrib_check
  check (contrib is null or (kind = 'ppf' and contrib > 0));

-- What a market-linked investment was worth on a day ("Update value"). The chart draws straight
-- between entries; the projection holds the latest one (D6: no future growth without a rate).
create table if not exists public.investment_values (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  investment_id uuid not null references public.investments(id) on delete cascade,
  date date not null,
  value bigint not null check (value >= 0),
  created_at timestamptz not null default now(),
  unique (investment_id, date)
);
create index if not exists idx_investment_values on public.investment_values (user_id, investment_id, date);
alter table public.investment_values enable row level security;
drop policy if exists "Users can manage their own investment values" on public.investment_values;
create policy "Users can manage their own investment values" on public.investment_values
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ================================================================ 20261223000000_recurring_entry_defaults.sql
-- v8 fix: 20261222000000_people_v8 rebuilt default_payment_method from the 20261124000000
-- version, which dropped what later versions added: a posted recurring entry taking the item's
-- card (20261127000000_card_tracker) and its original amount and rate (20261125000000_multicurrency).
-- This is the card_tracker version again, plus v8's rule: an expense someone else paid gets no
-- method or card (it didn't come out of your money). Re-runnable.

create or replace function public.default_payment_method()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  item record;
begin
  if new.external_id ~ '^recurring:[0-9a-f-]{36}:' then
    select r.payment_method, r.card_id, r.amount, r.original_amount, r.original_currency, r.fx_rate, r.fx_date into item
      from recurring_items r
     where r.id = split_part(new.external_id, ':', 2)::uuid and r.user_id = new.user_id;
    if found then
      if new.paid_by is null then
        if new.payment_method is null then new.payment_method := item.payment_method; end if;
        if new.card_id is null and new.payment_method is not distinct from item.payment_method then
          new.card_id := item.card_id;
        end if;
      end if;
      if new.original_currency is null and item.original_currency is not null and new.amount = item.amount then
        new.original_amount := item.original_amount;
        new.original_currency := item.original_currency;
        new.fx_rate := item.fx_rate;
        new.fx_date := item.fx_date;
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- ================================================================ 20261224000000_bank_sms_drafts.sql
-- v10: bank SMS drafts. An iOS Shortcut forwards a bank SMS to /api/ingest/sms with the user's
-- ingest token; the route parses it (client/src/lib/bankSms.mjs) and calls ingest_bank_sms, which
-- stores a draft. Drafts never touch balances: the user logs each one through Log expense (then
-- log_bank_draft) or dismisses it. Only the token's sha-256 is stored. Re-runnable.

-- Optional last 4 digits so a card alert SMS lands on the right card.
alter table public.credit_cards
  add column if not exists last4 text check (last4 is null or last4 ~ '^[0-9]{4}$');

create table if not exists public.ingest_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
alter table public.ingest_tokens enable row level security;
drop policy if exists "Users can view their own ingest token" on public.ingest_tokens;
create policy "Users can view their own ingest token" on public.ingest_tokens
  for select using (auth.uid() = user_id);
drop policy if exists "Users can revoke their own ingest token" on public.ingest_tokens;
create policy "Users can revoke their own ingest token" on public.ingest_tokens
  for delete using (auth.uid() = user_id);

create table if not exists public.bank_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('debit', 'card', 'credit')),
  amount bigint not null check (amount > 0),
  currency text not null check (public.is_supported_currency(currency)),
  payee text check (payee is null or char_length(payee) <= 120),
  last4 text check (last4 is null or last4 ~ '^[0-9]{4}$'),
  card_id uuid references public.credit_cards(id) on delete set null,
  upi_ref text check (upi_ref is null or upi_ref ~ '^[0-9]{12}$'),
  sms_date date not null,
  raw text check (raw is null or char_length(raw) <= 500),
  dedupe_key text not null check (char_length(dedupe_key) between 1 and 64),
  status text not null default 'new' check (status in ('new', 'logged', 'dismissed')),
  transaction_id uuid references public.transactions(id) on delete set null,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  unique (user_id, dedupe_key)
);
create index if not exists bank_drafts_user_status on public.bank_drafts (user_id, status, created_at);
alter table public.bank_drafts enable row level security;
drop policy if exists "Users can view their own bank drafts" on public.bank_drafts;
create policy "Users can view their own bank drafts" on public.bank_drafts
  for select using (auth.uid() = user_id);
drop policy if exists "Users can update their own bank drafts" on public.bank_drafts;
create policy "Users can update their own bank drafts" on public.bank_drafts
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users can delete their own bank drafts" on public.bank_drafts;
create policy "Users can delete their own bank drafts" on public.bank_drafts
  for delete using (auth.uid() = user_id);

-- New token for the signed-in user, replacing any old one. The plain token is returned once.
create or replace function public.create_ingest_token()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  token text := 'sf_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if uid is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  insert into ingest_tokens (user_id, token_hash)
  values (uid, encode(sha256(convert_to(token, 'UTF8')), 'hex'))
  on conflict (user_id) do update set token_hash = excluded.token_hash, created_at = now(), last_used_at = null;
  return token;
end;
$$;
revoke execute on function public.create_ingest_token() from public, anon;
grant execute on function public.create_ingest_token() to authenticated;

-- Called by /api/ingest/sms (anon key + token). Returns 'new' or 'duplicate'.
-- p_draft: { kind, amount, currency, payee, last4, upi_ref, sms_date, raw, dedupe_key }.
create or replace function public.ingest_bank_sms(p_token text, p_draft jsonb)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid;
  v_key text := p_draft->>'dedupe_key';
  v_kind text := p_draft->>'kind';
  v_last4 text := nullif(p_draft->>'last4', '');
  v_card uuid;
  v_id uuid;
begin
  -- Same error for a malformed and an unknown token.
  if p_token is null or p_token !~ '^sf_[0-9a-f]{64}$' then
    raise exception 'invalid_token' using errcode = '28000';
  end if;
  select user_id into uid from ingest_tokens where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if uid is null then
    raise exception 'invalid_token' using errcode = '28000';
  end if;
  update ingest_tokens set last_used_at = now() where user_id = uid;

  if (select count(*) from bank_drafts where user_id = uid and created_at > now() - interval '1 day') >= 200 then
    raise exception 'draft_limit' using errcode = '54000';
  end if;
  -- Finished drafts are kept 30 days (undo, "already logged" checks), then dropped.
  delete from bank_drafts where user_id = uid and status <> 'new' and done_at < now() - interval '30 days';

  -- Already in the ledger from an earlier draft of the same SMS.
  if exists (select 1 from transactions where user_id = uid and external_id = 'sms:' || v_key) then
    return 'duplicate';
  end if;

  -- The route can't see the user's cards, so the last 4 digits are matched here.
  if v_last4 is not null and v_kind <> 'credit' then
    select id into v_card from credit_cards
     where user_id = uid and last4 = v_last4 and archived_at is null
     order by created_at limit 1;
    if v_card is not null then v_kind := 'card'; end if;
  end if;

  insert into bank_drafts (user_id, kind, amount, currency, payee, last4, card_id, upi_ref, sms_date, raw, dedupe_key)
  values (
    uid, v_kind, (p_draft->>'amount')::bigint, coalesce(p_draft->>'currency', 'INR'),
    nullif(p_draft->>'payee', ''), v_last4, v_card, nullif(p_draft->>'upi_ref', ''),
    coalesce((p_draft->>'sms_date')::date, current_date), left(p_draft->>'raw', 500), v_key
  )
  on conflict (user_id, dedupe_key) do nothing
  returning id into v_id;
  return case when v_id is null then 'duplicate' else 'new' end;
end;
$$;
revoke execute on function public.ingest_bank_sms(text, jsonb) from public;
grant execute on function public.ingest_bank_sms(text, jsonb) to anon, authenticated;

-- After Log expense saved the entry: mark the draft logged and drop the SMS text.
create or replace function public.log_bank_draft(p_draft uuid, p_transaction uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if not exists (select 1 from transactions where id = p_transaction and user_id = auth.uid()) then
    raise exception 'transaction_not_found' using errcode = 'P0002';
  end if;
  update bank_drafts
     set status = 'logged', transaction_id = p_transaction, raw = null, done_at = now()
   where id = p_draft and user_id = auth.uid() and status = 'new';
  if not found then
    raise exception 'draft_not_found' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.log_bank_draft(uuid, uuid) from public, anon;
grant execute on function public.log_bank_draft(uuid, uuid) to authenticated;

-- Dismiss (p_dismiss true) or Undo a dismiss (false).
create or replace function public.dismiss_bank_draft(p_draft uuid, p_dismiss boolean default true)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  update bank_drafts
     set status = case when p_dismiss then 'dismissed' else 'new' end,
         done_at = case when p_dismiss then now() end
   where id = p_draft and user_id = auth.uid()
     and status = case when p_dismiss then 'new' else 'dismissed' end;
  if not found then
    raise exception 'draft_not_found' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.dismiss_bank_draft(uuid, boolean) from public, anon;
grant execute on function public.dismiss_bank_draft(uuid, boolean) to authenticated;

-- ================================================================ 20261225000000_category_alerts.sql
-- v10: category alerts. The hourly notification job pushes when a flexible category runs
-- category_alert_pct (25, 40 or 60) above its usual pace this cycle and at least
-- category_alert_min (minor units of the base currency) over it; once per category per cycle
-- (notification_log kind 'bill', ref 'category:<cycle start>:<category id>'). The maths is
-- client/src/lib/categoryPace.mjs. update_preferences is the card_tracker version plus the three
-- new settings. Re-runnable.

alter table public.user_settings
  add column if not exists push_category_alerts boolean not null default true,
  add column if not exists category_alert_pct smallint not null default 40 check (category_alert_pct in (25, 40, 60)),
  add column if not exists category_alert_min bigint not null default 50000 check (category_alert_min >= 0);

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
                              'push_category_alerts', 'category_alert_pct', 'category_alert_min',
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
                               'push_bills', 'push_weekly', 'push_cards', 'push_category_alerts', 'quiet_hours_on'] loop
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

-- ================================================================ 20261226000000_recaps.sql
-- v10: recaps. When a pay cycle ends (and on 1 January for the year before) the hourly
-- notification job sends a recap: push, and email for users with the weekly summary on. Claimed
-- once in notification_log (kind 'bill', ref 'recap:<cycle start>' or 'recap-year:<year>').
-- The numbers are client/src/lib/recap.mjs; the page is /recap/<period>. update_preferences is
-- the category_alerts version plus recaps. Re-runnable.

alter table public.user_settings
  add column if not exists recaps boolean not null default true;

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
                               'push_bills', 'push_weekly', 'push_cards', 'push_category_alerts', 'recaps', 'quiet_hours_on'] loop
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

-- ================================================================ 20261227000000_feedback.sql
-- v11: contact form and in-app feedback. Rows are written only by POST /api/feedback through
-- submit_feedback (service role). No client policies: nobody reads feedback from the app.
-- submit_feedback limits 5 messages an hour per IP hash and per account, and 200 an hour in all.
-- Rows older than a year are removed on insert. Re-runnable.

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  ref text not null,
  topic text not null check (topic in ('feedback', 'bug', 'question', 'privacy', 'idea', 'other')),
  rating smallint check (rating between 1 and 5),
  message text not null check (char_length(message) between 10 and 2000),
  name text check (char_length(name) <= 80),
  email text check (char_length(email) <= 254),
  device text check (char_length(device) <= 300),
  page text check (char_length(page) <= 200),
  source text not null check (source in ('contact', 'in-app')),
  user_id uuid references auth.users (id) on delete set null,
  ip_hash text,
  created_at timestamptz not null default now()
);
alter table public.feedback enable row level security;
create index if not exists feedback_created_idx on public.feedback (created_at);
create index if not exists feedback_ip_idx on public.feedback (ip_hash, created_at);
create index if not exists feedback_user_idx on public.feedback (user_id, created_at);

create or replace function public.submit_feedback(
  p_topic text,
  p_rating smallint,
  p_message text,
  p_name text,
  p_email text,
  p_device text,
  p_page text,
  p_source text,
  p_user_id uuid,
  p_ip_hash text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref text := 'SF-' || lpad(floor(random() * 1000000)::int::text, 6, '0');
begin
  if (select count(*) from public.feedback where created_at > now() - interval '1 hour') >= 200
    or (p_ip_hash is not null and (select count(*) from public.feedback
          where ip_hash = p_ip_hash and created_at > now() - interval '1 hour') >= 5)
    or (p_user_id is not null and (select count(*) from public.feedback
          where user_id = p_user_id and created_at > now() - interval '1 hour') >= 5)
  then
    raise exception 'Too many messages' using errcode = 'P0429';
  end if;
  insert into public.feedback (ref, topic, rating, message, name, email, device, page, source, user_id, ip_hash)
  values (v_ref, p_topic, p_rating, btrim(p_message), nullif(btrim(p_name), ''), nullif(btrim(p_email), ''),
          p_device, p_page, p_source, p_user_id, p_ip_hash);
  delete from public.feedback where created_at < now() - interval '1 year';
  return v_ref;
end;
$$;
revoke execute on function public.submit_feedback(text, smallint, text, text, text, text, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.submit_feedback(text, smallint, text, text, text, text, text, text, uuid, text) to service_role;

-- ================================================================ 20261228000000_policy_acceptance.sql
-- v11: policy acceptance. Policy versions are the date the Terms and Privacy policy apply from
-- (client/src/components/site/DocPage.tsx POLICY_VERSION). Creating an account accepts the
-- policies then in force: handle_new_user records the time, and the version the email sign-up
-- form sends in user metadata (Google sign-ups carry none; the time stands for it). When the
-- policies change, the Dashboard notice calls accept_policy once read or dismissed. Re-runnable.

alter table public.user_settings
  add column if not exists policy_version date,
  add column if not exists policy_accepted_at timestamptz;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_version date;
begin
  -- A bad value in metadata must never block creating the account.
  begin
    v_version := (new.raw_user_meta_data->>'policy_version')::date;
  exception when others then
    v_version := null;
  end;
  insert into public.user_settings (user_id, currency, month_start_day, policy_version, policy_accepted_at)
  values (new.id, 'INR', 1, v_version, now())
  on conflict (user_id) do nothing;

  perform public.ensure_starter_categories(new.id);

  return new;
end;
$$;

create or replace function public.accept_policy(p_version date)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if p_version is null or p_version > current_date + 1 then raise exception 'Invalid policy version'; end if;
  update public.user_settings
     set policy_version = greatest(coalesce(policy_version, p_version), p_version),
         policy_accepted_at = now()
   where user_id = auth.uid();
end;
$$;
revoke execute on function public.accept_policy(date) from public, anon;
grant execute on function public.accept_policy(date) to authenticated;

-- ================================================================ 20261229000000_delete_reasons.sql
-- v11: why people leave. Settings › Delete account offers optional reasons; delete_my_account
-- keeps only the reason key and the time in account_deletions, with no user id or email, so
-- nothing links it back to the deleted account. Keys match client/src/lib/settings.mjs
-- DELETE_REASONS. No client policies: nobody reads this from the app. Re-runnable.

create table if not exists public.account_deletions (
  id bigint generated always as identity primary key,
  reason text check (reason in ('stopped', 'other_app', 'effort', 'privacy', 'other')),
  deleted_at timestamptz not null default now()
);
alter table public.account_deletions enable row level security;

-- The old no-argument version would make a call without p_reason ambiguous.
drop function if exists public.delete_my_account();

create or replace function public.delete_my_account(p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  insert into public.account_deletions (reason)
  values (case when p_reason in ('stopped', 'other_app', 'effort', 'privacy', 'other') then p_reason end);
  perform set_config('savefirst.bypass', 'on', true);
  delete from auth.users where id = auth.uid();
  perform set_config('savefirst.bypass', 'off', true);
end;
$$;
revoke execute on function public.delete_my_account(text) from public, anon;
grant execute on function public.delete_my_account(text) to authenticated;

-- ================================================================ 20261230000000_sign_in_lockout.sql
-- v11: sign-in lockout for password and email-code sign-in (POST /api/auth/sign-in; email links
-- and Google are not covered). Every function is service role only.
-- Throttle: 5 failed tries for one email, or 20 from one IP, in 15 minutes -> "too many tries".
-- Lock: 10 failed tries for an existing account in 24 hours pauses its sign-in for 24 hours; the
-- route emails an unlock link (valid 1 hour) whose token is kept here only as a hash.
-- Failures older than a day are removed as new ones arrive. Re-runnable.

create table if not exists public.sign_in_failures (
  id bigint generated always as identity primary key,
  email_hash text not null,
  ip_hash text,
  created_at timestamptz not null default now()
);
alter table public.sign_in_failures enable row level security;
create index if not exists sign_in_failures_email_idx on public.sign_in_failures (email_hash, created_at);
create index if not exists sign_in_failures_ip_idx on public.sign_in_failures (ip_hash, created_at);

create table if not exists public.account_locks (
  user_id uuid primary key references auth.users (id) on delete cascade,
  locked_at timestamptz not null default now(),
  locked_until timestamptz not null,
  token_hash text not null,
  token_expires timestamptz not null
);
alter table public.account_locks enable row level security;

create or replace function public.sign_in_email_hash(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(lower(btrim(p_email)), 'UTF8')), 'hex');
$$;

-- 'locked', 'throttled' or 'ok', checked before Supabase sees the password.
create or replace function public.sign_in_gate(p_email text, p_ip_hash text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := public.sign_in_email_hash(p_email);
begin
  if exists (
    select 1 from public.account_locks l join auth.users u on u.id = l.user_id
     where lower(u.email) = lower(btrim(p_email)) and l.locked_until > now()
  ) then
    return 'locked';
  end if;
  if (select count(*) from public.sign_in_failures
        where email_hash = v_hash and created_at > now() - interval '15 minutes') >= 5
    or (p_ip_hash is not null and (select count(*) from public.sign_in_failures
        where ip_hash = p_ip_hash and created_at > now() - interval '15 minutes') >= 20)
  then
    return 'throttled';
  end if;
  return 'ok';
end;
$$;

-- Records a failed try. Returns 'locked' only when this try locks the account (the route then
-- sends the unlock email with the token whose hash is p_token_hash), else 'ok'.
create or replace function public.record_sign_in_failure(p_email text, p_ip_hash text, p_token_hash text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := public.sign_in_email_hash(p_email);
  v_user uuid;
begin
  insert into public.sign_in_failures (email_hash, ip_hash) values (v_hash, p_ip_hash);
  delete from public.sign_in_failures where created_at < now() - interval '1 day';
  select id into v_user from auth.users where lower(email) = lower(btrim(p_email));
  if v_user is null
    or (select count(*) from public.sign_in_failures
          where email_hash = v_hash and created_at > now() - interval '24 hours') < 10
    or exists (select 1 from public.account_locks where user_id = v_user and locked_until > now())
  then
    return 'ok';
  end if;
  insert into public.account_locks (user_id, locked_until, token_hash, token_expires)
  values (v_user, now() + interval '24 hours', p_token_hash, now() + interval '1 hour')
  on conflict (user_id) do update
    set locked_at = now(), locked_until = excluded.locked_until,
        token_hash = excluded.token_hash, token_expires = excluded.token_expires;
  return 'locked';
end;
$$;

-- Unlock link: clears the lock and the failures, and returns the email (for a reset-password
-- session), or null when the token is wrong, used or older than an hour.
create or replace function public.unlock_account(p_token_hash text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  delete from public.account_locks l
   using auth.users u
   where u.id = l.user_id and l.token_hash = p_token_hash and l.token_expires > now()
  returning u.email into v_email;
  if v_email is not null then
    delete from public.sign_in_failures where email_hash = public.sign_in_email_hash(v_email);
  end if;
  return v_email;
end;
$$;

-- A successful sign-in clears that email's failed tries.
create or replace function public.clear_sign_in_failures(p_email text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.sign_in_failures where email_hash = public.sign_in_email_hash(p_email);
$$;

revoke execute on function public.sign_in_email_hash(text) from public, anon, authenticated;
revoke execute on function public.sign_in_gate(text, text) from public, anon, authenticated;
revoke execute on function public.record_sign_in_failure(text, text, text) from public, anon, authenticated;
revoke execute on function public.unlock_account(text) from public, anon, authenticated;
revoke execute on function public.clear_sign_in_failures(text) from public, anon, authenticated;
grant execute on function public.sign_in_email_hash(text) to service_role;
grant execute on function public.sign_in_gate(text, text) to service_role;
grant execute on function public.record_sign_in_failure(text, text, text) to service_role;
grant execute on function public.unlock_account(text) to service_role;
grant execute on function public.clear_sign_in_failures(text) to service_role;

-- ================================================================ 20261231000000_emails.sql
-- v11 emails: account emails (welcome, policy changes) are logged once like the rest, and a
-- sign-in from a device the account hasn't used before is reported so the app can send the
-- "New sign-in" email. Re-runnable.

-- ---------------------------------------------------------------- notification_log kinds
-- 'account': welcome (ref 'welcome') and policy changes (ref 'policy:<version>').
alter table public.notification_log drop constraint if exists notification_log_kind_check;
alter table public.notification_log
  add constraint notification_log_kind_check check (kind in ('bill', 'weekly', 'account'));

-- ---------------------------------------------------------------- new-device sign-ins
-- As before, plus the answer: true when this successful sign-in comes from a browser (user
-- agent) with no earlier successful sign-in in the 90 days kept, on an account that has signed in
-- before (the very first sign-in is not "new"). Unknown emails still return false.
drop function if exists public.log_sign_in(text, text, boolean, text, text, uuid);
create function public.log_sign_in(
  p_email text,
  p_method text,
  p_success boolean,
  p_user_agent text default null,
  p_city text default null,
  p_session_id uuid default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_agent text := left(p_user_agent, 300);
  v_new boolean := false;
begin
  select id into v_user from auth.users where lower(email) = lower(btrim(p_email));
  if v_user is null then return false; end if;
  if p_success and v_agent is not null then
    v_new := exists (select 1 from public.sign_in_events where user_id = v_user and success)
      and not exists (
        select 1 from public.sign_in_events where user_id = v_user and success and user_agent = v_agent
      );
  end if;
  insert into public.sign_in_events (user_id, method, success, user_agent, city, session_id)
  values (v_user, p_method, p_success, v_agent, left(p_city, 80), p_session_id);
  delete from public.sign_in_events where user_id = v_user and created_at < now() - interval '90 days';
  return v_new;
end;
$$;
revoke execute on function public.log_sign_in(text, text, boolean, text, text, uuid) from public, anon, authenticated;
grant execute on function public.log_sign_in(text, text, boolean, text, text, uuid) to service_role;

-- ================================================================ 20270101000000_audit_fixes.sql
-- Audit fixes (plans/audit-fixes-plan.md). Re-runnable.

-- ---------------------------------------------------------------- a new password lifts a lockout
-- A locked account (20261230000000_sign_in_lockout.sql) stayed locked for 24 hours even after the
-- owner reset the password from "Forgot password". Setting a password (reset, Account > Password,
-- or the unlock link's reset) now clears the lock and the failed tries for that account.
create or replace function public.clear_lock_on_password_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.account_locks where user_id = new.id;
  delete from public.sign_in_failures where email_hash = public.sign_in_email_hash(new.email);
  return new;
end;
$$;
revoke execute on function public.clear_lock_on_password_change() from public, anon, authenticated;

drop trigger if exists on_auth_password_changed on auth.users;
create trigger on_auth_password_changed
  after update of encrypted_password on auth.users
  for each row
  when (new.encrypted_password is distinct from old.encrypted_password)
  execute procedure public.clear_lock_on_password_change();


-- ---------------------------------------------------------------- list popups save in one transaction
-- The Categories and Recurring items popups wrote row by row, so a failure halfway left half a
-- save behind (and Undo then reverted to a state that never existed). Each popup now sends its
-- whole diff to one function: every write lands, or none does. SECURITY INVOKER, so RLS still
-- decides which rows the caller may touch; user_id on new rows is always the caller.
create or replace function public.write_own_rows(
  p_table regclass, p_cols text[], p_updates jsonb, p_deletes uuid[], p_inserts jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r jsonb;
  cols text;
begin
  if p_table not in ('public.categories'::regclass, 'public.recurring_items'::regclass) then
    raise exception 'write_own_rows: % is not allowed', p_table;
  end if;
  for r in select * from jsonb_array_elements(coalesce(p_updates, '[]'::jsonb)) loop
    select string_agg(quote_ident(k), ', ') into cols
      from jsonb_object_keys(r -> 'patch') k where k = any(p_cols);
    if cols is null then continue; end if;
    execute format('update %1$s set (%2$s) = (select %2$s from jsonb_populate_record(null::%1$s, $1)) where id = $2',
                   p_table, cols)
      using r -> 'patch', (r ->> 'id')::uuid;
  end loop;
  if cardinality(p_deletes) > 0 then
    execute format('delete from %1$s where id = any($1)', p_table) using p_deletes;
  end if;
  for r in select * from jsonb_array_elements(coalesce(p_inserts, '[]'::jsonb)) loop
    select string_agg(quote_ident(k), ', ') into cols
      from jsonb_object_keys(r) k where k = any(p_cols);
    execute format('insert into %1$s (user_id%2$s) select auth.uid()%2$s from jsonb_populate_record(null::%1$s, $1)',
                   p_table, coalesce(', ' || cols, ''))
      using r;
  end loop;
end;
$$;
revoke execute on function public.write_own_rows(regclass, text[], jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.write_own_rows(regclass, text[], jsonb, uuid[], jsonb) to authenticated;

-- p_updates: [{id, patch}], p_inserts: [row]; the shapes lib/categoryDiff.mjs builds.
create or replace function public.save_categories(p_updates jsonb, p_inserts jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
  select public.write_own_rows('public.categories',
    array['name', 'type', 'monthly_limit', 'due_day', 'is_active',
          'original_amount', 'original_currency', 'fx_rate', 'fx_date'],
    p_updates, null, p_inserts);
$$;
revoke execute on function public.save_categories(jsonb, jsonb) from public, anon;
grant execute on function public.save_categories(jsonb, jsonb) to authenticated;

-- Undo re-inserts deleted rows whole, so inserts keep every column (and their id) but user_id.
create or replace function public.save_recurring_items(p_updates jsonb, p_deletes uuid[], p_inserts jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
  select public.write_own_rows('public.recurring_items',
    array['id', 'name', 'amount', 'type', 'category_id', 'day_of_month', 'active', 'created_at',
          'starts_on', 'undone_months', 'income_type', 'skip_month', 'payment_method',
          'original_amount', 'original_currency', 'fx_rate', 'fx_date', 'card_id', 'split'],
    p_updates, p_deletes, p_inserts);
$$;
revoke execute on function public.save_recurring_items(jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.save_recurring_items(jsonb, uuid[], jsonb) to authenticated;

-- ================================================================ 20270102000000_security_review.sql
-- Security review fixes (plans/security-review-plan.md). Re-runnable.

-- ---------------------------------------------------------------- a lock stops passwords only
-- Anyone could lock any account for 24 hours with ten wrong passwords, and only a real account
-- ever answered "locked". Now the 24-hour pause (an account lock, or ten failed tries at that
-- email in a day, whether or not the account exists) refuses passwords only: an email code, Google
-- or a reset link still signs the owner in, since each proves they hold the inbox. The route
-- answers "locked" and "throttled" alike.
drop function if exists public.sign_in_gate(text, text);
create or replace function public.sign_in_gate(p_email text, p_ip_hash text, p_method text default 'password')
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := public.sign_in_email_hash(p_email);
begin
  if p_method = 'password' and (
    exists (
      select 1 from public.account_locks l join auth.users u on u.id = l.user_id
       where lower(u.email) = lower(btrim(p_email)) and l.locked_until > now()
    )
    or (select count(*) from public.sign_in_failures
          where email_hash = v_hash and created_at > now() - interval '24 hours') >= 10
  ) then
    return 'locked';
  end if;
  if (select count(*) from public.sign_in_failures
        where email_hash = v_hash and created_at > now() - interval '15 minutes') >= 5
    or (p_ip_hash is not null and (select count(*) from public.sign_in_failures
        where ip_hash = p_ip_hash and created_at > now() - interval '15 minutes') >= 20)
  then
    return 'throttled';
  end if;
  return 'ok';
end;
$$;
revoke execute on function public.sign_in_gate(text, text, text) from public, anon, authenticated;
grant execute on function public.sign_in_gate(text, text, text) to service_role;

-- ---------------------------------------------------------------- push endpoints stay with their device
-- save_push_subscription gave an existing endpoint to whoever sent it. It now moves only when the
-- keys match too, which only the browser that made the subscription knows (signing in to another
-- account on the same device).
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if coalesce(p_endpoint, '') !~ '^https://' or char_length(p_endpoint) > 1000 then
    raise exception 'This browser gave an invalid push address';
  end if;
  if coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' or char_length(p_p256dh) > 200 or char_length(p_auth) > 100 then
    raise exception 'This browser gave invalid push keys';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device_label)
  values (v_user, p_endpoint, p_p256dh, p_auth, left(nullif(btrim(p_label), ''), 120))
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        device_label = excluded.device_label,
        created_at = now()
    where push_subscriptions.user_id = excluded.user_id
       or (push_subscriptions.p256dh = excluded.p256dh and push_subscriptions.auth = excluded.auth);
  if not found then raise exception 'This device gets notifications for another account'; end if;
end;
$$;

-- ---------------------------------------------------------------- links stay inside one account
-- RLS checks a row's own user_id, but a link such as transactions.category_id could name another
-- account's row. Each link now includes user_id, so it can only point at the same account's rows.
-- "on delete set null (col)" clears just the link, never user_id (Postgres 15+).
do $$
declare
  p text;
  r record;
begin
  foreach p in array array['transactions', 'credit_cards', 'categories', 'savings_goals', 'investments', 'trips'] loop
    if not exists (select 1 from pg_constraint where conname = p || '_id_user_key') then
      execute format('alter table public.%I add constraint %I unique (id, user_id)', p, p || '_id_user_key');
    end if;
  end loop;

  for r in
    select * from (values
      ('income_sources', 'transaction_id', 'transactions', 'cascade'),
      ('transactions', 'card_id', 'credit_cards', 'no action'),
      ('transactions', 'category_id', 'categories', 'set null (category_id)'),
      ('transactions', 'from_goal', 'savings_goals', 'set null (from_goal)'),
      ('transactions', 'investment_id', 'investments', 'set null (investment_id)'),
      ('transactions', 'repays', 'transactions', 'set null (repays)'),
      ('transactions', 'trip_id', 'trips', 'set null (trip_id)'),
      ('savings_goals', 'parent_id', 'savings_goals', 'cascade'),
      ('goal_contributions', 'goal_id', 'savings_goals', 'cascade'),
      ('goal_contributions', 'transaction_id', 'transactions', 'cascade'),
      ('recurring_items', 'card_id', 'credit_cards', 'no action'),
      ('recurring_items', 'category_id', 'categories', 'set null (category_id)'),
      ('investment_interest', 'investment_id', 'investments', 'cascade'),
      ('investment_interest', 'transaction_id', 'transactions', 'cascade'),
      ('trips', 'goal_id', 'savings_goals', 'set null (goal_id)'),
      ('investment_values', 'investment_id', 'investments', 'cascade'),
      ('bank_drafts', 'card_id', 'credit_cards', 'set null (card_id)'),
      ('bank_drafts', 'transaction_id', 'transactions', 'set null (transaction_id)')
    ) as t(tbl, col, parent, on_delete)
  loop
    execute format('alter table public.%I drop constraint if exists %I', r.tbl, r.tbl || '_' || r.col || '_fkey');
    execute format(
      'alter table public.%I add constraint %I foreign key (%I, user_id) references public.%I (id, user_id) on delete %s',
      r.tbl, r.tbl || '_' || r.col || '_fkey', r.col, r.parent, r.on_delete);
  end loop;
end;
$$;

-- ================================================================ 20270103000000_v12_debts_nudges.sql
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

-- ================================================================ 20270104000000_v12_debt_links.sql
-- v12: loan bills carry their loan, and the data download includes loans (plans/v12-handoff-plan.md
-- D1, Phase 6). Re-runnable.

-- ---------------------------------------------------------------- loan bills carry debt_id
-- A recorded recurring bill has external_id 'recurring:<item id>:<month>'. Every way of recording
-- one (several RPCs) goes through this trigger: if an open loan is linked to that bill, the entry
-- gets its debt_id. Runs as the caller, so RLS keeps it to their own loans.
create or replace function public.link_debt_payment()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item text := split_part(new.external_id, ':', 2);
begin
  if new.debt_id is null and new.type = 'expense' and new.external_id like 'recurring:%'
     and v_item ~ '^[0-9a-f-]{36}$' then
    select d.id into new.debt_id
      from public.debts d
     where d.user_id = new.user_id and d.recurring_item_id = v_item::uuid and d.closed_on is null
     order by d.start_date desc
     limit 1;
  end if;
  return new;
end;
$$;
drop trigger if exists transactions_link_debt on public.transactions;
create trigger transactions_link_debt before insert on public.transactions
  for each row execute function public.link_debt_payment();

-- Linking a loan to a bill (or moving it to another) takes that bill's entries from the loan's
-- start; entries the old bill linked are let go. Payments logged by hand keep their link.
create or replace function public.relink_debt_payments()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.recurring_item_id is not null then
    update public.transactions
       set debt_id = null
     where user_id = new.user_id and debt_id = new.id
       and external_id like 'recurring:' || old.recurring_item_id || ':%';
  end if;
  if new.recurring_item_id is not null then
    update public.transactions
       set debt_id = new.id
     where user_id = new.user_id and type = 'expense' and debt_id is null and date >= new.start_date
       and external_id like 'recurring:' || new.recurring_item_id || ':%';
  end if;
  return null;
end;
$$;
drop trigger if exists debts_relink_payments on public.debts;
create trigger debts_relink_payments after insert or update of recurring_item_id, start_date on public.debts
  for each row execute function public.relink_debt_payments();

-- ---------------------------------------------------------------- data download
-- The trips version, plus loans; investment values and people were missing too.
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


-- ================================================================ 20270105000000_v12_ui.sql
-- v12 UI (plans/v12-ui-plan.md UI-0): what the Claude Design handoff needs from the schema.
-- Loans gain a lender and the EMIs paid before tracking; each logged EMI is a debt_payments row
-- (a linked bill entry makes its own by trigger); the payoff plan lives in user_settings; months
-- of net worth the user fills in by hand go in net_worth_months. Monthly net worth push is off by
-- default. Re-runnable.

-- ---------------------------------------------------------------- loans
alter table public.debts
  add column if not exists lender text,
  add column if not exists paid_before smallint not null default 0;
alter table public.debts drop constraint if exists debts_lender_check;
alter table public.debts add constraint debts_lender_check
  check (lender is null or char_length(btrim(lender)) between 1 and 80);
alter table public.debts drop constraint if exists debts_paid_before_check;
alter table public.debts add constraint debts_paid_before_check
  check (paid_before >= 0 and paid_before <= tenure_months);

-- ---------------------------------------------------------------- logged EMIs
-- One row per EMI paid: the k-th row (by date) is EMI number paid_before + k. `prepaid` is paid on
-- top that month and comes off the balance. A row made from a bill entry carries its
-- transaction_id and goes when the entry goes; a row logged on an unlinked loan has none.
create table if not exists public.debt_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  debt_id uuid not null,
  date date not null,
  amount bigint not null check (amount > 0),
  prepaid bigint not null default 0 check (prepaid >= 0),
  transaction_id uuid,
  created_at timestamptz not null default now(),
  constraint debt_payments_debt_id_fkey foreign key (debt_id, user_id)
    references public.debts (id, user_id) on delete cascade,
  constraint debt_payments_transaction_id_fkey foreign key (transaction_id, user_id)
    references public.transactions (id, user_id) on delete cascade
);
create index if not exists idx_debt_payments_debt on public.debt_payments (debt_id, date);
create unique index if not exists debt_payments_transaction_key
  on public.debt_payments (transaction_id) where transaction_id is not null;
alter table public.debt_payments enable row level security;
drop policy if exists "Users can manage their own debt payments" on public.debt_payments;
create policy "Users can manage their own debt payments" on public.debt_payments
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- An entry that pays a loan (debt_id, set by transactions_link_debt or by relink_debt_payments)
-- keeps one payment row in step: made on insert, moved or dropped when debt_id changes, and its
-- date and amount follow edits. Runs as the caller, so RLS keeps it to their own rows.
create or replace function public.sync_debt_payment()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.debt_id is not distinct from new.debt_id then
    if new.debt_id is not null then
      update public.debt_payments
         set date = new.date, amount = new.amount
       where transaction_id = new.id;
    end if;
    return null;
  end if;
  if tg_op = 'UPDATE' then
    delete from public.debt_payments where transaction_id = new.id;
  end if;
  if new.debt_id is not null then
    insert into public.debt_payments (user_id, debt_id, date, amount, transaction_id)
    values (new.user_id, new.debt_id, new.date, new.amount, new.id);
  end if;
  return null;
end;
$$;
drop trigger if exists transactions_sync_debt_payment on public.transactions;
create trigger transactions_sync_debt_payment after insert or update of debt_id, date, amount on public.transactions
  for each row execute function public.sync_debt_payment();

-- Entries linked before this table existed get their rows.
insert into public.debt_payments (user_id, debt_id, date, amount, transaction_id)
select t.user_id, t.debt_id, t.date, t.amount, t.id
  from public.transactions t
 where t.debt_id is not null
on conflict (transaction_id) where transaction_id is not null do nothing;

-- ---------------------------------------------------------------- payoff plan, net worth push
alter table public.user_settings
  add column if not exists payoff_extra bigint not null default 0,
  add column if not exists payoff_method text not null default 'avalanche';
alter table public.user_settings drop constraint if exists user_settings_payoff_extra_check;
alter table public.user_settings add constraint user_settings_payoff_extra_check check (payoff_extra >= 0);
alter table public.user_settings drop constraint if exists user_settings_payoff_method_check;
alter table public.user_settings add constraint user_settings_payoff_method_check
  check (payoff_method in ('avalanche', 'snowball'));
-- The handoff has the monthly net worth push off until turned on. No accounts yet, so all rows.
alter table public.user_settings alter column push_net_worth set default false;
update public.user_settings set push_net_worth = false where push_net_worth;

-- ---------------------------------------------------------------- months filled in by hand
-- Net worth history is worked out from entries; a month it can't work out (no bank figure) stays a
-- gap until the user fills it in here. Loans for that month still come from Debts.
create table if not exists public.net_worth_months (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  bank bigint not null,
  investments bigint not null default 0 check (investments >= 0),
  cash bigint not null default 0 check (cash >= 0),
  cards bigint not null default 0 check (cards >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint net_worth_months_user_month_key unique (user_id, month)
);
alter table public.net_worth_months enable row level security;
drop policy if exists "Users can manage their own net worth months" on public.net_worth_months;
create policy "Users can manage their own net worth months" on public.net_worth_months
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- preferences
-- The v12 version plus the payoff plan (extra a month and method).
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
                               'push_pace', 'push_price_up', 'push_debt', 'push_net_worth', 'quiet_hours_on'] loop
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
-- The v12 version plus logged EMIs and hand-filled net worth months.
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

-- ================================================================ 20270106000000_fix_entries_types.sql
-- ---------------------------------------------------------------- Fix old entries: every bank entry
-- "Fix old entries" lists every entry that moved the bank (accountBalance.mjs bankSign): trip and
-- People repayments, settlements and cash withdrawals too. fix_entries refused those ("Only income,
-- expenses not on a card and card bill payments can be fixed here."), so picking one failed. It
-- now takes the same entries bankSign counts: not netted (offset), not paid by someone else.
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
         and t.paid_by is null and coalesce(t.payment_method, '') <> 'offset'
         and (t.type in ('income', 'repayment', 'settlement', 'card_payment', 'cash_withdrawal')
              or (t.type = 'expense' and coalesce(t.payment_method, '') <> 'credit_card')))
     <> (select count(distinct x) from unnest(v_ids) x) then
    raise exception 'Only entries that moved your bank can be fixed here.';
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

-- ================================================================ 20270107000000_forecast.sql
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

-- ================================================================ 20270108000000_forecast_ui.sql
-- v13 forecast UI (plans/v13-ui-plan.md UI-0): a dismissed suggestion keeps the score it had, so it
-- comes back only when it gets more useful; and a category can have a different limit for one pay
-- cycle ("Dec only" from Reports > Suggestions). Re-runnable.

-- ---------------------------------------------------------------- dismissed suggestions
alter table public.forecast_dismissals add column if not exists score bigint;
alter table public.forecast_dismissals drop constraint if exists forecast_dismissals_score_check;
alter table public.forecast_dismissals add constraint forecast_dismissals_score_check check (score is null or score >= 0);

-- ---------------------------------------------------------------- one-cycle limits
-- The limit a category has for the pay cycle starting on cycle_start, in place of its monthly_limit.
-- Same-owner link to the category, gone with it.
create table if not exists public.category_cycle_limits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category_id uuid not null,
  cycle_start date not null,
  monthly_limit bigint not null check (monthly_limit >= 0),
  created_at timestamptz not null default now(),
  constraint category_cycle_limits_category_cycle_key unique (category_id, cycle_start),
  constraint category_cycle_limits_category_id_fkey foreign key (category_id, user_id)
    references public.categories (id, user_id) on delete cascade
);
create index if not exists idx_category_cycle_limits_user on public.category_cycle_limits (user_id, cycle_start);
alter table public.category_cycle_limits enable row level security;
drop policy if exists "Users can manage their own one-cycle limits" on public.category_cycle_limits;
create policy "Users can manage their own one-cycle limits" on public.category_cycle_limits
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- data download
-- The v13 forecast version plus one-cycle limits.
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
    'oneCycleLimits', coalesce((select jsonb_agg(to_jsonb(l) - 'user_id' order by l.cycle_start)
                                  from category_cycle_limits l where l.user_id = v_user), '[]'),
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

-- ================================================================ 20270109000000_cycle_limit_base_switch.sql
-- Convert cycle overrides when the base currency changes, in the same transaction as category limits.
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

  -- Reports read historic overrides against amounts converted to today's base as well.
  update category_cycle_limits set monthly_limit = round(monthly_limit * f) where user_id = v_user;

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

-- ================================================================ 20270110000000_expense_payers.sql
-- The allocation of a bill someone else paid is descriptive. Only my_share is owed.
alter table public.transactions add column if not exists payer_split jsonb;
alter table public.transactions add column if not exists reimbursement_id uuid;
alter table public.transactions drop constraint if exists transactions_payer_split_check;
alter table public.transactions add constraint transactions_payer_split_check check (
  payer_split is null or (paid_by is not null and jsonb_typeof(payer_split) = 'object')
);
alter table public.transactions drop constraint if exists transactions_reimbursement_id_check;
alter table public.transactions add constraint transactions_reimbursement_id_check check (
  reimbursement_id is null or type in ('repayment', 'settlement')
);

-- Use the existing trip writer (including goal draws) and commit the split details with the entry.
create or replace function public.save_payer_expense(p_id uuid, p_trip uuid, p jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  me uuid := auth.uid();
  old transactions%rowtype;
  entry_id uuid := p_id;
  who text := nullif(btrim(p->>'paid_by'), '');
  mine bigint := (p->>'my_share')::bigint;
  total bigint := (p->>'amount')::bigint;
  category uuid := (p->>'category_id')::uuid;
  details jsonb := nullif(p->'payer_split', 'null'::jsonb);
  has_payments boolean;
  paid bigint := 0;
begin
  if me is null then raise exception 'Not authenticated'; end if;
  if total is null or total <= 0 then raise exception 'Enter an amount above zero'; end if;
  if category is not null and not exists (select 1 from categories where id = category) then
    raise exception 'Category not found';
  end if;
  if who is not null then
    if mine is null or mine <= 0 or mine > total then raise exception 'Your share must be above zero and no more than the bill'; end if;
    if details is null or coalesce(details->>'mode', '') not in ('equal', 'custom', 'ratio')
       or jsonb_typeof(details->'shares') is distinct from 'object' then raise exception 'Choose a valid split'; end if;
    if exists (select 1 from jsonb_each_text(details->'shares') a where btrim(a.key) = '' or a.value is null or a.value !~ '^\d+$') then
       raise exception 'Choose valid split amounts';
    end if;
    if mine + (select coalesce(sum(a.value::bigint), 0) from jsonb_each_text(details->'shares') a) <> total then
       raise exception 'Shares must add up to the bill';
    end if;
  elsif mine is not null or details is not null then raise exception 'Pick who paid';
  end if;

  if p_id is not null then
    select * into old from transactions where id = p_id and user_id = me and type = 'expense'
      and trip_id is not distinct from p_trip for update;
    if not found then raise exception 'Expense not found'; end if;
    if old.paid_by is not null then
      -- Match People: linked payments fill their bill first, then the remainder fills oldest shares.
      with payments as (
        select amount, repays from transactions where user_id = me and trip_id is not distinct from p_trip
          and type = 'settlement' and extra is null and payee = old.paid_by
      ), bills as (
        select e.id, e.date, e.my_share, least(e.my_share, coalesce((
          select sum(p.amount) from payments p where p.repays = e.id), 0)) as direct
        from transactions e where e.user_id = me and e.trip_id is not distinct from p_trip
          and e.type = 'expense' and e.paid_by = old.paid_by
      )
      select least(old.my_share, coalesce(sum(direct) filter (where id = p_id), 0) + greatest(0,
        (select coalesce(sum(amount), 0) from payments) - coalesce(sum(direct), 0)
        - coalesce(sum(my_share - direct) filter (where (date, id) < (old.date, old.id)), 0)))
      into paid from bills;
      has_payments := paid > 0;
    else
      select exists (select 1 from transactions t where t.user_id = me and t.trip_id is not distinct from p_trip
        and t.type = 'repayment' and t.extra is null and (t.repays = p_id or
          (t.repays is null and old.shares ? t.payee))) into has_payments;
    end if;
    if has_payments and (old.paid_by is distinct from who or
      (old.paid_by is not null and (p->>'date')::date <> old.date)) then
      raise exception 'Undo the recorded payment before changing the payer or date';
    end if;
    if mine < paid then raise exception 'Your share cannot be less than what you have paid back'; end if;
  end if;

  if p_trip is not null then
    -- Clear old details first so switching the payer can satisfy the column constraint.
    if p_id is not null then update transactions set payer_split = null where id = p_id and user_id = me; end if;
    entry_id := public.save_trip_expense(p_id, p_trip, p);
    update transactions set payer_split = details where id = entry_id and user_id = me;
  else
    if p_id is not null and (old.from_goal is not null or old.from_reserve or old.split is not null
       or old.external_id like 'recurring:%') then raise exception 'This entry uses its existing payment flow'; end if;
    if p_id is null then
      if who is null then raise exception 'Pick who paid'; end if;
      insert into transactions (user_id, type, amount, date, category_id, note, payee, paid_by, my_share,
        payer_split, original_amount, original_currency, fx_rate, fx_date)
      values (me, 'expense', total, (p->>'date')::date, category, p->>'note', nullif(p->>'payee',''),
        who, mine, details, (p->>'original_amount')::bigint, p->>'original_currency',
        (p->>'fx_rate')::numeric, (p->>'fx_date')::date) returning id into entry_id;
    else
      update transactions set amount = total, date = (p->>'date')::date, category_id = category,
        note = p->>'note', payee = nullif(p->>'payee',''), paid_by = who, my_share = mine, payer_split = details,
        payment_method = case when who is null then p->>'payment_method' end,
        card_id = case when who is null then (p->>'card_id')::uuid end,
        original_amount = (p->>'original_amount')::bigint, original_currency = p->>'original_currency',
        fx_rate = (p->>'fx_rate')::numeric, fx_date = (p->>'fx_date')::date,
        shares = case when who is null then nullif(p->'shares', 'null'::jsonb) end,
        split_mode = case when who is null then p->>'split_mode' end,
        split_ratios = case when who is null then nullif(p->'split_ratios', 'null'::jsonb) end
      where id = p_id and user_id = me;
    end if;
  end if;
  return entry_id;
end;
$$;
revoke execute on function public.save_payer_expense(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_payer_expense(uuid, uuid, jsonb) to authenticated;

-- merge_people(keep, drop): everything under `drop` moves to `keep`: shares (amounts added up when
-- an expense has both), paid_by, payee, via, trip people, recurring splits, and the people row
-- (the note too, when `keep` has none). Only names change, never amounts, so entries from locked
-- cycles are renamed as well. Returns the rows as they were, for undo_merge_people.
create or replace function public.merge_people(p_keep text, p_drop text)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  k text := btrim(p_keep);
  d text := btrim(p_drop);
  v jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if k = '' or d = '' or lower(k) = lower(d) or lower(k) = 'you' or lower(d) = 'you' then
    raise exception 'Pick two different people';
  end if;
  select jsonb_build_object(
    'transactions', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'shares', t.shares, 'paid_by', t.paid_by,
                                                                 'payee', t.payee, 'via', t.via, 'payer_split', t.payer_split))
                                from transactions t
                               where t.user_id = auth.uid()
                                 and (t.shares ? d or t.paid_by = d or t.payee = d or t.via = d or t.payer_split->'shares' ? d)), '[]'::jsonb),
    'trips', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'people', x.people))
                         from trips x where x.user_id = auth.uid() and d = any(x.people)), '[]'::jsonb),
    'recurring_items', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'split', r.split))
                                   from recurring_items r
                                  where r.user_id = auth.uid() and r.split is not null and r.split->'people' ? d), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(to_jsonb(p)) from people p
                         where p.user_id = auth.uid() and lower(btrim(p.name)) in (lower(k), lower(d))), '[]'::jsonb)
  ) into v;

  perform set_config('savefirst.bypass', 'on', true);
  update transactions t
     set shares = case when t.shares ? d
                       then (t.shares - d - k) || jsonb_build_object(k, coalesce((t.shares->>k)::bigint, 0) + (t.shares->>d)::bigint)
                       else t.shares end,
         payer_split = case when t.payer_split->'shares' ? d then jsonb_build_object(
           'mode', case when t.payer_split->>'mode' = 'equal' and t.payer_split->'shares' ? k
                        then 'custom' else t.payer_split->>'mode' end,
           'shares', ((t.payer_split->'shares') - d - k) || jsonb_build_object(k,
             coalesce((t.payer_split->'shares'->>k)::bigint, 0) + (t.payer_split->'shares'->>d)::bigint),
           'ratios', case when t.payer_split->'ratios' ? d then
             ((t.payer_split->'ratios') - d - k) || jsonb_build_object(k,
               coalesce((t.payer_split->'ratios'->>k)::numeric, 0) + (t.payer_split->'ratios'->>d)::numeric)
             else t.payer_split->'ratios' end)
           else t.payer_split end,
         paid_by = case when t.paid_by = d then k else t.paid_by end,
         payee = case when t.payee = d then k else t.payee end,
         -- Paid back for themselves under the other name: not "via" anyone any more.
         via = case when t.via = d then nullif(k, case when t.payee = d then k else t.payee end)
                    when t.via = k and t.payee = d then null
                    else t.via end,
         updated_at = now()
   where t.user_id = auth.uid() and (t.shares ? d or t.paid_by = d or t.payee = d or t.via = d or t.payer_split->'shares' ? d);
  update trips x
     set people = (select array_agg(distinct case when n = d then k else n end) from unnest(x.people) n),
         updated_at = now()
   where x.user_id = auth.uid() and d = any(x.people);
  update recurring_items r
     set split = r.split
       || jsonb_build_object('people', (select jsonb_agg(distinct case when n = d then k else n end)
                                          from jsonb_array_elements_text(r.split->'people') n))
       || jsonb_build_object('shares', (select coalesce(jsonb_object_agg(n, a), '{}'::jsonb) from (
            select case when e.key = d then k else e.key end n, sum(e.value::bigint) a
              from jsonb_each_text(r.split->'shares') e group by 1) s))
   where r.user_id = auth.uid() and r.split is not null and r.split->'people' ? d;
  perform set_config('savefirst.bypass', 'off', true);

  if exists (select 1 from people where user_id = auth.uid() and lower(btrim(name)) = lower(k)) then
    update people p
       set note = case when p.note = '' then coalesce((select q.note from people q where q.user_id = auth.uid()
                                                          and lower(btrim(q.name)) = lower(d)), '') else p.note end,
           updated_at = now()
     where p.user_id = auth.uid() and lower(btrim(p.name)) = lower(k);
    delete from people where user_id = auth.uid() and lower(btrim(name)) = lower(d);
  else
    update people set name = k, updated_at = now() where user_id = auth.uid() and lower(btrim(name)) = lower(d);
  end if;
  return v;
end;
$$;
grant execute on function public.merge_people(text, text) to authenticated;

-- Undo a merge: put back the rows merge_people returned.
create or replace function public.undo_merge_people(p jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  e jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'Nothing to restore'; end if;
  perform set_config('savefirst.bypass', 'on', true);
  update transactions t
     set shares = c.shares, paid_by = c.paid_by, payee = c.payee, via = c.via,
         payer_split = case when c.has_payer_split then c.payer_split else t.payer_split end, updated_at = now()
    from (select (x->>'id')::uuid as id, nullif(x->'shares', 'null'::jsonb) as shares, x->>'paid_by' as paid_by,
                 x->>'payee' as payee, x->>'via' as via, nullif(x->'payer_split', 'null'::jsonb) as payer_split,
                 x ? 'payer_split' as has_payer_split
            from jsonb_array_elements(coalesce(p->'transactions', '[]'::jsonb)) x) c
   where t.id = c.id and t.user_id = auth.uid();
  update trips x set people = c.people, updated_at = now()
    from jsonb_to_recordset(coalesce(p->'trips', '[]'::jsonb)) as c(id uuid, people text[])
   where x.id = c.id and x.user_id = auth.uid();
  update recurring_items r set split = c.split
    from jsonb_to_recordset(coalesce(p->'recurring_items', '[]'::jsonb)) as c(id uuid, split jsonb)
   where r.id = c.id and r.user_id = auth.uid();
  perform set_config('savefirst.bypass', 'off', true);
  -- The two people rows as they were (merging deleted or renamed one, and may have set a note).
  delete from people
   where user_id = auth.uid()
     and lower(btrim(name)) in (select lower(btrim(x->>'name')) from jsonb_array_elements(coalesce(p->'people', '[]'::jsonb)) x);
  for e in select x from jsonb_array_elements(coalesce(p->'people', '[]'::jsonb)) x loop
    insert into people select (jsonb_populate_record(null::people, e || jsonb_build_object('user_id', auth.uid()))).*;
  end loop;
end;
$$;
grant execute on function public.undo_merge_people(jsonb) to authenticated;

-- ================================================================ 20270111000000_rounded_reimbursements.sql
-- A rounded payment and its share changes commit together. Undo uses the same operation
-- with the payment IDs and the previous shares, guarded by the versions saved below.
create or replace function public.save_rounded_reimbursement(p_rows jsonb, p_shares jsonb, p_remove uuid[] default '{}')
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  me uuid := auth.uid();
  ids uuid[] := '{}';
  previous jsonb;
  affected integer;
begin
  if me is null then raise exception 'Not authenticated'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_typeof(p_shares) is distinct from 'array' then
    raise exception 'Choose payments and shares';
  end if;

  perform 1 from transactions t
    where t.user_id = me and t.id in (select (s->>'id')::uuid from jsonb_array_elements(p_shares) s)
    order by t.id for update;
  if exists (
    select 1 from jsonb_to_recordset(p_shares) as s(id uuid, expected_updated_at timestamptz)
    left join transactions t on t.id = s.id and t.user_id = me
    where t.id is null or t.updated_at is distinct from s.expected_updated_at
  ) then raise exception 'An expense has changed. Refresh and try again.'; end if;

  if cardinality(p_remove) > 0 then
    delete from transactions where user_id = me and id = any(p_remove) and type in ('settlement', 'repayment');
    get diagnostics affected = row_count;
    if affected <> cardinality(p_remove) then raise exception 'A payment has already changed'; end if;
  end if;

  if exists (select 1 from jsonb_array_elements(p_rows) p
             where coalesce(p->>'type', '') not in ('settlement', 'repayment')) then
    raise exception 'Choose reimbursements';
  end if;
  with added as (
    insert into transactions (user_id, type, amount, date, payee, payment_method, trip_id, repays, via, extra,
                              pay_group, reimbursement_id, note)
    select me, r.type, r.amount, r.date, r.payee, r.payment_method, r.trip_id, r.repays, r.via, r.extra,
           r.pay_group, r.reimbursement_id, r.note
    from jsonb_to_recordset(p_rows) as r(type text, amount bigint, date date, payee text, payment_method text,
      trip_id uuid, repays uuid, via text, extra text, pay_group uuid, reimbursement_id uuid, note text)
    returning id
  ) select coalesce(array_agg(id), '{}') into ids from added;

  previous := public.set_shares(p_shares);
  return jsonb_build_object('ids', ids, 'old', coalesce((
    select jsonb_agg(s || jsonb_build_object('expected_updated_at', t.updated_at))
    from jsonb_array_elements(previous) s join transactions t on t.id = (s->>'id')::uuid and t.user_id = me
  ), '[]'::jsonb));
end;
$$;

revoke execute on function public.save_rounded_reimbursement(jsonb, jsonb, uuid[]) from public, anon;
grant execute on function public.save_rounded_reimbursement(jsonb, jsonb, uuid[]) to authenticated;

-- ================================================================ 20270112000000_reconcile_balance_checks.sql
-- Keep same-day payments that were present at each check, so a replacement can
-- be recognized even if it has new transaction and group IDs.
alter table public.user_settings add column if not exists bank_check_payments jsonb;
alter table public.user_settings add column if not exists cash_check_payments jsonb;

create or replace function public.snapshot_balance_payments()
returns trigger language plpgsql security invoker set search_path = public as $$
declare
  bank_changed boolean := (new.bank_date, new.bank_checked_at) is distinct from (old.bank_date, old.bank_checked_at);
  cash_changed boolean := (new.cash_as_of, new.cash_seen) is distinct from (old.cash_as_of, old.cash_seen)
    or (new.cash_as_of is not null and new.cash_check_payments is null);
  bank_snapshot jsonb;
  cash_snapshot jsonb;
begin
  if not bank_changed and not cash_changed then return new; end if;

  select coalesce(jsonb_agg(to_jsonb(p) - 'for_bank' - 'for_cash') filter (where p.for_bank), '[]'),
         coalesce(jsonb_agg(to_jsonb(p) - 'for_bank' - 'for_cash') filter (where p.for_cash), '[]')
    into bank_snapshot, cash_snapshot
    from (
      select t.id, t.type, t.amount, t.payee, t.via, t.payment_method, t.trip_id, t.base_currency,
             t.reimbursement_id, t.pay_group,
             bank_changed and t.date = new.bank_date and t.created_at <= new.bank_checked_at
               and not (t.payment_method is not distinct from 'cash' and new.cash_from is not null and t.date >= new.cash_from) as for_bank,
             cash_changed and t.date = new.cash_as_of and t.payment_method = 'cash' and t.id = any(new.cash_seen) as for_cash
      from transactions t
      where t.user_id = new.user_id and t.date in (new.bank_date, new.cash_as_of)
        and t.type in ('repayment', 'settlement') and t.payment_method is distinct from 'offset'
    ) p;

  if bank_changed then new.bank_check_payments := bank_snapshot; end if;
  if cash_changed then new.cash_check_payments := cash_snapshot; end if;
  return new;
end;
$$;

drop trigger if exists user_settings_snapshot_balance_payments on public.user_settings;
create trigger user_settings_snapshot_balance_payments
before update of bank_date, bank_checked_at, cash_as_of, cash_seen on public.user_settings
for each row execute function public.snapshot_balance_payments();

-- A close's timestamp is distinct from updated_at, which also changes on edits and base switches.
alter table public.investments add column if not exists closed_logged_at timestamptz;

create or replace function public.stamp_investment_close()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.closed_on is distinct from old.closed_on then
    new.closed_logged_at := case when new.closed_on is not null then now() end;
  end if;
  return new;
end;
$$;

drop trigger if exists investments_stamp_close on public.investments;
create trigger investments_stamp_close before insert or update of closed_on on public.investments
for each row execute function public.stamp_investment_close();

-- ================================================================ 20270113000000_default_expense_payment_method.sql
-- Run after transactions_default_payment_method so recurring payment defaults take precedence.
-- A bill someone else paid still has no payment method on the user's account.
create or replace function public.fill_expense_payment_method()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if new.type = 'expense' and new.paid_by is null and new.payment_method is null then
    new.payment_method := 'other';
  end if;
  return new;
end;
$$;

drop trigger if exists transactions_fill_expense_payment_method on public.transactions;
create trigger transactions_fill_expense_payment_method
before insert or update of type, payment_method, paid_by on public.transactions
for each row execute function public.fill_expense_payment_method();

-- ================================================================ 20270114000000_confirm_bank_credits.sql
-- Keep the SMS identity independently of external_id, which recurring income uses for its cycle.
alter table public.transactions add column if not exists sms_credit_key text;
update public.transactions t set sms_credit_key = d.dedupe_key
from public.bank_drafts d
where d.user_id = t.user_id and d.transaction_id = t.id and d.kind = 'credit' and d.status = 'logged'
  and t.sms_credit_key is null;
create unique index if not exists transactions_sms_credit_key on public.transactions (user_id, sms_credit_key)
  where sms_credit_key is not null;

-- Returning no row makes ingest_bank_sms report a duplicate even after old draft rows expire.
create or replace function public.skip_logged_bank_credit()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if new.kind = 'credit' and exists (
    select 1 from transactions where user_id = new.user_id and sms_credit_key = new.dedupe_key
  ) then return null; end if;
  return new;
end;
$$;
drop trigger if exists skip_logged_bank_credit on public.bank_drafts;
create trigger skip_logged_bank_credit before insert on public.bank_drafts
for each row execute function public.skip_logged_bank_credit();

create or replace function public.confirm_bank_credit(p_draft uuid, p_entry jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  draft bank_drafts;
  expense transactions;
  tx uuid;
  amount_in bigint := (p_entry->>'amount')::bigint;
  date_in date := (p_entry->>'date')::date;
  payee_in text := nullif(btrim(p_entry->>'payee'), '');
  note_in text := nullif(btrim(p_entry->>'note'), '');
  name_in text := p_entry->>'name';
  income_type_in text := p_entry->>'income_type';
  counts_from_in date := (p_entry->>'counts_from')::date;
  recipient text := p_entry->>'person';
  expense_id uuid := (p_entry->>'repays')::uuid;
  item uuid := (p_entry->>'item_id')::uuid;
  repeating boolean := coalesce((p_entry->>'repeat')::boolean, false);
  paid bigint;
  current_base text;
begin
  select * into draft from bank_drafts
  where id = p_draft and user_id = auth.uid() and kind = 'credit' for update;
  if not found then raise exception 'Bank credit not found'; end if;
  if draft.status = 'logged' and draft.transaction_id is not null then return draft.transaction_id; end if;
  if draft.status <> 'new' then raise exception 'This bank credit is no longer waiting for review'; end if;
  if amount_in is null or amount_in <= 0 or date_in is null then raise exception 'Enter an amount and date'; end if;

  if expense_id is not null then
    select * into expense from transactions
    where id = expense_id and user_id = draft.user_id and type = 'expense' and paid_by is null for update;
    if not found or recipient is null or not coalesce(expense.shares ? recipient, false) or date_in < expense.date then
      raise exception 'Choose an expense with an outstanding share';
    end if;
    select currency into current_base from user_settings where user_id = draft.user_id;
    -- Compare like currencies. The review form uses the ledger's allocation and conversion rules
    -- for older shares, including payments that were not explicitly linked to an expense.
    if expense.base_currency = current_base then
      select coalesce(sum(t.amount), 0) into paid from transactions t
      where t.user_id = draft.user_id and t.type = 'repayment' and t.repays = expense.id
        and t.payee = recipient and t.base_currency = expense.base_currency;
      if paid + amount_in > (expense.shares->>recipient)::bigint then
        raise exception 'The reimbursement exceeds the remaining share';
      end if;
    end if;
    insert into transactions (user_id, type, amount, date, payee, via, payment_method, trip_id, repays, reimbursement_id)
    values (draft.user_id, 'repayment', amount_in, date_in, recipient, nullif(payee_in, recipient),
      case when draft.upi_ref is null then 'other' else 'upi' end, expense.trip_id, expense.id, gen_random_uuid())
    returning id into tx;
  elsif item is not null or repeating then
    tx := public.record_entry_with_recurring(p_type => 'income', p_amount => amount_in, p_date => date_in,
      p_category_id => null, p_note => name_in, p_item_id => item, p_make_recurring => repeating and item is null,
      p_day => (p_entry->>'day')::smallint, p_income_type => income_type_in,
      p_cycle_key => p_entry->>'cycle_key', p_counts_from => counts_from_in);
  else
    tx := public.record_received_income(name_in, amount_in, date_in, income_type_in, counts_from_in);
  end if;

  update transactions set source = 'sms', sms_credit_key = draft.dedupe_key,
    external_id = coalesce(external_id, 'sms:' || draft.dedupe_key), note = note_in,
    payee = case when expense_id is null then payee_in else payee end,
    original_amount = (p_entry->>'original_amount')::bigint,
    original_currency = p_entry->>'original_currency', fx_rate = (p_entry->>'fx_rate')::numeric,
    fx_date = (p_entry->>'fx_date')::date
  where id = tx and user_id = draft.user_id;
  perform public.log_bank_draft(p_draft, tx);
  return tx;
end;
$$;

create or replace function public.undo_bank_credit(p_draft uuid, p_transaction uuid)
returns void language plpgsql security invoker set search_path = public as $$
begin
  perform 1 from bank_drafts where id = p_draft and user_id = auth.uid() and kind = 'credit'
    and status = 'logged' and transaction_id = p_transaction for update;
  if not found then raise exception 'This bank credit has already changed'; end if;
  delete from transactions where id = p_transaction and user_id = auth.uid();
  if not found then raise exception 'This bank credit has already changed'; end if;
  update bank_drafts set status = 'new', done_at = null where id = p_draft and user_id = auth.uid();
end;
$$;

revoke execute on function public.confirm_bank_credit(uuid, jsonb), public.undo_bank_credit(uuid, uuid) from public, anon;
grant execute on function public.confirm_bank_credit(uuid, jsonb), public.undo_bank_credit(uuid, uuid) to authenticated;

-- ================================================================ 20270115000000_card_monthly_reminder.sql
alter table public.credit_cards add column if not exists reminder_day smallint
  check (reminder_day between 1 and 31);

-- ================================================================ 20270116000000_fix_transaction_split_ambiguity.sql
-- Refresh the split trigger for databases that applied the original ledger tools migration.
-- That version used e as both a PL/pgSQL variable and a JSON element alias.
create or replace function public.transaction_split()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_e jsonb;
  v_parts jsonb := '[]'::jsonb;
  v_n int;
  v_i int := 0;
  v_used bigint := 0;
  v_a bigint;
begin
  if tg_op = 'UPDATE' and new.split is not null and new.split is not distinct from old.split then
    if new.type <> 'expense' or coalesce(new.from_reserve, false) or new.category_id is distinct from old.category_id then
      new.split := null;
    elsif new.amount <> old.amount then
      v_n := jsonb_array_length(new.split);
      for v_e in select x from jsonb_array_elements(new.split) x loop
        v_i := v_i + 1;
        v_a := case when v_i = v_n then new.amount - v_used
                    else floor((v_e->>'amount')::numeric * new.amount / old.amount)::bigint end;
        v_used := v_used + v_a;
        v_parts := v_parts || jsonb_build_array(jsonb_set(v_e, '{amount}', to_jsonb(v_a)));
      end loop;
      new.split := v_parts;
    end if;
  end if;
  if new.split is not null and jsonb_typeof(new.split) = 'array' then
    if exists (
      select 1 from jsonb_array_elements(new.split) e
       where not exists (select 1 from categories c
                          where c.id::text = e->>'category_id' and c.user_id = new.user_id)
    ) then
      raise exception 'Category not found';
    end if;
    new.category_id := (new.split->0->>'category_id')::uuid;
  end if;
  return new;
end;
$$;

-- ================================================================ 20270117000000_cash_shortfall_ledger_balance.sql
-- Store the wallet balance before booking the shortfall. The expense then changes
-- cash through the ledger, including when it is deleted or restored by Undo.

-- Move the most recent shortfall on each last count out of its existing snapshot.
-- Cash stays at the counted amount while the expense exists.
with latest_shortfall as (
  select distinct on (s.user_id) s.user_id, t.id, t.amount, t.base_currency
    from public.user_settings s
    join public.transactions t on t.user_id = s.user_id and t.date = s.cash_as_of
   where t.type = 'expense' and t.payment_method = 'cash' and t.trip_id is null
     and t.note = 'Unrecorded cash spending' and t.source = 'manual'
   order by s.user_id, t.created_at desc, t.id desc
)
update public.user_settings s
   set cash_amount = s.cash_amount + t.amount,
       cash_seen = array_remove(s.cash_seen, t.id)
  from latest_shortfall t
 where s.user_id = t.user_id and t.id = any(s.cash_seen) and t.base_currency = s.currency;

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
     set cash_amount = case when p_gap < 0 then p_amount - p_gap else p_amount end,
         cash_as_of = p_today, cash_from = coalesce(cash_from, p_today),
         cash_seen = coalesce((
           select array_agg(id) from public.transactions
            where user_id = v_user and date = p_today
              and id is distinct from (case when p_gap < 0 then v_id end)
         ), '{}'),
         cash_low = coalesce(p_low, cash_low), updated_at = now()
   where user_id = v_user;
  return v_id;
end;
$$;

-- ================================================================ 20270118000000_cash_count_expenses.sql
-- Expenses logged from Count my cash stay reversible after saving that count.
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
  v_currency text;
  v_seen uuid[];
  v_shortfalls bigint;
  v_id uuid;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter how much cash you have.'; end if;
  if p_low is not null and p_low < 0 then raise exception 'Enter a reminder amount of 0 or more.'; end if;
  -- current_date is UTC: one day of slack either way for the user's own today.
  if p_today is null or p_today > current_date + 1 or p_today < current_date - 1 then
    raise exception 'A count is for today.';
  end if;
  select cash_from, currency into v_from, v_currency from public.user_settings where user_id = v_user for update;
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

  -- Keep reconciliation expenses as ledger movements after the count baseline.
  select coalesce(array_agg(id) filter (where not shortfall), '{}'),
         coalesce(sum(amount) filter (where shortfall), 0)
    into v_seen, v_shortfalls
    from (
      select t.id, t.amount,
             t.id is not distinct from (case when p_gap < 0 then v_id end)
             or (t.source = 'cash_count' and t.type = 'expense' and t.payment_method is not distinct from 'cash'
                 and t.paid_by is null and t.base_currency = v_currency) as shortfall
        from public.transactions t
       where t.user_id = v_user and t.date = p_today
    ) entries;

  update public.user_settings
     set cash_amount = p_amount + v_shortfalls,
         cash_as_of = p_today, cash_from = coalesce(cash_from, p_today),
         cash_seen = v_seen,
         cash_low = coalesce(p_low, cash_low), updated_at = now()
   where user_id = v_user;
  return v_id;
end;
$$;

-- ================================================================ 20270119000000_backdated_cash_count_expenses.sql
-- Keep backdated cash reconciliation expenses in the ledger portion of the wallet balance.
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
  v_currency text;
  v_seen uuid[];
  v_shortfalls bigint;
  v_id uuid;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter how much cash you have.'; end if;
  if p_low is not null and p_low < 0 then raise exception 'Enter a reminder amount of 0 or more.'; end if;
  -- current_date is UTC: one day of slack either way for the user's own today.
  if p_today is null or p_today > current_date + 1 or p_today < current_date - 1 then
    raise exception 'A count is for today.';
  end if;
  select cash_from, currency into v_from, v_currency from public.user_settings where user_id = v_user for update;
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

  -- Keep reconciliation expenses as ledger movements after the count baseline.
  select coalesce(array_agg(id) filter (where not shortfall), '{}'),
         coalesce(sum(amount) filter (where shortfall), 0)
    into v_seen, v_shortfalls
    from (
      select t.id, t.amount,
             t.id is not distinct from (case when p_gap < 0 then v_id end)
             or (t.source in ('cash_count', 'cash_count_expense') and t.type = 'expense'
                 and t.payment_method is not distinct from 'cash' and t.paid_by is null
                 and t.base_currency = v_currency) as shortfall
        from public.transactions t
       where t.user_id = v_user and t.date <= p_today
         and (t.date = p_today or t.source = 'cash_count_expense')
    ) entries;

  update public.user_settings
     set cash_amount = p_amount + v_shortfalls,
         cash_as_of = p_today, cash_from = coalesce(cash_from, p_today),
         cash_seen = v_seen,
         cash_low = coalesce(p_low, cash_low), updated_at = now()
   where user_id = v_user;
  return v_id;
end;
$$;

-- Appearance preferences use the existing per-account user_settings policies.
alter table public.user_settings
  add column if not exists color_palette jsonb,
  drop constraint if exists user_settings_color_palette_valid,
  add constraint user_settings_color_palette_valid check (
    color_palette is null or (jsonb_typeof(color_palette) = 'object' and pg_column_size(color_palette) <= 65536)
  );


-- 20270121000000_privacy_baseline.sql
-- Keep the existing avatar column for older clients, but store only an owner-scoped object path.
update storage.buckets set public = false where id = 'avatars';

drop policy if exists "Users can read their own avatars" on storage.objects;
create policy "Users can read their own avatars" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

update public.user_settings s
set avatar_url = (
  select o.name from storage.objects o
  where o.bucket_id = 'avatars'
    and o.name ~ ('^' || s.user_id::text || '/[A-Za-z0-9_-]+\.(png|jpe?g|webp)$')
    and o.name = regexp_replace(s.avatar_url, '^https?://[^/]+/storage/v1/object/public/avatars/', '')
)
where s.avatar_url is not null;

alter table public.user_settings add constraint avatar_owner_path
  check (avatar_url is null or avatar_url ~ ('^' || user_id::text || '/[A-Za-z0-9_-]+\.(png|jpe?g|webp)$'));

-- Older callers can still send the legacy input. It is discarded before it can be stored.
create or replace function public.discard_bank_draft_text()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.raw := null;
  return new;
end;
$$;

revoke all on function public.discard_bank_draft_text() from public;

create trigger discard_bank_draft_text before insert or update of raw on public.bank_drafts
  for each row execute function public.discard_bank_draft_text();

update public.bank_drafts set raw = null where raw is not null;

create table public.privacy_choices (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  purpose text not null check (purpose in ('bank_sms', 'adult_signup', 'terms')),
  allowed boolean not null,
  notice_version text not null,
  recorded_at timestamptz not null default now()
);
alter table public.privacy_choices enable row level security;
revoke all on public.privacy_choices from public, anon, authenticated;
grant select on public.privacy_choices to authenticated;
create policy "Users can read their own privacy choices" on public.privacy_choices for select to authenticated
  using (user_id = (select auth.uid()));
create index privacy_choices_user_idx on public.privacy_choices (user_id, recorded_at);

-- Enable as a Before User Created hook alongside the client rollout. Existing sign-ins are unaffected.
create or replace function public.require_adult_signup(event jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  metadata jsonb := event #> '{user,user_metadata}';
begin
  if (metadata->'adult_declared') is distinct from 'true'::jsonb
     or coalesce(metadata->>'terms_version', '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(metadata->>'policy_version', '') !~ '^\d{4}-\d{2}-\d{2}$' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403,
      'message', 'Create your account using the SaveFirst signup form first.'));
  end if;
  return '{}'::jsonb;
end;
$$;

revoke all on function public.require_adult_signup(jsonb) from public, anon, authenticated;
grant execute on function public.require_adult_signup(jsonb) to supabase_auth_admin;

create or replace function public.record_signup_choices()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.raw_user_meta_data->'adult_declared' = 'true'::jsonb
     and new.raw_user_meta_data->>'policy_version' ~ '^\d{4}-\d{2}-\d{2}$'
     and new.raw_user_meta_data->>'terms_version' ~ '^\d{4}-\d{2}-\d{2}$' then
    insert into public.privacy_choices (user_id, purpose, allowed, notice_version) values
      (new.id, 'adult_signup', true, new.raw_user_meta_data->>'policy_version'),
      (new.id, 'terms', true, new.raw_user_meta_data->>'terms_version');
  end if;
  return new;
end;
$$;

revoke all on function public.record_signup_choices() from public;
create trigger on_auth_user_privacy_choices after insert on auth.users
  for each row execute function public.record_signup_choices();

revoke execute on function public.create_ingest_token() from public, anon, authenticated;

create or replace function public.set_bank_sms_privacy(p_enabled boolean, p_notice_version text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  issued_token text;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  if p_enabled is null or p_notice_version is distinct from 'bank-sms-v1' then
    raise exception 'invalid_bank_sms_choice' using errcode = '22023';
  end if;

  -- Serialize choices for this account, even when a token has not been issued yet.
  perform 1 from public.user_settings where user_id = uid for update;
  if p_enabled then
    issued_token := public.create_ingest_token();
  else
    delete from public.ingest_tokens where user_id = uid;
  end if;
  insert into public.privacy_choices (user_id, purpose, allowed, notice_version)
  values (uid, 'bank_sms', p_enabled, p_notice_version);
  return issued_token;
end;
$$;

revoke all on function public.set_bank_sms_privacy(boolean, text) from public, anon;
grant execute on function public.set_bank_sms_privacy(boolean, text) to authenticated;

revoke delete on public.ingest_tokens from authenticated;

-- Run from an approved daily job. The retention schedule and any holds are reviewed before enabling it.
create or replace function public.purge_expired_pending_bank_drafts()
returns bigint language sql security definer set search_path = '' as $$
  with expired as (
    delete from public.bank_drafts where status = 'new' and created_at < now() - interval '30 days'
    returning 1
  ) select count(*) from expired;
$$;

revoke all on function public.purge_expired_pending_bank_drafts() from public, anon, authenticated;
grant execute on function public.purge_expired_pending_bank_drafts() to service_role;

-- Lock the active token through draft insertion so revocation and ingestion are ordered.
create or replace function public.ingest_bank_sms(p_token text, p_draft jsonb)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid;
  v_key text := p_draft->>'dedupe_key';
  v_kind text := p_draft->>'kind';
  v_last4 text := nullif(p_draft->>'last4', '');
  v_card uuid;
  v_id uuid;
begin
  -- Same error for a malformed and an unknown token.
  if p_token is null or p_token !~ '^sf_[0-9a-f]{64}$' then
    raise exception 'invalid_token' using errcode = '28000';
  end if;
  update ingest_tokens set last_used_at = now()
   where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') returning user_id into uid;
  if uid is null then
    raise exception 'invalid_token' using errcode = '28000';
  end if;

  if (select count(*) from bank_drafts where user_id = uid and created_at > now() - interval '1 day') >= 200 then
    raise exception 'draft_limit' using errcode = '54000';
  end if;
  -- Finished drafts are kept 30 days (undo, "already logged" checks), then dropped.
  delete from bank_drafts where user_id = uid and status <> 'new' and done_at < now() - interval '30 days';

  -- Already in the ledger from an earlier draft of the same SMS.
  if exists (select 1 from transactions where user_id = uid and external_id = 'sms:' || v_key) then
    return 'duplicate';
  end if;

  -- The route can't see the user's cards, so the last 4 digits are matched here.
  if v_last4 is not null and v_kind <> 'credit' then
    select id into v_card from credit_cards
     where user_id = uid and last4 = v_last4 and archived_at is null
     order by created_at limit 1;
    if v_card is not null then v_kind := 'card'; end if;
  end if;

  insert into bank_drafts (user_id, kind, amount, currency, payee, last4, card_id, upi_ref, sms_date, dedupe_key)
  values (
    uid, v_kind, (p_draft->>'amount')::bigint, coalesce(p_draft->>'currency', 'INR'),
    nullif(p_draft->>'payee', ''), v_last4, v_card, nullif(p_draft->>'upi_ref', ''),
    coalesce((p_draft->>'sms_date')::date, current_date), v_key
  )
  on conflict (user_id, dedupe_key) do nothing
  returning id into v_id;
  return case when v_id is null then 'duplicate' else 'new' end;
end;
$$;
revoke execute on function public.ingest_bank_sms(text, jsonb) from public;
grant execute on function public.ingest_bank_sms(text, jsonb) to anon, authenticated;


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
                       'hasPhoto', s.avatar_url is not null, 'memberSince', s.created_at)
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
    'oneCycleLimits', coalesce((select jsonb_agg(to_jsonb(l) - 'user_id' order by l.cycle_start)
                                  from category_cycle_limits l where l.user_id = v_user), '[]'),
    'cards', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' order by c.created_at)
                         from credit_cards c where c.user_id = v_user), '[]'),
    'trips', coalesce((select jsonb_agg(to_jsonb(t) - 'user_id' order by t.start_date)
                         from trips t where t.user_id = v_user), '[]'),
    'people', coalesce((select jsonb_agg(to_jsonb(p) - 'user_id' order by p.name)
                          from people p where p.user_id = v_user), '[]'),
    'bankDrafts', coalesce((select jsonb_agg(
                                      to_jsonb(b) - 'user_id' - 'raw' - 'dedupe_key' - 'upi_ref' order by b.created_at)
                                from bank_drafts b where b.user_id = v_user), '[]'),
    'signInHistory', coalesce((select jsonb_agg(to_jsonb(e) - 'user_id' - 'session_id' - 'id' order by e.created_at)
                                    from sign_in_events e where e.user_id = v_user), '[]'),
    'privacyChoices', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' - 'id' order by c.recorded_at)
                                     from privacy_choices c where c.user_id = v_user), '[]'),
    'entries', coalesce((select jsonb_agg(
                                  case when t.external_id like 'sms:%' then to_jsonb(t) - 'user_id' - 'external_id'
                                       else to_jsonb(t) - 'user_id' end order by t.date, t.created_at)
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
revoke execute on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;

-- 20270122000000_family_and_supervision.sql
-- Adult families and invitations
-- Families are a directory, not a grant to read another account's ledger.
create table public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  organizer_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.family_members (
  family_id uuid not null references public.families(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (family_id, user_id)
);
create index on public.family_members (user_id);

create table public.family_invitations (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  email text not null,
  token_hash text not null unique,
  expires_at timestamptz not null default now() + interval '7 days',
  resolved_at timestamptz,
  resolution text check (resolution in ('accepted', 'declined', 'revoked'))
);
create index on public.family_invitations (family_id);

alter table public.families enable row level security;
alter table public.family_members enable row level security;
alter table public.family_invitations enable row level security;
revoke all on public.families, public.family_members, public.family_invitations from anon, authenticated, public;

create function public.get_my_families()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', f.id, 'name', f.name, 'organizer', f.organizer_id = auth.uid(),
    'members', (select jsonb_agg(jsonb_build_object(
      'id', m.user_id, 'name', coalesce(nullif(s.display_name, ''), 'Family member'),
      'organizer', f.organizer_id = m.user_id, 'isYou', m.user_id = auth.uid()
    ) order by m.joined_at) from public.family_members m
      left join public.user_settings s on s.user_id = m.user_id where m.family_id = f.id),
    'invitations', case when f.organizer_id = auth.uid() then (
      select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'expiresAt', i.expires_at)), '[]')
      from public.family_invitations i where i.family_id = f.id and i.resolved_at is null and i.expires_at > now()
    ) else '[]'::jsonb end
  ) order by f.created_at), '[]')
  from public.families f join public.family_members self on self.family_id = f.id
  where self.user_id = auth.uid()
$$;

create function public.create_family(p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  result uuid;
begin
  if actor is null then raise insufficient_privilege; end if;
  if length(btrim(coalesce(p_name, ''))) not between 1 and 60 then
    raise exception 'invalid_family_name' using errcode = '22023';
  end if;
  -- Serialize with other family creation requests by this account.
  perform 1 from auth.users where id = actor for update;
  if (select count(*) from public.families where organizer_id = actor) >= 10 then
    raise exception 'family_limit' using errcode = '22023';
  end if;
  insert into public.families (name, organizer_id) values (btrim(p_name), actor) returning id into result;
  insert into public.family_members (family_id, user_id) values (result, actor);
  return result;
end;
$$;

create function public.invite_family_adult(p_family uuid, p_email text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  address text := lower(btrim(coalesce(p_email, '')));
  token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  perform 1 from public.families where id = p_family and organizer_id = auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  if length(address) > 254 or address !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'invalid_invitation_email' using errcode = '22023';
  end if;
  if (select count(*) from public.family_invitations where family_id = p_family and expires_at > now()) >= 30 then
    raise exception 'invitation_limit' using errcode = '22023';
  end if;
  update public.family_invitations set resolved_at = now(), resolution = 'revoked'
  where family_id = p_family and email = address and resolved_at is null;
  insert into public.family_invitations (family_id, email, token_hash)
  values (p_family, address, encode(sha256(convert_to(token, 'UTF8')), 'hex'));
  return token;
end;
$$;

create function public.respond_family_invitation(p_token text, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  invitation public.family_invitations%rowtype;
begin
  if actor is null then raise insufficient_privilege; end if;
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' or p_accept is null then
    raise exception 'invalid_family_invitation' using errcode = '22023';
  end if;
  select i.* into invitation
  from public.family_invitations i join auth.users u on u.id = actor
  where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and i.email = lower(u.email) and u.email_confirmed_at is not null
    and i.resolved_at is null and i.expires_at > now()
  for update of i;
  if not found then raise exception 'invalid_family_invitation' using errcode = '22023'; end if;
  if p_accept then
    insert into public.family_members (family_id, user_id) values (invitation.family_id, actor) on conflict do nothing;
  end if;
  update public.family_invitations
  set resolved_at = now(), resolution = case when p_accept then 'accepted' else 'declined' end
  where id = invitation.id;
end;
$$;

create function public.remove_family_member(p_family uuid, p_member uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  organizer uuid;
begin
  select organizer_id into organizer from public.families where id = p_family for update;
  if auth.uid() is null or not found or (auth.uid() <> organizer and auth.uid() is distinct from p_member) then
    raise insufficient_privilege;
  end if;
  if p_member = organizer then raise exception 'organizer_cannot_leave' using errcode = '22023'; end if;
  delete from public.family_members where family_id = p_family and user_id = p_member;
end;
$$;

create function public.revoke_family_invitation(p_invite uuid)
returns void language sql security definer set search_path = '' as $$
  update public.family_invitations i set resolved_at = now(), resolution = 'revoked'
  from public.families f where i.id = p_invite and i.family_id = f.id
    and f.organizer_id = auth.uid() and i.resolved_at is null
$$;

create function public.delete_family(p_family uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.families where id = p_family and organizer_id = auth.uid()
$$;

revoke all on function public.get_my_families(), public.create_family(text),
  public.invite_family_adult(uuid, text), public.respond_family_invitation(text, boolean),
  public.remove_family_member(uuid, uuid), public.revoke_family_invitation(uuid),
  public.delete_family(uuid) from public, anon;
grant execute on function public.get_my_families(), public.create_family(text),
  public.invite_family_adult(uuid, text), public.respond_family_invitation(text, boolean),
  public.remove_family_member(uuid, uuid), public.revoke_family_invitation(uuid),
  public.delete_family(uuid) to authenticated;

-- 20270126000000_google_signup.sql
-- Short-lived consent after SaveFirst's server has completed the Google OAuth exchange.
create table public.google_signup_intents (
  subject text primary key,
  intent_id uuid not null default gen_random_uuid(),
  email text not null,
  terms_version date not null,
  policy_version date not null,
  expires_at timestamptz not null default now() + interval '2 minutes'
);
alter table public.google_signup_intents enable row level security;
revoke all on public.google_signup_intents from public, anon, authenticated;

create function public.reserve_google_signup(p_subject text, p_email text, p_terms_version date, p_policy_version date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare reservation uuid;
begin
  if p_subject is null or p_subject !~ '^[A-Za-z0-9_-]{1,255}$'
     or length(coalesce(p_email, '')) not between 3 and 254
     or p_terms_version is null or p_policy_version is null then
    raise exception 'invalid_google_signup' using errcode = '22023';
  end if;
  delete from public.google_signup_intents where expires_at <= now();
  insert into public.google_signup_intents (subject, email, terms_version, policy_version)
  values (p_subject, lower(p_email), p_terms_version, p_policy_version)
  on conflict (subject) do update set
    intent_id = gen_random_uuid(), email = excluded.email, terms_version = excluded.terms_version,
    policy_version = excluded.policy_version, expires_at = excluded.expires_at
  returning intent_id into reservation;
  return reservation;
end;
$$;

create function public.clear_google_signup(p_subject text, p_intent uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.google_signup_intents where subject = p_subject and intent_id = p_intent
$$;

revoke all on function public.reserve_google_signup(text, text, date, date),
  public.clear_google_signup(text, uuid) from public, anon, authenticated;
grant execute on function public.reserve_google_signup(text, text, date, date),
  public.clear_google_signup(text, uuid) to service_role;

create or replace function public.require_adult_signup(event jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  metadata jsonb := event #> '{user,user_metadata}';
  provider text := event #>> '{user,app_metadata,provider}';
begin
  if metadata ? 'supervised_invitation' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403,
      'message', 'SaveFirst accounts are available to people aged 18 or older.'));
  end if;
  if provider = 'google' then
    if (metadata->'email_verified') = 'true'::jsonb and exists (
      select 1 from public.google_signup_intents g
      where g.subject = coalesce(metadata->>'provider_id', metadata->>'sub')
        and g.email = lower(event #>> '{user,email}') and g.expires_at > now()
    ) then return '{}'::jsonb; end if;
    return jsonb_build_object('error', jsonb_build_object('http_code', 403,
      'message', 'Start Google registration from the SaveFirst signup page.'));
  end if;

  if (metadata->'adult_declared') is distinct from 'true'::jsonb
     or coalesce(metadata->>'terms_version', '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(metadata->>'policy_version', '') !~ '^\d{4}-\d{2}-\d{2}$' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403,
      'message', 'Create your account using the SaveFirst signup form first.'));
  end if;
  return '{}'::jsonb;
end;
$$;

create or replace function public.record_signup_choices()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  consent public.google_signup_intents%rowtype;
begin
  if new.raw_app_meta_data->>'provider' = 'google' then
    delete from public.google_signup_intents g
    where new.raw_user_meta_data->'email_verified' = 'true'::jsonb
      and g.subject = coalesce(new.raw_user_meta_data->>'provider_id', new.raw_user_meta_data->>'sub')
      and g.email = lower(new.email) and g.expires_at > now()
    returning g.* into consent;
    if not found then raise insufficient_privilege; end if;
    insert into public.privacy_choices (user_id, purpose, allowed, notice_version) values
      (new.id, 'adult_signup', true, consent.policy_version::text),
      (new.id, 'terms', true, consent.terms_version::text);
    update public.user_settings set policy_version = consent.policy_version, policy_accepted_at = now()
    where user_id = new.id;
  elsif new.raw_user_meta_data->'adult_declared' = 'true'::jsonb
     and new.raw_user_meta_data->>'policy_version' ~ '^\d{4}-\d{2}-\d{2}$'
     and new.raw_user_meta_data->>'terms_version' ~ '^\d{4}-\d{2}-\d{2}$' then
    insert into public.privacy_choices (user_id, purpose, allowed, notice_version) values
      (new.id, 'adult_signup', true, new.raw_user_meta_data->>'policy_version'),
      (new.id, 'terms', true, new.raw_user_meta_data->>'terms_version');
  end if;
  return new;
end;
$$;

-- 20270127000000_remove_income_note_prefix.sql
-- Save the source name as the note for manual income entries.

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
  values(auth.uid(), p_amount, 'income', coalesce(p_date, current_date), p_name, 'manual', p_counts_from)
  returning id into v_tx;

  insert into public.income_sources(user_id, name, type, status, amount, received_date, transaction_id)
  values(auth.uid(), p_name, p_type, 'received', p_amount, coalesce(p_date, current_date), v_tx);
  return v_tx;
end;
$$;

create or replace function public.record_entry_with_recurring(
  p_type text,
  p_amount bigint,
  p_date date,
  p_category_id uuid,
  p_note text,
  p_item_id uuid default null,
  p_make_recurring boolean default false,
  p_day smallint default null,
  p_update_item boolean default false,
  p_income_type text default 'salary',
  p_cycle_key text default null,
  p_counts_from date default null,
  p_shares jsonb default null,
  p_split jsonb default null
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  item public.recurring_items;
  v_item uuid;
  v_name text := nullif(btrim(p_note), '');
  v_cat_name text;
  v_key text;
  v_tx uuid;
  v_split jsonb;
  v_shares jsonb;
  v_mode text;
  v_ratios jsonb;
  v_paid_by text;
  v_mine bigint;
begin
  if p_type is null or p_type not in ('expense', 'income') then
    raise exception 'Type must be expense or income';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero';
  end if;
  if p_date is null then
    raise exception 'A date is required';
  end if;
  if p_day is not null and (p_day < 1 or p_day > 28) then
    raise exception 'Day of month must be between 1 and 28';
  end if;
  if p_income_type is null or p_income_type not in ('salary', 'variable', 'other') then
    raise exception 'Invalid income type';
  end if;
  if p_item_id is null and not coalesce(p_make_recurring, false) then
    raise exception 'Nothing recurring to record';
  end if;
  if p_counts_from is not null and p_type <> 'income' then
    raise exception 'Only income can count toward the next cycle';
  end if;
  if p_counts_from is not null and (p_counts_from <= p_date or p_counts_from > p_date + 5) then
    raise exception 'Income can only count toward a cycle that starts within 5 days';
  end if;
  if p_cycle_key is not null and p_cycle_key !~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$' then
    raise exception 'Invalid cycle';
  end if;
  if (p_shares is not null or p_split is not null) and p_type <> 'expense' then
    raise exception 'Only an expense can be split';
  end if;
  if p_split is not null and (p_item_id is not null or p_split->>'dir' <> 'me' or not rec_split_ok(p_split, p_amount)) then
    raise exception 'That split doesn''t work';
  end if;

  if p_type = 'expense' then
    select c.name into v_cat_name from public.categories c where c.id = p_category_id;
    if v_cat_name is null then raise exception 'Category not found'; end if;
    v_name := coalesce(v_name, v_cat_name);
  elsif v_name is null then
    raise exception 'An income name is required';
  end if;

  if p_item_id is null then
    insert into public.recurring_items (user_id, name, amount, type, category_id, day_of_month, income_type, starts_on, split)
    values (auth.uid(), v_name, p_amount, p_type, case when p_type = 'expense' then p_category_id end,
            p_day, p_income_type, p_date, p_split)
    returning * into item;
    v_item := item.id;
  else
    select * into item from public.recurring_items where id = p_item_id and user_id = auth.uid();
    if not found then raise exception 'Recurring item not found'; end if;
    if item.type <> p_type then raise exception 'Recurring item is a different type'; end if;
    v_item := item.id;

    if coalesce(p_update_item, false) then
      update public.recurring_items
         set name = v_name,
             amount = p_amount,
             category_id = case when p_type = 'expense' then p_category_id end,
             day_of_month = p_day,
             income_type = case when p_type = 'income' then p_income_type else income_type end
       where id = v_item
       returning * into item;
    end if;
  end if;

  v_key := 'recurring:' || v_item || ':' || coalesce(p_cycle_key, to_char(p_date, 'YYYY-MM'));

  if p_type = 'expense' then
    v_split := rec_split_for(item.split, coalesce(p_cycle_key, to_char(p_date, 'YYYY-MM-DD')));
    if p_shares is not null then
      if jsonb_typeof(p_shares) <> 'object' then raise exception 'That split doesn''t work'; end if;
      if p_shares <> '{}'::jsonb then
        v_shares := p_shares;
        v_mode := coalesce(v_split->>'mode', 'custom');
        v_ratios := case when v_mode = 'ratio' then v_split->'ratios' end;
      end if;
    elsif v_split->>'dir' = 'me' then
      v_shares := v_split->'shares';
      v_mode := coalesce(v_split->>'mode', 'equal');
      v_ratios := case when v_mode = 'ratio' then v_split->'ratios' end;
    elsif v_split->>'dir' = 'them' then
      v_paid_by := v_split->'people'->>0;
      v_mine := (v_split->>'mine')::bigint;
      if v_mine > p_amount then raise exception 'Your share can''t be more than the amount.'; end if;
    end if;
    if exists (select 1 from jsonb_each_text(v_shares) e where e.value !~ '^\d+$' or e.value::bigint <= 0)
       or coalesce((select sum(e.value::bigint) from jsonb_each_text(v_shares) e), 0) > p_amount then
      raise exception 'The shares add up to more than the amount';
    end if;
  end if;

  -- A second manual record for the same month hits the unique index (23505) and
  -- rolls the whole call back, including any schedule update above.
  insert into public.transactions (user_id, category_id, amount, type, date, note, source, external_id, counts_from,
                                   shares, split_mode, split_ratios, paid_by, my_share)
  values (auth.uid(), case when p_type = 'expense' then p_category_id end, p_amount, p_type, p_date,
          case when p_type = 'income' then v_name else nullif(btrim(p_note), '') end,
          'manual', v_key, p_counts_from,
          v_shares, case when v_shares is not null then v_mode end, v_ratios, v_paid_by, v_mine)
  returning id into v_tx;

  if p_type = 'income' then
    insert into public.income_sources (user_id, name, type, status, amount, received_date, external_id, transaction_id)
    values (auth.uid(), v_name, p_income_type, 'received', p_amount, p_date, v_key, v_tx);
  end if;

  return v_tx;
end;
$$;

-- Clean only notes that match the previously generated value.
update public.transactions t
set note = i.name
from public.income_sources i
where i.transaction_id = t.id
  and i.user_id = t.user_id
  and t.type = 'income'
  and t.source = 'manual'
  and t.note = 'Income: ' || i.name;

-- Adult Family invitation previews and in-app notices

-- Preview invitation details only for the confirmed adult recipient.
create or replace function public.get_family_invitation(p_token text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('familyName', f.name)
  from public.family_invitations i
  join public.families f on f.id = i.family_id
  join auth.users u on u.id = auth.uid()
  where p_token ~ '^[a-f0-9]{64}$'
    and i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and i.email = lower(u.email) and u.email_confirmed_at is not null
    and i.resolved_at is null and i.expires_at > now()
$$;

revoke all on function public.get_family_invitation(text) from public, anon;
grant execute on function public.get_family_invitation(text) to authenticated;

create index if not exists family_invitations_pending_email_idx on public.family_invitations (email, expires_at)
  where resolved_at is null;

create or replace function public.get_my_family_invitations()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'familyName', f.name)
    order by i.expires_at, i.id), '[]'::jsonb)
  from auth.users u
  join public.family_invitations i on i.email = lower(u.email)
  join public.families f on f.id = i.family_id
  where u.id = auth.uid() and u.email_confirmed_at is not null
    and i.resolved_at is null and i.expires_at > now()
$$;

-- Both invitation entry points recheck the recipient and resolve the same row.
create or replace function public.respond_to_my_family_invitation(p_invite uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  address text;
  family uuid;
begin
  if actor is null then raise insufficient_privilege; end if;
  select lower(u.email) into address from auth.users u where u.id = actor and u.email_confirmed_at is not null;
  if address is null or p_accept is null then
    raise exception 'invalid_family_invitation' using errcode = '22023';
  end if;

  -- Lock the family before its invitation, matching the order used by replacements and disbanding.
  perform 1 from public.families f
  where f.id = (select i.family_id from public.family_invitations i where i.id = p_invite and i.email = address)
  for update;
  if not found then raise exception 'invalid_family_invitation' using errcode = '22023'; end if;

  update public.family_invitations i
  set resolved_at = now(), resolution = case when p_accept then 'accepted' else 'declined' end
  where i.id = p_invite and i.email = address and i.resolved_at is null and i.expires_at > now()
  returning i.family_id into family;
  if not found then raise exception 'invalid_family_invitation' using errcode = '22023'; end if;

  if p_accept then
    insert into public.family_members (family_id, user_id) values (family, actor) on conflict do nothing;
  end if;
end;
$$;

create or replace function public.respond_family_invitation(p_token text, p_accept boolean)
returns void language sql security definer set search_path = '' as $$
  select public.respond_to_my_family_invitation((
    select i.id from public.family_invitations i
    where p_token ~ '^[a-f0-9]{64}$'
      and i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  ), p_accept)
$$;

revoke all on function public.get_my_family_invitations(),
  public.respond_to_my_family_invitation(uuid, boolean) from public, anon;
grant execute on function public.get_my_family_invitations(),
  public.respond_to_my_family_invitation(uuid, boolean) to authenticated;

-- 20270131000000_signup_display_names.sql

alter table public.google_signup_intents
  add column display_name text check (display_name is null or char_length(display_name) between 1 and 80);

create function public.reserve_google_signup(p_subject text, p_email text, p_terms_version date, p_policy_version date, p_display_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare reservation uuid;
begin
  p_display_name := nullif(btrim(p_display_name), '');
  if p_subject is null or p_subject !~ '^[A-Za-z0-9_-]{1,255}$'
     or length(coalesce(p_email, '')) not between 3 and 254
     or p_terms_version is null or p_policy_version is null
     or char_length(p_display_name) > 80 or p_display_name ~ '[[:cntrl:]]' then
    raise exception 'invalid_google_signup' using errcode = '22023';
  end if;
  delete from public.google_signup_intents where expires_at <= now();
  insert into public.google_signup_intents (subject, email, terms_version, policy_version, display_name)
  values (p_subject, lower(p_email), p_terms_version, p_policy_version, p_display_name)
  on conflict (subject) do update set
    intent_id = gen_random_uuid(), email = excluded.email, terms_version = excluded.terms_version,
    policy_version = excluded.policy_version, display_name = excluded.display_name,
    expires_at = excluded.expires_at
  returning intent_id into reservation;
  return reservation;
end;
$$;

-- Accept requests already in flight when the signup form is deployed.
create or replace function public.reserve_google_signup(p_subject text, p_email text, p_terms_version date, p_policy_version date)
returns uuid language sql security definer set search_path = '' as $$
  select public.reserve_google_signup(p_subject, p_email, p_terms_version, p_policy_version, null::text)
$$;

revoke all on function public.reserve_google_signup(text, text, date, date, text) from public, anon, authenticated;
grant execute on function public.reserve_google_signup(text, text, date, date, text) to service_role;

create or replace function public.record_signup_choices()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  consent public.google_signup_intents%rowtype;
  signup_name text := nullif(btrim(new.raw_user_meta_data->>'display_name'), '');
begin
  if new.raw_app_meta_data->>'provider' = 'google' then
    delete from public.google_signup_intents g
    where new.raw_user_meta_data->'email_verified' = 'true'::jsonb
      and g.subject = coalesce(new.raw_user_meta_data->>'provider_id', new.raw_user_meta_data->>'sub')
      and g.email = lower(new.email) and g.expires_at > now()
    returning g.* into consent;
    if not found then raise insufficient_privilege; end if;
    insert into public.privacy_choices (user_id, purpose, allowed, notice_version) values
      (new.id, 'adult_signup', true, consent.policy_version::text),
      (new.id, 'terms', true, consent.terms_version::text);
    update public.user_settings set policy_version = consent.policy_version, policy_accepted_at = now(),
      display_name = coalesce(consent.display_name, display_name)
    where user_id = new.id;
  elsif new.raw_user_meta_data->'adult_declared' = 'true'::jsonb
     and new.raw_user_meta_data->>'policy_version' ~ '^\d{4}-\d{2}-\d{2}$'
     and new.raw_user_meta_data->>'terms_version' ~ '^\d{4}-\d{2}-\d{2}$' then
    insert into public.privacy_choices (user_id, purpose, allowed, notice_version) values
      (new.id, 'adult_signup', true, new.raw_user_meta_data->>'policy_version'),
      (new.id, 'terms', true, new.raw_user_meta_data->>'terms_version');
    if char_length(signup_name) between 1 and 80 and signup_name !~ '[[:cntrl:]]' then
      update public.user_settings set display_name = signup_name
      where user_id = new.id and display_name is null;
    end if;
  end if;
  return new;
end;
$$;

commit;

-- 20270201000000_pending_cycle_leftovers.sql

begin;

alter table public.cycle_reviews add column if not exists allocation_chosen boolean not null default true;
alter table public.cycle_rollovers add column if not exists leftover_currency text;
alter table public.cycle_rollovers drop constraint if exists cycle_rollovers_rule_source_check;
alter table public.cycle_rollovers add constraint cycle_rollovers_rule_source_check
  check (rule_source in ('review', 'last', 'default')
    or (rule_source = 'pending' and leftover > 0 and leftover_currency is not null
      and carried = 0 and saved = 0 and to_goals = '[]'::jsonb));

-- A reviewed carry can count in a later cycle when the user comes back after payday.
alter table public.transactions drop constraint if exists transactions_counts_from_check;
alter table public.transactions add constraint transactions_counts_from_check
  check (counts_from is null
    or (type = 'income' and counts_from > date and counts_from <= date + 5)
    or (type = 'carry_over' and (counts_from = date + 1
      or (source is not distinct from 'rollover' and counts_from > date))));

create or replace function public.guard_locked_entries()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_lock date;
begin
  if auth.uid() is null or current_setting('savefirst.bypass', true) = 'on' then return coalesce(new, old); end if;
  if tg_op <> 'INSERT' and old.source = 'rollover' then
    raise exception 'Payday''s leftover entries can''t be changed';
  end if;
  if tg_op <> 'DELETE' and new.type = 'carry_over' and new.counts_from > new.date + 1 then
    raise exception 'Use the cycle review to carry leftover forward';
  end if;
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'trip_id' - 'updated_at') = (to_jsonb(old) - 'trip_id' - 'updated_at') then
    return new;
  end if;
  v_lock := locked_through(coalesce(new.user_id, old.user_id));
  if v_lock is not null
     and ((tg_op <> 'DELETE' and coalesce(new.counts_from, new.date) <= v_lock)
          or (tg_op <> 'INSERT' and coalesce(old.counts_from, old.date) <= v_lock)) then
    raise exception 'Entries before last cycle can''t be changed';
  end if;
  return coalesce(new, old);
end;
$$;

create or replace function public.cycle_entries(p_user uuid, p_cycle_end date)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.date, t.created_at), '[]'::jsonb)
    from transactions t
   where t.user_id = p_user and (t.date between p_cycle_end - 70 and p_cycle_end
     or (t.type = 'carry_over' and t.counts_from between p_cycle_end - 70 and p_cycle_end))
$$;

create or replace function public.hold_cycle_leftover(
  p_user uuid, p_cycle_end date, p_leftover bigint, p_currency text, p_limits jsonb
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
  v_limits_applied int;
begin
  if exists (select 1 from cycle_reviews where user_id = p_user and cycle_end = p_cycle_end and allocation_chosen) then
    return;
  end if;
  insert into cycle_rollovers (user_id, cycle_end, leftover, leftover_currency, rule_source, entries)
  values (p_user, p_cycle_end, p_leftover, p_currency, 'pending', cycle_entries(p_user, p_cycle_end))
  on conflict (user_id, cycle_end) do nothing
  returning id into v_id;
  if not found then return; end if;

  update categories c set monthly_limit = (l->>'monthly_limit')::bigint
    from jsonb_array_elements(coalesce(p_limits, '[]'::jsonb)) l
   where c.id = (l->>'category_id')::uuid and c.user_id = p_user and (l->>'monthly_limit')::bigint >= 0;
  get diagnostics v_limits_applied = row_count;
  update cycle_rollovers set limits_applied = v_limits_applied where id = v_id;
end;
$$;

revoke execute on function public.hold_cycle_leftover(uuid, date, bigint, text, jsonb) from public, anon, authenticated;
grant execute on function public.hold_cycle_leftover(uuid, date, bigint, text, jsonb) to service_role;

create or replace function public.allocate_cycle_leftover(
  p_cycle_end date, p_carry bigint, p_savings bigint, p_goals jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  r cycle_rollovers%rowtype;
  v_today date;
  v_entry transactions%rowtype;
  v_entries jsonb := '[]'::jsonb;
  part record;
  v_note text := 'Leftover from cycle ending ' || p_cycle_end::text;
begin
  if v_user is null then raise insufficient_privilege; end if;
  select * into r from cycle_rollovers
   where user_id = v_user and cycle_end = p_cycle_end and rule_source = 'pending'
   for update;
  if not found then return false; end if;

  select (now() at time zone coalesce(timezone, 'UTC'))::date into v_today
    from user_settings where user_id = v_user;
  if v_today is null or v_today <= p_cycle_end then raise exception 'This cycle is still open'; end if;
  if p_carry is null or p_savings is null or p_carry < 0 or p_savings < 0
     or jsonb_typeof(p_goals) is distinct from 'array' then
    raise exception 'The leftover doesn''t add up';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_goals) as g(goal_id uuid, amount bigint)
    group by g.goal_id having g.goal_id is null or count(*) > 1 or not bool_and(coalesce(g.amount, 0) > 0)
  ) or p_carry + p_savings + coalesce(
    (select sum(g.amount) from jsonb_to_recordset(p_goals) as g(goal_id uuid, amount bigint)), 0
  ) <> r.leftover then
    raise exception 'The leftover doesn''t add up';
  end if;

  -- These are controlled ledger writes for this user's closed cycle.
  perform set_config('savefirst.bypass', 'on', true);
  for part in
    select 'carry_over' as kind, p_carry as amount, null::uuid as goal_id where p_carry > 0
    union all
    select 'savings_transfer', p_savings, null::uuid where p_savings > 0
    union all
    select 'savings_transfer', g.amount, g.goal_id
      from jsonb_to_recordset(p_goals) as g(goal_id uuid, amount bigint)
  loop
    if part.goal_id is not null then
      perform 1 from savings_goals g where g.id = part.goal_id and g.user_id = v_user
        and not exists (select 1 from savings_goals child where child.parent_id = g.id)
        for update;
      if not found then raise exception 'Goal not found'; end if;
    end if;
    insert into transactions (user_id, type, amount, date, counts_from, note, source)
    values (v_user, part.kind, part.amount, p_cycle_end,
      case when part.kind = 'carry_over' then v_today end, v_note, 'rollover')
    returning * into v_entry;
    if v_entry.base_currency is distinct from r.leftover_currency then
      update transactions set base_currency = r.leftover_currency where id = v_entry.id
      returning * into v_entry;
    end if;
    if part.goal_id is not null then
      insert into goal_contributions (user_id, goal_id, transaction_id, amount, date)
      values (v_user, part.goal_id, v_entry.id, part.amount, p_cycle_end);
    end if;
    v_entries := v_entries || jsonb_build_array(to_jsonb(v_entry));
  end loop;
  perform set_config('savefirst.bypass', 'off', true);

  -- Include only the allocation rows in the original snapshot. Later expense edits still count.
  update cycle_rollovers set carried = p_carry, saved = p_savings, to_goals = p_goals,
    rule_source = 'review', seen_at = now(), entries = r.entries || v_entries
   where id = r.id;
  return true;
end;
$$;

revoke execute on function public.allocate_cycle_leftover(date, bigint, bigint, jsonb) from public, anon;
grant execute on function public.allocate_cycle_leftover(date, bigint, bigint, jsonb) to authenticated;

commit;

-- 20270202000000_daily_cycle_review_prompt.sql

begin;

alter table public.user_settings add column if not exists cycle_review_prompted_on date;

-- Claim the automatic prompt once per account and local calendar day, even across tabs and devices.
create or replace function public.claim_cycle_review_prompt(p_cycle_end date)
returns boolean
language sql
security invoker
set search_path = public
as $$
  with claimed as (
    update user_settings s
       set cycle_review_prompted_on = (statement_timestamp() at time zone s.timezone)::date
     where s.user_id = auth.uid()
       and (s.cycle_review_prompted_on is null
         or s.cycle_review_prompted_on < (statement_timestamp() at time zone s.timezone)::date)
       and exists (
         select 1 from cycle_rollovers r
          where r.user_id = s.user_id and r.cycle_end = p_cycle_end and r.rule_source = 'pending'
       )
     returning 1
  )
  select exists (select 1 from claimed);
$$;

revoke execute on function public.claim_cycle_review_prompt(date) from public, anon;
grant execute on function public.claim_cycle_review_prompt(date) to authenticated;

commit;

-- 20270203000000_trip_budgets_track_spending.sql

begin;

-- Preserve limits that may have contributed a hold to a recorded rollover. Future limits
-- are for planning, so rerunning the setup must not capture them as outstanding holds.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'trips' and column_name = 'legacy_trip_limit'
  ) then
    alter table public.trips add column legacy_trip_limit bigint check (legacy_trip_limit > 0);

    update public.trips t
       set legacy_trip_limit = t.trip_limit
     where t.fund = 'safe'
       and t.trip_limit > 0
       and exists (
         select 1 from public.cycle_rollovers r
          where r.user_id = t.user_id and r.cycle_end >= t.start_date
       );
  end if;
end;
$$;

commit;

-- 20270204000000_balance_reminder_snoozes.sql

begin;

alter table public.user_settings
  add column if not exists bank_reminder_snoozed_until date,
  add column if not exists cash_reminder_snoozed_until date;

commit;

-- 20270207000000_group_trip_settlement.sql

begin;

alter table public.trips
  add column if not exists group_currency text check (public.is_supported_currency(group_currency)),
  add column if not exists group_members jsonb not null default '{}',
  add column if not exists group_revision integer not null default 0;

alter table public.transactions add column if not exists group_entry_id uuid;
create unique index if not exists transactions_group_entry on public.transactions(group_entry_id) where group_entry_id is not null;

create table if not exists public.trip_group_entries (
  id uuid primary key,
  trip_id uuid not null references public.trips(id) on delete cascade,
  kind text not null check (kind in ('expense', 'payment')),
  date date not null,
  from_member text not null,
  to_member text,
  amount bigint not null check (amount > 0 and amount <= 9007199254740991),
  shares jsonb,
  details jsonb not null default '{}',
  booking_before jsonb,
  ledger_id uuid,
  check (
    (kind = 'expense' and to_member is null and jsonb_typeof(shares) = 'object')
    or (kind = 'payment' and to_member is not null and from_member <> to_member and shares is null)
  )
);
create index if not exists trip_group_entries_trip on public.trip_group_entries(trip_id, date, id);
alter table public.trip_group_entries enable row level security;
revoke all on public.trip_group_entries from public, anon, authenticated;
grant select on public.trip_group_entries to authenticated;
drop policy if exists trip_group_owner_read on public.trip_group_entries;
create policy trip_group_owner_read on public.trip_group_entries for select to authenticated
  using (exists (select 1 from public.trips t where t.id = trip_id and t.user_id = auth.uid()));

create or replace function public.sync_trip_group_members() returns trigger
language plpgsql set search_path = public as $$
declare
  member text;
begin
  if current_setting('savefirst.group_write', true) is distinct from 'on' and tg_op = 'UPDATE' then
    new.group_currency := old.group_currency;
    new.group_members := old.group_members;
    new.group_revision := old.group_revision;
  end if;
  if new.group_currency is null then return new; end if;
  if tg_op = 'UPDATE' and new.people is distinct from old.people then
    select coalesce(jsonb_object_agg(m.key, m.value), '{}') into new.group_members
    from jsonb_each_text(new.group_members) m
    where m.key = 'you' or exists (select 1 from unnest(new.people) as n where lower(n) = lower(m.value))
      or exists (
        select 1 from trip_group_entries e
        where e.trip_id = new.id and (e.from_member = m.key or e.to_member = m.key or e.shares ? m.key)
      );
  end if;
  new.group_members := jsonb_build_object('you', 'You') || new.group_members;
  foreach member in array new.people loop
    if not exists (select 1 from jsonb_each_text(new.group_members) m where lower(m.value) = lower(member)) then
      new.group_members := new.group_members || jsonb_build_object(gen_random_uuid()::text, member);
    end if;
  end loop;
  if tg_op = 'UPDATE' and new.group_members is distinct from old.group_members
    and new.group_revision = old.group_revision then
    new.group_revision := old.group_revision + 1;
  end if;
  return new;
end;
$$;
drop trigger if exists sync_trip_group_members on public.trips;
create trigger sync_trip_group_members before insert or update on public.trips
  for each row execute function public.sync_trip_group_members();

create or replace function public.guard_trip_group_ledger() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_setting('savefirst.group_write', true) = 'on'
    or current_setting('savefirst.bypass', true) = 'on' or auth.uid() is null then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and
    (to_jsonb(new) - array['updated_at', 'from_goal', 'goal_cover', 'day_pos']) =
    (to_jsonb(old) - array['updated_at', 'from_goal', 'goal_cover', 'day_pos']) then return new; end if;
  if (tg_op <> 'INSERT' and old.group_entry_id is not null)
    or (tg_op <> 'DELETE' and (new.group_entry_id is not null or
      (new.type in ('expense', 'settlement', 'repayment') and exists (
        select 1 from trips t where t.id = new.trip_id and t.group_currency is not null
      )))) then
    raise exception 'Manage this entry in Trips';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
drop trigger if exists guard_trip_group_ledger on public.transactions;
create trigger guard_trip_group_ledger before insert or update or delete on public.transactions
  for each row execute function public.guard_trip_group_ledger();

create or replace function public.guard_group_trip_delete() returns trigger
language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null and current_setting('savefirst.bypass', true) is distinct from 'on'
    and old.group_currency is not null and exists (
    select 1 from trip_group_entries where trip_id = old.id
  ) then raise exception 'Remove the group expenses and payments before cancelling this trip'; end if;
  return old;
end;
$$;
drop trigger if exists guard_group_trip_delete on public.trips;
create trigger guard_group_trip_delete before delete on public.trips
  for each row execute function public.guard_group_trip_delete();

create or replace function public.save_group_trip(p jsonb) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  new_trip uuid;
begin
  new_trip := save_trip(null, p);
  perform set_config('savefirst.group_write', 'on', true);
  update trips set group_currency = coalesce(
    (select currency from user_settings where user_id = auth.uid()), 'INR'
  ) where id = new_trip and user_id = auth.uid();
  perform set_config('savefirst.group_write', '', true);
  return new_trip;
end;
$$;

create or replace function public.read_trip_group(p_trip uuid) returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'currency', t.group_currency, 'revision', t.group_revision, 'members', t.group_members,
    'entries', coalesce((select jsonb_agg((to_jsonb(e) - 'booking_before') ||
      jsonb_build_object('linked_booking', e.booking_before is not null) order by e.date desc, e.id)
      from trip_group_entries e where e.trip_id = t.id), '[]'::jsonb)
  )
  from trips t where t.id = p_trip and t.user_id = auth.uid() and t.group_currency is not null;
$$;

create or replace function public.trip_group_balance(p_trip uuid, p_member text, p_day date) returns bigint
language sql stable security invoker set search_path = public as $$
  select coalesce(sum(
    case when from_member = p_member then amount else 0 end
    - case when to_member = p_member then amount else 0 end
    - coalesce((shares->>p_member)::bigint, 0)
  ), 0)::bigint
  from trip_group_entries where trip_id = p_trip and date <= p_day;
$$;

create or replace function public.write_trip_group(p_trip uuid, p_id uuid, p_revision integer, p_action text, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  tr trips;
  existing trip_group_entries;
  booking transactions;
  booking_before jsonb;
  ledger uuid;
  ledger_base text;
  ledger_amount bigint;
  ledger_share bigint;
  ledger_split jsonb;
  factor numeric;
  ledger_rate numeric;
  payer text := p->>'from_member';
  recipient text := p->>'to_member';
  day date := (p->>'date')::date;
  today date;
  amount_minor bigint := (p->>'amount')::bigint;
  allocation jsonb := p->'shares';
  my_share bigint;
  method text := p->>'payment_method';
  category uuid := nullif(p->>'category_id', '')::uuid;
  card uuid := nullif(p->>'card_id', '')::uuid;
  bill_note text := nullif(btrim(p->>'note'), '');
  projection jsonb;
begin
  select * into tr from trips where id = p_trip and user_id = me and group_currency is not null for update;
  if not found then raise exception 'Trip not found'; end if;
  select * into existing from trip_group_entries where id = p_id and trip_id = p_trip;
  if p_action = 'payment' and existing.kind = 'payment' then return p_id; end if;
  if p_revision is distinct from tr.group_revision then raise exception 'Trip balances changed. Review them and try again.'; end if;
  if p_id is null or p_action is null or p_action not in ('expense', 'payment', 'remove') then raise exception 'Invalid trip entry'; end if;
  select (now() at time zone coalesce(timezone, 'Asia/Kolkata'))::date,
         case when currency_next is not null and day >= currency_from then currency_next else currency end
    into today, ledger_base from user_settings where user_id = me;
  today := coalesce(today, current_date);
  ledger_base := coalesce(ledger_base, tr.group_currency);
  ledger := existing.ledger_id;
  booking_before := existing.booking_before;
  perform set_config('savefirst.group_write', 'on', true);

  if p_action = 'remove' then
    if existing.id is null then raise exception 'Entry not found'; end if;
    if existing.kind = 'expense' and tr.ended_at is not null then raise exception 'This trip has ended'; end if;
    if booking_before is not null then
      booking := jsonb_populate_record(null::transactions, booking_before);
      delete from goal_contributions where transaction_id = ledger;
      update transactions set trip_id = null, group_entry_id = null, amount = booking.amount,
        category_id = booking.category_id, note = booking.note, payee = booking.payee, shares = booking.shares,
        split_mode = booking.split_mode, split_ratios = booking.split_ratios, payment_method = booking.payment_method,
        card_id = booking.card_id, original_currency = booking.original_currency, original_amount = booking.original_amount,
        fx_rate = booking.fx_rate, fx_date = booking.fx_date, from_goal = null, goal_cover = null
      where id = ledger;
    elsif ledger is not null then
      delete from transactions where id = ledger and user_id = me;
    end if;
    delete from trip_group_entries where id = p_id;
  else
    if payer is null or not (tr.group_members ? payer) or day is null
      or amount_minor is null or amount_minor <= 0 or amount_minor > 9007199254740991 then
      raise exception 'Choose a participant, date, and positive amount';
    end if;
    ledger_rate := case when tr.group_currency = ledger_base then 1 else (p->>'ledger_rate')::numeric end;
    if ledger_rate is not null and (ledger_rate <= 0 or ledger_rate > 1000000000) then
      raise exception 'Enter a valid Ledger exchange rate';
    end if;
    factor := ledger_rate * power(10::numeric, currency_digits(ledger_base) - currency_digits(tr.group_currency));
    ledger_amount := round(amount_minor * factor);

    if p_action = 'expense' then
      if tr.ended_at is not null then raise exception 'This trip has ended'; end if;
      if existing.kind = 'payment' or day < tr.pre_from or day > tr.end_date or bill_note is null then
        raise exception 'Enter a note and a date in the trip booking window';
      end if;
      if jsonb_typeof(allocation) is distinct from 'object' or exists (
        select 1 from jsonb_each_text(allocation) a
        where not (tr.group_members ? a.key) or a.value is null or a.value !~ '^[0-9]{1,16}$'
      ) then raise exception 'Choose valid shares'; end if;
      if (select coalesce(sum(a.value::numeric), 0) from jsonb_each_text(allocation) a) <> amount_minor then
        raise exception 'Shares must add up to the bill';
      end if;
      if category is not null and not exists (select 1 from categories where id = category and user_id = me) then
        raise exception 'Category not found';
      end if;
      if card is not null and not exists (select 1 from credit_cards where id = card and user_id = me) then
        raise exception 'Card not found';
      end if;
      my_share := coalesce((allocation->>'you')::bigint, 0);
      ledger_share := round(my_share * factor);
      if p ? 'booking_id' and existing.id is null then
        select * into booking from transactions where id = (p->>'booking_id')::uuid and user_id = me
          and type = 'expense' and trip_id is null for update;
        if not found or booking.paid_by is not null or booking.from_goal is not null or booking.from_reserve
          or booking.split is not null or booking.external_id is not null or booking.shares is not null
          or payer <> 'you' or day <> booking.date
        then raise exception 'Choose an eligible personal booking with its original payment details'; end if;
        booking_before := to_jsonb(booking);
        ledger := booking.id;
      end if;
      if booking_before is not null then
        booking := jsonb_populate_record(null::transactions, booking_before);
        if payer <> 'you' or day <> booking.date or (existing.id is not null and amount_minor <> existing.amount)
          or (booking.base_currency = tr.group_currency and amount_minor <> booking.amount)
        then raise exception 'A linked booking keeps its original payer, date, and amount'; end if;
        ledger_amount := booking.amount;
        ledger_share := round(my_share::numeric * booking.amount / amount_minor);
      end if;
      if payer = 'you' or my_share > 0 then
        if coalesce(ledger_amount, 0) <= 0 or (my_share > 0 and coalesce(ledger_share, 0) <= 0) then
          raise exception 'Enter an exchange rate that gives a positive Ledger amount';
        end if;
        if payer = 'you' and amount_minor > my_share then
          select jsonb_object_agg(name, part) filter (where part > 0) into ledger_split from (
            select name, round(running * total / others) - round((running - share) * total / others) part
            from (
              select tr.group_members->>a.key as name, a.value::numeric as share,
                sum(a.value::numeric) over (order by a.key) as running,
                (ledger_amount - ledger_share)::numeric as total, (amount_minor - my_share)::numeric as others
              from jsonb_each_text(allocation) a where a.key <> 'you'
            ) parts
          ) apportioned;
        end if;
        projection := jsonb_build_object(
          'amount', ledger_amount, 'date', day, 'note', bill_note, 'category_id', category, 'payee', p->>'payee',
          'paid_by', case when payer <> 'you' then tr.group_members->>payer end, 'my_share', ledger_share,
          'shares', ledger_split, 'split_mode', 'custom', 'payment_method', method, 'card_id', card,
          'original_amount', case when ledger_base <> tr.group_currency then amount_minor else (p->>'original_amount')::bigint end,
          'original_currency', case when ledger_base <> tr.group_currency then tr.group_currency else p->>'original_currency' end,
          'fx_rate', case when ledger_base <> tr.group_currency then ledger_rate else (p->>'fx_rate')::numeric end,
          'fx_date', p->>'fx_date'
        );
        if booking_before is not null then
          update transactions set trip_id = p_trip, group_entry_id = p_id, note = bill_note,
            category_id = category, shares = ledger_split, split_mode = case when ledger_split is not null then 'custom' end,
            split_ratios = null
          where id = ledger;
          perform trip_draw(ledger);
        else
          ledger := save_trip_expense(ledger, p_trip, projection);
          update transactions set group_entry_id = p_id where id = ledger;
        end if;
      elsif ledger is not null then
        delete from transactions where id = ledger and user_id = me;
        ledger := null;
      end if;
      insert into trip_group_entries (id, trip_id, kind, date, from_member, amount, shares, details, booking_before, ledger_id)
      values (p_id, p_trip, 'expense', day, payer, amount_minor, allocation,
        (p - array['shares', 'amount', 'date', 'from_member', 'booking_id']) ||
          jsonb_build_object('ledger_currency', ledger_base), booking_before, ledger)
      on conflict (id) do update set date = excluded.date, from_member = excluded.from_member,
        amount = excluded.amount, shares = excluded.shares, details = excluded.details,
        booking_before = excluded.booking_before, ledger_id = excluded.ledger_id
      where trip_group_entries.trip_id = p_trip and trip_group_entries.kind = 'expense';
      if not found then raise exception 'Expense not found'; end if;
    else
      if existing.id is not null or recipient is null or not (tr.group_members ? recipient) or recipient = payer
        or day < tr.pre_from or day > today or method is null or method not in ('upi', 'cash', 'other') then
        raise exception 'Choose two participants and valid payment details';
      end if;
      if amount_minor > least(-trip_group_balance(p_trip, payer, today), trip_group_balance(p_trip, recipient, today)) then
        raise exception 'Payment exceeds the outstanding balance';
      end if;
      if 'you' in (payer, recipient) then
        if coalesce(ledger_amount, 0) <= 0 then raise exception 'Enter an exchange rate that gives a positive Ledger amount'; end if;
        insert into transactions (user_id, type, amount, date, payee, payment_method, trip_id, group_entry_id,
          original_amount, original_currency, fx_rate, fx_date)
        values (me, case when payer = 'you' then 'settlement' else 'repayment' end, ledger_amount, day,
          tr.group_members->>(case when payer = 'you' then recipient else payer end), method, p_trip, p_id,
          case when ledger_base <> tr.group_currency then amount_minor end,
          case when ledger_base <> tr.group_currency then tr.group_currency end,
          case when ledger_base <> tr.group_currency then ledger_rate end,
          case when ledger_base <> tr.group_currency then day end)
        returning id into ledger;
      end if;
      insert into trip_group_entries (id, trip_id, kind, date, from_member, to_member, amount, details, ledger_id)
      values (p_id, p_trip, 'payment', day, payer, recipient, amount_minor, jsonb_build_object('payment_method', method), ledger);
    end if;
  end if;
  update trips set group_revision = group_revision + 1 where id = p_trip;
  perform set_config('savefirst.group_write', '', true);
  return p_id;
end;
$$;

revoke execute on function public.save_group_trip(jsonb), public.read_trip_group(uuid),
  public.trip_group_balance(uuid, text, date), public.write_trip_group(uuid, uuid, integer, text, jsonb)
  from public, anon;
grant execute on function public.save_group_trip(jsonb), public.read_trip_group(uuid),
  public.write_trip_group(uuid, uuid, integer, text, jsonb) to authenticated;

commit;

-- 20270208000000_trip_overpayments_and_receipts.sql

begin;

create or replace function public.trip_group_balance(p_trip uuid, p_member text, p_day date) returns bigint
language sql stable security invoker set search_path = public as $$
  select coalesce(sum(
    (case when from_member = p_member then 1 else 0 end -
     case when to_member = p_member then 1 else 0 end) *
      (amount - case when kind = 'payment' then coalesce((details->>'refund_due')::bigint, 0) else 0 end)
    - coalesce((shares->>p_member)::bigint, 0)
  ), 0)::bigint
  from trip_group_entries where trip_id = p_trip and date <= p_day
    and (kind <> 'payment' or details->>'refund_of' is null);
$$;

create or replace function public.write_trip_group(p_trip uuid, p_id uuid, p_revision integer, p_action text, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  tr trips;
  existing trip_group_entries;
  booking transactions;
  booking_before jsonb;
  ledger uuid;
  ledger_base text;
  ledger_amount bigint;
  ledger_share bigint;
  ledger_split jsonb;
  factor numeric;
  ledger_rate numeric;
  payer text := p->>'from_member';
  recipient text := p->>'to_member';
  day date := (p->>'date')::date;
  today date;
  amount_minor bigint := (p->>'amount')::bigint;
  allocation jsonb := p->'shares';
  my_share bigint;
  method text := p->>'payment_method';
  category uuid := nullif(p->>'category_id', '')::uuid;
  card uuid := nullif(p->>'card_id', '')::uuid;
  bill_note text := nullif(btrim(p->>'note'), '');
  projection jsonb;
  refund_source text := p->>'refund_of';
  refund_parent trip_group_entries;
  payment_limit bigint;
  refund_due bigint;
begin
  select * into tr from trips where id = p_trip and user_id = me and group_currency is not null for update;
  if not found then raise exception 'Trip not found'; end if;
  select * into existing from trip_group_entries where id = p_id and trip_id = p_trip;
  if p_action = 'payment' and existing.kind = 'payment' then return p_id; end if;
  if p_revision is distinct from tr.group_revision then raise exception 'Trip balances changed. Review them and try again.'; end if;
  if p_id is null or p_action is null or p_action not in ('expense', 'payment', 'remove') then raise exception 'Invalid trip entry'; end if;
  select (now() at time zone coalesce(timezone, 'Asia/Kolkata'))::date,
         case when currency_next is not null and day >= currency_from then currency_next else currency end
    into today, ledger_base from user_settings where user_id = me;
  today := coalesce(today, current_date);
  ledger_base := coalesce(ledger_base, tr.group_currency);
  ledger := existing.ledger_id;
  booking_before := existing.booking_before;
  perform set_config('savefirst.group_write', 'on', true);

  if p_action = 'remove' then
    if existing.id is null then raise exception 'Entry not found'; end if;
    if existing.kind = 'expense' and tr.ended_at is not null then raise exception 'This trip has ended'; end if;
    if existing.kind = 'payment' and exists (
      select 1 from trip_group_entries e where e.trip_id = p_trip and e.kind = 'payment'
        and e.details->>'refund_of' = existing.id::text
    ) then raise exception 'Undo the refunds before removing this overpayment'; end if;
    if booking_before is not null then
      booking := jsonb_populate_record(null::transactions, booking_before);
      delete from goal_contributions where transaction_id = ledger;
      update transactions set trip_id = null, group_entry_id = null, amount = booking.amount,
        category_id = booking.category_id, note = booking.note, payee = booking.payee, shares = booking.shares,
        split_mode = booking.split_mode, split_ratios = booking.split_ratios, payment_method = booking.payment_method,
        card_id = booking.card_id, original_currency = booking.original_currency, original_amount = booking.original_amount,
        fx_rate = booking.fx_rate, fx_date = booking.fx_date, from_goal = null, goal_cover = null
      where id = ledger;
    elsif ledger is not null then
      delete from transactions where id = ledger and user_id = me;
    end if;
    delete from trip_group_entries where id = p_id;
  else
    if payer is null or not (tr.group_members ? payer) or day is null
      or amount_minor is null or amount_minor <= 0 or amount_minor > 9007199254740991 then
      raise exception 'Choose a participant, date, and positive amount';
    end if;
    ledger_rate := case when tr.group_currency = ledger_base then 1 else (p->>'ledger_rate')::numeric end;
    if ledger_rate is not null and (ledger_rate <= 0 or ledger_rate > 1000000000) then
      raise exception 'Enter a valid Ledger exchange rate';
    end if;
    factor := ledger_rate * power(10::numeric, currency_digits(ledger_base) - currency_digits(tr.group_currency));
    ledger_amount := round(amount_minor * factor);

    if p_action = 'expense' then
      if tr.ended_at is not null then raise exception 'This trip has ended'; end if;
      if existing.kind = 'payment' or day < tr.pre_from or day > tr.end_date or bill_note is null then
        raise exception 'Enter a note and a date in the trip booking window';
      end if;
      if jsonb_typeof(allocation) is distinct from 'object' or exists (
        select 1 from jsonb_each_text(allocation) a
        where not (tr.group_members ? a.key) or a.value is null or a.value !~ '^[0-9]{1,16}$'
      ) then raise exception 'Choose valid shares'; end if;
      if (select coalesce(sum(a.value::numeric), 0) from jsonb_each_text(allocation) a) <> amount_minor then
        raise exception 'Shares must add up to the bill';
      end if;
      if category is not null and not exists (select 1 from categories where id = category and user_id = me) then
        raise exception 'Category not found';
      end if;
      if card is not null and not exists (select 1 from credit_cards where id = card and user_id = me) then
        raise exception 'Card not found';
      end if;
      my_share := coalesce((allocation->>'you')::bigint, 0);
      ledger_share := round(my_share * factor);
      if p ? 'booking_id' and existing.id is null then
        select * into booking from transactions where id = (p->>'booking_id')::uuid and user_id = me
          and type = 'expense' and trip_id is null for update;
        if not found or booking.paid_by is not null or booking.from_goal is not null or booking.from_reserve
          or booking.split is not null or booking.external_id is not null or booking.shares is not null
          or payer <> 'you' or day <> booking.date
        then raise exception 'Choose an eligible personal booking with its original payment details'; end if;
        booking_before := to_jsonb(booking);
        ledger := booking.id;
      end if;
      if booking_before is not null then
        booking := jsonb_populate_record(null::transactions, booking_before);
        if payer <> 'you' or day <> booking.date or (existing.id is not null and amount_minor <> existing.amount)
          or (booking.base_currency = tr.group_currency and amount_minor <> booking.amount)
        then raise exception 'A linked booking keeps its original payer, date, and amount'; end if;
        ledger_amount := booking.amount;
        ledger_share := round(my_share::numeric * booking.amount / amount_minor);
      end if;
      if payer = 'you' or my_share > 0 then
        if coalesce(ledger_amount, 0) <= 0 or (my_share > 0 and coalesce(ledger_share, 0) <= 0) then
          raise exception 'Enter an exchange rate that gives a positive Ledger amount';
        end if;
        if payer = 'you' and amount_minor > my_share then
          select jsonb_object_agg(name, part) filter (where part > 0) into ledger_split from (
            select name, round(running * total / others) - round((running - share) * total / others) part
            from (
              select tr.group_members->>a.key as name, a.value::numeric as share,
                sum(a.value::numeric) over (order by a.key) as running,
                (ledger_amount - ledger_share)::numeric as total, (amount_minor - my_share)::numeric as others
              from jsonb_each_text(allocation) a where a.key <> 'you'
            ) parts
          ) apportioned;
        end if;
        projection := jsonb_build_object(
          'amount', ledger_amount, 'date', day, 'note', bill_note, 'category_id', category, 'payee', p->>'payee',
          'paid_by', case when payer <> 'you' then tr.group_members->>payer end, 'my_share', ledger_share,
          'shares', ledger_split, 'split_mode', 'custom', 'payment_method', method, 'card_id', card,
          'original_amount', case when ledger_base <> tr.group_currency then amount_minor else (p->>'original_amount')::bigint end,
          'original_currency', case when ledger_base <> tr.group_currency then tr.group_currency else p->>'original_currency' end,
          'fx_rate', case when ledger_base <> tr.group_currency then ledger_rate else (p->>'fx_rate')::numeric end,
          'fx_date', p->>'fx_date'
        );
        if booking_before is not null then
          update transactions set trip_id = p_trip, group_entry_id = p_id, note = bill_note,
            category_id = category, shares = ledger_split, split_mode = case when ledger_split is not null then 'custom' end,
            split_ratios = null
          where id = ledger;
          perform trip_draw(ledger);
        else
          ledger := save_trip_expense(ledger, p_trip, projection);
          update transactions set group_entry_id = p_id where id = ledger;
        end if;
      elsif ledger is not null then
        delete from transactions where id = ledger and user_id = me;
        ledger := null;
      end if;
      insert into trip_group_entries (id, trip_id, kind, date, from_member, amount, shares, details, booking_before, ledger_id)
      values (p_id, p_trip, 'expense', day, payer, amount_minor, allocation,
        (p - array['shares', 'amount', 'date', 'from_member', 'booking_id']) ||
          jsonb_build_object('ledger_currency', ledger_base) ||
          case when existing.details ? 'receipt_id' then jsonb_build_object('receipt_id', existing.details->'receipt_id')
               else '{}'::jsonb end, booking_before, ledger)
      on conflict (id) do update set date = excluded.date, from_member = excluded.from_member,
        amount = excluded.amount, shares = excluded.shares, details = excluded.details,
        booking_before = excluded.booking_before, ledger_id = excluded.ledger_id
      where trip_group_entries.trip_id = p_trip and trip_group_entries.kind = 'expense';
      if not found then raise exception 'Expense not found'; end if;
    else
      if existing.id is not null or recipient is null or not (tr.group_members ? recipient) or recipient = payer
        or day < tr.pre_from or day > today or method is null or method not in ('upi', 'cash', 'other') then
        raise exception 'Choose two participants and valid payment details';
      end if;
      if refund_source is not null then
        select * into refund_parent from trip_group_entries
          where id = refund_source::uuid and trip_id = p_trip and kind = 'payment' and to_member = 'you';
        if not found or payer <> 'you' or recipient <> refund_parent.from_member or day < refund_parent.date then
          raise exception 'Choose the original overpayment and its payer';
        end if;
        refund_source := refund_parent.id::text;
        select coalesce((refund_parent.details->>'refund_due')::bigint, 0) - coalesce(sum(e.amount), 0)
          into payment_limit from trip_group_entries e
          where e.trip_id = p_trip and e.kind = 'payment' and e.details->>'refund_of' = refund_source;
        if amount_minor > payment_limit then raise exception 'Refund exceeds the amount still owed'; end if;
      else
        payment_limit := least(-trip_group_balance(p_trip, payer, today), trip_group_balance(p_trip, recipient, today));
        if payment_limit <= 0 or (amount_minor > payment_limit and recipient <> 'you') then
          raise exception 'Payment exceeds the outstanding balance';
        end if;
        refund_due := greatest(0, amount_minor - payment_limit);
      end if;
      if 'you' in (payer, recipient) then
        if coalesce(ledger_amount, 0) <= 0 then raise exception 'Enter an exchange rate that gives a positive Ledger amount'; end if;
        insert into transactions (user_id, type, amount, date, payee, payment_method, trip_id, group_entry_id,
          original_amount, original_currency, fx_rate, fx_date)
        values (me, case when payer = 'you' then 'settlement' else 'repayment' end, ledger_amount, day,
          tr.group_members->>(case when payer = 'you' then recipient else payer end), method, p_trip, p_id,
          case when ledger_base <> tr.group_currency then amount_minor end,
          case when ledger_base <> tr.group_currency then tr.group_currency end,
          case when ledger_base <> tr.group_currency then ledger_rate end,
          case when ledger_base <> tr.group_currency then day end)
        returning id into ledger;
      end if;
      insert into trip_group_entries (id, trip_id, kind, date, from_member, to_member, amount, details, ledger_id)
      values (p_id, p_trip, 'payment', day, payer, recipient, amount_minor,
        jsonb_strip_nulls(jsonb_build_object('payment_method', method, 'refund_of', refund_source,
          'refund_due', nullif(refund_due, 0))), ledger);
    end if;
  end if;
  update trips set group_revision = group_revision + 1 where id = p_trip;
  perform set_config('savefirst.group_write', '', true);
  return p_id;
end;
$$;


-- Move only the selected amount onto the trip. The original Ledger ID keeps the
-- everyday remainder. Both rows keep the receipt's payment details and timestamp.
create or replace function public.split_group_trip_booking(
  p_trip uuid, p_id uuid, p_revision integer, p_booking uuid, p_updated_at timestamptz,
  p_amount bigint, p_source_category uuid, p jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  tr trips;
  source transactions;
  child uuid;
  available bigint;
  remaining jsonb;
  ordinary_category uuid;
  child_original bigint;
  trip_category uuid := nullif(p->>'category_id', '')::uuid;
begin
  select * into tr from trips where id = p_trip and user_id = me and group_currency is not null for update;
  if not found then raise exception 'Trip not found'; end if;
  if exists (select 1 from trip_group_entries e where e.id = p_id and e.trip_id = p_trip
    and e.details->>'receipt_id' = p_booking::text) then return p_id; end if;
  if p_revision is distinct from tr.group_revision then raise exception 'Trip balances changed. Review them and try again.'; end if;
  select * into source from transactions where id = p_booking and user_id = me and type = 'expense'
    and trip_id is null and group_entry_id is null for update;
  if not found or source.from_goal is not null or source.from_reserve or source.paid_by is not null
    or source.external_id is not null or source.shares is not null then
    raise exception 'Choose an eligible everyday expense';
  end if;
  if source.updated_at is distinct from p_updated_at then raise exception 'This expense changed. Reopen it and try again.'; end if;
  if p_amount is null or p_amount <= 0 or p_amount >= source.amount then
    raise exception 'Enter a trip amount below the original purchase amount';
  end if;
  if p->>'from_member' is distinct from 'you' or (p->>'date')::date is distinct from source.date
    or not exists (select 1 from categories c where c.id = trip_category and c.user_id = me)
  then raise exception 'Keep the receipt date and choose a trip category'; end if;
  ordinary_category := source.category_id;
  if source.split is not null then
    select (part->>'amount')::bigint into available
      from jsonb_array_elements(source.split) part where part->>'category_id' = p_source_category::text;
    if available is null or p_amount > available then raise exception 'The trip amount exceeds the selected category'; end if;
    select jsonb_agg(jsonb_build_object('category_id', part->>'category_id', 'amount', amount) order by ordinal)
      into remaining
      from jsonb_array_elements(source.split) with ordinality as rows(part, ordinal)
      cross join lateral (select (part->>'amount')::bigint -
        case when part->>'category_id' = p_source_category::text then p_amount else 0 end as amount) portion
      where amount > 0;
    ordinary_category := (remaining->0->>'category_id')::uuid;
    if jsonb_array_length(remaining) = 1 then remaining := null; end if;
  end if;

  child_original := round(source.original_amount::numeric * p_amount / source.amount);
  update transactions set amount = source.amount - p_amount, split = remaining, category_id = ordinary_category,
    updated_at = clock_timestamp(),
    original_amount = nullif(source.original_amount - child_original, 0),
    original_currency = case when source.original_amount > child_original then source.original_currency end,
    fx_rate = case when source.original_amount > child_original then source.fx_rate end,
    fx_date = case when source.original_amount > child_original then source.fx_date end
  where id = source.id;

  insert into transactions (user_id, type, amount, date, category_id, note, payee, payment_method, card_id,
    base_currency, original_amount, original_currency, fx_rate, fx_date, created_at)
  values (me, 'expense', p_amount, source.date, trip_category, p->>'note', source.payee,
    source.payment_method, source.card_id, source.base_currency, nullif(child_original, 0),
    case when child_original > 0 then source.original_currency end,
    case when child_original > 0 then source.fx_rate end, case when child_original > 0 then source.fx_date end,
    source.created_at)
  returning id into child;
  -- The insert stamp uses today's configured Ledger base. Reuse the receipt's actual base.
  update transactions set base_currency = source.base_currency where id = child and base_currency <> source.base_currency;

  return write_trip_group(p_trip, p_id, p_revision, 'expense', p ||
    jsonb_build_object('booking_id', child, 'receipt_id', source.id, 'payment_method', source.payment_method,
      'card_id', source.card_id, 'payee', source.payee));
end;
$$;

revoke execute on function public.split_group_trip_booking(uuid, uuid, integer, uuid, timestamptz, bigint, uuid, jsonb)
  from public, anon;
grant execute on function public.split_group_trip_booking(uuid, uuid, integer, uuid, timestamptz, bigint, uuid, jsonb)
  to authenticated;

commit;

-- 20270209000000_bank_group_reimbursements.sql

begin;

create or replace function public.bank_group_reimbursement_options(p_date date)
returns table (trip_id uuid, trip_name text, currency text, revision integer, member_id text, member_name text, outstanding bigint)
language sql stable security definer set search_path = public as $$
  select t.id, t.name, t.group_currency, t.group_revision, m.key, m.value, least(own.balance, -member.balance)
  from trips t
  join user_settings s on s.user_id = t.user_id
  cross join lateral (select (now() at time zone coalesce(s.timezone, 'Asia/Kolkata'))::date as today) d
  cross join lateral jsonb_each_text(t.group_members) m
  cross join lateral (select trip_group_balance(t.id, 'you', d.today) as balance) own
  cross join lateral (select trip_group_balance(t.id, m.key, d.today) as balance) member
  where t.user_id = auth.uid() and t.group_currency is not null and m.key <> 'you'
    and p_date between t.pre_from and d.today and own.balance > 0 and member.balance < 0
  order by t.start_date desc, t.name, m.value, m.key;
$$;

create or replace function public.confirm_bank_group_credit(
  p_draft uuid, p_trip uuid, p_revision integer, p_member text, p_date date,
  p_ledger_rate numeric, p_group_rate numeric, p_note text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  tr trips;
  draft bank_drafts;
  ledger_base text;
  ledger_amount bigint;
  group_amount bigint;
  tx uuid;
  group_id uuid := gen_random_uuid();
begin
  -- Group writes and bank-credit undo take the trip lock before the draft lock.
  select * into tr from trips where id = p_trip and user_id = me and group_currency is not null for update;
  if not found then raise exception 'Trip not found'; end if;
  select * into draft from bank_drafts where id = p_draft and user_id = me and kind = 'credit' for update;
  if not found then raise exception 'Bank credit not found'; end if;
  if draft.status = 'logged' and draft.transaction_id is not null then
    select id into tx from transactions where id = draft.transaction_id and user_id = me
      and trip_id = p_trip and group_entry_id is not null and payee = tr.group_members->>p_member;
    if tx is not null then return tx; end if;
  end if;
  if draft.status <> 'new' then raise exception 'This bank credit is no longer waiting for review'; end if;
  if not exists (select 1 from bank_group_reimbursement_options(p_date) o where o.trip_id = p_trip
    and o.member_id = p_member) then raise exception 'Choose a trip participant with an outstanding balance'; end if;

  select case when currency_next is not null and p_date >= currency_from then currency_next else currency end
    into ledger_base from user_settings where user_id = me;
  if draft.currency = ledger_base then
    ledger_amount := draft.amount;
    p_ledger_rate := null;
  elsif p_ledger_rate > 0 and p_ledger_rate <= 1000000000 then
    ledger_amount := round(draft.amount * p_ledger_rate *
      power(10::numeric, currency_digits(ledger_base) - currency_digits(draft.currency)));
  end if;
  if tr.group_currency = ledger_base then
    group_amount := ledger_amount;
  elsif p_group_rate > 0 and p_group_rate <= 1000000000 then
    group_amount := round(ledger_amount * p_group_rate *
      power(10::numeric, currency_digits(tr.group_currency) - currency_digits(ledger_base)));
  end if;
  if coalesce(group_amount, 0) <= 0 or coalesce(ledger_amount, 0) <= 0 then
    raise exception 'Enter an exchange rate that gives a positive reimbursement';
  end if;

  perform write_trip_group(p_trip, group_id, p_revision, 'payment', jsonb_build_object(
    'from_member', p_member, 'to_member', 'you', 'date', p_date, 'amount', group_amount,
    'payment_method', case when draft.upi_ref is null then 'other' else 'upi' end,
    'ledger_rate', ledger_amount::numeric / group_amount *
      power(10::numeric, currency_digits(tr.group_currency) - currency_digits(ledger_base))
  ));
  select ledger_id into tx from trip_group_entries where id = group_id and trip_id = p_trip;
  if tx is null then raise exception 'The reimbursement could not be linked to the Ledger'; end if;
  perform set_config('savefirst.group_write', 'on', true);
  update transactions set source = 'sms', sms_credit_key = draft.dedupe_key,
    external_id = 'sms:' || draft.dedupe_key, note = nullif(btrim(p_note), ''),
    via = nullif(nullif(btrim(draft.payee), ''), tr.group_members->>p_member),
    original_amount = case when p_ledger_rate is not null then draft.amount end,
    original_currency = case when p_ledger_rate is not null then draft.currency end,
    fx_rate = p_ledger_rate, fx_date = case when p_ledger_rate is not null then p_date end
  where id = tx and user_id = me;
  perform set_config('savefirst.group_write', '', true);
  perform log_bank_draft(p_draft, tx);
  return tx;
end;
$$;

-- Undo from either Settle up or the bank review restores the same credit draft.
create or replace function public.restore_group_credit_draft() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if old.group_entry_id is not null and old.sms_credit_key is not null and old.user_id = auth.uid()
    and current_setting('savefirst.bypass', true) is distinct from 'on' then
    update bank_drafts set status = 'new', done_at = null, transaction_id = null
    where user_id = old.user_id and kind = 'credit' and status = 'logged' and transaction_id = old.id;
  end if;
  return old;
end;
$$;

drop trigger if exists restore_group_credit_draft on public.transactions;
create trigger restore_group_credit_draft before delete on public.transactions
  for each row execute function public.restore_group_credit_draft();

create or replace function public.undo_bank_group_credit(p_draft uuid, p_transaction uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  entry transactions;
  revision integer;
begin
  select * into entry from transactions where id = p_transaction and user_id = me
    and type = 'repayment' and group_entry_id is not null and sms_credit_key is not null;
  if not found then raise exception 'This bank credit has already changed'; end if;
  select group_revision into revision from trips where id = entry.trip_id and user_id = me for update;
  if not found then raise exception 'Trip not found'; end if;
  perform 1 from bank_drafts where id = p_draft and user_id = me and kind = 'credit'
    and status = 'logged' and transaction_id = p_transaction for update;
  if not found then raise exception 'This bank credit has already changed'; end if;
  perform write_trip_group(entry.trip_id, entry.group_entry_id, revision, 'remove', '{}');
end;
$$;

revoke execute on function public.bank_group_reimbursement_options(date),
  public.confirm_bank_group_credit(uuid, uuid, integer, text, date, numeric, numeric, text),
  public.undo_bank_group_credit(uuid, uuid) from public, anon;
grant execute on function public.bank_group_reimbursement_options(date),
  public.confirm_bank_group_credit(uuid, uuid, integer, text, date, numeric, numeric, text),
  public.undo_bank_group_credit(uuid, uuid) to authenticated;

commit;

-- 20270211000000_categorize_trip_receipts.sql

begin;

-- Keep the original category split for unlinking a whole receipt.
create or replace function public.write_trip_group(p_trip uuid, p_id uuid, p_revision integer, p_action text, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  tr trips;
  existing trip_group_entries;
  booking transactions;
  booking_before jsonb;
  ledger uuid;
  ledger_base text;
  ledger_amount bigint;
  ledger_share bigint;
  ledger_split jsonb;
  factor numeric;
  ledger_rate numeric;
  payer text := p->>'from_member';
  recipient text := p->>'to_member';
  day date := (p->>'date')::date;
  today date;
  amount_minor bigint := (p->>'amount')::bigint;
  allocation jsonb := p->'shares';
  my_share bigint;
  method text := p->>'payment_method';
  category uuid := nullif(p->>'category_id', '')::uuid;
  card uuid := nullif(p->>'card_id', '')::uuid;
  bill_note text := nullif(btrim(p->>'note'), '');
  projection jsonb;
  refund_source text := p->>'refund_of';
  refund_parent trip_group_entries;
  payment_limit bigint;
  refund_due bigint;
begin
  select * into tr from trips where id = p_trip and user_id = me and group_currency is not null for update;
  if not found then raise exception 'Trip not found'; end if;
  select * into existing from trip_group_entries where id = p_id and trip_id = p_trip;
  if p_action = 'payment' and existing.kind = 'payment' then return p_id; end if;
  if p_revision is distinct from tr.group_revision then raise exception 'Trip balances changed. Review them and try again.'; end if;
  if p_id is null or p_action is null or p_action not in ('expense', 'payment', 'remove') then raise exception 'Invalid trip entry'; end if;
  select (now() at time zone coalesce(timezone, 'Asia/Kolkata'))::date,
         case when currency_next is not null and day >= currency_from then currency_next else currency end
    into today, ledger_base from user_settings where user_id = me;
  today := coalesce(today, current_date);
  ledger_base := coalesce(ledger_base, tr.group_currency);
  ledger := existing.ledger_id;
  booking_before := existing.booking_before;
  perform set_config('savefirst.group_write', 'on', true);

  if p_action = 'remove' then
    if existing.id is null then raise exception 'Entry not found'; end if;
    if existing.kind = 'expense' and tr.ended_at is not null then raise exception 'This trip has ended'; end if;
    if existing.kind = 'payment' and exists (
      select 1 from trip_group_entries e where e.trip_id = p_trip and e.kind = 'payment'
        and e.details->>'refund_of' = existing.id::text
    ) then raise exception 'Undo the refunds before removing this overpayment'; end if;
    if booking_before is not null then
      booking := jsonb_populate_record(null::transactions, booking_before);
      delete from goal_contributions where transaction_id = ledger;
      update transactions set trip_id = null, group_entry_id = null, amount = booking.amount,
        category_id = booking.category_id, note = booking.note, payee = booking.payee, shares = booking.shares, split = booking.split,
        split_mode = booking.split_mode, split_ratios = booking.split_ratios, payment_method = booking.payment_method,
        card_id = booking.card_id, original_currency = booking.original_currency, original_amount = booking.original_amount,
        fx_rate = booking.fx_rate, fx_date = booking.fx_date, from_goal = null, goal_cover = null
      where id = ledger;
    elsif ledger is not null then
      delete from transactions where id = ledger and user_id = me;
    end if;
    delete from trip_group_entries where id = p_id;
  else
    if payer is null or not (tr.group_members ? payer) or day is null
      or amount_minor is null or amount_minor <= 0 or amount_minor > 9007199254740991 then
      raise exception 'Choose a participant, date, and positive amount';
    end if;
    ledger_rate := case when tr.group_currency = ledger_base then 1 else (p->>'ledger_rate')::numeric end;
    if ledger_rate is not null and (ledger_rate <= 0 or ledger_rate > 1000000000) then
      raise exception 'Enter a valid Ledger exchange rate';
    end if;
    factor := ledger_rate * power(10::numeric, currency_digits(ledger_base) - currency_digits(tr.group_currency));
    ledger_amount := round(amount_minor * factor);

    if p_action = 'expense' then
      if tr.ended_at is not null then raise exception 'This trip has ended'; end if;
      if existing.kind = 'payment' or day < tr.pre_from or day > tr.end_date or bill_note is null then
        raise exception 'Enter a note and a date in the trip booking window';
      end if;
      if jsonb_typeof(allocation) is distinct from 'object' or exists (
        select 1 from jsonb_each_text(allocation) a
        where not (tr.group_members ? a.key) or a.value is null or a.value !~ '^[0-9]{1,16}$'
      ) then raise exception 'Choose valid shares'; end if;
      if (select coalesce(sum(a.value::numeric), 0) from jsonb_each_text(allocation) a) <> amount_minor then
        raise exception 'Shares must add up to the bill';
      end if;
      if category is not null and not exists (select 1 from categories where id = category and user_id = me) then
        raise exception 'Category not found';
      end if;
      if card is not null and not exists (select 1 from credit_cards where id = card and user_id = me) then
        raise exception 'Card not found';
      end if;
      my_share := coalesce((allocation->>'you')::bigint, 0);
      ledger_share := round(my_share * factor);
      if p ? 'booking_id' and existing.id is null then
        select * into booking from transactions where id = (p->>'booking_id')::uuid and user_id = me
          and type = 'expense' and trip_id is null for update;
        if not found or booking.paid_by is not null or booking.from_goal is not null or booking.from_reserve
          or (booking.external_id is not null and booking.external_id not like 'sms:%') or booking.shares is not null
          or payer <> 'you' or day <> booking.date
        then raise exception 'Choose an eligible personal booking with its original payment details'; end if;
        if p ? 'booking_updated_at' and booking.updated_at is distinct from (p->>'booking_updated_at')::timestamptz
        then raise exception 'This expense changed. Reopen it and try again.'; end if;
        booking_before := to_jsonb(booking);
        ledger := booking.id;
      end if;
      if booking_before is not null then
        booking := jsonb_populate_record(null::transactions, booking_before);
        if payer <> 'you' or day <> booking.date or (existing.id is not null and amount_minor <> existing.amount)
          or (booking.base_currency = tr.group_currency and amount_minor <> booking.amount)
        then raise exception 'A linked booking keeps its original payer, date, and amount'; end if;
        ledger_amount := booking.amount;
        ledger_share := round(my_share::numeric * booking.amount / amount_minor);
      end if;
      if payer = 'you' or my_share > 0 then
        if coalesce(ledger_amount, 0) <= 0 or (my_share > 0 and coalesce(ledger_share, 0) <= 0) then
          raise exception 'Enter an exchange rate that gives a positive Ledger amount';
        end if;
        if payer = 'you' and amount_minor > my_share then
          select jsonb_object_agg(name, part) filter (where part > 0) into ledger_split from (
            select name, round(running * total / others) - round((running - share) * total / others) part
            from (
              select tr.group_members->>a.key as name, a.value::numeric as share,
                sum(a.value::numeric) over (order by a.key) as running,
                (ledger_amount - ledger_share)::numeric as total, (amount_minor - my_share)::numeric as others
              from jsonb_each_text(allocation) a where a.key <> 'you'
            ) parts
          ) apportioned;
        end if;
        projection := jsonb_build_object(
          'amount', ledger_amount, 'date', day, 'note', bill_note, 'category_id', category, 'payee', p->>'payee',
          'paid_by', case when payer <> 'you' then tr.group_members->>payer end, 'my_share', ledger_share,
          'shares', ledger_split, 'split_mode', 'custom', 'payment_method', method, 'card_id', card,
          'original_amount', case when ledger_base <> tr.group_currency then amount_minor else (p->>'original_amount')::bigint end,
          'original_currency', case when ledger_base <> tr.group_currency then tr.group_currency else p->>'original_currency' end,
          'fx_rate', case when ledger_base <> tr.group_currency then ledger_rate else (p->>'fx_rate')::numeric end,
          'fx_date', p->>'fx_date'
        );
        if booking_before is not null then
          update transactions set trip_id = p_trip, group_entry_id = p_id, note = bill_note,
            category_id = category, shares = ledger_split, split = null,
            split_mode = case when ledger_split is not null then 'custom' end,
            split_ratios = null
          where id = ledger;
          perform trip_draw(ledger);
        else
          ledger := save_trip_expense(ledger, p_trip, projection);
          update transactions set group_entry_id = p_id where id = ledger;
        end if;
      elsif ledger is not null then
        delete from transactions where id = ledger and user_id = me;
        ledger := null;
      end if;
      insert into trip_group_entries (id, trip_id, kind, date, from_member, amount, shares, details, booking_before, ledger_id)
      values (p_id, p_trip, 'expense', day, payer, amount_minor, allocation,
        (p - array['shares', 'amount', 'date', 'from_member', 'booking_id', 'booking_updated_at']) ||
          jsonb_build_object('ledger_currency', ledger_base) ||
          case when existing.details ? 'receipt_id' then jsonb_build_object('receipt_id', existing.details->'receipt_id')
               else '{}'::jsonb end, booking_before, ledger)
      on conflict (id) do update set date = excluded.date, from_member = excluded.from_member,
        amount = excluded.amount, shares = excluded.shares, details = excluded.details,
        booking_before = excluded.booking_before, ledger_id = excluded.ledger_id
      where trip_group_entries.trip_id = p_trip and trip_group_entries.kind = 'expense';
      if not found then raise exception 'Expense not found'; end if;
    else
      if existing.id is not null or recipient is null or not (tr.group_members ? recipient) or recipient = payer
        or day < tr.pre_from or day > today or method is null or method not in ('upi', 'cash', 'other') then
        raise exception 'Choose two participants and valid payment details';
      end if;
      if refund_source is not null then
        select * into refund_parent from trip_group_entries
          where id = refund_source::uuid and trip_id = p_trip and kind = 'payment' and to_member = 'you';
        if not found or payer <> 'you' or recipient <> refund_parent.from_member or day < refund_parent.date then
          raise exception 'Choose the original overpayment and its payer';
        end if;
        refund_source := refund_parent.id::text;
        select coalesce((refund_parent.details->>'refund_due')::bigint, 0) - coalesce(sum(e.amount), 0)
          into payment_limit from trip_group_entries e
          where e.trip_id = p_trip and e.kind = 'payment' and e.details->>'refund_of' = refund_source;
        if amount_minor > payment_limit then raise exception 'Refund exceeds the amount still owed'; end if;
      else
        payment_limit := least(-trip_group_balance(p_trip, payer, today), trip_group_balance(p_trip, recipient, today));
        if payment_limit <= 0 or (amount_minor > payment_limit and recipient <> 'you') then
          raise exception 'Payment exceeds the outstanding balance';
        end if;
        refund_due := greatest(0, amount_minor - payment_limit);
      end if;
      if 'you' in (payer, recipient) then
        if coalesce(ledger_amount, 0) <= 0 then raise exception 'Enter an exchange rate that gives a positive Ledger amount'; end if;
        insert into transactions (user_id, type, amount, date, payee, payment_method, trip_id, group_entry_id,
          original_amount, original_currency, fx_rate, fx_date)
        values (me, case when payer = 'you' then 'settlement' else 'repayment' end, ledger_amount, day,
          tr.group_members->>(case when payer = 'you' then recipient else payer end), method, p_trip, p_id,
          case when ledger_base <> tr.group_currency then amount_minor end,
          case when ledger_base <> tr.group_currency then tr.group_currency end,
          case when ledger_base <> tr.group_currency then ledger_rate end,
          case when ledger_base <> tr.group_currency then day end)
        returning id into ledger;
      end if;
      insert into trip_group_entries (id, trip_id, kind, date, from_member, to_member, amount, details, ledger_id)
      values (p_id, p_trip, 'payment', day, payer, recipient, amount_minor,
        jsonb_strip_nulls(jsonb_build_object('payment_method', method, 'refund_of', refund_source,
          'refund_due', nullif(refund_due, 0))), ledger);
    end if;
  end if;
  update trips set group_revision = group_revision + 1 where id = p_trip;
  perform set_config('savefirst.group_write', '', true);
  return p_id;
end;
$$;

-- Both trip types can move only part of a receipt.
create or replace function public.split_group_trip_booking(
  p_trip uuid, p_id uuid, p_revision integer, p_booking uuid, p_updated_at timestamptz,
  p_amount bigint, p_source_category uuid, p jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  tr trips;
  source transactions;
  child uuid;
  available bigint;
  remaining jsonb;
  ordinary_category uuid;
  child_original bigint;
  trip_category uuid := nullif(p->>'category_id', '')::uuid;
begin
  select * into tr from trips where id = p_trip and user_id = me and ended_at is null for update;
  if not found then raise exception 'Trip not found'; end if;
  if exists (select 1 from trip_group_entries e where e.id = p_id and e.trip_id = p_trip
    and e.details->>'receipt_id' = p_booking::text) then return p_id; end if;
  if tr.group_currency is null and exists (
    select 1 from transactions e where e.id = p_id and e.user_id = me and e.trip_id = p_trip and e.type = 'expense'
  ) then return p_id; end if;
  if p_revision is distinct from tr.group_revision then raise exception 'Trip balances changed. Review them and try again.'; end if;
  select * into source from transactions where id = p_booking and user_id = me and type = 'expense'
    and trip_id is null and group_entry_id is null for update;
  if not found or source.from_goal is not null or source.from_reserve or source.paid_by is not null
    or (source.external_id is not null and source.external_id not like 'sms:%') or source.shares is not null then
    raise exception 'Choose an eligible everyday expense';
  end if;
  if source.updated_at is distinct from p_updated_at then raise exception 'This expense changed. Reopen it and try again.'; end if;
  if p_amount is null or p_amount <= 0 or p_amount >= source.amount then
    raise exception 'Enter a trip amount below the original purchase amount';
  end if;
  if p->>'from_member' is distinct from 'you' or (p->>'date')::date is distinct from source.date
    or not exists (select 1 from categories c where c.id = trip_category and c.user_id = me)
  then raise exception 'Keep the receipt date and choose a trip category'; end if;
  ordinary_category := source.category_id;
  if source.split is not null then
    select (part->>'amount')::bigint into available
      from jsonb_array_elements(source.split) part where part->>'category_id' = p_source_category::text;
    if available is null or p_amount > available then raise exception 'The trip amount exceeds the selected category'; end if;
    select jsonb_agg(jsonb_build_object('category_id', part->>'category_id', 'amount', amount) order by ordinal)
      into remaining
      from jsonb_array_elements(source.split) with ordinality as rows(part, ordinal)
      cross join lateral (select (part->>'amount')::bigint -
        case when part->>'category_id' = p_source_category::text then p_amount else 0 end as amount) portion
      where amount > 0;
    ordinary_category := (remaining->0->>'category_id')::uuid;
    if jsonb_array_length(remaining) = 1 then remaining := null; end if;
  end if;

  child_original := round(source.original_amount::numeric * p_amount / source.amount);
  update transactions set amount = source.amount - p_amount, split = remaining, category_id = ordinary_category,
    updated_at = clock_timestamp(),
    original_amount = nullif(source.original_amount - child_original, 0),
    original_currency = case when source.original_amount > child_original then source.original_currency end,
    fx_rate = case when source.original_amount > child_original then source.fx_rate end,
    fx_date = case when source.original_amount > child_original then source.fx_date end
  where id = source.id;

  insert into transactions (id, user_id, type, amount, date, category_id, note, payee, payment_method, card_id,
    base_currency, original_amount, original_currency, fx_rate, fx_date, created_at)
  values (case when tr.group_currency is null then p_id else gen_random_uuid() end,
    me, 'expense', p_amount, source.date, trip_category, p->>'note', source.payee,
    source.payment_method, source.card_id, source.base_currency, nullif(child_original, 0),
    case when child_original > 0 then source.original_currency end,
    case when child_original > 0 then source.fx_rate end, case when child_original > 0 then source.fx_date end,
    source.created_at)
  returning id into child;
  -- The insert stamp uses today's configured Ledger base. Reuse the receipt's actual base.
  update transactions set base_currency = source.base_currency where id = child and base_currency <> source.base_currency;

  if tr.group_currency is null then
    perform tag_trip(child, p_trip);
    return child;
  end if;

  return write_trip_group(p_trip, p_id, p_revision, 'expense', p ||
    jsonb_build_object('booking_id', child, 'receipt_id', source.id, 'payment_method', source.payment_method,
      'card_id', source.card_id, 'payee', source.payee));
end;
$$;

-- Assign the whole Ledger expense to one category on an older trip.
create or replace function public.link_legacy_trip_booking(
  p_trip uuid, p_booking uuid, p_category uuid, p_updated_at timestamptz
) returns uuid language plpgsql security invoker set search_path = public as $$
declare
  me uuid := auth.uid();
  booking transactions;
begin
  perform 1 from trips where id = p_trip and user_id = me and ended_at is null and group_currency is null for update;
  if not found then raise exception 'Choose an open trip'; end if;
  select * into booking from transactions where id = p_booking and user_id = me and type = 'expense' for update;
  if found and booking.trip_id = p_trip and booking.category_id = p_category then return booking.id; end if;
  if not found or booking.trip_id is not null or booking.paid_by is not null or booking.from_reserve
    or booking.from_goal is not null or booking.shares is not null
    or (booking.external_id is not null and booking.external_id not like 'sms:%')
  then raise exception 'Choose an eligible everyday expense'; end if;
  if booking.updated_at is distinct from p_updated_at then raise exception 'This expense changed. Reopen it and try again.'; end if;
  if not exists (select 1 from categories c where c.id = p_category and c.user_id = me)
  then raise exception 'Choose a trip category'; end if;
  update transactions set category_id = p_category, split = null where id = booking.id and user_id = me;
  perform tag_trip(booking.id, p_trip);
  return booking.id;
end;
$$;

revoke execute on function public.link_legacy_trip_booking(uuid, uuid, uuid, timestamptz) from public, anon;
grant execute on function public.link_legacy_trip_booking(uuid, uuid, uuid, timestamptz) to authenticated;

commit;

-- 20270212000000_link_own_share_to_trip.sql

begin;

-- Split out only the owner's portion; keep shares and repayment links on the original row.
create or replace function public.split_group_trip_booking(
  p_trip uuid, p_id uuid, p_revision integer, p_booking uuid, p_updated_at timestamptz,
  p_amount bigint, p_source_category uuid, p jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  tr trips;
  source transactions;
  child uuid;
  available bigint;
  remaining jsonb;
  ordinary_category uuid;
  child_original bigint;
  owner_share bigint;
  trip_category uuid := nullif(p->>'category_id', '')::uuid;
begin
  select * into tr from trips where id = p_trip and user_id = me and ended_at is null for update;
  if not found then raise exception 'Trip not found'; end if;
  if exists (select 1 from trip_group_entries e where e.id = p_id and e.trip_id = p_trip
    and e.details->>'receipt_id' = p_booking::text) then return p_id; end if;
  if tr.group_currency is null and exists (
    select 1 from transactions e where e.id = p_id and e.user_id = me and e.trip_id = p_trip and e.type = 'expense'
  ) then return p_id; end if;
  if p_revision is distinct from tr.group_revision then raise exception 'Trip balances changed. Review them and try again.'; end if;
  select * into source from transactions where id = p_booking and user_id = me and type = 'expense'
    and trip_id is null and group_entry_id is null for update;
  if not found or source.from_goal is not null or source.from_reserve or source.paid_by is not null
    or (source.external_id is not null and source.external_id not like 'sms:%') then
    raise exception 'Choose an eligible everyday expense';
  end if;
  if source.updated_at is distinct from p_updated_at then raise exception 'This expense changed. Reopen it and try again.'; end if;
  select source.amount - coalesce(sum(value::bigint), 0)
    into owner_share from jsonb_each_text(source.shares);
  if p_amount is null or p_amount <= 0 or p_amount >= source.amount then
    raise exception 'Enter a trip amount below the original purchase amount';
  end if;
  if p_amount > owner_share then
    raise exception 'The trip amount cannot exceed your share of the purchase';
  end if;
  if owner_share < source.amount and tr.group_currency is not null
    and p->'shares' is distinct from jsonb_build_object('you', (p->>'amount')::bigint)
  then raise exception 'Link your share without moving the other participants'; end if;
  if p->>'from_member' is distinct from 'you' or (p->>'date')::date is distinct from source.date
    or not exists (select 1 from categories c where c.id = trip_category and c.user_id = me)
  then raise exception 'Keep the receipt date and choose a trip category'; end if;
  ordinary_category := source.category_id;
  if source.split is not null then
    select (part->>'amount')::bigint into available
      from jsonb_array_elements(source.split) part where part->>'category_id' = p_source_category::text;
    if available is null or p_amount > available then raise exception 'The trip amount exceeds the selected category'; end if;
    select jsonb_agg(jsonb_build_object('category_id', part->>'category_id', 'amount', amount) order by ordinal)
      into remaining
      from jsonb_array_elements(source.split) with ordinality as rows(part, ordinal)
      cross join lateral (select (part->>'amount')::bigint -
        case when part->>'category_id' = p_source_category::text then p_amount else 0 end as amount) portion
      where amount > 0;
    ordinary_category := (remaining->0->>'category_id')::uuid;
    if jsonb_array_length(remaining) = 1 then remaining := null; end if;
  end if;

  child_original := round(source.original_amount::numeric * p_amount / source.amount);
  update transactions set amount = source.amount - p_amount, split = remaining, category_id = ordinary_category,
    updated_at = clock_timestamp(),
    original_amount = nullif(source.original_amount - child_original, 0),
    original_currency = case when source.original_amount > child_original then source.original_currency end,
    fx_rate = case when source.original_amount > child_original then source.fx_rate end,
    fx_date = case when source.original_amount > child_original then source.fx_date end
  where id = source.id;

  insert into transactions (id, user_id, type, amount, date, category_id, note, payee, payment_method, card_id,
    base_currency, original_amount, original_currency, fx_rate, fx_date, created_at)
  values (case when tr.group_currency is null then p_id else gen_random_uuid() end,
    me, 'expense', p_amount, source.date, trip_category, p->>'note', source.payee,
    source.payment_method, source.card_id, source.base_currency, nullif(child_original, 0),
    case when child_original > 0 then source.original_currency end,
    case when child_original > 0 then source.fx_rate end, case when child_original > 0 then source.fx_date end,
    source.created_at)
  returning id into child;
  -- The insert stamp uses today's configured Ledger base. Reuse the receipt's actual base.
  update transactions set base_currency = source.base_currency where id = child and base_currency <> source.base_currency;

  if tr.group_currency is null then
    perform tag_trip(child, p_trip);
    return child;
  end if;

  return write_trip_group(p_trip, p_id, p_revision, 'expense', p ||
    jsonb_build_object('booking_id', child, 'receipt_id', source.id, 'payment_method', source.payment_method,
      'card_id', source.card_id, 'payee', source.payee));
end;
$$;

commit;
