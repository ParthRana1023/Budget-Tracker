-- Use a reached goal's money (migration 20261207000000_goal_use).
begin;

select plan(13);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'goal-use@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);
insert into public.savings_goals (id, user_id, name, target_amount)
values ('7c7c7c7c-0000-0000-0000-00000000a001', '7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c', 'Holiday', 6000000),
       ('7c7c7c7c-0000-0000-0000-00000000a002', '7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c', 'House', 100);
insert into public.savings_goals (id, user_id, name, target_amount, parent_id)
values ('7c7c7c7c-0000-0000-0000-00000000a003', '7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c', 'Deposit', 100,
        '7c7c7c7c-0000-0000-0000-00000000a002');
insert into public.goal_contributions (user_id, goal_id, amount, date)
values ('7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c', '7c7c7c7c-0000-0000-0000-00000000a001', 6000000, current_date - 10);
insert into public.categories (id, user_id, name, type, monthly_limit)
values ('7c7c7c7c-0000-0000-0000-00000000ca01', '7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c', 'Travel', 'flexible', 0);

set local role authenticated;
select set_config('request.jwt.claim.sub', '7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c', true);

select throws_ok($$select public.use_goal('7c7c7c7c-0000-0000-0000-00000000a002', '{"amount":1,"date":"2026-12-01"}')$$,
  'P0001', 'Use the money from a sub-goal instead', 'a goal with sub-goals holds no money itself');
select throws_ok($$select public.use_goal('7c7c7c7c-0000-0000-0000-00000000a001',
  jsonb_build_object('amount', 6000001, 'date', current_date, 'category_id', '7c7c7c7c-0000-0000-0000-00000000ca01'))$$,
  'P0001', 'That’s more than this goal holds', 'no more than it holds');

select lives_ok($$select set_config('test.tx', public.use_goal('7c7c7c7c-0000-0000-0000-00000000a001',
  jsonb_build_object('amount', 4500000, 'date', current_date, 'category_id', '7c7c7c7c-0000-0000-0000-00000000ca01',
                     'note', 'Flights', 'payment_method', 'upi'))::text, true)$$, 'part of it is used');
select results_eq($$select type, amount, from_goal, note, payment_method from public.transactions
                     where id = current_setting('test.tx')::uuid$$,
  $$values ('expense'::text, 4500000::bigint, '7c7c7c7c-0000-0000-0000-00000000a001'::uuid, 'Flights'::text, 'upi'::text)$$,
  'a normal expense, marked as paid from the goal');
select is((select sum(amount) from public.goal_contributions where goal_id = '7c7c7c7c-0000-0000-0000-00000000a001'),
  1500000::numeric, 'the goal holds what''s left');

select lives_ok($$select public.use_goal('7c7c7c7c-0000-0000-0000-00000000a001',
  jsonb_build_object('amount', 1500000, 'date', current_date, 'category_id', '7c7c7c7c-0000-0000-0000-00000000ca01'))$$,
  'the rest is used too');
select throws_ok($$select public.use_goal('7c7c7c7c-0000-0000-0000-00000000a001',
  jsonb_build_object('amount', 1, 'date', current_date, 'category_id', '7c7c7c7c-0000-0000-0000-00000000ca01'))$$,
  'P0001', 'That’s more than this goal holds', 'an empty goal can''t be used again');

-- Editing the amount keeps the goal row in step; deleting the expense gives the money back.
select lives_ok($$select public.update_financial_transaction(current_setting('test.tx')::uuid, 4000000, current_date,
  '7c7c7c7c-0000-0000-0000-00000000ca01', 'Flights')$$, 'edit the amount');
select is((select amount from public.goal_contributions where transaction_id = current_setting('test.tx')::uuid),
  -4000000::bigint, 'the goal gives up the new amount');
select lives_ok($$delete from public.transactions where id = current_setting('test.tx')::uuid$$, 'delete it');
select is((select sum(amount) from public.goal_contributions where goal_id = '7c7c7c7c-0000-0000-0000-00000000a001'),
  4500000::numeric, 'the money is back in the goal');

-- Earlier savings moved into a goal: its own source, so this cycle's figures leave it alone.
select throws_ok($$select public.record_goal_contribution('7c7c7c7c-0000-0000-0000-00000000a001', 100, current_date, null, 'x')$$,
  'P0001', 'Choose where the money comes from', 'only cycle or held');
select public.record_goal_contribution('7c7c7c7c-0000-0000-0000-00000000a001', 2500, current_date, 'Holiday', 'held');
select is((select source from public.transactions where user_id = '7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c'
            and type = 'savings_transfer' and amount = 2500), 'held_savings', 'marked as earlier savings');

select * from finish();
rollback;
