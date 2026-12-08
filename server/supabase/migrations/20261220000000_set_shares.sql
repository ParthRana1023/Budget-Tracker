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
