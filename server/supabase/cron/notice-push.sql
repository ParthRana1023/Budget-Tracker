-- Run after installing send-notifications.sql. Substitute the same project ref here.
-- This job only delivers queued notice pushes. The hourly send-notifications job still scans for them.
select cron.unschedule('send-notice-push') where exists (select 1 from cron.job where jobname = 'send-notice-push');
select cron.schedule('send-notice-push', '* * * * *', $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/send-notifications?notices=1',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'send_notifications_cron_secret')
    ),
    body := '{}'::jsonb
  );
$$);
