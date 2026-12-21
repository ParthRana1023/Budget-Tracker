begin;
select plan(9);

insert into auth.users (id, email) values ('bba10000-0000-0000-0000-000000000001', 'bank-credit@example.test');
insert into public.user_settings (user_id) values ('bba10000-0000-0000-0000-000000000001') on conflict do nothing;
insert into public.transactions (id, user_id, type, amount, date, shares, payment_method)
values ('bba10000-0000-0000-0000-000000000002', 'bba10000-0000-0000-0000-000000000001', 'expense', 10000,
  current_date, '{"Ravi": 5000}', 'upi');
insert into public.bank_drafts (id, user_id, kind, amount, currency, sms_date, dedupe_key, raw)
values ('bba10000-0000-0000-0000-000000000003', 'bba10000-0000-0000-0000-000000000001', 'credit', 3000,
  'INR', current_date, 'credit-test', 'Rs 30 received from Ravi');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'bba10000-0000-0000-0000-000000000001', true);
select throws_ok($$select public.confirm_bank_credit('bba10000-0000-0000-0000-000000000003', jsonb_build_object(
  'amount', 6000, 'date', current_date, 'repays', 'bba10000-0000-0000-0000-000000000002', 'person', 'Ravi'))$$,
  'P0001', 'The reimbursement exceeds the remaining share', 'Rejects a payment beyond the selected share');
select is((select status from public.bank_drafts where dedupe_key = 'credit-test'), 'new', 'A rejected review leaves the draft open');
select lives_ok($$select public.confirm_bank_credit('bba10000-0000-0000-0000-000000000003', jsonb_build_object(
  'amount', 3000, 'date', current_date, 'repays', 'bba10000-0000-0000-0000-000000000002', 'person', 'Ravi'))$$,
  'A valid review logs a linked repayment');
select results_eq($$select type, amount, payee, note from public.transactions where sms_credit_key = 'credit-test'$$,
  $$values ('repayment'::text, 3000::bigint, 'Ravi'::text, null::text)$$, 'The repayment has a payee and no generated note');
select is(public.confirm_bank_credit('bba10000-0000-0000-0000-000000000003', '{}'::jsonb),
  (select id from public.transactions where sms_credit_key = 'credit-test'), 'Retry returns the already saved transaction');
select ok((select status = 'logged' and raw is null from public.bank_drafts where dedupe_key = 'credit-test'),
  'The logged draft no longer holds the raw message');
select lives_ok($$select public.undo_bank_credit('bba10000-0000-0000-0000-000000000003',
  (select id from public.transactions where sms_credit_key = 'credit-test'))$$, 'Undo succeeds');
select is((select status from public.bank_drafts where dedupe_key = 'credit-test'), 'new', 'Undo reopens the draft');
select is((select count(*) from public.transactions where sms_credit_key = 'credit-test'), 0::bigint, 'Undo removes the repayment');

select * from finish();
rollback;
