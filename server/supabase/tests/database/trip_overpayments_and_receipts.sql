begin;
select plan(13);

insert into auth.users (id, aud, role, email)
values ('be100000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'trip-receipts@example.com');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'be100000-0000-0000-0000-000000000001', true);
update user_settings set timezone = 'UTC' where user_id = auth.uid();

insert into categories (id, user_id, name, type, monthly_limit) values
  ('be100000-0000-0000-0000-000000000002', auth.uid(), 'Everyday groceries', 'flexible', 0),
  ('be100000-0000-0000-0000-000000000003', auth.uid(), 'Trip snacks', 'flexible', 0);
insert into transactions (id, user_id, type, amount, date, category_id, note, payment_method)
values ('be100000-0000-0000-0000-000000000004', auth.uid(), 'expense', 100000, current_date,
  'be100000-0000-0000-0000-000000000002', 'Groceries and snacks', 'upi');
select set_config('test.receipt_trip', save_group_trip(jsonb_build_object(
  'name', 'Trip receipt', 'start_date', current_date, 'end_date', current_date,
  'pre_from', current_date - 7, 'fund', 'safe', 'trip_limit', 500000,
  'people', jsonb_build_array('Asha')
))::text, true);
select set_config('test.receipt_asha', (select key from jsonb_each_text(
  read_trip_group(current_setting('test.receipt_trip')::uuid)->'members') where value = 'Asha'), true);

select lives_ok($sql$ select split_group_trip_booking(current_setting('test.receipt_trip')::uuid,
  'be100000-0000-0000-0000-000000000005', 1, 'be100000-0000-0000-0000-000000000004',
  (select updated_at from transactions where id = 'be100000-0000-0000-0000-000000000004'),
  50000, null, jsonb_build_object('from_member', 'you', 'amount', 50000, 'date', current_date,
    'note', 'Snacks', 'category_id', 'be100000-0000-0000-0000-000000000003',
    'shares', jsonb_build_object('you', 20000, current_setting('test.receipt_asha'), 30000))) $sql$,
  'splitting an everyday receipt creates a trip portion atomically');
select ok((select amount = 50000 and trip_id is null and category_id = 'be100000-0000-0000-0000-000000000002'
  from transactions where id = 'be100000-0000-0000-0000-000000000004'), 'original Ledger row keeps the everyday portion');
select ok((select amount = 50000 and trip_id is not null and payment_method = 'upi'
  from transactions where group_entry_id = 'be100000-0000-0000-0000-000000000005'), 'trip portion keeps the payment method');
select is((select sum(amount) from transactions where type = 'expense'), 100000::numeric,
  'the receipt amount is counted only once');

select lives_ok($sql$ select write_trip_group(current_setting('test.receipt_trip')::uuid,
  'be100000-0000-0000-0000-000000000006', 2, 'payment',
  jsonb_build_object('from_member', current_setting('test.receipt_asha'), 'to_member', 'you',
    'amount', 40000, 'date', current_date, 'payment_method', 'upi')) $sql$, 'owner can receive an overpayment');
select is((select details->>'refund_due' from trip_group_entries where id = 'be100000-0000-0000-0000-000000000006'),
  '10000', 'the difference is recorded as a refund owed');
select is((select amount from transactions where group_entry_id = 'be100000-0000-0000-0000-000000000006'),
  40000::bigint, 'the Ledger records the actual amount received');

select lives_ok($sql$ select write_trip_group(current_setting('test.receipt_trip')::uuid,
  'be100000-0000-0000-0000-000000000007', 3, 'payment',
  jsonb_build_object('from_member', 'you', 'to_member', current_setting('test.receipt_asha'),
    'amount', 4000, 'date', current_date, 'payment_method', 'upi',
    'refund_of', 'be100000-0000-0000-0000-000000000006')) $sql$, 'part of the extra can be refunded');
select ok((select amount = 4000 and type = 'settlement' from transactions
  where group_entry_id = 'be100000-0000-0000-0000-000000000007'), 'the refund is an actual outgoing transfer');
select throws_ok($sql$ select write_trip_group(current_setting('test.receipt_trip')::uuid,
  'be100000-0000-0000-0000-000000000008', 4, 'payment',
  jsonb_build_object('from_member', 'you', 'to_member', current_setting('test.receipt_asha'),
    'amount', 6001, 'date', current_date, 'payment_method', 'upi',
    'refund_of', 'BE100000-0000-0000-0000-000000000006')) $sql$,
  'P0001', 'Refund exceeds the amount still owed', 'refund cannot exceed the remaining extra');
select throws_ok($sql$ select write_trip_group(current_setting('test.receipt_trip')::uuid,
  'be100000-0000-0000-0000-000000000006', 4, 'remove', '{}') $sql$,
  'P0001', 'Undo the refunds before removing this overpayment', 'an overpayment cannot be removed before its refunds');
select lives_ok($sql$ select write_trip_group(current_setting('test.receipt_trip')::uuid,
  'be100000-0000-0000-0000-000000000005', 4, 'remove', '{}') $sql$, 'trip portion can be returned to everyday spending');
select is((select sum(amount) from transactions where type = 'expense' and trip_id is null), 100000::numeric,
  'unlinking preserves the full expense across both regular rows');

select * from finish();
rollback;
