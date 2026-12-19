begin;
select plan(5);

insert into auth.users (id, aud, role, email)
values ('f5f5f5f5-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'balance-replacement@example.com');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'f5f5f5f5-0000-0000-0000-000000000001', true);

insert into transactions (id, user_id, type, amount, date, payee, payment_method)
values ('f5f5f5f5-0000-0000-0000-000000000002', auth.uid(), 'repayment', 170300, current_date, 'Riya', 'upi'),
       ('f5f5f5f5-0000-0000-0000-000000000003', auth.uid(), 'settlement', 50000, current_date, 'Riya', 'cash');
select public.count_cash(100000, null, current_date);
select public.set_balance(4600552, current_date);
select public.set_bank_figure(4770852, current_date);

select is((select bank_check_payments->0->>'id' from user_settings where user_id = auth.uid()),
  'f5f5f5f5-0000-0000-0000-000000000002', 'the bank check captures the bank payment');
select is((select jsonb_array_length(bank_check_payments) from user_settings where user_id = auth.uid()),
  1, 'the bank check excludes the tracked cash payment');
select is((select cash_check_payments->0->>'id' from user_settings where user_id = auth.uid()),
  'f5f5f5f5-0000-0000-0000-000000000003', 'the cash count captures the cash payment');

delete from transactions where id = 'f5f5f5f5-0000-0000-0000-000000000002';
select is((select bank_check_payments->0->>'amount' from user_settings where user_id = auth.uid()),
  '170300', 'deleting a payment leaves the check snapshot intact');

insert into investments (user_id, kind, name, amount, start_date)
values (auth.uid(), 'stock', 'Balance check investment', 25000, current_date - 1);
update investments set closed_on = current_date, closed_amount = amount where name = 'Balance check investment';
update investments set updated_at = now() + interval '1 hour' where name = 'Balance check investment';
select ok((select closed_logged_at is not null and updated_at > closed_logged_at
  from investments where name = 'Balance check investment'), 'a later edit does not replace the investment close timestamp');

select * from finish();
rollback;
