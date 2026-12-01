-- Back-dating into the previous cycle, the payday snapshot and the lock (migration 20261204000000_backdating).
begin;

select plan(18);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('abababab-abab-abab-abab-abababababab', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'backdating@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);

-- October and November entries, then November's payday (service role: no signed-in user).
insert into public.transactions (user_id, type, amount, date, note)
values ('abababab-abab-abab-abab-abababababab', 'income', 5000000, '2026-10-01', 'Oct pay'),
       ('abababab-abab-abab-abab-abababababab', 'expense', 100000, '2026-10-15', 'Oct lunch'),
       ('abababab-abab-abab-abab-abababababab', 'income', 5000000, '2026-11-01', 'Nov pay'),
       ('abababab-abab-abab-abab-abababababab', 'expense', 200000, '2026-11-15', 'Nov lunch');

-- ================================================================ one rollover: nothing locked
select public.apply_cycle_rollover('abababab-abab-abab-abab-abababababab', '2026-10-31', 1000, 1000, 0, '[]', 'default');
select is((select jsonb_array_length(entries) from public.cycle_rollovers where user_id = 'abababab-abab-abab-abab-abababababab' and cycle_end = '2026-10-31'), 3,
  'the payday snapshot holds the cycle''s entries and payday''s own carry');
select is((select count(*)::int from jsonb_array_elements((select entries from public.cycle_rollovers where user_id = 'abababab-abab-abab-abab-abababababab' and cycle_end = '2026-10-31')) e
            where e->>'note' = 'Nov pay'), 0, 'entries after the cycle are not in its snapshot');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', true);
select is(public.locked_through('abababab-abab-abab-abab-abababababab'), null, 'with one rollover nothing is locked');
select lives_ok($$insert into public.transactions (user_id, type, amount, date, note)
                  values ('abababab-abab-abab-abab-abababababab', 'expense', 5000, '2026-10-20', 'Late Oct')$$,
  'an entry can still go in the previous cycle');
select throws_ok($$delete from public.transactions where source = 'rollover'$$,
  'P0001', 'Payday''s leftover entries can''t be changed', 'payday''s carry can''t be deleted');
select throws_ok($$update public.transactions set amount = 1 where source = 'rollover'$$,
  'P0001', 'Payday''s leftover entries can''t be changed', 'or changed');

-- ================================================================ two rollovers: October is locked
reset role;
select set_config('request.jwt.claim.sub', '', true);
select public.apply_cycle_rollover('abababab-abab-abab-abab-abababababab', '2026-11-30', 2000, 2000, 0, '[]', 'default');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', true);
select is(public.locked_through('abababab-abab-abab-abab-abababababab'), '2026-10-31'::date, 'the lock is the second-latest payday');
select throws_ok($$insert into public.transactions (user_id, type, amount, date, note)
                   values ('abababab-abab-abab-abab-abababababab', 'expense', 5000, '2026-10-31', 'Too late')$$,
  'P0001', 'Entries before last cycle can''t be changed', 'nothing new on or before it');
select throws_ok($$update public.transactions set amount = 1 where note = 'Oct lunch'$$,
  'P0001', 'Entries before last cycle can''t be changed', 'no edit');
select throws_ok($$update public.transactions set date = '2026-11-02' where note = 'Oct lunch'$$,
  'P0001', 'Entries before last cycle can''t be changed', 'no moving an old entry into an open cycle');
select throws_ok($$select public.bulk_delete(array[(select id from public.transactions where note = 'Oct lunch')])$$,
  'P0001', 'Entries before last cycle can''t be changed', 'no delete');
select lives_ok($$update public.transactions set amount = 250000 where note = 'Nov lunch'$$,
  'the previous cycle stays open');
select is((public.import_transactions('[{"date": "2026-09-15", "type": "expense", "amount": 100, "note": "Old import"}]')->>'added')::int, 1,
  'an import can bring in history from before last cycle');
select throws_ok($$delete from public.transactions where note = 'Old import'$$,
  'P0001', 'Entries before last cycle can''t be changed', 'imported history is read-only afterwards');
reset role;
select set_config('request.jwt.claim.sub', '', true);
insert into public.transactions (user_id, type, amount, date, counts_from, note)
values ('abababab-abab-abab-abab-abababababab', 'income', 5000000, '2026-10-30', '2026-11-01', 'Early Nov pay');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', true);
select lives_ok($$update public.transactions set amount = 4900000 where note = 'Early Nov pay'$$,
  'early pay for last cycle, dated just before it, can be fixed');
select lives_ok($$delete from public.transactions where note = 'Early Nov pay'$$, 'or deleted');

-- ================================================================ deleting the account
select lives_ok($$select public.delete_my_account()$$, 'deleting the account passes the lock');
reset role;
select is((select count(*)::int from public.transactions where user_id = 'abababab-abab-abab-abab-abababababab'), 0,
  'every entry went with it');

select * from finish();
rollback;
