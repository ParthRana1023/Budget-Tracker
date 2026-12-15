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
