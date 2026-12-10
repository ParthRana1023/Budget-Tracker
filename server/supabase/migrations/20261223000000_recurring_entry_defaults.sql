-- v8 fix: 20261222000000_people_v8 rebuilt default_payment_method from the 20261124000000
-- version, which dropped what later versions added: a posted recurring entry taking the item's
-- card (20261127000000_card_tracker) and its original amount and rate (20261125000000_multicurrency).
-- This is the card_tracker version again, plus v8's rule: an expense someone else paid gets no
-- method or card (it didn't come out of your money). Re-runnable.

create or replace function public.default_payment_method()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  item record;
begin
  if new.external_id ~ '^recurring:[0-9a-f-]{36}:' then
    select r.payment_method, r.card_id, r.amount, r.original_amount, r.original_currency, r.fx_rate, r.fx_date into item
      from recurring_items r
     where r.id = split_part(new.external_id, ':', 2)::uuid and r.user_id = new.user_id;
    if found then
      if new.paid_by is null then
        if new.payment_method is null then new.payment_method := item.payment_method; end if;
        if new.card_id is null and new.payment_method is not distinct from item.payment_method then
          new.card_id := item.card_id;
        end if;
      end if;
      if new.original_currency is null and item.original_currency is not null and new.amount = item.amount then
        new.original_amount := item.original_amount;
        new.original_currency := item.original_currency;
        new.fx_rate := item.fx_rate;
        new.fx_date := item.fx_date;
      end if;
    end if;
  end if;
  return new;
end;
$$;
