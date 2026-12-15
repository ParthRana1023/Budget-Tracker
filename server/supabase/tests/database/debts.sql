-- Loans, loan payments and filled-in net worth months (migrations 20270103000000_debts_nudges,
-- 20270105000000_ui): each account sees only its own rows, and a payment can't point at another
-- account's loan.
begin;

select plan(8);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('d1d1d1d1-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'debts-a@example.com', '', now(), '{}'::jsonb, '{}'::jsonb),
       ('d1d1d1d1-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'debts-b@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);

-- ================================================================ user A
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok($$insert into public.debts (id, name, kind, principal, rate, tenure_months, start_date)
                  values ('d2d2d2d2-0000-0000-0000-000000000001', 'Car', 'car', 50000000, 9.5, 60, '2026-06-05')$$,
  'a user adds a loan');
select lives_ok($$insert into public.debt_payments (debt_id, date, amount)
                  values ('d2d2d2d2-0000-0000-0000-000000000001', '2026-07-05', 1050000)$$,
  'and logs an EMI on it');
select lives_ok($$insert into public.net_worth_months (month, bank) values ('2026-05', 4800000)$$,
  'and fills in a month');
select throws_ok($$insert into public.net_worth_months (month, bank) values ('2026-13', 1)$$, '23514', null,
  'a month must be a real one');

-- ================================================================ user B
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-0000-0000-000000000002","role":"authenticated"}', true);
select is((select count(*)::int from public.debts) + (select count(*)::int from public.debt_payments)
            + (select count(*)::int from public.net_worth_months),
  0, 'another account sees none of them');
select throws_ok($$insert into public.debt_payments (debt_id, date, amount)
                   values ('d2d2d2d2-0000-0000-0000-000000000001', '2026-08-05', 1050000)$$, '23503', null,
  'a payment can''t point at another account''s loan');
delete from public.debts where id = 'd2d2d2d2-0000-0000-0000-000000000001';

-- ================================================================ user A again
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is((select count(*)::int from public.debts), 1, 'another account''s delete does not touch the loan');
delete from public.debts where id = 'd2d2d2d2-0000-0000-0000-000000000001';
select is((select count(*)::int from public.debt_payments), 0, 'deleting a loan deletes its payments');

select * from finish();
rollback;
