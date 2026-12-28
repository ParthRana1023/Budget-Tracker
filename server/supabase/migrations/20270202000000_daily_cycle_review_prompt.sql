begin;

alter table public.user_settings add column if not exists cycle_review_prompted_on date;

-- Claim the automatic prompt once per account and local calendar day, even across tabs and devices.
create or replace function public.claim_cycle_review_prompt(p_cycle_end date)
returns boolean
language sql
security invoker
set search_path = public
as $$
  with claimed as (
    update user_settings s
       set cycle_review_prompted_on = (statement_timestamp() at time zone s.timezone)::date
     where s.user_id = auth.uid()
       and (s.cycle_review_prompted_on is null
         or s.cycle_review_prompted_on < (statement_timestamp() at time zone s.timezone)::date)
       and exists (
         select 1 from cycle_rollovers r
          where r.user_id = s.user_id and r.cycle_end = p_cycle_end and r.rule_source = 'pending'
       )
     returning 1
  )
  select exists (select 1 from claimed);
$$;

revoke execute on function public.claim_cycle_review_prompt(date) from public, anon;
grant execute on function public.claim_cycle_review_prompt(date) to authenticated;

commit;
