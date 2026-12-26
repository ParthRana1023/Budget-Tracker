begin;
select no_plan();

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values
  ('11111111-1111-4111-8111-111111111111','00000000-0000-0000-0000-000000000000','authenticated','authenticated','family-owner@example.com','',now(),'{}','{}'),
  ('22222222-2222-4222-8222-222222222222','00000000-0000-0000-0000-000000000000','authenticated','authenticated','family-member@example.com','',now(),'{}','{}'),
  ('33333333-3333-4333-8333-333333333333','00000000-0000-0000-0000-000000000000','authenticated','authenticated','family-unrelated@example.com','',now(),'{}','{}');

set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select set_config('tests.family_id', public.create_family('Test family')::text, true);
select set_config('tests.family_invite', public.invite_family_adult(current_setting('tests.family_id')::uuid, 'family-member@example.com'), true);
select set_config('tests.notice_id', public.get_my_families() #>> '{0,invitations,0,id}', true);
select is(jsonb_array_length(public.get_my_families()), 1, 'organizer can see their family');
select throws_ok('select count(*) from public.family_invitations', '42501', null, 'pending invitations have no raw table access');

select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
select is(public.get_my_families(), '[]'::jsonb, 'unrelated adults cannot see this family');
select is(public.get_family_invitation(current_setting('tests.family_invite')), null::jsonb,
  'unrelated adults cannot preview the family name');
select is(public.get_my_family_invitations(), '[]'::jsonb, 'unrelated adults do not receive a notice');
select throws_ok($$select public.respond_to_my_family_invitation(current_setting('tests.notice_id')::uuid, true)$$,
  '22023', 'invalid_family_invitation', 'a notice ID cannot be used by a different account');
select throws_ok($$select public.respond_family_invitation(current_setting('tests.family_invite'), true)$$,
  '22023', 'invalid_family_invitation', 'a different email cannot use the invitation');

select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
select is(public.get_family_invitation(current_setting('tests.family_invite')), '{"familyName":"Test family"}'::jsonb,
  'the invited adult can review the family name before responding');
select is(public.get_my_family_invitations() #>> '{0,familyName}', 'Test family', 'the recipient receives a named invitation notice');
select lives_ok($$select public.respond_to_my_family_invitation(current_setting('tests.notice_id')::uuid, true)$$,
  'the invited adult can join directly from the notice');
select is(public.get_my_family_invitations(), '[]'::jsonb, 'a resolved notice disappears');
select is(public.get_family_invitation(current_setting('tests.family_invite')), null::jsonb,
  'answered invitations are no longer available for review');
select throws_ok($$select public.respond_family_invitation(current_setting('tests.family_invite'), true)$$,
  '22023', 'invalid_family_invitation', 'the link cannot be replayed');
select is(public.get_my_families() #> '{0,invitations}', '[]'::jsonb, 'ordinary members cannot see pending invite addresses');

reset role;
select set_config('tests.teen_enrollment', public.reserve_supervised_enrollment(
  '11111111-1111-4111-8111-111111111111', current_setting('tests.family_id')::uuid,
  'family-teen@example.com', 'Test teen', (public.supervised_today() + interval '2 years')::date, 'local-test:seed')::text, true);
select is(public.require_adult_signup(jsonb_build_object('user', jsonb_build_object('email', 'family-teen@example.com',
  'user_metadata', jsonb_build_object('supervised_invitation', current_setting('tests.teen_enrollment'))))), '{}'::jsonb,
  'a verified and reserved enrollment can pass signup');

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('44444444-4444-4444-8444-444444444444','00000000-0000-0000-0000-000000000000',
  'authenticated','authenticated','family-teen@example.com','',now(),'{}',
  jsonb_build_object('supervised_invitation', current_setting('tests.teen_enrollment')));
select is(public.supervised_status('44444444-4444-4444-8444-444444444444'), 'invited', 'teen must accept independently');
select is((select count(*) from public.supervised_enrollments where id = current_setting('tests.teen_enrollment')::uuid),
  0::bigint, 'enrollment is consumed by the account creation');

set local role authenticated;
select set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', true);
select is(public.get_my_supervision() ->> 'familyName', 'Test family', 'the teen sees their family name in the invitation');
select lives_ok('select public.accept_supervised_account()', 'teen accepts the supervised account');
select throws_ok($$select public.create_family('Forbidden')$$, '42501', null, 'teen cannot create an adult family');
select throws_ok($$select public.set_bank_sms_privacy(true, 'bank-sms-v1')$$, '42501', null, 'teen cannot issue an SMS token without guardian opt-in');
select lives_ok($$select public.save_supervised_entry(null, 'expense', 600, public.supervised_today(), null, 'guardian_card', 'Private detail')$$,
  'teen can log a purchase paid on a guardian card');
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select lives_ok($$select public.save_family_allowance_schedule('44444444-4444-4444-8444-444444444444', 3000, 'weekly', public.supervised_today())$$,
  'guardian sets the allowance schedule');
select lives_ok($$select public.save_family_allowance_payment('55555555-5555-4555-8555-555555555555', '44444444-4444-4444-8444-444444444444', 3000, public.supervised_today(), public.supervised_today())$$,
  'paid allowance writes to both ledgers');
select lives_ok($$select public.save_family_allowance_payment('55555555-5555-4555-8555-555555555555', '44444444-4444-4444-8444-444444444444', 3000, public.supervised_today(), public.supervised_today())$$,
  'replaying the same paid allowance is safe');
select is((select count(*) from public.transactions where source = 'family_allowance'), 1::bigint, 'guardian sees only the guardian expense');
select is(public.get_family_supervision(public.supervised_today() - 1, public.supervised_today() - 1) #> '{0,payments}',
  '[]'::jsonb, 'the historical report excludes payments outside its date range');
select is(public.get_family_supervision(public.supervised_today() - 1, public.supervised_today() - 1) #> '{0,recentPaidOccurrences}',
  jsonb_build_array(public.supervised_today()), 'current occurrence stays paid while viewing past reports');
select is((public.get_family_supervision(public.supervised_today(), public.supervised_today()) #>> '{0,categories,0,amount}')::int, 600, 'guardian sees category totals');
select unlike(public.get_family_supervision(public.supervised_today(), public.supervised_today())::text, 'Private detail', 'guardian response excludes notes');
select lives_ok($$select public.save_family_allowance_payment('55555555-5555-4555-8555-555555555555', '44444444-4444-4444-8444-444444444444', 3500, public.supervised_today(), public.supervised_today(), false, true)$$,
  'explicitly correcting an allowance updates the two existing entries');
select lives_ok($$select public.request_supervised_guardian('44444444-4444-4444-8444-444444444444', '22222222-2222-4222-8222-222222222222')$$,
  'guardian can invite an adult relative to verify and supervise');
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
select is(public.get_family_supervision(public.supervised_today(), public.supervised_today()), '[]'::jsonb, 'ordinary adult member sees no teen finances');
select set_config('tests.guardian_request', public.get_my_guardian_requests() #>> '{0,id}', true);

reset role;
select lives_ok($$select public.add_supervised_guardian(current_setting('tests.guardian_request')::uuid, '22222222-2222-4222-8222-222222222222', 'local-test:second')$$,
  'the second guardian can be independently verified');
select is((select count(*) from public.transactions where source = 'family_allowance'), 2::bigint, 'paired accounting writes exactly two entries');
select is((select sum(amount) from public.transactions where source = 'family_allowance'), 7000::numeric, 'both entries carry the corrected amount');
set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select lives_ok($$select public.set_teen_sms_approval('44444444-4444-4444-8444-444444444444', true)$$, 'verified guardian can approve SMS');
select set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', true);
select matches(public.set_bank_sms_privacy(true, 'bank-sms-v1'), '^sf_[0-9a-f]{64}$', 'teen confirmation issues a token after approval');
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select lives_ok($$select public.withdraw_supervised_consent('44444444-4444-4444-8444-444444444444')$$, 'guardian may withdraw');
reset role;
select is(public.supervised_status('44444444-4444-4444-8444-444444444444'), 'supervised', 'verified co-guardian keeps the account active');
select is((select count(*) from public.ingest_tokens where user_id = '44444444-4444-4444-8444-444444444444'), 0::bigint, 'withdrawal revokes the SMS token');

set local role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
select lives_ok($$select public.withdraw_supervised_consent('44444444-4444-4444-8444-444444444444')$$, 'the last guardian may withdraw');
select set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', true);
select is(public.my_supervised_status(), 'suspended', 'loss of the last guardian suspends the account');
select is((select count(*) from public.transactions), 0::bigint, 'the suspended account cannot read its ledger directly');
reset role;
select * from finish();
rollback;
