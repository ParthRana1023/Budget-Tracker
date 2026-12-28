-- v10 bank SMS drafts: token, ingest (new / duplicate / card match / bad token), log, dismiss, RLS.
begin;

select plan(28);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
select u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u || '@example.com', '', now(), '{}'::jsonb, '{}'::jsonb
from (values ('7a7a7a7a-7a7a-7a7a-7a7a-7a7a7a7a7a7a'::uuid), ('7b7b7b7b-7b7b-7b7b-7b7b-7b7b7b7b7b7b'::uuid)) as t(u);

insert into public.credit_cards (id, user_id, name, statement_day, due_day, last4)
values ('7a000000-0000-0000-0000-0000000000c1', '7a7a7a7a-7a7a-7a7a-7a7a-7a7a7a7a7a7a', 'Regalia', 5, 25, '4321');

insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values
  ('7a7a7a7a-7a7a-7a7a-7a7a-7a7a7a7a7a7a', 'https://push.example.com/bank-owner', 'pk', 'au'),
  ('7b7b7b7b-7b7b-7b7b-7b7b-7b7b7b7b7b7b', 'https://push.example.com/other-user', 'pk', 'au');

create temp table tok (t text);
grant all on tok to authenticated, anon;

-- ===== Token =====
set local role anon;
select throws_ok($$select public.create_ingest_token()$$, '42501', null, 'anon cannot create a token');

set local role authenticated;
select set_config('request.jwt.claim.sub', '7a7a7a7a-7a7a-7a7a-7a7a-7a7a7a7a7a7a', true);
select throws_ok($$select public.create_ingest_token()$$, '42501', null, 'authenticated callers must use the consent RPC');
insert into tok select public.set_bank_sms_privacy(true, 'bank-sms-v1');
select ok((select allowed from public.privacy_choices where purpose = 'bank_sms'), 'opt-in records its notice version');
select matches((select t from tok), '^sf_[0-9a-f]{64}$', 'token is sf_ + 64 hex');
select is((select count(*)::int from public.ingest_tokens), 1, 'owner sees their token row');
select is((select token_hash from public.ingest_tokens),
  encode(sha256(convert_to((select t from tok), 'UTF8')), 'hex'), 'only the hash is stored');

-- ===== Ingest (anon, like the route) =====
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select is(public.ingest_bank_sms((select t from tok),
  '{"kind":"debit","amount":45000,"currency":"INR","payee":"SWIGGY","last4":"1234","upi_ref":"634512345678","sms_date":"2026-12-10","raw":"Sent Rs.450","dedupe_key":"upi:634512345678"}'),
  'new', 'first SMS makes a draft');
select is(public.ingest_bank_sms((select t from tok),
  '{"kind":"debit","amount":45000,"currency":"INR","dedupe_key":"upi:634512345678"}'),
  'duplicate', 'same key again is a duplicate');
select is(public.ingest_bank_sms((select t from tok),
  '{"kind":"debit","amount":129900,"currency":"INR","payee":"AMAZON","last4":"4321","sms_date":"2026-12-08","dedupe_key":"sms:aaaa"}'),
  'new', 'card SMS makes a draft');
select throws_ok($$select public.ingest_bank_sms('sf_' || repeat('0', 64), '{"kind":"debit","amount":1,"currency":"INR","dedupe_key":"x"}')$$,
  '28000', 'invalid_token', 'unknown token refused');
select throws_ok($$select public.ingest_bank_sms('nope', '{}')$$, '28000', 'invalid_token', 'malformed token refused the same way');
select throws_ok($$select public.ingest_bank_sms((select t from tok), '{"kind":"debit","amount":0,"currency":"INR","dedupe_key":"z"}')$$,
  '23514', null, 'zero amount refused by the table check');
select is((select count(*)::int from public.bank_drafts), 0, 'anon sees no drafts');

reset role;
select is((select count(*)::int from public.notification_deliveries
  where user_id = '7a7a7a7a-7a7a-7a7a-7a7a-7a7a7a7a7a7a' and preference = 'notices'),
  2, 'each new bank message queues a delivery; a duplicate does not');
select is((select count(*)::int from public.notification_deliveries
  where user_id = '7b7b7b7b-7b7b-7b7b-7b7b-7b7b7b7b7b7b'), 0, 'the other account receives nothing');
select ok((select bool_and(payload->>'body' = 'A bank message is ready to review in SaveFirst.')
  from public.notification_deliveries where user_id = '7a7a7a7a-7a7a-7a7a-7a7a-7a7a7a7a7a7a'),
  'the push preview contains no bank message details');

-- ===== Owner view =====
set local role authenticated;
select set_config('request.jwt.claim.sub', '7a7a7a7a-7a7a-7a7a-7a7a-7a7a7a7a7a7a', true);
select is((select kind || ':' || coalesce(card_id::text, '-') from public.bank_drafts where dedupe_key = 'sms:aaaa'),
  'card:7a000000-0000-0000-0000-0000000000c1', 'last 4 digits matched to the saved card');
select is((select kind from public.bank_drafts where dedupe_key = 'upi:634512345678'), 'debit', 'unmatched last 4 stays a debit');
select ok((select raw is null from public.bank_drafts where dedupe_key = 'upi:634512345678'), 'pending drafts never retain raw SMS');
select isnt((select last_used_at from public.ingest_tokens), null, 'token last used is recorded');

-- ===== Log, dismiss, undo =====
insert into public.transactions (id, user_id, amount, type, date, source, external_id)
values ('7a000000-0000-0000-0000-0000000000f1', '7a7a7a7a-7a7a-7a7a-7a7a-7a7a7a7a7a7a', 45000, 'expense', '2026-12-10', 'sms', 'sms:upi:634512345678');
select lives_ok($$select public.log_bank_draft((select id from public.bank_drafts where dedupe_key = 'upi:634512345678'), '7a000000-0000-0000-0000-0000000000f1')$$,
  'log marks the draft');
select is((select status || ':' || coalesce(raw, 'null') from public.bank_drafts where dedupe_key = 'upi:634512345678'),
  'logged:null', 'logged draft drops the SMS text');
select lives_ok($$select public.dismiss_bank_draft((select id from public.bank_drafts where dedupe_key = 'sms:aaaa'))$$, 'dismiss');
select lives_ok($$select public.dismiss_bank_draft((select id from public.bank_drafts where dedupe_key = 'sms:aaaa'), false)$$, 'undo dismiss');
select is((select status from public.bank_drafts where dedupe_key = 'sms:aaaa'), 'new', 'undo brings it back');
select ok((public.export_my_data()->'bankDrafts'->0) ? 'kind' and not ((public.export_my_data()->'bankDrafts'->0) ? 'dedupe_key'),
  'account export returns structured bank drafts without internal keys');
select public.set_bank_sms_privacy(false, 'bank-sms-v1');
select throws_ok($$select public.ingest_bank_sms((select t from tok), '{}')$$, '28000', 'invalid_token', 'withdrawal revokes the token');

-- ===== Another user =====
select set_config('request.jwt.claim.sub', '7b7b7b7b-7b7b-7b7b-7b7b-7b7b7b7b7b7b', true);
select is((select count(*)::int from public.bank_drafts) + (select count(*)::int from public.ingest_tokens), 0,
  'other users see no drafts or tokens');

select * from finish();
rollback;
