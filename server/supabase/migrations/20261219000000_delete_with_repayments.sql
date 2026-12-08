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
