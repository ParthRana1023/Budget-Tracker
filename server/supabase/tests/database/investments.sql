-- Investments, interest and closing (migration 20261208000000_investments).
begin;

select plan(19);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('8d8d8d8d-8d8d-8d8d-8d8d-8d8d8d8d8d8d', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'investments@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);
insert into public.savings_goals (id, user_id, name, target_amount)
values ('8d8d8d8d-0000-0000-0000-00000000a001', '8d8d8d8d-8d8d-8d8d-8d8d-8d8d8d8d8d8d', 'Holiday', 6000000);

set local role authenticated;
select set_config('request.jwt.claim.sub', '8d8d8d8d-8d8d-8d8d-8d8d-8d8d8d8d8d8d', true);

select lives_ok($$insert into public.investments (id, user_id, kind, name, amount, rate, payout, start_date, maturity_date)
  values ('8d8d8d8d-0000-0000-0000-0000000f0001', '8d8d8d8d-8d8d-8d8d-8d8d-8d8d8d8d8d8d', 'fd', 'SBI FD', 20000000, 7.1,
          'quarterly', current_date - 100, current_date + 200)$$, 'an FD is added');
select lives_ok($$insert into public.investments (id, user_id, kind, name, amount, start_date)
  values ('8d8d8d8d-0000-0000-0000-0000000f0002', '8d8d8d8d-8d8d-8d8d-8d8d-8d8d8d8d8d8d', 'sip', 'Flexi cap SIP', 300000, current_date - 40)$$,
  'a SIP is added');
select throws_ok($$insert into public.investments (user_id, kind, name, amount, rate, start_date)
  values ('8d8d8d8d-8d8d-8d8d-8d8d-8d8d8d8d8d8d', 'stock', 'Shares', 100, 5, current_date)$$,
  '23514', null, 'market-linked types have no rate');
select throws_ok($$insert into public.investments (user_id, kind, name, amount, start_date, maturity_date)
  values ('8d8d8d8d-8d8d-8d8d-8d8d-8d8d8d8d8d8d', 'savings', 'Kotak', 100, current_date, current_date + 10)$$,
  '23514', null, 'savings accounts have no maturity');

-- ================================================================ interest
select throws_ok($$select public.record_interest('8d8d8d8d-0000-0000-0000-0000000f0002', 100, current_date, '{"keep":true}')$$,
  'P0001', 'Market-linked investments have no interest to record', 'no interest on a SIP');
select lives_ok($$select public.record_interest('8d8d8d8d-0000-0000-0000-0000000f0001', 5000, current_date - 5, '{"keep":true}')$$,
  'kept in the investment');
select is((select count(*)::int from public.transactions where user_id = '8d8d8d8d-8d8d-8d8d-8d8d-8d8d8d8d8d8d'), 0,
  'kept interest isn''t income');
select throws_ok($$select public.record_interest('8d8d8d8d-0000-0000-0000-0000000f0001', 1000, current_date,
  '{"spend":500,"savings":100}')$$, 'P0001', 'The parts must add up to the amount', 'the parts must add up');
select lives_ok($$select set_config('test.int', public.record_interest('8d8d8d8d-0000-0000-0000-0000000f0001', 1000, current_date,
  '{"spend":600,"savings":300,"goals":[{"goal_id":"8d8d8d8d-0000-0000-0000-00000000a001","amount":100}]}')::text, true)$$,
  'paid out, split three ways');
select results_eq($$select type, amount, source from public.transactions
                     where external_id = 'interest:' || current_setting('test.int') order by type, amount$$,
  $$values ('income'::text, 1000::bigint, 'interest'::text), ('savings_transfer', 100, 'interest'), ('savings_transfer', 300, 'interest')$$,
  'income, then the parts moved to savings and the goal');
select is((select sum(amount) from public.goal_contributions where goal_id = '8d8d8d8d-0000-0000-0000-00000000a001'), 100::numeric,
  'the goal got its part');
select lives_ok($$select public.undo_interest(current_setting('test.int')::uuid)$$, 'Undo');
select is((select count(*)::int from public.transactions where user_id = '8d8d8d8d-8d8d-8d8d-8d8d-8d8d8d8d8d8d'), 0,
  'every entry is gone');

-- ================================================================ closing
select lives_ok($$select public.close_investment('8d8d8d8d-0000-0000-0000-0000000f0001', current_date, 20100000, 100000,
  '{"spend":100000}')$$, 'closed with a gain');
select results_eq($$select closed_amount, closed_gain, (select count(*)::int from public.transactions t
                       where t.external_id = 'close:8d8d8d8d-0000-0000-0000-0000000f0001')
                     from public.investments where id = '8d8d8d8d-0000-0000-0000-0000000f0001'$$,
  $$values (20100000::bigint, 100000::bigint, 1)$$, 'the gain is income');
select lives_ok($$select public.reopen_investment('8d8d8d8d-0000-0000-0000-0000000f0001')$$, 'Undo the close');

-- ================================================================ delete
select lives_ok($$select public.record_interest('8d8d8d8d-0000-0000-0000-0000000f0001', 1000, current_date,
  '{"savings":900,"goals":[{"goal_id":"8d8d8d8d-0000-0000-0000-00000000a001","amount":100}]}')$$, 'interest before deleting');
select lives_ok($$select public.delete_investment('8d8d8d8d-0000-0000-0000-0000000f0001')$$, 'deleted');
select results_eq($$select (select count(*)::int from public.investments where id = '8d8d8d8d-0000-0000-0000-0000000f0001'),
                         (select count(*)::int from public.transactions where user_id = '8d8d8d8d-8d8d-8d8d-8d8d-8d8d8d8d8d8d'),
                         (select count(*)::int from public.goal_contributions where goal_id = '8d8d8d8d-0000-0000-0000-00000000a001')$$,
  $$values (0, 0, 0)$$, 'the investment, its entries and the goal''s part are gone');

select * from finish();
rollback;
