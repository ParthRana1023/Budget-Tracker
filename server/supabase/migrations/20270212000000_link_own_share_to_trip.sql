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
