-- Cycle review and rollover (migration 20261202000000_cycle_rollover).
begin;

select plan(11);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('88888888-8888-8888-8888-888888888888', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'rollover@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);
insert into public.savings_goals (id, user_id, name, target_amount)
values ('99999999-9999-9999-9999-999999999999', '88888888-8888-8888-8888-888888888888', 'Trip', 5000000);

-- ================================================================ reviews
set local role authenticated;
select set_config('request.jwt.claim.sub', '88888888-8888-8888-8888-888888888888', true);
select lives_ok($$insert into public.cycle_reviews (cycle_end, rule)
  values ('2026-11-30', '{"carry":5000,"savings":2000,"goals":[{"goal_id":"99999999-9999-9999-9999-999999999999","share":3000}]}')$$,
  'a review saves a split that adds up to 100%');
select throws_ok($$insert into public.cycle_reviews (cycle_end, rule) values ('2026-10-31', '{"carry":5000,"savings":2000}')$$,
  '23514', null, 'a split must add up to 100%');
select throws_ok($$select public.apply_cycle_rollover('88888888-8888-8888-8888-888888888888', '2026-11-30', 100, 100, 0, '[]', 'review')$$,
  '42501', null, 'users can''t run the payday job themselves');
reset role;

-- ================================================================ payday (service role)
select is(public.apply_cycle_rollover('88888888-8888-8888-8888-888888888888', '2026-11-30', 1000000, 500000, 200000,
  '[{"goal_id":"99999999-9999-9999-9999-999999999999","amount":300000}]', 'review'), true, 'the rollover applies');
select is(public.apply_cycle_rollover('88888888-8888-8888-8888-888888888888', '2026-11-30', 1000000, 500000, 200000,
  '[{"goal_id":"99999999-9999-9999-9999-999999999999","amount":300000}]', 'review'), false, 'a second run does nothing');
select is((select (amount, date, counts_from)::text from public.transactions where user_id = '88888888-8888-8888-8888-888888888888' and type = 'carry_over'),
  '(500000,2026-11-30,2026-12-01)', 'the carry leaves on the last day and counts from the next');
select is((select sum(amount)::bigint from public.transactions where user_id = '88888888-8888-8888-8888-888888888888' and type = 'savings_transfer' and source = 'rollover'),
  500000::bigint, 'savings and goal parts are rollover savings transfers');
select is((select sum(amount)::bigint from public.goal_contributions where user_id = '88888888-8888-8888-8888-888888888888'), 300000::bigint, 'the goal part reaches the goal');
select throws_ok($$select public.apply_cycle_rollover('88888888-8888-8888-8888-888888888888', '2026-12-31', 1000, 500, 0, '[]', 'default')$$,
  'P0001', 'The leftover doesn''t add up', 'every part of the leftover is placed');

-- ================================================================ seen
set local role authenticated;
select set_config('request.jwt.claim.sub', '88888888-8888-8888-8888-888888888888', true);
update public.cycle_rollovers set seen_at = now();
select isnt((select seen_at from public.cycle_rollovers), null, 'the user can mark it seen');
select throws_ok($$update public.cycle_rollovers set carried = 0$$, '42501', null, 'and change nothing else');

select * from finish();
rollback;
