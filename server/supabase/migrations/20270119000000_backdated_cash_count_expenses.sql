-- Keep backdated cash reconciliation expenses in the ledger portion of the wallet balance.
create or replace function public.count_cash(p_amount bigint, p_low bigint, p_today date, p_gap bigint default 0,
                                             p_category uuid default null)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_from date;
  v_currency text;
  v_seen uuid[];
  v_shortfalls bigint;
  v_id uuid;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter how much cash you have.'; end if;
  if p_low is not null and p_low < 0 then raise exception 'Enter a reminder amount of 0 or more.'; end if;
  -- current_date is UTC: one day of slack either way for the user's own today.
  if p_today is null or p_today > current_date + 1 or p_today < current_date - 1 then
    raise exception 'A count is for today.';
  end if;
  select cash_from, currency into v_from, v_currency from public.user_settings where user_id = v_user for update;
  if not found then raise exception 'Settings not found'; end if;
  if v_from is null and coalesce(p_gap, 0) <> 0 then raise exception 'Start tracking your cash first.'; end if;

  if p_gap < 0 then
    if p_category is null or not exists (select 1 from public.categories where id = p_category and user_id = v_user) then
      raise exception 'Pick where the cash went.';
    end if;
    insert into public.transactions (user_id, type, amount, date, note, category_id, payment_method)
    values (v_user, 'expense', -p_gap, p_today, 'Unrecorded cash spending', p_category, 'cash')
    returning id into v_id;
  elsif p_gap > 0 then
    insert into public.transactions (user_id, type, amount, date, note)
    values (v_user, 'cash_correction', p_gap, p_today, 'Cash correction')
    returning id into v_id;
  end if;

  -- Keep reconciliation expenses as ledger movements after the count baseline.
  select coalesce(array_agg(id) filter (where not shortfall), '{}'),
         coalesce(sum(amount) filter (where shortfall), 0)
    into v_seen, v_shortfalls
    from (
      select t.id, t.amount,
             t.id is not distinct from (case when p_gap < 0 then v_id end)
             or (t.source in ('cash_count', 'cash_count_expense') and t.type = 'expense'
                 and t.payment_method is not distinct from 'cash' and t.paid_by is null
                 and t.base_currency = v_currency) as shortfall
        from public.transactions t
       where t.user_id = v_user and t.date <= p_today
         and (t.date = p_today or t.source = 'cash_count_expense')
    ) entries;

  update public.user_settings
     set cash_amount = p_amount + v_shortfalls,
         cash_as_of = p_today, cash_from = coalesce(cash_from, p_today),
         cash_seen = v_seen,
         cash_low = coalesce(p_low, cash_low), updated_at = now()
   where user_id = v_user;
  return v_id;
end;
$$;
