begin;
select plan(9);

insert into auth.users (id, aud, role, email)
values ('be400000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'link-trip-ledger@example.com');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'be400000-0000-0000-0000-000000000001', true);
insert into categories (id, user_id, name, type, monthly_limit) values
  ('be400000-0000-0000-0000-000000000002', auth.uid(), 'Receipt groceries', 'flexible', 0),
  ('be400000-0000-0000-0000-000000000003', auth.uid(), 'Receipt supplies', 'flexible', 0),
  ('be400000-0000-0000-0000-000000000004', auth.uid(), 'Trip meals', 'flexible', 0);

insert into transactions (id, user_id, type, amount, date, category_id, split, note, payment_method)
values ('be400000-0000-0000-0000-000000000005', auth.uid(), 'expense', 50000, current_date,
  'be400000-0000-0000-0000-000000000002',
  '[{"category_id":"be400000-0000-0000-0000-000000000002","amount":38000},{"category_id":"be400000-0000-0000-0000-000000000003","amount":12000}]',
  'Receipt for trip', 'upi');
select set_config('test.categorize_group', save_group_trip(jsonb_build_object(
  'name', 'Categorize receipt', 'start_date', current_date, 'end_date', current_date,
  'pre_from', current_date - 5, 'fund', 'safe', 'trip_limit', 500000
))::text, true);
select set_config('test.categorize_payload', jsonb_build_object(
  'booking_id', 'be400000-0000-0000-0000-000000000005', 'from_member', 'you', 'amount', 50000,
  'date', current_date, 'note', 'Receipt for trip', 'category_id', 'be400000-0000-0000-0000-000000000004',
  'shares', '{"you":50000}'::jsonb
)::text, true);

select lives_ok($sql$ select write_trip_group(current_setting('test.categorize_group')::uuid,
  'be400000-0000-0000-0000-000000000006', 1, 'expense', current_setting('test.categorize_payload')::jsonb)
  $sql$, 'a split Ledger receipt can be linked in full under a different trip category');
select ok((select amount = 50000 and split is null and category_id = 'be400000-0000-0000-0000-000000000004'
  and trip_id = current_setting('test.categorize_group')::uuid from transactions
  where id = 'be400000-0000-0000-0000-000000000005'), 'the original Ledger entry takes the chosen trip category');
select lives_ok($sql$ select write_trip_group(current_setting('test.categorize_group')::uuid,
  'be400000-0000-0000-0000-000000000006', 2, 'remove', '{}') $sql$, 'the whole receipt can return to everyday spending');
select ok((select amount = 50000 and jsonb_array_length(split) = 2 and trip_id is null
  and category_id = 'be400000-0000-0000-0000-000000000002' from transactions
  where id = 'be400000-0000-0000-0000-000000000005'), 'unlinking restores both original categories');

select set_config('test.categorize_legacy', save_trip(null, jsonb_build_object(
  'name', 'Earlier trip', 'start_date', current_date - 1, 'end_date', current_date - 1,
  'pre_from', current_date - 5, 'fund', 'safe', 'trip_limit', 500000
))::text, true);
insert into transactions (id, user_id, type, amount, date, category_id, note, payment_method)
values
  ('be400000-0000-0000-0000-000000000007', auth.uid(), 'expense', 50000, current_date - 1,
    'be400000-0000-0000-0000-000000000002', 'Earlier mixed receipt', 'upi'),
  ('be400000-0000-0000-0000-000000000009', auth.uid(), 'expense', 9000, current_date - 1,
    'be400000-0000-0000-0000-000000000002', 'Earlier whole receipt', 'upi');
select lives_ok($sql$ select split_group_trip_booking(current_setting('test.categorize_legacy')::uuid,
  'be400000-0000-0000-0000-000000000008', 0, 'be400000-0000-0000-0000-000000000007',
  (select updated_at from transactions where id = 'be400000-0000-0000-0000-000000000007'), 12000, null,
  jsonb_build_object('category_id', 'be400000-0000-0000-0000-000000000004',
    'date', current_date - 1, 'from_member', 'you', 'note', 'Earlier mixed receipt')) $sql$, 'an older trip can link part of a receipt');
select ok((select amount = 38000 and trip_id is null from transactions
  where id = 'be400000-0000-0000-0000-000000000007'), 'the everyday amount remains outside the older trip');
select ok((select amount = 12000 and trip_id = current_setting('test.categorize_legacy')::uuid
  and category_id = 'be400000-0000-0000-0000-000000000004' from transactions
  where id = 'be400000-0000-0000-0000-000000000008'), 'the older trip receives the selected amount and category');
select lives_ok($sql$ select link_legacy_trip_booking(current_setting('test.categorize_legacy')::uuid,
  'be400000-0000-0000-0000-000000000009', 'be400000-0000-0000-0000-000000000004',
  (select updated_at from transactions where id = 'be400000-0000-0000-0000-000000000009')) $sql$,
  'an older trip can also link a whole expense');
select ok((select amount = 9000 and trip_id = current_setting('test.categorize_legacy')::uuid
  and category_id = 'be400000-0000-0000-0000-000000000004' from transactions
  where id = 'be400000-0000-0000-0000-000000000009'), 'the original amount remains on the same linked Ledger entry');

select * from finish();
rollback;
