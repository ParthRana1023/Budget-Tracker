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
