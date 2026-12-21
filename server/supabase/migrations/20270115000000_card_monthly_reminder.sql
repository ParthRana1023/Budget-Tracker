alter table public.credit_cards add column if not exists reminder_day smallint
  check (reminder_day between 1 and 31);
