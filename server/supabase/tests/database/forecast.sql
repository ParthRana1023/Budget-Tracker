-- Dismissed suggestions and the forecast push switches (migration 20270107000000_forecast): each
-- account sees only its own dismissals, kinds are checked, one row per suggestion, and the two
-- switches save through update_preferences with their defaults.
begin;

select plan(10);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('f1f1f1f1-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'forecast-a@example.com', '', now(), '{}'::jsonb, '{}'::jsonb),
       ('f1f1f1f1-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'forecast-b@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);

-- ================================================================ user A
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f1f1f1f1-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok($$insert into public.forecast_dismissals (kind, ref) values ('limit', 'cat-1'), ('recurring', 'netflix')$$,
  'a user dismisses a suggestion and a monthly payment');
select throws_ok($$insert into public.forecast_dismissals (kind, ref) values ('other', 'x')$$, '23514', null,
  'only known kinds');
select throws_ok($$insert into public.forecast_dismissals (kind, ref) values ('limit', 'cat-1')$$, '23505', null,
  'one row per suggestion');
select is((select push_short::text || ',' || push_recurring_found::text from public.user_settings),
  'true,false', 'likely short is on by default, monthly payment found off');
select lives_ok($$select public.update_preferences('{"push_short": false, "push_recurring_found": true}'::jsonb)$$,
  'both switches save');
select is((select push_short::text || ',' || push_recurring_found::text from public.user_settings),
  'false,true', 'and stick');
select throws_ok($$select public.update_preferences('{"push_short": "yes"}'::jsonb)$$, 'P0001', 'Choose on or off',
  'a switch must be on or off');
select ok((select jsonb_array_length(public.export_my_data()->'dismissedSuggestions') = 2),
  'the data download includes dismissals');

-- ================================================================ user B
select set_config('request.jwt.claims', '{"sub":"f1f1f1f1-0000-0000-0000-000000000002","role":"authenticated"}', true);
select is((select count(*)::int from public.forecast_dismissals), 0, 'another account sees none of them');
delete from public.forecast_dismissals;

-- ================================================================ account deleted
reset role;
delete from auth.users where id = 'f1f1f1f1-0000-0000-0000-000000000001';
select is((select count(*)::int from public.forecast_dismissals
            where user_id = 'f1f1f1f1-0000-0000-0000-000000000001'),
  0, 'deleting the account deletes its dismissals');

select * from finish();
rollback;
