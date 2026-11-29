-- Hourly schedule for the payday job (Edge Function cycle-rollover). Run once in the Supabase SQL
-- editor AFTER deploying the function and after cron/send-notifications.sql (it reuses that job's
-- secret from Vault), with your project ref in place of <PROJECT_REF>. Not a migration.
--
--   <PROJECT_REF>  the project's ref (Settings > General), as in https://<PROJECT_REF>.supabase.co

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('cycle-rollover') where exists (select 1 from cron.job where jobname = 'cycle-rollover');
select cron.schedule(
  'cycle-rollover',
  '15 * * * *',
  $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/cycle-rollover',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'send_notifications_cron_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
