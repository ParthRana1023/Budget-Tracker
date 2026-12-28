begin;

select plan(16);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('428c5014-fc20-4396-85c3-ffbf245b5617', '00000000-0000-0000-0000-000000000000',
        'authenticated', 'authenticated', 'pending-leftovers@example.com', '', now(), '{}', '{}');
update public.user_settings set timezone = 'UTC' where user_id = '428c5014-fc20-4396-85c3-ffbf245b5617';
insert into public.savings_goals (id, user_id, name, target_amount)
values ('406395d4-4ca9-4f55-8a8f-df1b3cdb1734', '428c5014-fc20-4396-85c3-ffbf245b5617', 'Travel', 9000);
insert into public.transactions (user_id, type, amount, date, note)
values ('428c5014-fc20-4396-85c3-ffbf245b5617', 'income', 10000, '2026-10-01', 'Pay');
select public.hold_cycle_leftover('428c5014-fc20-4396-85c3-ffbf245b5617', '2026-10-31', 1000, 'USD', '[]');
select public.apply_cycle_rollover('428c5014-fc20-4396-85c3-ffbf245b5617', '2026-11-30', 0, 0, 0, '[]', 'default');
select public.apply_cycle_rollover('428c5014-fc20-4396-85c3-ffbf245b5617', '2026-12-31', 0, 0, 0, '[]', 'default');

set local role authenticated;
select set_config('request.jwt.claim.sub', '428c5014-fc20-4396-85c3-ffbf245b5617', true);
select is((select count(*)::int from public.transactions where source = 'rollover'), 0, 'pending funds have no ledger entries');
select is((select leftover from public.cycle_rollovers where rule_source = 'pending'), 1000::bigint, 'the leftover is held in full');
select ok(not public.claim_cycle_review_prompt('2026-11-30'), 'an allocated cycle cannot claim the prompt');
select ok(public.claim_cycle_review_prompt('2026-10-31'), 'the first visit claims the daily prompt');
select ok(not public.claim_cycle_review_prompt('2026-10-31'), 'another visit that day cannot claim it again');
update public.user_settings set cycle_review_prompted_on = (now() at time zone 'UTC')::date - 1;
select ok(public.claim_cycle_review_prompt('2026-10-31'), 'a new day can claim the prompt for the same leftover');
select throws_ok($$select public.allocate_cycle_leftover('2026-10-31', 200, 200, '[]')$$,
  'P0001', 'The leftover doesn''t add up', 'the full amount must be placed');
select throws_ok($$select public.allocate_cycle_leftover('2026-10-31', 0, 0,
  '[{"goal_id":"606395d4-4ca9-4f55-8a8f-df1b3cdb1734","amount":1000}]')$$,
  'P0001', 'Goal not found', 'the selected goal must belong to the user');
select ok(public.allocate_cycle_leftover('2026-10-31', 200, 300,
  '[{"goal_id":"406395d4-4ca9-4f55-8a8f-df1b3cdb1734","amount":500}]'),
  'the allocation succeeds even after subsequent cycles closed');
select is((select counts_from from public.transactions where type = 'carry_over'), (now() at time zone 'UTC')::date,
  'carry counts from the allocation date');
select is((select sum(amount)::bigint from public.transactions where type = 'savings_transfer'), 800::bigint,
  'both savings and goal transfers are recorded');
select is((select sum(amount)::bigint from public.goal_contributions), 500::bigint, 'the chosen goal gets its share');
select is((select count(*)::int from public.transactions where source = 'rollover' and base_currency = 'USD'), 3,
  'every part keeps the currency of the original held amount');
select is((select jsonb_array_length(entries) from public.cycle_rollovers where cycle_end = '2026-10-31'), 4,
  'the snapshot adds the allocation entries to the original pay');
select ok(not public.allocate_cycle_leftover('2026-10-31', 1000, 0, '[]'), 'a second submission cannot move money again');
update public.user_settings set cycle_review_prompted_on = (now() at time zone 'UTC')::date - 1;
select ok(not public.claim_cycle_review_prompt('2026-10-31'), 'completing the allocation ends the daily prompts');

select * from finish();
rollback;
