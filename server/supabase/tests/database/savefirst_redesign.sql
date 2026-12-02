-- SaveFirst redesign migration: onboarding, payee, skip month; the reserve and windfall removed (v5 §8).
begin;

select plan(31);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values
  ('a0000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sf-a@example.com', '', now(), '{}'::jsonb, '{}'::jsonb),
  ('b0000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sf-b@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);

insert into public.savings_goals (user_id, name, target_amount)
values ('a0000000-0000-0000-0000-00000000000a', 'Emergency Fund', 10000000);

create temp table fixture as
select (select id from public.savings_goals where user_id = 'a0000000-0000-0000-0000-00000000000a' limit 1) as goal_a;
grant select on fixture to authenticated;

select is((select count(*)::int from public.savings_goals where user_id = 'b0000000-0000-0000-0000-00000000000b'), 0,
  'signing up no longer creates a starter savings goal');

-- ================================================================ onboarding
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-00000000000a', true);

select lives_ok($$select public.complete_onboarding(
  9000000, 5::smallint, 20::smallint,
  '[{"name":"Rent","amount":2800000,"due_day":3},{"name":"Electricity","amount":250000,"due_day":null}]',
  '[{"name":"Groceries","limit":800000},{"name":"Dining out","limit":null}]')$$, 'onboarding saves');

select is((select take_home_pay || '|' || month_start_day || '|' || savings_pct || '|' || (onboarded_at is not null)
             from public.user_settings),
  '9000000|5|20|true', 'settings hold take-home pay, pay day, savings % and the onboarded time');
select is((select type || '|' || monthly_limit || '|' || due_day || '|' || is_active from public.categories where name = 'Rent'),
  'fixed|2800000|3|true', 'a bill becomes an active fixed category with its amount and due day');
select is((select due_day from public.categories where name = 'Electricity'), null::smallint, 'a bill without a due day keeps it empty');
select is((select type || '|' || monthly_limit || '|' || is_active from public.categories where name = 'Groceries'),
  'flexible|800000|true', 'a starter category with the same name is reused, with its limit');
select is((select monthly_limit from public.categories where name = 'Dining out'), 0::bigint, 'a blank limit is stored as 0 = no limit yet');
select is((select count(*)::int from public.categories where is_active), 4, 'only the chosen bills and categories are active');
select is((select is_active from public.categories where name = 'Miscellaneous'), false, 'starter categories not chosen are switched off, not deleted');
select is((select count(*)::int from public.categories where lower(name) = 'groceries'), 1, 'no duplicate category was created');

-- Running it again with nothing filled in (every step skipped) still works.
select lives_ok($$select public.complete_onboarding(null, null, null, '[]', '[]')$$, 'all steps skipped: still saves');
select is((select coalesce(take_home_pay::text, 'none') || '|' || month_start_day || '|' || coalesce(savings_pct::text, 'none') from public.user_settings),
  'none|1|none', 'skipped answers are empty and pay day falls back to the 1st');
select is((select count(*)::int from public.categories where is_active), 0, 'no bills or categories chosen: none active');
select is((select count(*)::int from public.categories where name = 'Rent'), 1, 'the earlier bill row is kept (switched off)');

select throws_ok($$select public.complete_onboarding(null, 29::smallint, null)$$, 'P0001', 'Pay day must be between 1 and 28, or 31 for the last day of the month', 'pay day 29 rejected');
select throws_ok($$select public.complete_onboarding(null, null, 101::smallint)$$, 'P0001', 'Savings must be between 0 and 100 percent', 'savings over 100% rejected');
select throws_ok($$select public.complete_onboarding(null, null, null, '[{"name":"Rent","amount":0}]')$$, 'P0001', 'Bill amounts must be greater than zero', 'a bill without an amount rejected');
select throws_ok($$select public.complete_onboarding(null, null, null, '[{"name":"Rent","amount":100,"due_day":31}]')$$, 'P0001', 'Due day must be between 1 and 28', 'due day 31 rejected');
select throws_ok($$select public.complete_onboarding(null, null, null, '[{"name":"Rent","amount":100}]', '[{"name":"rent"}]')$$, 'P0001', 'Each bill and category needs a different name', 'the same name twice rejected');
select throws_ok($$select public.complete_onboarding(null, null, null, '[{"name":"  ","amount":100}]')$$, 'P0001', 'Every bill and category needs a name', 'a blank name rejected');
select is((select count(*)::int from public.categories where is_active), 0, 'rejected calls changed nothing');

-- ================================================================ removed in v5 §8
select hasnt_function('public', 'allocate_windfall', 'Allocate windfall is gone');
select throws_ok($$insert into public.income_sources (user_id, name, type, status, amount)
  values ('a0000000-0000-0000-0000-00000000000a', 'Bonus', 'other', 'expected', 100)$$, '23514', null, 'income can''t be on hold');
select throws_ok($$insert into public.income_sources (user_id, name, type, status, amount)
  values ('a0000000-0000-0000-0000-00000000000a', 'Bonus', 'variable', 'received', 100)$$, '23514', null, 'no variable pay type');

-- Old reserve rows stay valid: a bill paid from the reserve, with a payee.
select lives_ok($$insert into public.transactions (user_id, amount, type, date, from_reserve, payee)
  values ('a0000000-0000-0000-0000-00000000000a', 150000, 'expense', '2026-11-13', true, 'LIC')$$, 'an expense can be paid from the reserve, with a payee');
select throws_ok($$insert into public.transactions (user_id, amount, type, date, from_reserve)
  values ('a0000000-0000-0000-0000-00000000000a', 150000, 'income', '2026-11-13', true)$$,
  '23514', null, 'only expenses can come from the reserve');

-- ================================================================ skip month
reset role;
insert into public.recurring_items (user_id, name, amount, type, day_of_month)
values ('a0000000-0000-0000-0000-00000000000a', 'Netflix', 64900, 'expense', 8);
set local role authenticated;
select lives_ok($$update public.recurring_items set skip_month = '2026-11-01' where name = 'Netflix'$$, 'Skip this month is stored as the cycle start date');
select throws_ok($$update public.recurring_items set skip_month = '2026-13' where name = 'Netflix'$$, '23514', null, 'an invalid month is rejected');

-- ================================================================ goal opening balance
select lives_ok($$insert into public.savings_goals (user_id, name, target_amount, saved_before)
  values ('a0000000-0000-0000-0000-00000000000a', 'Laptop', 9000000, 2000000)$$, 'a goal can start with money already saved');
select throws_ok($$insert into public.savings_goals (user_id, name, target_amount, saved_before)
  values ('a0000000-0000-0000-0000-00000000000a', 'Bad', 100, -1)$$, '23514', null, 'a negative opening balance is rejected');

-- ================================================================ isolation
select set_config('request.jwt.claim.sub', 'b0000000-0000-0000-0000-00000000000b', true);
select is((select count(*)::int from public.transactions), 0, 'another user sees none of these rows');

select * from finish();
rollback;
