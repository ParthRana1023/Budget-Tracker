-- SaveFirst v5 Phase 0b (plans/v5-handoff-plan.md): entries may be dated in the previous cycle;
-- anything older is locked. Re-runnable.
--
-- Approach A: once a cycle's leftover was placed at payday (apply_cycle_rollover), that split is
-- never redone. A later add, edit or delete in that cycle changes this cycle's safe to spend by the
-- same amount instead. The app works the difference out (rollover.mjs lastCycleChange) by building
-- the old cycle twice, from its entries now and from the entries as they were at payday, with the
-- same categories, plan and recurring items, so only entry changes count. That snapshot is stored
-- here (cycle_rollovers.entries).
--
-- The lock: the previous cycle starts the day after the second-latest rollover's cycle_end, so an
-- entry dated on or before that day can't be added, changed or deleted by the user. With fewer
-- than two rollovers (a new account) nothing is locked. Jobs (no signed-in user) and account
-- deletion are not checked. Payday's own carry and savings rows can't be changed by the user either: changing
-- them would move money between the two cycles without anything being spent.
begin;

-- ---------------------------------------------------------------- the payday snapshot
alter table public.cycle_rollovers add column if not exists entries jsonb not null default '[]'::jsonb;

-- Rows that can bear on a cycle: its own dates plus early pay and carry dated up to 6 days before
-- its first day. Cycles are at most about two months long, so 70 days before its last day covers
-- them; extra older rows are ignored by the model.
create or replace function public.cycle_entries(p_user uuid, p_cycle_end date)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.date, t.created_at), '[]'::jsonb)
    from transactions t
   where t.user_id = p_user and t.date between p_cycle_end - 70 and p_cycle_end
$$;
revoke execute on function public.cycle_entries(uuid, date) from public, anon, authenticated;
grant execute on function public.cycle_entries(uuid, date) to service_role;

-- Rollovers made before this migration: their snapshot is today's entries, so nothing changes.
update public.cycle_rollovers r
   set entries = public.cycle_entries(r.user_id, r.cycle_end)
 where r.entries = '[]'::jsonb;

-- Same as 20261202000000_cycle_rollover, plus: the cycle's entries (with payday's own rows) are
-- kept on the rollover.
create or replace function public.apply_cycle_rollover(
  p_user uuid,
  p_cycle_end date,
  p_leftover bigint,
  p_carried bigint,
  p_saved bigint,
  p_goals jsonb,
  p_rule_source text,
  p_limits jsonb default '[]'::jsonb,
  p_note text default null
)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  g jsonb;
  v_tx uuid;
  v_n int := 0;
begin
  if p_leftover < 0 or p_carried < 0 or p_saved < 0
     or exists (select 1 from jsonb_array_elements(coalesce(p_goals, '[]'::jsonb)) e where (e->>'amount')::bigint <= 0)
     or p_carried + p_saved + coalesce((select sum((e->>'amount')::bigint) from jsonb_array_elements(coalesce(p_goals, '[]'::jsonb)) e), 0) <> p_leftover then
    raise exception 'The leftover doesn''t add up';
  end if;

  insert into cycle_rollovers (user_id, cycle_end, leftover, carried, saved, to_goals, rule_source)
  values (p_user, p_cycle_end, p_leftover, p_carried, p_saved, coalesce(p_goals, '[]'::jsonb), p_rule_source)
  on conflict (user_id, cycle_end) do nothing;
  if not found then return false; end if;

  if p_carried > 0 then
    insert into transactions (user_id, type, amount, date, counts_from, note, source)
    values (p_user, 'carry_over', p_carried, p_cycle_end, p_cycle_end + 1, p_note, 'rollover');
  end if;
  if p_saved > 0 then
    insert into transactions (user_id, type, amount, date, note, source)
    values (p_user, 'savings_transfer', p_saved, p_cycle_end, p_note, 'rollover');
  end if;
  for g in select x from jsonb_array_elements(coalesce(p_goals, '[]'::jsonb)) x loop
    if not exists (select 1 from savings_goals where id = (g->>'goal_id')::uuid and user_id = p_user) then
      raise exception 'Goal not found';
    end if;
    insert into transactions (user_id, type, amount, date, note, source)
    values (p_user, 'savings_transfer', (g->>'amount')::bigint, p_cycle_end, p_note, 'rollover')
    returning id into v_tx;
    insert into goal_contributions (user_id, goal_id, transaction_id, amount, date)
    values (p_user, (g->>'goal_id')::uuid, v_tx, (g->>'amount')::bigint, p_cycle_end);
  end loop;

  update categories c
     set monthly_limit = (l->>'monthly_limit')::bigint
    from jsonb_array_elements(coalesce(p_limits, '[]'::jsonb)) l
   where c.id = (l->>'category_id')::uuid and c.user_id = p_user and (l->>'monthly_limit')::bigint >= 0;
  get diagnostics v_n = row_count;
  update cycle_rollovers set limits_applied = v_n, entries = cycle_entries(p_user, p_cycle_end)
   where user_id = p_user and cycle_end = p_cycle_end;
  return true;
end;
$$;
revoke execute on function public.apply_cycle_rollover(uuid, date, bigint, bigint, bigint, jsonb, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.apply_cycle_rollover(uuid, date, bigint, bigint, bigint, jsonb, text, jsonb, text) to service_role;

-- ---------------------------------------------------------------- the lock
-- The last locked day for a user (the second-latest rollover's cycle_end), or null.
create or replace function public.locked_through(p_user uuid)
returns date
language sql
stable
security invoker
set search_path = public
as $$
  select cycle_end from cycle_rollovers where user_id = p_user order by cycle_end desc offset 1 limit 1
$$;
grant execute on function public.locked_through(uuid) to authenticated, service_role;

create or replace function public.guard_locked_entries()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_lock date;
begin
  -- Jobs (service role) run without a signed-in user; delete_my_account sets savefirst.bypass.
  if auth.uid() is null or current_setting('savefirst.bypass', true) = 'on' then return coalesce(new, old); end if;
  if tg_op <> 'INSERT' and old.source = 'rollover' then
    raise exception 'Payday''s leftover entries can''t be changed';
  end if;
  v_lock := locked_through(coalesce(new.user_id, old.user_id));
  -- By the day an entry counts from: early pay dated just before last cycle belongs to it.
  if v_lock is not null
     and ((tg_op <> 'DELETE' and coalesce(new.counts_from, new.date) <= v_lock)
          or (tg_op <> 'INSERT' and coalesce(old.counts_from, old.date) <= v_lock)) then
    raise exception 'Entries before last cycle can''t be changed';
  end if;
  return coalesce(new, old);
end;
$$;
drop trigger if exists transactions_guard_locked on public.transactions;
create trigger transactions_guard_locked before insert or update or delete on public.transactions
  for each row execute procedure public.guard_locked_entries();

-- Same as 20261119000000_cycle_settings, plus: the cascade passes the lock.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  perform set_config('savefirst.bypass', 'on', true);
  delete from auth.users where id = auth.uid();
  perform set_config('savefirst.bypass', 'off', true);
end;
$$;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

commit;
