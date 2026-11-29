-- SaveFirst v5 Phase 0a (plans/v5-handoff-plan.md): every credit-card expense names its card.
-- Re-runnable.
--
-- Until now set_entry_card filled the card only when the user had exactly one live card; with none,
-- or with several and no choice, card spend was saved untagged and counted toward no bill. Now it
-- is refused, the same way an untagged card payment already was. Recurring items follow the same
-- rule. CSV import takes an optional card_id per row (the app asks which card when the file has
-- credit-card rows without one).
begin;

-- ---------------------------------------------------------------- existing untagged card spend
-- Hosted data is test data: give untagged card spend the user's only card (live first, else any);
-- with no card or several, the method becomes 'other' (set_entry_card then clears the card).
with only_card as (
  select user_id,
         coalesce(case when count(*) filter (where archived_at is null) = 1
                       then min(id::text) filter (where archived_at is null) end,
                  case when count(*) = 1 then min(id::text) end)::uuid as card_id
    from public.credit_cards
   group by user_id
)
update public.transactions t
   set card_id = o.card_id
  from only_card o
 where o.user_id = t.user_id and o.card_id is not null
   and t.type = 'expense' and t.payment_method = 'credit_card' and t.card_id is null;
update public.transactions
   set payment_method = 'other'
 where type = 'expense' and payment_method = 'credit_card' and card_id is null;

with only_card as (
  select user_id,
         coalesce(case when count(*) filter (where archived_at is null) = 1
                       then min(id::text) filter (where archived_at is null) end,
                  case when count(*) = 1 then min(id::text) end)::uuid as card_id
    from public.credit_cards
   group by user_id
)
update public.recurring_items r
   set card_id = o.card_id
  from only_card o
 where o.user_id = r.user_id and o.card_id is not null
   and r.type = 'expense' and r.payment_method = 'credit_card' and r.card_id is null;
update public.recurring_items
   set payment_method = 'other'
 where type = 'expense' and payment_method = 'credit_card' and card_id is null;

-- ---------------------------------------------------------------- set_entry_card
-- Same as 20261127000000_card_tracker, plus: credit-card spend with no card (none given and not
-- exactly one live card to fill in) is refused. A card given explicitly may be an archived one, so
-- history and recurring items on an archived card keep working.
create or replace function public.set_entry_card()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_only uuid;
begin
  if new.type = 'card_payment' or (new.type = 'expense' and new.payment_method = 'credit_card') then
    if new.card_id is null then
      select min(c.id::text)::uuid into v_only from credit_cards c
       where c.user_id = new.user_id and c.archived_at is null
      having count(*) = 1;
      new.card_id := v_only;
    elsif not exists (select 1 from credit_cards c where c.id = new.card_id and c.user_id = new.user_id) then
      raise exception 'Unknown card';
    end if;
    if new.card_id is null then
      if new.type = 'card_payment' then raise exception 'Choose which card this bill was for'; end if;
      raise exception 'Choose which card this was on';
    end if;
  else
    new.card_id := null;
  end if;
  return new;
end;
$$;
drop trigger if exists transactions_set_card on public.transactions;
create trigger transactions_set_card before insert or update of type, payment_method, card_id on public.transactions
  for each row execute procedure public.set_entry_card();
drop trigger if exists recurring_items_set_card on public.recurring_items;
create trigger recurring_items_set_card before insert or update of type, payment_method, card_id on public.recurring_items
  for each row execute procedure public.set_entry_card();

-- ---------------------------------------------------------------- CSV import
-- Same as 20261127000000_card_tracker, plus an optional card_id per row for credit-card spend and
-- card payments (set_entry_card checks it is the user's).
create or replace function public.import_transactions(p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  r jsonb;
  v_date date;
  v_type text;
  v_amount bigint;
  v_note text;
  v_cat uuid;
  v_method text;
  v_card uuid;
  v_added int := 0;
  v_dupes int := 0;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Nothing to import';
  end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'Import at most 5,000 entries at a time'; end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    v_type := r->>'type';
    if v_type is null or v_type not in ('expense', 'income', 'card_payment') then
      raise exception 'Only expenses, income and card payments can be imported';
    end if;
    begin
      v_date := (r->>'date')::date;
      v_amount := (r->>'amount')::bigint;
    exception when others then
      raise exception 'Every entry needs a date and an amount';
    end;
    if v_date is null or v_amount is null or v_amount <= 0 then raise exception 'Every entry needs a date and an amount'; end if;
    v_note := nullif(left(btrim(r->>'note'), 500), '');
    v_method := case when v_type = 'expense' then nullif(btrim(r->>'payment_method'), '') end;
    if v_method is not null and v_method not in ('upi', 'debit_card', 'credit_card', 'cash', 'other') then
      raise exception 'Unknown payment method %', v_method;
    end if;
    begin
      v_card := case when v_type = 'card_payment' or v_method = 'credit_card'
                     then nullif(btrim(r->>'card_id'), '')::uuid end;
    exception when others then
      raise exception 'Unknown card';
    end;
    v_cat := null;
    if v_type = 'expense' and nullif(btrim(r->>'category'), '') is not null then
      select id into v_cat from categories
       where user_id = v_user and lower(name) = lower(btrim(r->>'category'))
       order by is_active desc limit 1;
      if v_cat is null then raise exception 'No category called %', btrim(r->>'category'); end if;
    end if;

    if exists (select 1 from transactions t
                where t.user_id = v_user and t.date = v_date and t.type = v_type and t.amount = v_amount
                  and t.category_id is not distinct from v_cat and coalesce(t.note, '') = coalesce(v_note, '')) then
      v_dupes := v_dupes + 1;
    else
      insert into transactions (user_id, category_id, amount, type, date, note, source, payment_method, card_id)
      values (v_user, v_cat, v_amount, v_type, v_date, v_note, 'import', v_method, v_card);
      v_added := v_added + 1;
    end if;
  end loop;
  return jsonb_build_object('added', v_added, 'duplicates', v_dupes);
end;
$$;
grant execute on function public.import_transactions(jsonb) to authenticated;

commit;
