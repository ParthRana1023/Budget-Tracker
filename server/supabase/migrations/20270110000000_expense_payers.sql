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
