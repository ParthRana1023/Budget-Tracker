-- Run after transactions_default_payment_method so recurring payment defaults take precedence.
-- A bill someone else paid still has no payment method on the user's account.
create or replace function public.fill_expense_payment_method()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if new.type = 'expense' and new.paid_by is null and new.payment_method is null then
    new.payment_method := 'other';
  end if;
  return new;
end;
$$;

drop trigger if exists transactions_fill_expense_payment_method on public.transactions;
create trigger transactions_fill_expense_payment_method
before insert or update of type, payment_method, paid_by on public.transactions
for each row execute function public.fill_expense_payment_method();
