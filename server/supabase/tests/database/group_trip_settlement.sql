begin;
select plan(20);

insert into auth.users (id, aud, role, email) values
  ('bd100000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'group-owner@example.com'),
  ('bd100000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'group-outsider@example.com');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'bd100000-0000-0000-0000-000000000001', true);
update user_settings set timezone = 'UTC' where user_id = auth.uid();

select set_config('test.group_trip', save_group_trip(jsonb_build_object(
  'name', 'Group trip', 'start_date', current_date, 'end_date', current_date,
  'pre_from', current_date - 7, 'fund', 'safe', 'trip_limit', 500000,
  'people', jsonb_build_array('Asha', 'Rohan')
))::text, true);
select set_config('test.group_asha', (select key from jsonb_each_text(
  read_trip_group(current_setting('test.group_trip')::uuid)->'members') where value = 'Asha'), true);
select set_config('test.group_rohan', (select key from jsonb_each_text(
  read_trip_group(current_setting('test.group_trip')::uuid)->'members') where value = 'Rohan'), true);
select ok(current_setting('test.group_asha') <> current_setting('test.group_rohan'), 'the trip assigns stable member identifiers');

select lives_ok($sql$ select write_trip_group(current_setting('test.group_trip')::uuid,
  'bd100000-0000-0000-0000-000000000011', 1, 'expense',
  jsonb_build_object('from_member', 'you', 'amount', 50000, 'date', current_date, 'note', 'Taxi', 'payment_method', 'upi',
    'shares', jsonb_build_object(current_setting('test.group_asha'), 50000))) $sql$, 'owner-paid bill saves');
select lives_ok($sql$ select write_trip_group(current_setting('test.group_trip')::uuid,
  'bd100000-0000-0000-0000-000000000012', 2, 'expense',
  jsonb_build_object('from_member', current_setting('test.group_rohan'), 'amount', 50000, 'date', current_date,
    'note', 'Ferry', 'shares', '{"you":50000}'::jsonb)) $sql$, 'bill covered by a friend saves');
select is((select shares->>'Asha' from transactions where group_entry_id = 'bd100000-0000-0000-0000-000000000011'),
  '50000', 'owner cash outflow and share are distinguishable');
select is((select my_share from transactions where group_entry_id = 'bd100000-0000-0000-0000-000000000012'),
  50000::bigint, 'friend payment projects only the owner share into spending');

select set_config('test.group_payment', jsonb_build_object('from_member', current_setting('test.group_asha'),
  'to_member', current_setting('test.group_rohan'), 'amount', 32500, 'date', current_date, 'payment_method', 'upi')::text, true);
select throws_ok($sql$ select write_trip_group(current_setting('test.group_trip')::uuid,
  'bd100000-0000-0000-0000-000000000013', 2, 'payment', current_setting('test.group_payment')::jsonb) $sql$,
  'P0001', 'Trip balances changed. Review them and try again.', 'stale concurrent writes are refused');
select throws_ok($sql$ select write_trip_group(current_setting('test.group_trip')::uuid,
  'bd100000-0000-0000-0000-000000000013', 3, 'payment',
  jsonb_set(current_setting('test.group_payment')::jsonb, '{amount}', '50001')) $sql$,
  'P0001', 'Payment exceeds the outstanding balance', 'overpayment is refused');
select lives_ok($sql$ select write_trip_group(current_setting('test.group_trip')::uuid,
  'bd100000-0000-0000-0000-000000000013', 3, 'payment', current_setting('test.group_payment')::jsonb) $sql$,
  'a partial third-party payment is recorded');
select lives_ok($sql$ select write_trip_group(current_setting('test.group_trip')::uuid,
  'bd100000-0000-0000-0000-000000000013', 3, 'payment', current_setting('test.group_payment')::jsonb) $sql$,
  'a retry of the same payment ID succeeds idempotently');
select is((select count(*) from transactions where group_entry_id is not null), 2::bigint,
  'the payment between friends has no personal Ledger projection');
select is((select count(*) from trip_group_entries where kind = 'payment'), 1::bigint,
  'failed writes and retry leave one payment');
select throws_ok($sql$ update transactions set amount = 1 where group_entry_id = 'bd100000-0000-0000-0000-000000000011' $sql$,
  'P0001', 'Manage this entry in Trips', 'the Ledger projection cannot diverge from the group entry');
select lives_ok($sql$ select write_trip_group(current_setting('test.group_trip')::uuid,
  'bd100000-0000-0000-0000-000000000013', 4, 'remove', '{}') $sql$,
  'recorded third-party payments can be undone');

insert into transactions (id, user_id, type, amount, date, note, payment_method)
values ('bd100000-0000-0000-0000-000000000014', auth.uid(), 'expense', 20000, current_date, 'Booking', 'upi');
select lives_ok($sql$ select write_trip_group(current_setting('test.group_trip')::uuid,
  'bd100000-0000-0000-0000-000000000015', 5, 'expense',
  jsonb_build_object('from_member', 'you', 'amount', 20000, 'date', current_date, 'note', 'Booking',
    'booking_id', 'bd100000-0000-0000-0000-000000000014', 'payment_method', 'upi',
    'shares', jsonb_build_object(current_setting('test.group_asha'), 20000))) $sql$,
  'a personal booking can be linked and split');
select is((select group_entry_id from transactions where id = 'bd100000-0000-0000-0000-000000000014'),
  'bd100000-0000-0000-0000-000000000015'::uuid, 'linking preserves the Ledger ID');
select lives_ok($sql$ select write_trip_group(current_setting('test.group_trip')::uuid,
  'bd100000-0000-0000-0000-000000000016', 6, 'payment',
  jsonb_build_object('from_member', current_setting('test.group_asha'), 'to_member', 'you',
    'amount', 20000, 'date', current_date, 'payment_method', 'upi')) $sql$,
  'the owner can receive a group payment');
select is((select type from transactions where group_entry_id = 'bd100000-0000-0000-0000-000000000016'),
  'repayment', 'actual money received is projected into the Ledger');
select lives_ok($sql$ select write_trip_group(current_setting('test.group_trip')::uuid,
  'bd100000-0000-0000-0000-000000000015', 7, 'remove', '{}') $sql$,
  'unlinking a booking keeps the original personal expense');
select ok((select trip_id is null and shares is null and amount = 20000
  from transactions where id = 'bd100000-0000-0000-0000-000000000014'), 'the original booking values are restored');

select set_config('request.jwt.claim.sub', 'bd100000-0000-0000-0000-000000000002', true);
select ok(read_trip_group(current_setting('test.group_trip')::uuid) is null
  and not exists (select 1 from trip_group_entries), 'another account cannot read the private group');
select * from finish();
rollback;
