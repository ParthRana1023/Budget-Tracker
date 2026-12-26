begin;
select no_plan();

select is(public.require_adult_signup('{"user":{"email":"google@example.com","app_metadata":{"provider":"google"},"user_metadata":{"provider_id":"123456","email_verified":true,"adult_declared":true,"terms_version":"2026-12-16","policy_version":"2026-12-24"}}}') #>> '{error,http_code}',
  '403', 'Google metadata cannot bypass the server signup reservation');
select lives_ok($$select public.reserve_google_signup('123456','Google@example.com','2026-12-16','2026-12-24','Asha Rao')$$,
  'server can reserve signup for a verified identity');
select is(public.require_adult_signup('{"user":{"email":"google@example.com","app_metadata":{"provider":"google"},"user_metadata":{"provider_id":"123456","email_verified":true}}}'),
  '{}'::jsonb, 'the verified Google subject and email match the reservation');
select is(public.require_adult_signup('{"user":{"email":"google@example.com","app_metadata":{"provider":"google"},"user_metadata":{"provider_id":"654321","email_verified":true}}}') #>> '{error,http_code}',
  '403', 'a different subject cannot consume consent');
select is(public.require_adult_signup('{"user":{"email":"different@example.com","app_metadata":{"provider":"google"},"user_metadata":{"provider_id":"123456","email_verified":true}}}') #>> '{error,http_code}',
  '403', 'a different email cannot consume consent');
select is(public.require_adult_signup('{"user":{"email":"google@example.com","app_metadata":{"provider":"google"},"user_metadata":{"provider_id":"123456","email_verified":false}}}') #>> '{error,http_code}',
  '403', 'an unverified provider email is refused');

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('88888888-8888-4888-8888-888888888888', '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', 'google@example.com', '', now(), '{"provider":"google"}', '{"provider_id":"123456","email_verified":true}');
select is((select count(*) from public.privacy_choices where user_id = '88888888-8888-4888-8888-888888888888'), 2::bigint, 'signup records age and terms');
select is((select policy_version from public.user_settings where user_id = '88888888-8888-4888-8888-888888888888'), '2026-12-24'::date, 'signup records the stated privacy version');
select is((select display_name from public.user_settings where user_id = '88888888-8888-4888-8888-888888888888'), 'Asha Rao', 'signup saves the name entered in SaveFirst');
select is((select count(*) from public.google_signup_intents where subject = '123456'), 0::bigint, 'account creation consumes the reservation');
select is(public.require_adult_signup('{"user":{"email":"google@example.com","app_metadata":{"provider":"google"},"user_metadata":{"provider_id":"123456","email_verified":true}}}') #>> '{error,http_code}',
  '403', 'the signup reservation cannot be reused');

select lives_ok($$select public.reserve_google_signup('expired','expired@example.com','2026-12-16','2026-12-24')$$, 'reserve an expiring intent');
update public.google_signup_intents set expires_at = now() - interval '1 second' where subject = 'expired';
select is(public.require_adult_signup('{"user":{"email":"expired@example.com","app_metadata":{"provider":"google"},"user_metadata":{"provider_id":"expired","email_verified":true}}}') #>> '{error,http_code}',
  '403', 'expired consent is refused');

set local role authenticated;
select throws_ok($$select public.reserve_google_signup('forged','forged@example.com','2026-12-16','2026-12-24')$$, '42501', null, 'clients cannot reserve Google signup');
select throws_ok($$select public.reserve_google_signup('forged','forged@example.com','2026-12-16','2026-12-24','Asha Rao')$$, '42501', null, 'clients cannot reserve Google signup with a name');
reset role;
select * from finish();
rollback;
