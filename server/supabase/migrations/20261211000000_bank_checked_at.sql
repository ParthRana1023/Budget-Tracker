-- SaveFirst v5 (2026-12-02): when the bank figure was entered. Re-runnable.
--
-- The gap with the bank compares the bank figure with the entries the bank had seen: dated before
-- bank_date, or on it and logged by bank_checked_at. Entries logged after a check no longer show
-- as a gap.

alter table public.user_settings add column if not exists bank_checked_at timestamptz;
-- Checks saved before this: the last settings change is the best guess at when.
update public.user_settings set bank_checked_at = updated_at
 where bank_date is not null and bank_checked_at is null;

create or replace function public.set_bank_figure(p_amount bigint, p_date date)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_as_of date;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select balance_as_of into v_as_of from public.user_settings where user_id = auth.uid() for update;
  if v_as_of is null then raise exception 'Add your balance first.'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter the balance your bank shows.'; end if;
  if p_date is null or p_date > current_date + 1 then raise exception 'Pick a day up to today.'; end if;
  if p_date < v_as_of then raise exception 'Pick a day on or after your balance date.'; end if;
  update public.user_settings
     set bank_amount = p_amount, bank_date = p_date, bank_checked_at = now(), updated_at = now()
   where user_id = auth.uid();
end;
$$;
grant execute on function public.set_bank_figure(bigint, date) to authenticated;
