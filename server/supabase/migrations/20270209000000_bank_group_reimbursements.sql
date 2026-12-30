begin;

create or replace function public.bank_group_reimbursement_options(p_date date)
returns table (trip_id uuid, trip_name text, currency text, revision integer, member_id text, member_name text, outstanding bigint)
language sql stable security definer set search_path = public as $$
  select t.id, t.name, t.group_currency, t.group_revision, m.key, m.value, least(own.balance, -member.balance)
  from trips t
  join user_settings s on s.user_id = t.user_id
  cross join lateral (select (now() at time zone coalesce(s.timezone, 'Asia/Kolkata'))::date as today) d
  cross join lateral jsonb_each_text(t.group_members) m
  cross join lateral (select trip_group_balance(t.id, 'you', d.today) as balance) own
  cross join lateral (select trip_group_balance(t.id, m.key, d.today) as balance) member
  where t.user_id = auth.uid() and t.group_currency is not null and m.key <> 'you'
    and p_date between t.pre_from and d.today and own.balance > 0 and member.balance < 0
  order by t.start_date desc, t.name, m.value, m.key;
$$;

create or replace function public.confirm_bank_group_credit(
  p_draft uuid, p_trip uuid, p_revision integer, p_member text, p_date date,
  p_ledger_rate numeric, p_group_rate numeric, p_note text
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  tr trips;
  draft bank_drafts;
  ledger_base text;
  ledger_amount bigint;
  group_amount bigint;
  tx uuid;
  group_id uuid := gen_random_uuid();
begin
  -- Group writes and bank-credit undo take the trip lock before the draft lock.
  select * into tr from trips where id = p_trip and user_id = me and group_currency is not null for update;
  if not found then raise exception 'Trip not found'; end if;
  select * into draft from bank_drafts where id = p_draft and user_id = me and kind = 'credit' for update;
  if not found then raise exception 'Bank credit not found'; end if;
  if draft.status = 'logged' and draft.transaction_id is not null then
    select id into tx from transactions where id = draft.transaction_id and user_id = me
      and trip_id = p_trip and group_entry_id is not null and payee = tr.group_members->>p_member;
    if tx is not null then return tx; end if;
  end if;
  if draft.status <> 'new' then raise exception 'This bank credit is no longer waiting for review'; end if;
  if not exists (select 1 from bank_group_reimbursement_options(p_date) o where o.trip_id = p_trip
    and o.member_id = p_member) then raise exception 'Choose a trip participant with an outstanding balance'; end if;

  select case when currency_next is not null and p_date >= currency_from then currency_next else currency end
    into ledger_base from user_settings where user_id = me;
  if draft.currency = ledger_base then
    ledger_amount := draft.amount;
    p_ledger_rate := null;
  elsif p_ledger_rate > 0 and p_ledger_rate <= 1000000000 then
    ledger_amount := round(draft.amount * p_ledger_rate *
      power(10::numeric, currency_digits(ledger_base) - currency_digits(draft.currency)));
  end if;
  if tr.group_currency = ledger_base then
    group_amount := ledger_amount;
  elsif p_group_rate > 0 and p_group_rate <= 1000000000 then
    group_amount := round(ledger_amount * p_group_rate *
      power(10::numeric, currency_digits(tr.group_currency) - currency_digits(ledger_base)));
  end if;
  if coalesce(group_amount, 0) <= 0 or coalesce(ledger_amount, 0) <= 0 then
    raise exception 'Enter an exchange rate that gives a positive reimbursement';
  end if;

  perform write_trip_group(p_trip, group_id, p_revision, 'payment', jsonb_build_object(
    'from_member', p_member, 'to_member', 'you', 'date', p_date, 'amount', group_amount,
    'payment_method', case when draft.upi_ref is null then 'other' else 'upi' end,
    'ledger_rate', ledger_amount::numeric / group_amount *
      power(10::numeric, currency_digits(tr.group_currency) - currency_digits(ledger_base))
  ));
  select ledger_id into tx from trip_group_entries where id = group_id and trip_id = p_trip;
  if tx is null then raise exception 'The reimbursement could not be linked to the Ledger'; end if;
  perform set_config('savefirst.group_write', 'on', true);
  update transactions set source = 'sms', sms_credit_key = draft.dedupe_key,
    external_id = 'sms:' || draft.dedupe_key, note = nullif(btrim(p_note), ''),
    via = nullif(nullif(btrim(draft.payee), ''), tr.group_members->>p_member),
    original_amount = case when p_ledger_rate is not null then draft.amount end,
    original_currency = case when p_ledger_rate is not null then draft.currency end,
    fx_rate = p_ledger_rate, fx_date = case when p_ledger_rate is not null then p_date end
  where id = tx and user_id = me;
  perform set_config('savefirst.group_write', '', true);
  perform log_bank_draft(p_draft, tx);
  return tx;
end;
$$;

-- Undo from either Settle up or the bank review restores the same credit draft.
create or replace function public.restore_group_credit_draft() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if old.group_entry_id is not null and old.sms_credit_key is not null and old.user_id = auth.uid()
    and current_setting('savefirst.bypass', true) is distinct from 'on' then
    update bank_drafts set status = 'new', done_at = null, transaction_id = null
    where user_id = old.user_id and kind = 'credit' and status = 'logged' and transaction_id = old.id;
  end if;
  return old;
end;
$$;

drop trigger if exists restore_group_credit_draft on public.transactions;
create trigger restore_group_credit_draft before delete on public.transactions
  for each row execute function public.restore_group_credit_draft();

create or replace function public.undo_bank_group_credit(p_draft uuid, p_transaction uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  entry transactions;
  revision integer;
begin
  select * into entry from transactions where id = p_transaction and user_id = me
    and type = 'repayment' and group_entry_id is not null and sms_credit_key is not null;
  if not found then raise exception 'This bank credit has already changed'; end if;
  select group_revision into revision from trips where id = entry.trip_id and user_id = me for update;
  if not found then raise exception 'Trip not found'; end if;
  perform 1 from bank_drafts where id = p_draft and user_id = me and kind = 'credit'
    and status = 'logged' and transaction_id = p_transaction for update;
  if not found then raise exception 'This bank credit has already changed'; end if;
  perform write_trip_group(entry.trip_id, entry.group_entry_id, revision, 'remove', '{}');
end;
$$;

revoke execute on function public.bank_group_reimbursement_options(date),
  public.confirm_bank_group_credit(uuid, uuid, integer, text, date, numeric, numeric, text),
  public.undo_bank_group_credit(uuid, uuid) from public, anon;
grant execute on function public.bank_group_reimbursement_options(date),
  public.confirm_bank_group_credit(uuid, uuid, integer, text, date, numeric, numeric, text),
  public.undo_bank_group_credit(uuid, uuid) to authenticated;

commit;
