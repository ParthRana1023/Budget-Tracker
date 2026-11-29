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
