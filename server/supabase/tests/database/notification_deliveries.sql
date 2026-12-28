begin;
select plan(7);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('55555555-5555-5555-5555-555555555555', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'delivery@example.com', '', now(), '{}'::jsonb, '{}'::jsonb);
insert into public.push_subscriptions (id, user_id, endpoint, p256dh, auth)
values ('66666666-6666-6666-6666-666666666666', '55555555-5555-5555-5555-555555555555', 'https://push.example.com/phone', 'pk', 'au');

select is(public.queue_notification('55555555-5555-5555-5555-555555555555', 'bill', array['rent'],
  '[{"preference":"bills","channel":"email","payload":{}},
    {"preference":"bills","channel":"push","subscription_id":"66666666-6666-6666-6666-666666666666","payload":{}}]'),
  true, 'one reminder queues both destinations');
select is((select count(*)::int from public.notification_deliveries), 2, 'each destination has a separate delivery');

select is(public.queue_notification('55555555-5555-5555-5555-555555555555', 'bill', array['rent'],
  '[{"preference":"bills","channel":"email","payload":{}}]'), false, 'duplicate runs cannot queue the same reminder');

insert into public.notification_log (user_id, kind, ref)
values ('55555555-5555-5555-5555-555555555555', 'weekly', 'old');
select is(public.queue_notification('55555555-5555-5555-5555-555555555555', 'weekly', array['old'],
  '[{"preference":"weekly","channel":"email","payload":{}}]'), false, 'legacy sends still deduplicate');

select throws_ok($$select public.queue_notification('55555555-5555-5555-5555-555555555555', 'bill', array['bad'],
  '[{"preference":"bills","channel":"email"}]')$$, '23502', null, 'a bad delivery aborts the queue transaction');
select is((select count(*)::int from public.notification_log where ref = 'bad'), 0, 'an aborted queue releases the reminder marker');

delete from public.push_subscriptions where id = '66666666-6666-6666-6666-666666666666';
select is((select channel from public.notification_deliveries), 'email', 'unsubscribing removes only that device delivery');

select * from finish();
rollback;
