-- Credit cards (migration 20261127000000_card_tracker, rewritten for handoff v4).
begin;

select plan(28);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('44444444-4444-4444-4444-444444444444', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'cards@example.com', '', now(), '{}'::jsonb, '{}'::jsonb),
       ('55555555-5555-5555-5555-555555555555', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'other-cards@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);

create temp table ids (k text primary key, id uuid);
grant all on ids to authenticated;

set local role authenticated;
-- The other user's card, to try to borrow.
select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555555', true);
with c as (
  insert into public.credit_cards (name, statement_day, due_day) values ('Theirs', 1, 18) returning id
)
insert into ids select 'theirs', id from c;

select set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', true);
select is((select count(*)::int from public.credit_cards), 0, 'another user''s cards are not visible');

-- ================================================================ no card yet
select throws_ok($$insert into public.transactions (user_id, type, amount, date, note, payment_method)
                   values ('44444444-4444-4444-4444-444444444444', 'expense', 100, '2026-11-09', 'No card', 'credit_card')$$,
  'P0001', 'Choose which card this was on', 'with no card, card spend is refused');

-- ================================================================ one card
with c as (
  insert into public.credit_cards (name, statement_day, due_day, opening_balance)
  values ('HDFC Regalia', 20, 5, 1250000) returning id
)
insert into ids select 'hdfc', id from c;
select throws_ok($$insert into public.credit_cards (name, statement_day, due_day) values ('hdfc regalia', 1, 1)$$,
  '23505', null, 'card names are unique, ignoring case');
select throws_ok($$insert into public.credit_cards (name, statement_day, due_day) values ('Bad day', 30, 1)$$,
  '23514', null, 'days are 1-28 or 31');

insert into public.transactions (user_id, type, amount, date, note, payment_method)
values ('44444444-4444-4444-4444-444444444444', 'expense', 50000, '2026-11-10', 'Dinner', 'credit_card'),
       ('44444444-4444-4444-4444-444444444444', 'expense', 20000, '2026-11-11', 'Chai', 'upi');
select is((select card_id from public.transactions where note = 'Dinner'), (select id from ids where k = 'hdfc'),
  'with one card, card spend gets it');
select is((select card_id from public.transactions where note = 'Chai'), null, 'other spend gets no card');

insert into public.transactions (user_id, type, amount, date, note)
values ('44444444-4444-4444-4444-444444444444', 'card_payment', 50000, '2026-11-30', 'Paid from savings');
select is((select card_id from public.transactions where type = 'card_payment'), (select id from ids where k = 'hdfc'),
  'with one card, a card payment gets it');
select throws_ok($$insert into public.transactions (user_id, type, amount, date, category_id)
                   values ('44444444-4444-4444-4444-444444444444', 'card_payment', 100, '2026-11-30',
                           (select id from public.categories where name = 'Groceries'))$$,
  '23514', null, 'a card payment has no category');

update public.transactions set payment_method = 'upi' where note = 'Dinner';
select is((select card_id from public.transactions where note = 'Dinner'), null, 'switched to UPI, the card is dropped');
update public.transactions set payment_method = 'credit_card' where note = 'Dinner';

select throws_ok($$insert into public.transactions (user_id, type, amount, date, payment_method, card_id)
                   values ('44444444-4444-4444-4444-444444444444', 'expense', 100, '2026-11-12', 'credit_card',
                           (select id from ids where k = 'theirs'))$$,
  'P0001', 'Unknown card', 'another user''s card is refused');

-- ================================================================ two cards
with c as (
  insert into public.credit_cards (name, statement_day, due_day) values ('Axis Ace', 1, 18) returning id
)
insert into ids select 'axis', id from c;
select throws_ok($$insert into public.transactions (user_id, type, amount, date)
                   values ('44444444-4444-4444-4444-444444444444', 'card_payment', 100, '2026-11-30')$$,
  'P0001', 'Choose which card this bill was for', 'with two cards, a card payment must name one');
select throws_ok($$insert into public.transactions (user_id, type, amount, date, note, payment_method)
                   values ('44444444-4444-4444-4444-444444444444', 'expense', 30000, '2026-11-12', 'Fuel', 'credit_card')$$,
  'P0001', 'Choose which card this was on', 'with two cards, card spend must name one');
select throws_ok($$update public.transactions set payment_method = 'credit_card' where note = 'Chai'$$,
  'P0001', 'Choose which card this was on', 'with two cards, switching an entry to credit card needs a card');
select throws_ok($$insert into public.recurring_items (user_id, name, amount, type, day_of_month, payment_method)
                   values ('44444444-4444-4444-4444-444444444444', 'Fuel', 30000, 'expense', 12, 'credit_card')$$,
  'P0001', 'Choose which card this was on', 'with two cards, a credit-card recurring item must name one');
select is(public.import_transactions(jsonb_build_array(
  jsonb_build_object('date', '2026-11-13', 'type', 'expense', 'amount', 40000, 'note', 'Imported fuel',
                     'payment_method', 'credit_card', 'card_id', (select id from ids where k = 'axis')))),
  '{"added": 1, "duplicates": 0, "cards": 0}'::jsonb, 'import takes a card for card spend');
select is((select card_id from public.transactions where note = 'Imported fuel'), (select id from ids where k = 'axis'),
  'the imported entry is on that card');
select throws_ok($$select public.import_transactions('[{"date": "2026-11-14", "type": "expense", "amount": 100, "payment_method": "credit_card"}]')$$,
  'P0001', 'Choose which card this was on', 'import of card spend without a card stops, with two cards');
select throws_ok($$select public.import_transactions('[{"date": "2026-11-14", "type": "expense", "amount": 100, "payment_method": "credit_card", "card_id": "nope"}]')$$,
  'P0001', 'Unknown card', 'a malformed card id is refused');
select is(public.import_transactions(
  '[{"date": "2026-11-15", "type": "expense", "amount": 700, "note": "On a new card", "payment_method": "credit_card", "card_new": "n1"}]',
  '[{"key": "n1", "name": "Amex Gold", "statement_day": 10, "due_day": 28}]'),
  '{"added": 1, "duplicates": 0, "cards": 1}'::jsonb, 'import can add a card and put entries on it');
select is((select c.name from public.transactions t join public.credit_cards c on c.id = t.card_id where t.note = 'On a new card'),
  'Amex Gold', 'the entry is on the new card');
select throws_ok($$select public.import_transactions('[{"date": "2026-11-15", "type": "expense", "amount": 1, "payment_method": "credit_card", "card_new": "nope"}]')$$,
  'P0001', 'Unknown card', 'a new-card key that wasn''t sent is refused');

-- A recurring bill on Axis: its posted entry takes the item's card.
with r as (
  insert into public.recurring_items (user_id, name, amount, type, day_of_month, payment_method, card_id)
  values ('44444444-4444-4444-4444-444444444444', 'Gym', 150000, 'expense', 10, 'credit_card', (select id from ids where k = 'axis'))
  returning id
)
insert into ids select 'gym', id from r;
insert into public.transactions (user_id, type, amount, date, note, external_id)
values ('44444444-4444-4444-4444-444444444444', 'expense', 150000, '2026-11-10', 'Gym',
        'recurring:' || (select id from ids where k = 'gym') || ':2026-11-10');
select is((select payment_method || ':' || (card_id = (select id from ids where k = 'axis'))
             from public.transactions where note = 'Gym'), 'credit_card:true',
  'a posted recurring entry takes the item''s method and card');

-- ================================================================ archive
update public.credit_cards set archived_at = now() where id = (select id from ids where k = 'axis');
select lives_ok($$insert into public.credit_cards (name, statement_day, due_day) values ('Axis Ace', 5, 25)$$,
  'an archived card''s name can be used again');
select is((select count(*)::int from public.transactions where card_id = (select id from ids where k = 'axis')), 2,
  'an archived card keeps its history');
select lives_ok($$insert into public.transactions (user_id, type, amount, date, note, payment_method, card_id)
                  values ('44444444-4444-4444-4444-444444444444', 'expense', 100, '2026-11-15', 'Late entry', 'credit_card',
                          (select id from ids where k = 'axis'))$$,
  'an archived card can still be named explicitly');
delete from public.credit_cards where id = (select id from ids where k = 'hdfc');
select is((select count(*)::int from public.credit_cards where id = (select id from ids where k = 'hdfc')), 1,
  'cards can''t be deleted, only archived');

-- ================================================================ settings and download
select public.update_preferences('{"push_cards": false}');
select is((select push_cards from public.user_settings), false, 'Card bills push can be turned off');
select is(jsonb_array_length(public.export_my_data()->'cards'), 4, 'the download includes the cards (one added by the import)');

select * from finish();
rollback;
