-- One-cycle limits and dismissal scores (migration 20270108000000_forecast_ui): each account sees
-- only its own one-cycle limits, one per category and cycle, only on its own categories, gone with
-- the category; a dismissal keeps the score it had.
begin;

select plan(9);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('f2f2f2f2-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'forecast-ui-a@example.com', '', now(), '{}'::jsonb, '{}'::jsonb),
       ('f2f2f2f2-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'forecast-ui-b@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);
insert into public.categories (id, user_id, name, type, monthly_limit)
values ('f2f2f2f2-0000-0000-0000-00000000ca01', 'f2f2f2f2-0000-0000-0000-000000000001', 'Shopping', 'flexible', 600000),
       ('f2f2f2f2-0000-0000-0000-00000000ca02', 'f2f2f2f2-0000-0000-0000-000000000002', 'Fuel', 'flexible', 400000);

-- ================================================================ user A
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"f2f2f2f2-0000-0000-0000-000000000001","role":"authenticated"}', true);
select lives_ok($$insert into public.category_cycle_limits (category_id, cycle_start, monthly_limit)
                  values ('f2f2f2f2-0000-0000-0000-00000000ca01', '2027-01-01', 900000)$$,
  'a user sets a limit for one cycle');
select throws_ok($$insert into public.category_cycle_limits (category_id, cycle_start, monthly_limit)
                   values ('f2f2f2f2-0000-0000-0000-00000000ca01', '2027-01-01', 1)$$, '23505', null,
  'one per category and cycle');
select throws_ok($$insert into public.category_cycle_limits (category_id, cycle_start, monthly_limit)
                   values ('f2f2f2f2-0000-0000-0000-00000000ca01', '2027-02-01', -1)$$, '23514', null,
  'a limit is 0 or more');
select throws_ok($$insert into public.category_cycle_limits (category_id, cycle_start, monthly_limit)
                   values ('f2f2f2f2-0000-0000-0000-00000000ca02', '2027-01-01', 1)$$, '23503', null,
  'not on another account''s category');
select lives_ok($$insert into public.forecast_dismissals (kind, ref, score) values ('limit', 'shop', 120000)$$,
  'a dismissal keeps its score');
select throws_ok($$insert into public.forecast_dismissals (kind, ref, score) values ('cut', 'shop', -1)$$, '23514', null,
  'a score is 0 or more');
select ok((select jsonb_array_length(public.export_my_data()->'oneCycleLimits') = 1),
  'the data download includes one-cycle limits');

-- ================================================================ user B
select set_config('request.jwt.claims', '{"sub":"f2f2f2f2-0000-0000-0000-000000000002","role":"authenticated"}', true);
select is((select count(*)::int from public.category_cycle_limits), 0, 'another account sees none of them');

-- ================================================================ category deleted
select set_config('request.jwt.claims', '{"sub":"f2f2f2f2-0000-0000-0000-000000000001","role":"authenticated"}', true);
delete from public.categories where id = 'f2f2f2f2-0000-0000-0000-00000000ca01';
select is((select count(*)::int from public.category_cycle_limits), 0, 'deleting the category deletes its one-cycle limits');

select * from finish();
rollback;
