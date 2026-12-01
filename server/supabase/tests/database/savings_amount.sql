-- Save first as a fixed amount (migration 20261205000000_savings_amount).
begin;

select plan(14);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('5a5a5a5a-5a5a-5a5a-5a5a-5a5a5a5a5a5a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'savings-amount@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);

set local role authenticated;
select set_config('request.jwt.claim.sub', '5a5a5a5a-5a5a-5a5a-5a5a-5a5a5a5a5a5a', true);

-- ================================================================ onboarding
select throws_ok($$select public.complete_onboarding(10000000, 1::smallint, 20::smallint, '[]', '[]', null, 0)$$,
  'P0001', 'The amount to save first must be more than zero', 'a fixed amount must be more than zero');
select lives_ok($$select public.complete_onboarding(10000000, 1::smallint, 20::smallint, '[]', '[]', null, 1500000)$$,
  'onboarding takes a fixed amount');
select is((select savings_amount from public.user_settings where user_id = '5a5a5a5a-5a5a-5a5a-5a5a-5a5a5a5a5a5a'), 1500000::bigint,
  'the fixed amount is saved');
select is((select to_value from public.plan_changes where user_id = '5a5a5a5a-5a5a-5a5a-5a5a-5a5a5a5a5a5a' and field = 'save_amt' and applies = 'start'),
  1500000::bigint, 'with its "Start" row');

-- ================================================================ update_plan
select throws_ok($$select public.update_plan(p_applies => 'next', p_effective_from => current_date + 5, p_save_mode => 'amt')$$,
  'P0001', 'The amount to save first must be more than zero', 'a fixed amount needs the amount');
select throws_ok($$select public.update_plan(p_applies => 'next', p_effective_from => current_date + 5, p_save_mode => 'x')$$,
  'P0001', 'Choose how savings are set', 'only pct or amt');

select lives_ok($$select public.update_plan(p_applies => 'next', p_effective_from => current_date + 5, p_save_mode => 'pct')$$,
  'back to % of salary from the next cycle');
select is((select savings_amount from public.user_settings where user_id = '5a5a5a5a-5a5a-5a5a-5a5a-5a5a5a5a5a5a'), null::bigint,
  'settings hold the latest choice');
select results_eq($$select from_value, to_value from public.plan_changes
                     where user_id = '5a5a5a5a-5a5a-5a5a-5a5a-5a5a5a5a5a5a' and field = 'save_amt' and applies = 'next'$$,
  $$values (1500000::bigint, null::bigint)$$, 'the history row: fixed amount to % of salary');

select lives_ok($$select public.update_plan(p_applies => 'next', p_effective_from => current_date + 5, p_save_mode => 'pct')$$,
  'choosing % again changes nothing');
select is((select count(*)::int from public.plan_changes where user_id = '5a5a5a5a-5a5a-5a5a-5a5a-5a5a5a5a5a5a' and field = 'save_amt'), 2,
  'so no new row');

-- A new amount for the same cycle replaces the pending change; Undo puts it back.
select lives_ok($$select public.update_plan(p_applies => 'next', p_effective_from => current_date + 5, p_save_mode => 'amt', p_save_amt => 2000000)$$,
  'a new fixed amount');
select is((select count(*)::int from public.plan_changes where user_id = '5a5a5a5a-5a5a-5a5a-5a5a-5a5a5a5a5a5a' and field = 'save_amt' and superseded_at is null), 2,
  'it replaces the pending change');
-- Its row and the one it replaced share one timestamp per call; the latest call is undone.
select public.undo_plan_change();
select is((select savings_amount from public.user_settings where user_id = '5a5a5a5a-5a5a-5a5a-5a5a-5a5a5a5a5a5a'), null::bigint,
  'Undo puts back % of salary');

select * from finish();
rollback;
