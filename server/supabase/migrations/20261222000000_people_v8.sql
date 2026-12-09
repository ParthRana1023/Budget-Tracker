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
