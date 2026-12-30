begin;
select plan(9);

insert into auth.users (id, aud, role, email)
values ('be500000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'link-own-share@example.com');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'be500000-0000-0000-0000-000000000001', true);
insert into categories (id, user_id, name, type, monthly_limit)
values ('be500000-0000-0000-0000-000000000002', auth.uid(), 'Trip snacks', 'flexible', 0);
insert into transactions (id, user_id, type, amount, date, category_id, note, payment_method, shares)
values ('be500000-0000-0000-0000-000000000003', auth.uid(), 'expense', 50000, current_date,
  'be500000-0000-0000-0000-000000000002', 'Shared receipt', 'upi', '{"Asha":30000,"Rohan":8000}');
insert into transactions (user_id, type, amount, date, payee, payment_method, repays)
values (auth.uid(), 'repayment', 10000, current_date, 'Asha', 'upi', 'be500000-0000-0000-0000-000000000003');

select set_config('test.own_share_trip', save_group_trip(jsonb_build_object(
  'name', 'Personal share trip', 'start_date', current_date, 'end_date', current_date,
  'pre_from', current_date - 5, 'fund', 'safe', 'trip_limit', 500000, 'people', '["Asha"]'::jsonb
))::text, true);
select set_config('test.own_share_payload', jsonb_build_object(
  'category_id', 'be500000-0000-0000-0000-000000000002', 'date', current_date, 'from_member', 'you',
  'note', 'Shared receipt', 'amount', 12000, 'shares', '{"you":12000}'::jsonb
)::text, true);

select throws_ok($sql$ select split_group_trip_booking(current_setting('test.own_share_trip')::uuid,
  'be500000-0000-0000-0000-000000000004', 1, 'be500000-0000-0000-0000-000000000003',
  (select updated_at from transactions where id = 'be500000-0000-0000-0000-000000000003'),
  12001, null, current_setting('test.own_share_payload')::jsonb) $sql$,
  'P0001', 'The trip amount cannot exceed your share of the purchase', 'trying to move someone else’s share is refused');
select is((select amount from transactions where id = 'be500000-0000-0000-0000-000000000003'), 50000::bigint,
  'the rejected write leaves the original charge intact');
select throws_ok($sql$ select split_group_trip_booking(current_setting('test.own_share_trip')::uuid,
  'be500000-0000-0000-0000-000000000004', 1, 'be500000-0000-0000-0000-000000000003',
  (select updated_at from transactions where id = 'be500000-0000-0000-0000-000000000003'),
  12000, null, current_setting('test.own_share_payload')::jsonb || '{"shares":{"you":1}}') $sql$,
  'P0001', 'Link your share without moving the other participants', 'a linked personal portion cannot create new group shares');
select lives_ok($sql$ select split_group_trip_booking(current_setting('test.own_share_trip')::uuid,
  'be500000-0000-0000-0000-000000000004', 1, 'be500000-0000-0000-0000-000000000003',
  (select updated_at from transactions where id = 'be500000-0000-0000-0000-000000000003'),
  12000, null, current_setting('test.own_share_payload')::jsonb) $sql$, 'the full personal share can be linked');
select ok((select amount = 38000 and trip_id is null and shares = '{"Asha":30000,"Rohan":8000}'
  from transactions where id = 'be500000-0000-0000-0000-000000000003'), 'other shares stay on the original ordinary transaction');
select ok((select amount = 12000 and trip_id = current_setting('test.own_share_trip')::uuid and shares is null
  from transactions where group_entry_id = 'be500000-0000-0000-0000-000000000004'), 'the Ledger trip entry contains only the personal amount');
select is((select sum(amount) from transactions where type = 'repayment' and repays = 'be500000-0000-0000-0000-000000000003'),
  10000::numeric, 'previous repayment stays linked to the original expense');
select is((select sum(amount) from transactions where type = 'expense'), 50000::numeric, 'cash or card charges still sum to the original purchase');
select ok((select shares = '{"you":12000}' and amount = 12000 from trip_group_entries
  where id = 'be500000-0000-0000-0000-000000000004'), 'the trip does not gain a reimbursement balance for other people');

select * from finish();
rollback;
