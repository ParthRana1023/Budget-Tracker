-- Store the wallet balance before booking the shortfall. The expense then changes
-- cash through the ledger, including when it is deleted or restored by Undo.

-- Move the most recent shortfall on each last count out of its existing snapshot.
-- Cash stays at the counted amount while the expense exists.
with latest_shortfall as (
  select distinct on (s.user_id) s.user_id, t.id, t.amount, t.base_currency
    from public.user_settings s
    join public.transactions t on t.user_id = s.user_id and t.date = s.cash_as_of
   where t.type = 'expense' and t.payment_method = 'cash' and t.trip_id is null
     and t.note = 'Unrecorded cash spending' and t.source = 'manual'
   order by s.user_id, t.created_at desc, t.id desc
)
update public.user_settings s
   set cash_amount = s.cash_amount + t.amount,
       cash_seen = array_remove(s.cash_seen, t.id)
  from latest_shortfall t
 where s.user_id = t.user_id and t.id = any(s.cash_seen) and t.base_currency = s.currency;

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
  v_id uuid;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter how much cash you have.'; end if;
  if p_low is not null and p_low < 0 then raise exception 'Enter a reminder amount of 0 or more.'; end if;
  -- current_date is UTC: one day of slack either way for the user's own today.
  if p_today is null or p_today > current_date + 1 or p_today < current_date - 1 then
    raise exception 'A count is for today.';
  end if;
  select cash_from into v_from from public.user_settings where user_id = v_user for update;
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

  update public.user_settings
     set cash_amount = case when p_gap < 0 then p_amount - p_gap else p_amount end,
         cash_as_of = p_today, cash_from = coalesce(cash_from, p_today),
         cash_seen = coalesce((
           select array_agg(id) from public.transactions
            where user_id = v_user and date = p_today
              and id is distinct from (case when p_gap < 0 then v_id end)
         ), '{}'),
         cash_low = coalesce(p_low, cash_low), updated_at = now()
   where user_id = v_user;
  return v_id;
end;
$$;
