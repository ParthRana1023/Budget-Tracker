-- v10 recaps: the setting, its default, and update_preferences checks.
begin;

select plan(4);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('7d7d7d7d-7d7d-7d7d-7d7d-7d7d7d7d7d7d', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'recaps@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);
insert into public.user_settings (user_id) values ('7d7d7d7d-7d7d-7d7d-7d7d-7d7d7d7d7d7d') on conflict do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub', '7d7d7d7d-7d7d-7d7d-7d7d-7d7d7d7d7d7d', true);

select is((select recaps from public.user_settings), true, 'recaps are on by default');
select lives_ok($$select public.update_preferences('{"recaps": false}')$$, 'recaps turn off');
select is((select recaps from public.user_settings), false, 'and stay off');
select throws_ok($$select public.update_preferences('{"recaps": "no"}')$$, 'P0001', 'Choose on or off', 'the switch is on or off');

select * from finish();
rollback;
