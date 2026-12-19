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
