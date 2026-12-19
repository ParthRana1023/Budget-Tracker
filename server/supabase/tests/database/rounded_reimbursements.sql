begin;
select plan(6);

insert into auth.users (id, aud, role, email)
values ('f4f4f4f4-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'rounded-reimbursement@example.com');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'f4f4f4f4-0000-0000-0000-000000000001', true);

insert into transactions (id, user_id, type, amount, date, shares)
values ('f4f4f4f4-0000-0000-0000-000000000002', auth.uid(), 'expense', 20040, current_date, '{"Riya":10020}');

select set_config('test.rounded_rows', jsonb_build_array(jsonb_build_object(
  'type', 'repayment', 'amount', 10000, 'date', current_date, 'payee', 'Riya', 'payment_method', 'cash',
  'repays', 'f4f4f4f4-0000-0000-0000-000000000002', 'pay_group', 'f4f4f4f4-0000-0000-0000-000000000003'))::text, true);
select set_config('test.rounded_shares', (select jsonb_build_array(jsonb_build_object(
  'id', id, 'expected_updated_at', updated_at, 'shares', '{"Riya":10000}'::jsonb))::text
  from transactions where id = 'f4f4f4f4-0000-0000-0000-000000000002'), true);

select throws_ok($sql$ select public.save_rounded_reimbursement(current_setting('test.rounded_rows')::jsonb,
  '[{"id":"f4f4f4f4-0000-0000-0000-000000000002","expected_updated_at":"2000-01-01T00:00:00Z","shares":{"Riya":10000}}]') $sql$,
  'P0001', 'An expense has changed. Refresh and try again.', 'a stale expense version rejects the save');
select throws_ok($sql$ select public.save_rounded_reimbursement(current_setting('test.rounded_rows')::jsonb,
  jsonb_set(current_setting('test.rounded_shares')::jsonb, '{0,shares,Riya}', '99999')) $sql$,
  'P0001', 'The shares add up to more than the amount', 'a failing share change rejects the payment too');
select is((select count(*) from transactions where type = 'repayment'), 0::bigint, 'the failed payment rolled back');

select set_config('test.rounded_undo', public.save_rounded_reimbursement(
  current_setting('test.rounded_rows')::jsonb, current_setting('test.rounded_shares')::jsonb)::text, true);
select is((select amount from transactions where type = 'repayment'), 10000::bigint, 'only the actual cash was recorded');
select is((select shares->>'Riya' from transactions where type = 'expense'), '10000', 'the share was rounded down');

select public.save_rounded_reimbursement('[]', current_setting('test.rounded_undo')::jsonb->'old',
  array(select value::uuid from jsonb_array_elements_text(current_setting('test.rounded_undo')::jsonb->'ids')));
select ok(not exists (select 1 from transactions where type = 'repayment') and
  (select shares->>'Riya' = '10020' from transactions where type = 'expense'), 'Undo restores the share and removes the payment');

select * from finish();
rollback;
