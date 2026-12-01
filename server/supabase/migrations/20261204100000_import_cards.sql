-- SaveFirst v5 Phase 0 (plans/v5-handoff-plan.md, handoff §7): CSV import with a Cards step.
-- Re-runnable.
--
-- import_transactions(p_rows, p_cards): p_cards are new credit cards made in the Cards step
-- ([{ key, name, statement_day, due_day }]); a row names its card with card_id (a card the user
-- has) or card_new (a key into p_cards). Cards and entries go in together, or nothing does.
-- Imported entries may be older than last cycle (the file is history): the import passes the lock
-- for its own inserts; those entries are then read-only like any other old entry.
begin;

drop function if exists public.import_transactions(jsonb);

create or replace function public.import_transactions(p_rows jsonb, p_cards jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  r jsonb;
  c jsonb;
  v_date date;
  v_type text;
  v_amount bigint;
  v_note text;
  v_cat uuid;
  v_method text;
  v_card uuid;
  v_new jsonb := '{}'::jsonb;
  v_id uuid;
  v_added int := 0;
  v_dupes int := 0;
  v_cards int := 0;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Nothing to import';
  end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'Import at most 5,000 entries at a time'; end if;

  for c in select * from jsonb_array_elements(coalesce(p_cards, '[]'::jsonb)) loop
    if nullif(btrim(c->>'key'), '') is null then raise exception 'Every new card needs a key'; end if;
    insert into credit_cards (user_id, name, statement_day, due_day)
    values (v_user, btrim(c->>'name'), (c->>'statement_day')::smallint, (c->>'due_day')::smallint)
    returning id into v_id;
    v_new := v_new || jsonb_build_object(c->>'key', v_id);
    v_cards := v_cards + 1;
  end loop;

  perform set_config('savefirst.bypass', 'on', true);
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
    v_card := null;
    if v_type = 'card_payment' or v_method = 'credit_card' then
      if nullif(btrim(r->>'card_new'), '') is not null then
        if not v_new ? (r->>'card_new') then raise exception 'Unknown card'; end if;
        v_card := (v_new->>(r->>'card_new'))::uuid;
      else
        begin
          v_card := nullif(btrim(r->>'card_id'), '')::uuid;
        exception when others then
          raise exception 'Unknown card';
        end;
      end if;
    end if;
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
  perform set_config('savefirst.bypass', 'off', true);
  return jsonb_build_object('added', v_added, 'duplicates', v_dupes, 'cards', v_cards);
end;
$$;
grant execute on function public.import_transactions(jsonb, jsonb) to authenticated;

commit;
