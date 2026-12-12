-- v10 category alerts: the three settings, their defaults, and update_preferences checks.
begin;

select plan(7);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'alerts@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);
insert into public.user_settings (user_id) values ('7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c') on conflict do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub', '7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c', true);

select is((select push_category_alerts::text || ':' || category_alert_pct || ':' || category_alert_min from public.user_settings),
  'true:40:50000', 'on by default at 40% and 500.00');
select lives_ok($$select public.update_preferences('{"push_category_alerts": false, "category_alert_pct": 25, "category_alert_min": 100000}')$$,
  'all three save');
select is((select push_category_alerts::text || ':' || category_alert_pct || ':' || category_alert_min from public.user_settings),
  'false:25:100000', 'and stick');
select throws_ok($$select public.update_preferences('{"category_alert_pct": 50}')$$, 'P0001',
  'Category alerts are at 25, 40 or 60 percent above usual', 'only 25, 40 or 60');
select throws_ok($$select public.update_preferences('{"category_alert_min": -1}')$$, 'P0001',
  'Enter a minimum amount of 0 or more', 'no negative minimum');
select throws_ok($$select public.update_preferences('{"category_alert_min": "500"}')$$, 'P0001',
  'Enter a minimum amount of 0 or more', 'the minimum is a number');
select throws_ok($$select public.update_preferences('{"push_category_alerts": "yes"}')$$, 'P0001',
  'Choose on or off', 'the switch is on or off');

select * from finish();
rollback;
