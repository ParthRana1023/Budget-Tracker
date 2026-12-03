-- v6 Phase 4 (plans/v6-handoff-plan.md D6): the ledger's order within a day.
--
-- day_pos: an entry's place among its day's entries, from 1. Null = never placed: those sit above
-- the placed ones, newest first (client/src/lib/dayOrder.mjs). It moves no money, so it isn't one
-- of the fields "Edited after payday" looks at.
alter table public.transactions add column if not exists day_pos int;

-- reorder_day: p_ids, in their new order, become positions 1..n on p_date. Every id must be the
-- caller's entry dated p_date, once. Entries of that day left out keep their place. The lock
-- (guard_locked_entries) refuses closed cycles and payday's own rows, so the whole call fails.
create or replace function public.reorder_day(p_date date, p_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_n int := coalesce(array_length(p_ids, 1), 0);
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if v_n = 0 then return; end if;
  if (select count(distinct i) from unnest(p_ids) as i) <> v_n then
    raise exception 'Each entry can appear once';
  end if;
  if (select count(*) from transactions where id = any(p_ids) and user_id = v_user and date = p_date) <> v_n then
    raise exception 'Entry not found';
  end if;
  update transactions t set day_pos = x.pos
    from unnest(p_ids) with ordinality as x(id, pos)
   where t.id = x.id and t.day_pos is distinct from x.pos::int;
end;
$$;
grant execute on function public.reorder_day(date, uuid[]) to authenticated;
