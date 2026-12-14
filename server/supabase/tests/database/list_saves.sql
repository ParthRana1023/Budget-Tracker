-- Categories and Recurring items popups save in one transaction (20270101000000_audit_fixes.sql).
begin;

select plan(9);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'list-saves@example.com', '', now(), '{}'::jsonb, '{}'::jsonb),
       ('8d8d8d8d-8d8d-8d8d-8d8d-8d8d8d8d8d8d', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'someone-else@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);
insert into public.categories (id, user_id, name, type, monthly_limit)
values ('7c7c7c7c-0000-0000-0000-0000000000c1', '7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c', 'Snacks', 'flexible', 1000),
       ('8d8d8d8d-0000-0000-0000-0000000000c1', '8d8d8d8d-8d8d-8d8d-8d8d-8d8d8d8d8d8d', 'Theirs', 'flexible', 1000);
insert into public.recurring_items (id, user_id, name, amount, type, day_of_month)
values ('7c7c7c7c-0000-0000-0000-0000000000a1', '7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c', 'Gym', 5000, 'expense', 5);

set local role authenticated;
select set_config('request.jwt.claim.sub', '7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c', true);

-- ================================================================ categories
-- A bad insert (type 'weird') fails the whole call, so the rename before it is undone too.
select throws_ok(
  $$select public.save_categories(
      '[{"id": "7c7c7c7c-0000-0000-0000-0000000000c1", "patch": {"name": "Treats"}}]',
      '[{"name": "Bad", "type": "weird", "monthly_limit": 0}]')$$,
  '23514', null, 'a bad row fails the whole save');
select is((select name from public.categories where id = '7c7c7c7c-0000-0000-0000-0000000000c1'), 'Snacks',
  'the update in the failed save rolled back');

select lives_ok(
  $$select public.save_categories(
      '[{"id": "7c7c7c7c-0000-0000-0000-0000000000c1", "patch": {"name": "Treats", "monthly_limit": 2000, "icon": "x"}}]',
      '[{"name": "Books", "type": "flexible", "monthly_limit": 500, "user_id": "8d8d8d8d-8d8d-8d8d-8d8d-8d8d8d8d8d8d"}]')$$,
  'a good save goes through');
select is((select name || ' ' || monthly_limit || ' ' || coalesce(icon, '-') from public.categories
           where id = '7c7c7c7c-0000-0000-0000-0000000000c1'), 'Treats 2000 -',
  'listed columns change, others are ignored');
select is((select user_id::text from public.categories where name = 'Books'), '7c7c7c7c-7c7c-7c7c-7c7c-7c7c7c7c7c7c',
  'a new row always belongs to the caller');

-- RLS still applies: someone else's row is not touched.
select public.save_categories('[{"id": "8d8d8d8d-0000-0000-0000-0000000000c1", "patch": {"name": "Mine now"}}]', '[]');
reset role;
select is((select name from public.categories where id = '8d8d8d8d-0000-0000-0000-0000000000c1'), 'Theirs',
  'another user''s category is untouched');
set local role authenticated;

-- ================================================================ recurring items
-- A bad insert (amount 0) undoes the update and the delete in the same call.
select throws_ok(
  $$select public.save_recurring_items(
      '[{"id": "7c7c7c7c-0000-0000-0000-0000000000a1", "patch": {"amount": 6000}}]',
      array['7c7c7c7c-0000-0000-0000-0000000000a1'::uuid],
      '[{"id": "7c7c7c7c-0000-0000-0000-0000000000a2", "name": "Free", "amount": 0, "type": "expense", "day_of_month": 1}]')$$,
  '23514', null, 'a bad recurring row fails the whole save');
select is((select amount from public.recurring_items where name = 'Gym'), 5000::bigint,
  'the update and delete in the failed save rolled back');

select public.save_recurring_items(
  '[]', array['7c7c7c7c-0000-0000-0000-0000000000a1'::uuid],
  '[{"id": "7c7c7c7c-0000-0000-0000-0000000000a2", "name": "Rent", "amount": 90000, "type": "expense", "day_of_month": 1}]');
select is((select string_agg(name, ',') from public.recurring_items), 'Rent', 'delete and insert land together');

select * from finish();
rollback;
