begin;

select plan(10);

select is((select public from storage.buckets where id = 'avatars'), false, 'profile photo bucket is private');
select is(public.require_adult_signup('{"user":{"user_metadata":{}}}') #>> '{error,http_code}',
  '403', 'new accounts need an age declaration and versioned notices');
select is(public.require_adult_signup('{"user":{"user_metadata":{"adult_declared":false,"policy_version":"2026-12-24","terms_version":"2026-12-16"}}}') #>> '{error,http_code}',
  '403', 'child signup stays closed');
select is(public.require_adult_signup('{"user":{"user_metadata":{"adult_declared":true,"policy_version":"2026-12-24","terms_version":"2026-12-16"}}}'),
  '{}'::jsonb, 'adult email signup can continue');
select is(public.require_adult_signup('{"user":{"user_metadata":{"adult_declared":true,"policy_version":"2026-12-24","terms_version":"2026-12-16","supervised_invitation":"old-link"}}}') #>> '{error,http_code}',
  '403', 'retired invitations cannot be used for signup');
select is(to_regprocedure('public.reserve_supervised_enrollment(uuid,uuid,text,text,date,text)'), null::regprocedure,
  'the retired enrollment RPC does not exist');

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('73a73a73-a73a-473a-873a-73a73a73a73a', '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', 'privacy@example.com', '', now(), '{}',
  '{"adult_declared":true,"policy_version":"2026-12-24","terms_version":"2026-12-16","display_name":"Asha Rao"}');

select is((select count(*) from public.privacy_choices where user_id = '73a73a73-a73a-473a-873a-73a73a73a73a'),
  2::bigint, 'signup records age and terms choices');
select is((select display_name from public.user_settings where user_id = '73a73a73-a73a-473a-873a-73a73a73a73a'),
  'Asha Rao', 'email signup saves the entered display name');

insert into public.bank_drafts (user_id, kind, amount, currency, sms_date, status, dedupe_key, created_at)
values ('73a73a73-a73a-473a-873a-73a73a73a73a', 'debit', 100, 'INR', current_date, 'new', 'expired', now() - interval '31 days'),
  ('73a73a73-a73a-473a-873a-73a73a73a73a', 'debit', 200, 'INR', current_date, 'logged', 'logged', now() - interval '31 days'),
  ('73a73a73-a73a-473a-873a-73a73a73a73a', 'debit', 300, 'INR', current_date, 'new', 'recent', now());

select is(public.purge_expired_pending_bank_drafts(), 1::bigint, 'only expired pending drafts are purged');
select is((select count(*) from public.bank_drafts where user_id = '73a73a73-a73a-473a-873a-73a73a73a73a'),
  2::bigint, 'recent and logged drafts survive the pending-draft purge');

select * from finish();
rollback;
