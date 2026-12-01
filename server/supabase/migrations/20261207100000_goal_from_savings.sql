-- SaveFirst v5 (2026-12-02): add money to a goal from savings already held (earlier cycles).
-- Re-runnable.
--
-- record_goal_contribution gains p_from: 'cycle' (default, as before: a savings transfer that
-- counts toward this cycle's savings, and above the save-first amount comes off safe to spend)
-- or 'held' (savings from earlier cycles moved into the goal: a savings transfer with source
-- 'held_savings', shown in the ledger but leaving this cycle's figures and safe to spend alone).

drop function if exists public.record_goal_contribution(uuid, bigint, date, text);
create or replace function public.record_goal_contribution(
  p_goal_id uuid,
  p_amount bigint,
  p_date date default current_date,
  p_note text default null,
  p_from text default 'cycle'
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_tx uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Contribution must be positive'; end if;
  if coalesce(p_from, '') not in ('cycle', 'held') then raise exception 'Choose where the money comes from'; end if;
  if not exists (
    select 1 from public.savings_goals
    where id = p_goal_id and user_id = auth.uid()
  ) then
    raise exception 'Savings goal not found';
  end if;

  insert into public.transactions(user_id, amount, type, date, note, source)
  values(auth.uid(), p_amount, 'savings_transfer', coalesce(p_date, current_date), p_note,
         case when p_from = 'held' then 'held_savings' else 'manual' end)
  returning id into v_tx;

  insert into public.goal_contributions(user_id, goal_id, transaction_id, amount, date)
  values(auth.uid(), p_goal_id, v_tx, p_amount, coalesce(p_date, current_date));
end;
$$;
grant execute on function public.record_goal_contribution(uuid, bigint, date, text, text) to authenticated;
