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
