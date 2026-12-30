begin;
select plan(12);

insert into auth.users (id, aud, role, email) values
  ('be200000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'bank-trip-owner@example.com'),
  ('be200000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'bank-trip-outsider@example.com');
insert into bank_drafts (id, user_id, kind, amount, currency, payee, upi_ref, sms_date, dedupe_key)
values ('be200000-0000-0000-0000-000000000003', 'be200000-0000-0000-0000-000000000001',
  'credit', 60000, 'INR', 'Asha Singh', '123456789123', current_date, 'upi:123456789123');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'be200000-0000-0000-0000-000000000001', true);
update user_settings set timezone = 'UTC' where user_id = auth.uid();
select set_config('test.bank_group', save_group_trip(jsonb_build_object(
  'name', 'Bank credit trip', 'start_date', current_date, 'end_date', current_date,
  'pre_from', current_date - 5, 'fund', 'safe', 'trip_limit', 500000, 'people', jsonb_build_array('Asha')
))::text, true);
select set_config('test.bank_member', (select key from jsonb_each_text(
  read_trip_group(current_setting('test.bank_group')::uuid)->'members') where value = 'Asha'), true);
select write_trip_group(current_setting('test.bank_group')::uuid, 'be200000-0000-0000-0000-000000000004',
  1, 'expense', jsonb_build_object('from_member', 'you', 'amount', 50000, 'date', current_date,
    'note', 'Taxi', 'payment_method', 'upi', 'shares', jsonb_build_object(current_setting('test.bank_member'), 50000)));

select is((select outstanding from bank_group_reimbursement_options(current_date)), 50000::bigint,
  'the bank credit review offers the participant and the amount owed');
select throws_ok($sql$ select confirm_bank_group_credit('be200000-0000-0000-0000-000000000003',
  current_setting('test.bank_group')::uuid, 1, current_setting('test.bank_member'), current_date, null, null, null) $sql$,
  'P0001', 'Trip balances changed. Review them and try again.', 'stale selection is rejected');
select is((select status from bank_drafts where id = 'be200000-0000-0000-0000-000000000003'),
  'new', 'a failed confirmation leaves the message available');
select set_config('test.bank_group_tx', confirm_bank_group_credit('be200000-0000-0000-0000-000000000003',
  current_setting('test.bank_group')::uuid, 2, current_setting('test.bank_member'), current_date, null, null, 'Taxi repayment')::text, true);
select ok((select type = 'repayment' and source = 'sms' and amount = 60000 and payee = 'Asha' and via = 'Asha Singh'
  and sms_credit_key = 'upi:123456789123' from transactions where id = current_setting('test.bank_group_tx')::uuid),
  'the entire bank credit is a reimbursement under the trip member');
select is((select details->>'refund_due' from trip_group_entries where ledger_id = current_setting('test.bank_group_tx')::uuid),
  '10000', 'the bank overpayment creates a refund owed');
select is((select status from bank_drafts where id = 'be200000-0000-0000-0000-000000000003'),
  'logged', 'the draft and the reimbursement are linked');
select is(confirm_bank_group_credit('be200000-0000-0000-0000-000000000003', current_setting('test.bank_group')::uuid,
  2, current_setting('test.bank_member'), current_date, null, null, null),
  current_setting('test.bank_group_tx')::uuid, 'retry returns the original transaction');
select is((select count(*) from transactions where sms_credit_key = 'upi:123456789123'), 1::bigint,
  'retry does not duplicate the credit');

select set_config('request.jwt.claim.sub', 'be200000-0000-0000-0000-000000000002', true);
select is((select count(*) from bank_group_reimbursement_options(current_date)), 0::bigint,
  'another user cannot see the trip balance');
select set_config('request.jwt.claim.sub', 'be200000-0000-0000-0000-000000000001', true);
select lives_ok($sql$ select undo_bank_group_credit('be200000-0000-0000-0000-000000000003',
  current_setting('test.bank_group_tx')::uuid) $sql$, 'bank review can undo the group reimbursement');
select ok((select status = 'new' and transaction_id is null from bank_drafts
  where id = 'be200000-0000-0000-0000-000000000003'), 'Undo restores the bank message');
select is((select outstanding from bank_group_reimbursement_options(current_date)), 50000::bigint,
  'Undo restores the trip balance');

select * from finish();
rollback;
