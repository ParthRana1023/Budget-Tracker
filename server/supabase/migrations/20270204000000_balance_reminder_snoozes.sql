begin;

alter table public.user_settings
  add column if not exists bank_reminder_snoozed_until date,
  add column if not exists cash_reminder_snoozed_until date;

commit;
