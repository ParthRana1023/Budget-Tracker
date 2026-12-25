-- Install only after reviewing the deployment's retention obligations and legal holds.
create extension if not exists pg_cron;
select cron.unschedule('expire-unreviewed-bank-drafts')
where exists (select 1 from cron.job where jobname = 'expire-unreviewed-bank-drafts');
select cron.schedule(
  'expire-unreviewed-bank-drafts', '37 2 * * *',
  $$select public.purge_expired_pending_bank_drafts();$$
);
