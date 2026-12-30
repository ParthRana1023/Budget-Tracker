begin;

alter table public.trips
  add column if not exists group_currency text check (public.is_supported_currency(group_currency)),
  add column if not exists group_members jsonb not null default '{}',
  add column if not exists group_revision integer not null default 0;

alter table public.transactions add column if not exists group_entry_id uuid;
create unique index if not exists transactions_group_entry on public.transactions(group_entry_id) where group_entry_id is not null;

create table if not exists public.trip_group_entries (
  id uuid primary key,
  trip_id uuid not null references public.trips(id) on delete cascade,
  kind text not null check (kind in ('expense', 'payment')),
  date date not null,
  from_member text not null,
  to_member text,
  amount bigint not null check (amount > 0 and amount <= 9007199254740991),
  shares jsonb,
  details jsonb not null default '{}',
  booking_before jsonb,
  ledger_id uuid,
  check (
    (kind = 'expense' and to_member is null and jsonb_typeof(shares) = 'object')
    or (kind = 'payment' and to_member is not null and from_member <> to_member and shares is null)
  )
);
create index if not exists trip_group_entries_trip on public.trip_group_entries(trip_id, date, id);
alter table public.trip_group_entries enable row level security;
revoke all on public.trip_group_entries from public, anon, authenticated;
grant select on public.trip_group_entries to authenticated;
drop policy if exists trip_group_owner_read on public.trip_group_entries;
create policy trip_group_owner_read on public.trip_group_entries for select to authenticated
  using (exists (select 1 from public.trips t where t.id = trip_id and t.user_id = auth.uid()));

create or replace function public.sync_trip_group_members() returns trigger
language plpgsql set search_path = public as $$
declare
  member text;
begin
  if current_setting('savefirst.group_write', true) is distinct from 'on' and tg_op = 'UPDATE' then
    new.group_currency := old.group_currency;
    new.group_members := old.group_members;
    new.group_revision := old.group_revision;
  end if;
  if new.group_currency is null then return new; end if;
  if tg_op = 'UPDATE' and new.people is distinct from old.people then
    select coalesce(jsonb_object_agg(m.key, m.value), '{}') into new.group_members
    from jsonb_each_text(new.group_members) m
    where m.key = 'you' or exists (select 1 from unnest(new.people) as n where lower(n) = lower(m.value))
      or exists (
        select 1 from trip_group_entries e
        where e.trip_id = new.id and (e.from_member = m.key or e.to_member = m.key or e.shares ? m.key)
      );
  end if;
  new.group_members := jsonb_build_object('you', 'You') || new.group_members;
  foreach member in array new.people loop
    if not exists (select 1 from jsonb_each_text(new.group_members) m where lower(m.value) = lower(member)) then
      new.group_members := new.group_members || jsonb_build_object(gen_random_uuid()::text, member);
    end if;
  end loop;
  if tg_op = 'UPDATE' and new.group_members is distinct from old.group_members
    and new.group_revision = old.group_revision then
    new.group_revision := old.group_revision + 1;
  end if;
  return new;
end;
$$;
drop trigger if exists sync_trip_group_members on public.trips;
create trigger sync_trip_group_members before insert or update on public.trips
  for each row execute function public.sync_trip_group_members();

create or replace function public.guard_trip_group_ledger() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_setting('savefirst.group_write', true) = 'on'
    or current_setting('savefirst.bypass', true) = 'on' or auth.uid() is null then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and
    (to_jsonb(new) - array['updated_at', 'from_goal', 'goal_cover', 'day_pos']) =
    (to_jsonb(old) - array['updated_at', 'from_goal', 'goal_cover', 'day_pos']) then return new; end if;
  if (tg_op <> 'INSERT' and old.group_entry_id is not null)
    or (tg_op <> 'DELETE' and (new.group_entry_id is not null or
      (new.type in ('expense', 'settlement', 'repayment') and exists (
        select 1 from trips t where t.id = new.trip_id and t.group_currency is not null
      )))) then
    raise exception 'Manage this entry in Trips';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
drop trigger if exists guard_trip_group_ledger on public.transactions;
create trigger guard_trip_group_ledger before insert or update or delete on public.transactions
  for each row execute function public.guard_trip_group_ledger();

create or replace function public.guard_group_trip_delete() returns trigger
language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null and current_setting('savefirst.bypass', true) is distinct from 'on'
    and old.group_currency is not null and exists (
    select 1 from trip_group_entries where trip_id = old.id
  ) then raise exception 'Remove the group expenses and payments before cancelling this trip'; end if;
  return old;
end;
$$;
drop trigger if exists guard_group_trip_delete on public.trips;
create trigger guard_group_trip_delete before delete on public.trips
  for each row execute function public.guard_group_trip_delete();

create or replace function public.save_group_trip(p jsonb) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  new_trip uuid;
begin
  new_trip := save_trip(null, p);
  perform set_config('savefirst.group_write', 'on', true);
  update trips set group_currency = coalesce(
    (select currency from user_settings where user_id = auth.uid()), 'INR'
  ) where id = new_trip and user_id = auth.uid();
  perform set_config('savefirst.group_write', '', true);
  return new_trip;
end;
$$;

create or replace function public.read_trip_group(p_trip uuid) returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'currency', t.group_currency, 'revision', t.group_revision, 'members', t.group_members,
    'entries', coalesce((select jsonb_agg((to_jsonb(e) - 'booking_before') ||
      jsonb_build_object('linked_booking', e.booking_before is not null) order by e.date desc, e.id)
      from trip_group_entries e where e.trip_id = t.id), '[]'::jsonb)
  )
  from trips t where t.id = p_trip and t.user_id = auth.uid() and t.group_currency is not null;
$$;

create or replace function public.trip_group_balance(p_trip uuid, p_member text, p_day date) returns bigint
language sql stable security invoker set search_path = public as $$
  select coalesce(sum(
    case when from_member = p_member then amount else 0 end
    - case when to_member = p_member then amount else 0 end
    - coalesce((shares->>p_member)::bigint, 0)
  ), 0)::bigint
  from trip_group_entries where trip_id = p_trip and date <= p_day;
$$;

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
    if booking_before is not null then
      booking := jsonb_populate_record(null::transactions, booking_before);
      delete from goal_contributions where transaction_id = ledger;
      update transactions set trip_id = null, group_entry_id = null, amount = booking.amount,
        category_id = booking.category_id, note = booking.note, payee = booking.payee, shares = booking.shares,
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
          or booking.split is not null or booking.external_id is not null or booking.shares is not null
          or payer <> 'you' or day <> booking.date
        then raise exception 'Choose an eligible personal booking with its original payment details'; end if;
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
            category_id = category, shares = ledger_split, split_mode = case when ledger_split is not null then 'custom' end,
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
        (p - array['shares', 'amount', 'date', 'from_member', 'booking_id']) ||
          jsonb_build_object('ledger_currency', ledger_base), booking_before, ledger)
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
      if amount_minor > least(-trip_group_balance(p_trip, payer, today), trip_group_balance(p_trip, recipient, today)) then
        raise exception 'Payment exceeds the outstanding balance';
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
      values (p_id, p_trip, 'payment', day, payer, recipient, amount_minor, jsonb_build_object('payment_method', method), ledger);
    end if;
  end if;
  update trips set group_revision = group_revision + 1 where id = p_trip;
  perform set_config('savefirst.group_write', '', true);
  return p_id;
end;
$$;

revoke execute on function public.save_group_trip(jsonb), public.read_trip_group(uuid),
  public.trip_group_balance(uuid, text, date), public.write_trip_group(uuid, uuid, integer, text, jsonb)
  from public, anon;
grant execute on function public.save_group_trip(jsonb), public.read_trip_group(uuid),
  public.write_trip_group(uuid, uuid, integer, text, jsonb) to authenticated;

commit;
