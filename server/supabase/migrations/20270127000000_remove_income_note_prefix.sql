-- Save the source name as the note for manual income entries.

create or replace function public.record_received_income(
  p_name text,
  p_amount bigint,
  p_date date default current_date,
  p_type text default 'salary',
  p_counts_from date default null
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_tx uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Income must be positive'; end if;
  if p_type not in ('salary', 'variable', 'other') then raise exception 'Invalid income type'; end if;
  if p_counts_from is not null and (p_counts_from <= coalesce(p_date, current_date) or p_counts_from > coalesce(p_date, current_date) + 5) then
    raise exception 'Income can only count toward a cycle that starts within 5 days';
  end if;

  insert into public.transactions(user_id, amount, type, date, note, source, counts_from)
  values(auth.uid(), p_amount, 'income', coalesce(p_date, current_date), p_name, 'manual', p_counts_from)
  returning id into v_tx;

  insert into public.income_sources(user_id, name, type, status, amount, received_date, transaction_id)
  values(auth.uid(), p_name, p_type, 'received', p_amount, coalesce(p_date, current_date), v_tx);
  return v_tx;
end;
$$;

create or replace function public.record_entry_with_recurring(
  p_type text,
  p_amount bigint,
  p_date date,
  p_category_id uuid,
  p_note text,
  p_item_id uuid default null,
  p_make_recurring boolean default false,
  p_day smallint default null,
  p_update_item boolean default false,
  p_income_type text default 'salary',
  p_cycle_key text default null,
  p_counts_from date default null,
  p_shares jsonb default null,
  p_split jsonb default null
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  item public.recurring_items;
  v_item uuid;
  v_name text := nullif(btrim(p_note), '');
  v_cat_name text;
  v_key text;
  v_tx uuid;
  v_split jsonb;
  v_shares jsonb;
  v_mode text;
  v_ratios jsonb;
  v_paid_by text;
  v_mine bigint;
begin
  if p_type is null or p_type not in ('expense', 'income') then
    raise exception 'Type must be expense or income';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero';
  end if;
  if p_date is null then
    raise exception 'A date is required';
  end if;
  if p_day is not null and (p_day < 1 or p_day > 28) then
    raise exception 'Day of month must be between 1 and 28';
  end if;
  if p_income_type is null or p_income_type not in ('salary', 'variable', 'other') then
    raise exception 'Invalid income type';
  end if;
  if p_item_id is null and not coalesce(p_make_recurring, false) then
    raise exception 'Nothing recurring to record';
  end if;
  if p_counts_from is not null and p_type <> 'income' then
    raise exception 'Only income can count toward the next cycle';
  end if;
  if p_counts_from is not null and (p_counts_from <= p_date or p_counts_from > p_date + 5) then
    raise exception 'Income can only count toward a cycle that starts within 5 days';
  end if;
  if p_cycle_key is not null and p_cycle_key !~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$' then
    raise exception 'Invalid cycle';
  end if;
  if (p_shares is not null or p_split is not null) and p_type <> 'expense' then
    raise exception 'Only an expense can be split';
  end if;
  if p_split is not null and (p_item_id is not null or p_split->>'dir' <> 'me' or not rec_split_ok(p_split, p_amount)) then
    raise exception 'That split doesn''t work';
  end if;

  if p_type = 'expense' then
    select c.name into v_cat_name from public.categories c where c.id = p_category_id;
    if v_cat_name is null then raise exception 'Category not found'; end if;
    v_name := coalesce(v_name, v_cat_name);
  elsif v_name is null then
    raise exception 'An income name is required';
  end if;

  if p_item_id is null then
    insert into public.recurring_items (user_id, name, amount, type, category_id, day_of_month, income_type, starts_on, split)
    values (auth.uid(), v_name, p_amount, p_type, case when p_type = 'expense' then p_category_id end,
            p_day, p_income_type, p_date, p_split)
    returning * into item;
    v_item := item.id;
  else
    select * into item from public.recurring_items where id = p_item_id and user_id = auth.uid();
    if not found then raise exception 'Recurring item not found'; end if;
    if item.type <> p_type then raise exception 'Recurring item is a different type'; end if;
    v_item := item.id;

    if coalesce(p_update_item, false) then
      update public.recurring_items
         set name = v_name,
             amount = p_amount,
             category_id = case when p_type = 'expense' then p_category_id end,
             day_of_month = p_day,
             income_type = case when p_type = 'income' then p_income_type else income_type end
       where id = v_item
       returning * into item;
    end if;
  end if;

  v_key := 'recurring:' || v_item || ':' || coalesce(p_cycle_key, to_char(p_date, 'YYYY-MM'));

  if p_type = 'expense' then
    v_split := rec_split_for(item.split, coalesce(p_cycle_key, to_char(p_date, 'YYYY-MM-DD')));
    if p_shares is not null then
      if jsonb_typeof(p_shares) <> 'object' then raise exception 'That split doesn''t work'; end if;
      if p_shares <> '{}'::jsonb then
        v_shares := p_shares;
        v_mode := coalesce(v_split->>'mode', 'custom');
        v_ratios := case when v_mode = 'ratio' then v_split->'ratios' end;
      end if;
    elsif v_split->>'dir' = 'me' then
      v_shares := v_split->'shares';
      v_mode := coalesce(v_split->>'mode', 'equal');
      v_ratios := case when v_mode = 'ratio' then v_split->'ratios' end;
    elsif v_split->>'dir' = 'them' then
      v_paid_by := v_split->'people'->>0;
      v_mine := (v_split->>'mine')::bigint;
      if v_mine > p_amount then raise exception 'Your share can''t be more than the amount.'; end if;
    end if;
    if exists (select 1 from jsonb_each_text(v_shares) e where e.value !~ '^\d+$' or e.value::bigint <= 0)
       or coalesce((select sum(e.value::bigint) from jsonb_each_text(v_shares) e), 0) > p_amount then
      raise exception 'The shares add up to more than the amount';
    end if;
  end if;

  -- A second manual record for the same month hits the unique index (23505) and
  -- rolls the whole call back, including any schedule update above.
  insert into public.transactions (user_id, category_id, amount, type, date, note, source, external_id, counts_from,
                                   shares, split_mode, split_ratios, paid_by, my_share)
  values (auth.uid(), case when p_type = 'expense' then p_category_id end, p_amount, p_type, p_date,
          case when p_type = 'income' then v_name else nullif(btrim(p_note), '') end,
          'manual', v_key, p_counts_from,
          v_shares, case when v_shares is not null then v_mode end, v_ratios, v_paid_by, v_mine)
  returning id into v_tx;

  if p_type = 'income' then
    insert into public.income_sources (user_id, name, type, status, amount, received_date, external_id, transaction_id)
    values (auth.uid(), v_name, p_income_type, 'received', p_amount, p_date, v_key, v_tx);
  end if;

  return v_tx;
end;
$$;

-- Clean only notes that match the previously generated value.
update public.transactions t
set note = i.name
from public.income_sources i
where i.transaction_id = t.id
  and i.user_id = t.user_id
  and t.type = 'income'
  and t.source = 'manual'
  and t.note = 'Income: ' || i.name;
