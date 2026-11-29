-- Ledger tools (migration 20261201000000_ledger_tools): split expenses, bulk edit and their Undo.
begin;

select plan(14);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('77777777-7777-7777-7777-777777777777', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'ledger@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);

create temp table ids (k text primary key, id uuid);
grant all on ids to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.sub', '77777777-7777-7777-7777-777777777777', true);

with c as (
  insert into public.categories (user_id, name, type, monthly_limit)
  values ('77777777-7777-7777-7777-777777777777', 'Groceries', 'flexible', 0),
         ('77777777-7777-7777-7777-777777777777', 'Household', 'flexible', 0),
         ('77777777-7777-7777-7777-777777777777', 'Dining', 'flexible', 0)
  returning id, name
)
insert into ids select lower(name), id from c;
create temp view s as select split from public.transactions where note = 'DMart';

-- ================================================================ split
select lives_ok($$insert into public.transactions (user_id, type, amount, date, note, split)
  values ('77777777-7777-7777-7777-777777777777', 'expense', 100000, current_date, 'DMart',
          jsonb_build_array(jsonb_build_object('category_id', (select id from ids where k = 'groceries'), 'amount', 60000),
                            jsonb_build_object('category_id', (select id from ids where k = 'household'), 'amount', 40000)))$$,
  'a split expense saves');
select is((select category_id from public.transactions where note = 'DMart'), (select id from ids where k = 'groceries'),
  'category_id keeps the first part');
select throws_ok($$insert into public.transactions (user_id, type, amount, date, split)
  values ('77777777-7777-7777-7777-777777777777', 'expense', 100000, current_date,
          jsonb_build_array(jsonb_build_object('category_id', (select id from ids where k = 'groceries'), 'amount', 60000),
                            jsonb_build_object('category_id', (select id from ids where k = 'household'), 'amount', 30000)))$$,
  '23514', null, 'the parts must add up to the amount');
select throws_ok($$insert into public.transactions (user_id, type, amount, date, split)
  values ('77777777-7777-7777-7777-777777777777', 'expense', 100000, current_date,
          jsonb_build_array(jsonb_build_object('category_id', (select id from ids where k = 'groceries'), 'amount', 60000),
                            jsonb_build_object('category_id', (select id from ids where k = 'groceries'), 'amount', 40000)))$$,
  '23514', null, 'a category is used once');
select throws_ok($$insert into public.transactions (user_id, type, amount, date, split)
  values ('77777777-7777-7777-7777-777777777777', 'expense', 100000, current_date,
          jsonb_build_array(jsonb_build_object('category_id', gen_random_uuid(), 'amount', 60000),
                            jsonb_build_object('category_id', (select id from ids where k = 'groceries'), 'amount', 40000)))$$,
  'P0001', 'Category not found', 'parts use the user''s own categories');

-- A new amount rescales; the last part takes the rounding.
update public.transactions set amount = 99999 where note = 'DMart';
select is((select (split->0->>'amount') || '/' || (split->1->>'amount') from s), '59999/40000',
  'a new amount rescales the parts, the last absorbing the rounding');
update public.transactions set category_id = (select id from ids where k = 'dining') where note = 'DMart';
select is((select split from s), null, 'a new category ends the split');

-- ================================================================ bulk edit
update public.transactions
   set split = jsonb_build_array(jsonb_build_object('category_id', (select id from ids where k = 'groceries'), 'amount', 59999),
                                 jsonb_build_object('category_id', (select id from ids where k = 'household'), 'amount', 40000))
 where note = 'DMart';
insert into public.transactions (user_id, type, amount, date, note, category_id, payment_method)
values ('77777777-7777-7777-7777-777777777777', 'expense', 45000, current_date, 'Pizza', (select id from ids where k = 'groceries'), 'cash');
create temp table undo as select public.bulk_set_category(
  (select array_agg(id) from public.transactions), (select id from ids where k = 'dining')) as rows;
select is((select count(*)::int from public.transactions where category_id = (select id from ids where k = 'dining') and split is null),
  2, 'bulk move: both moved, the split gone');
select lives_ok($$select public.restore_fields((select rows from undo))$$, 'restore_fields runs');
select is((select jsonb_array_length(split) from s), 2, 'Undo brings the split back');
select is((select category_id from public.transactions where note = 'Pizza'), (select id from ids where k = 'groceries'),
  'Undo brings the category back');

select public.bulk_set_method((select array_agg(id) from public.transactions), 'upi');
select is((select count(*)::int from public.transactions where payment_method = 'upi'), 2, 'bulk method');

create temp table gone as select public.bulk_delete((select array_agg(id) from public.transactions)) as rows;
select is((select count(*)::int from public.transactions), 0, 'bulk delete');
select public.restore_rows((select rows from gone));
select is((select (count(*), sum(amount))::text from public.transactions), '(2,144999)', 'Undo brings them back');

select * from finish();
rollback;
