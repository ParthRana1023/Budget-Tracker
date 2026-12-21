-- Keep the SMS identity independently of external_id, which recurring income uses for its cycle.
alter table public.transactions add column if not exists sms_credit_key text;
update public.transactions t set sms_credit_key = d.dedupe_key
from public.bank_drafts d
where d.user_id = t.user_id and d.transaction_id = t.id and d.kind = 'credit' and d.status = 'logged'
  and t.sms_credit_key is null;
create unique index if not exists transactions_sms_credit_key on public.transactions (user_id, sms_credit_key)
  where sms_credit_key is not null;

-- Returning no row makes ingest_bank_sms report a duplicate even after old draft rows expire.
create or replace function public.skip_logged_bank_credit()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if new.kind = 'credit' and exists (
    select 1 from transactions where user_id = new.user_id and sms_credit_key = new.dedupe_key
  ) then return null; end if;
  return new;
end;
$$;
drop trigger if exists skip_logged_bank_credit on public.bank_drafts;
create trigger skip_logged_bank_credit before insert on public.bank_drafts
for each row execute function public.skip_logged_bank_credit();

create or replace function public.confirm_bank_credit(p_draft uuid, p_entry jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  draft bank_drafts;
  expense transactions;
  tx uuid;
  amount_in bigint := (p_entry->>'amount')::bigint;
  date_in date := (p_entry->>'date')::date;
  payee_in text := nullif(btrim(p_entry->>'payee'), '');
  note_in text := nullif(btrim(p_entry->>'note'), '');
  name_in text := p_entry->>'name';
  income_type_in text := p_entry->>'income_type';
  counts_from_in date := (p_entry->>'counts_from')::date;
  recipient text := p_entry->>'person';
  expense_id uuid := (p_entry->>'repays')::uuid;
  item uuid := (p_entry->>'item_id')::uuid;
  repeating boolean := coalesce((p_entry->>'repeat')::boolean, false);
  paid bigint;
  current_base text;
begin
  select * into draft from bank_drafts
  where id = p_draft and user_id = auth.uid() and kind = 'credit' for update;
  if not found then raise exception 'Bank credit not found'; end if;
  if draft.status = 'logged' and draft.transaction_id is not null then return draft.transaction_id; end if;
  if draft.status <> 'new' then raise exception 'This bank credit is no longer waiting for review'; end if;
  if amount_in is null or amount_in <= 0 or date_in is null then raise exception 'Enter an amount and date'; end if;

  if expense_id is not null then
    select * into expense from transactions
    where id = expense_id and user_id = draft.user_id and type = 'expense' and paid_by is null for update;
    if not found or recipient is null or not coalesce(expense.shares ? recipient, false) or date_in < expense.date then
      raise exception 'Choose an expense with an outstanding share';
    end if;
    select currency into current_base from user_settings where user_id = draft.user_id;
    -- Compare like currencies. The review form uses the ledger's allocation and conversion rules
    -- for older shares, including payments that were not explicitly linked to an expense.
    if expense.base_currency = current_base then
      select coalesce(sum(t.amount), 0) into paid from transactions t
      where t.user_id = draft.user_id and t.type = 'repayment' and t.repays = expense.id
        and t.payee = recipient and t.base_currency = expense.base_currency;
      if paid + amount_in > (expense.shares->>recipient)::bigint then
        raise exception 'The reimbursement exceeds the remaining share';
      end if;
    end if;
    insert into transactions (user_id, type, amount, date, payee, via, payment_method, trip_id, repays, reimbursement_id)
    values (draft.user_id, 'repayment', amount_in, date_in, recipient, nullif(payee_in, recipient),
      case when draft.upi_ref is null then 'other' else 'upi' end, expense.trip_id, expense.id, gen_random_uuid())
    returning id into tx;
  elsif item is not null or repeating then
    tx := public.record_entry_with_recurring(p_type => 'income', p_amount => amount_in, p_date => date_in,
      p_category_id => null, p_note => name_in, p_item_id => item, p_make_recurring => repeating and item is null,
      p_day => (p_entry->>'day')::smallint, p_income_type => income_type_in,
      p_cycle_key => p_entry->>'cycle_key', p_counts_from => counts_from_in);
  else
    tx := public.record_received_income(name_in, amount_in, date_in, income_type_in, counts_from_in);
  end if;

  update transactions set source = 'sms', sms_credit_key = draft.dedupe_key,
    external_id = coalesce(external_id, 'sms:' || draft.dedupe_key), note = note_in,
    payee = case when expense_id is null then payee_in else payee end,
    original_amount = (p_entry->>'original_amount')::bigint,
    original_currency = p_entry->>'original_currency', fx_rate = (p_entry->>'fx_rate')::numeric,
    fx_date = (p_entry->>'fx_date')::date
  where id = tx and user_id = draft.user_id;
  perform public.log_bank_draft(p_draft, tx);
  return tx;
end;
$$;

create or replace function public.undo_bank_credit(p_draft uuid, p_transaction uuid)
returns void language plpgsql security invoker set search_path = public as $$
begin
  perform 1 from bank_drafts where id = p_draft and user_id = auth.uid() and kind = 'credit'
    and status = 'logged' and transaction_id = p_transaction for update;
  if not found then raise exception 'This bank credit has already changed'; end if;
  delete from transactions where id = p_transaction and user_id = auth.uid();
  if not found then raise exception 'This bank credit has already changed'; end if;
  update bank_drafts set status = 'new', done_at = null where id = p_draft and user_id = auth.uid();
end;
$$;

revoke execute on function public.confirm_bank_credit(uuid, jsonb), public.undo_bank_credit(uuid, uuid) from public, anon;
grant execute on function public.confirm_bank_credit(uuid, jsonb), public.undo_bank_credit(uuid, uuid) to authenticated;
