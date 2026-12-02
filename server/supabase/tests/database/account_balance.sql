-- Account balance and Fix old entries (migration 20261206000000_account_balance).
begin;

select plan(17);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('6b6b6b6b-6b6b-6b6b-6b6b-6b6b6b6b6b6b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'account-balance@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);
insert into public.user_settings (user_id) values ('6b6b6b6b-6b6b-6b6b-6b6b-6b6b6b6b6b6b') on conflict (user_id) do nothing;
insert into public.credit_cards (id, user_id, name, statement_day, due_day)
values ('6b6b6b6b-0000-0000-0000-00000000c001', '6b6b6b6b-6b6b-6b6b-6b6b-6b6b6b6b6b6b', 'Test card', 5, 20);
insert into public.transactions (id, user_id, type, amount, date, note, payment_method, card_id)
values ('6b6b6b6b-0000-0000-0000-000000000001', '6b6b6b6b-6b6b-6b6b-6b6b-6b6b6b6b6b6b', 'expense', 50000, current_date, 'Lunch', 'upi', null),
       ('6b6b6b6b-0000-0000-0000-000000000002', '6b6b6b6b-6b6b-6b6b-6b6b-6b6b6b6b6b6b', 'income', 1000000, current_date, 'Pay', null, null),
       ('6b6b6b6b-0000-0000-0000-000000000003', '6b6b6b6b-6b6b-6b6b-6b6b-6b6b6b6b6b6b', 'expense', 30000, current_date, 'On card', 'credit_card',
        '6b6b6b6b-0000-0000-0000-00000000c001'),
       ('6b6b6b6b-0000-0000-0000-000000000004', '6b6b6b6b-6b6b-6b6b-6b6b-6b6b6b6b6b6b', 'savings_transfer', 20000, current_date, 'Saved', null, null);

set local role authenticated;
select set_config('request.jwt.claim.sub', '6b6b6b6b-6b6b-6b6b-6b6b-6b6b6b6b6b6b', true);

-- ================================================================ balance and bank figure
select throws_ok($$select public.set_bank_figure(100, current_date)$$, 'P0001', 'Add your balance first.',
  'a bank figure needs a balance first');
select throws_ok($$select public.set_balance(-1, current_date)$$, 'P0001', 'Enter what’s in your bank, even if it’s 0.',
  'no negative balance');
select throws_ok($$select public.set_balance(100, current_date + 5)$$, 'P0001', 'Pick a day up to today.',
  'no future date');
select lives_ok($$select public.set_balance(500000, current_date - 1)$$, 'Add my balance');
select throws_ok($$select public.set_bank_figure(100, current_date - 3)$$, 'P0001', 'Pick a day on or after your balance date.',
  'the bank figure can''t be older than the balance');
select lives_ok($$select public.set_bank_figure(1400000, current_date)$$, 'Check against my bank');
select results_eq($$select balance_amount, balance_as_of, bank_amount, bank_date from public.user_settings
                     where user_id = '6b6b6b6b-6b6b-6b6b-6b6b-6b6b6b6b6b6b'$$,
  $$values (500000::bigint, current_date - 1, 1400000::bigint, current_date)$$, 'both are stored');
select ok((select bank_checked_at is not null from public.user_settings
            where user_id = '6b6b6b6b-6b6b-6b6b-6b6b-6b6b6b6b6b6b'), 'the check time is stored');

-- ================================================================ fix_entries
select throws_ok($$select public.fix_entries('[]')$$, 'P0001', 'Tick at least one entry to change.', 'nothing ticked');
select throws_ok($$select public.fix_entries('[{"id":"6b6b6b6b-0000-0000-0000-000000000001","amount":0}]')$$, 'P0001',
  'Enter an amount above 0 for each entry.', 'amounts above 0');
select throws_ok($$select public.fix_entries('[{"id":"6b6b6b6b-0000-0000-0000-000000000003","amount":100}]')$$, 'P0001',
  'Only income, expenses not on a card and card bill payments can be fixed here.', 'a card spend can''t be fixed here');
select throws_ok($$select public.fix_entries('[{"id":"6b6b6b6b-0000-0000-0000-000000000004","amount":100}]')$$, 'P0001',
  'Only income, expenses not on a card and card bill payments can be fixed here.', 'nor a savings transfer');

select lives_ok($$select set_config('test.undo', public.fix_entries(
  '[{"id":"6b6b6b6b-0000-0000-0000-000000000001","amount":60000},{"id":"6b6b6b6b-0000-0000-0000-000000000002","amount":990000}]')::text, true)$$,
  'two entries fixed in one call');
select results_eq($$select amount from public.transactions where user_id = '6b6b6b6b-6b6b-6b6b-6b6b-6b6b6b6b6b6b'
                     and note in ('Lunch', 'Pay') order by note$$,
  $$values (60000::bigint), (990000::bigint)$$, 'both amounts changed');
select is(jsonb_array_length(current_setting('test.undo')::jsonb), 2, 'the snapshot holds both for Undo');

select lives_ok($$select public.restore_amounts(current_setting('test.undo')::jsonb)$$, 'Undo');
select results_eq($$select amount from public.transactions where user_id = '6b6b6b6b-6b6b-6b6b-6b6b-6b6b6b6b6b6b'
                     and note in ('Lunch', 'Pay') order by note$$,
  $$values (50000::bigint), (1000000::bigint)$$, 'Undo puts the amounts back');

select * from finish();
rollback;
