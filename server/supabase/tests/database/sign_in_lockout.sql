-- Sign-in lockout (20261230000000_sign_in_lockout.sql) and its audit fix
-- (20270101000000_audit_fixes.sql): setting a new password lifts the lock.
begin;

select plan(5);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '00000000-0000-0000-0000-000000000000', 'authenticated',
        'authenticated', 'locked@example.com', 'old-hash', now(), '{}'::jsonb, '{}'::jsonb);

-- Ten failed tries in a day lock the account.
insert into public.sign_in_failures (email_hash, created_at)
select public.sign_in_email_hash('locked@example.com'), now() - interval '1 hour' from generate_series(1, 9);
select is(public.record_sign_in_failure('Locked@Example.com', null, 'token-hash'), 'locked', 'the 10th failure locks');
select is(public.sign_in_gate('locked@example.com', null), 'locked', 'the gate refuses a locked account');

-- Another update to the user (e.g. a sign-in) leaves the lock alone.
update auth.users set last_sign_in_at = now() where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
select is(public.sign_in_gate('locked@example.com', null), 'locked', 'other updates keep the lock');

-- A new password (Forgot password, Account › Password) lifts it and clears the failed tries.
update auth.users set encrypted_password = 'new-hash' where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
select is(public.sign_in_gate('locked@example.com', null), 'ok', 'a new password lifts the lock');
select is(
  (select count(*)::int from public.sign_in_failures where email_hash = public.sign_in_email_hash('locked@example.com')),
  0,
  'a new password clears the failed tries'
);

select * from finish();
rollback;
