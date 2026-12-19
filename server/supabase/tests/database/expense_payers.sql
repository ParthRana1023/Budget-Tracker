begin;
select plan(8);

insert into auth.users (id, aud, role, email)
values ('f3f3f3f3-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'expense-payer-test@example.com');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'f3f3f3f3-0000-0000-0000-000000000001', true);
select lives_ok($sql$ select public.save_payer_expense(null, null, jsonb_build_object(
  'amount', 120000, 'date', current_date, 'note', 'Dinner', 'paid_by', 'Riya', 'my_share', 40000,
  'payer_split', '{"mode":"equal","shares":{"Riya":40000,"Arjun":40000}}'::jsonb)) $sql$,
  'a one-off everyday bill can be paid by another person');
select is((select my_share from public.transactions where note = 'Dinner'), 40000::bigint, 'only my share is owed');
select ok((select shares is null and payment_method is null and trip_id is null from public.transactions where note = 'Dinner'),
  'participant details do not create debts to me or move my money');
select throws_ok($sql$ select public.save_payer_expense(null, null, jsonb_build_object(
  'amount', 120000, 'date', current_date, 'note', 'Bad', 'paid_by', 'Riya', 'my_share', 40000,
  'payer_split', '{"mode":"custom","shares":{"Riya":1}}'::jsonb)) $sql$, 'P0001', 'Shares must add up to the bill',
  'invalid allocations are rejected');
insert into public.transactions(user_id, type, amount, date, payee, payment_method)
values (auth.uid(), 'settlement', 20000, current_date, 'Riya', 'upi');
select throws_ok($sql$ select public.save_payer_expense((select id from public.transactions where note = 'Dinner'),
  null, jsonb_build_object('amount', 120000, 'date', current_date, 'note', 'Dinner', 'paid_by', 'Riya', 'my_share', 10000,
  'payer_split', '{"mode":"custom","shares":{"Riya":110000}}'::jsonb)) $sql$, 'P0001',
  'Your share cannot be less than what you have paid back', 'an unlinked payback protects the portion already settled');

select throws_ok($sql$ select public.save_payer_expense(null, null, jsonb_build_object(
  'amount', 40000, 'date', current_date, 'category_id', 'f3f3f3f3-0000-0000-0000-000000000002',
  'paid_by', 'Riya', 'my_share', 40000, 'payer_split', '{"mode":"equal","shares":{}}'::jsonb)) $sql$,
  'P0001', 'Category not found', 'the writer checks category visibility');
select set_config('test.merge_payer_split', public.merge_people('Riya', 'Arjun')::text, true);
select is((select payer_split->'shares' from public.transactions where note = 'Dinner'), '{"Riya":80000}'::jsonb,
  'a People merge also combines someone-else-paid allocations');
select public.undo_merge_people(current_setting('test.merge_payer_split')::jsonb);
select is((select payer_split->'shares' from public.transactions where note = 'Dinner'),
  '{"Riya":40000,"Arjun":40000}'::jsonb, 'undo restores the exact allocations');

select * from finish();
rollback;
