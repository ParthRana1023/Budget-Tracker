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
select * from finish();
rollback;
