begin;

alter table public.cycle_reviews add column if not exists allocation_chosen boolean not null default true;
alter table public.cycle_rollovers add column if not exists leftover_currency text;
alter table public.cycle_rollovers drop constraint if exists cycle_rollovers_rule_source_check;
alter table public.cycle_rollovers add constraint cycle_rollovers_rule_source_check
  check (rule_source in ('review', 'last', 'default')
    or (rule_source = 'pending' and leftover > 0 and leftover_currency is not null
      and carried = 0 and saved = 0 and to_goals = '[]'::jsonb));

-- A reviewed carry can count in a later cycle when the user comes back after payday.
alter table public.transactions drop constraint if exists transactions_counts_from_check;
alter table public.transactions add constraint transactions_counts_from_check
  check (counts_from is null
    or (type = 'income' and counts_from > date and counts_from <= date + 5)
    or (type = 'carry_over' and (counts_from = date + 1
      or (source is not distinct from 'rollover' and counts_from > date))));

create or replace function public.guard_locked_entries()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_lock date;
begin
  if auth.uid() is null or current_setting('savefirst.bypass', true) = 'on' then return coalesce(new, old); end if;
  if tg_op <> 'INSERT' and old.source = 'rollover' then
    raise exception 'Payday''s leftover entries can''t be changed';
  end if;
  if tg_op <> 'DELETE' and new.type = 'carry_over' and new.counts_from > new.date + 1 then
    raise exception 'Use the cycle review to carry leftover forward';
  end if;
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'trip_id' - 'updated_at') = (to_jsonb(old) - 'trip_id' - 'updated_at') then
    return new;
  end if;
  v_lock := locked_through(coalesce(new.user_id, old.user_id));
  if v_lock is not null
     and ((tg_op <> 'DELETE' and coalesce(new.counts_from, new.date) <= v_lock)
          or (tg_op <> 'INSERT' and coalesce(old.counts_from, old.date) <= v_lock)) then
    raise exception 'Entries before last cycle can''t be changed';
  end if;
  return coalesce(new, old);
end;
$$;

create or replace function public.cycle_entries(p_user uuid, p_cycle_end date)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.date, t.created_at), '[]'::jsonb)
    from transactions t
   where t.user_id = p_user and (t.date between p_cycle_end - 70 and p_cycle_end
     or (t.type = 'carry_over' and t.counts_from between p_cycle_end - 70 and p_cycle_end))
$$;

create or replace function public.hold_cycle_leftover(
  p_user uuid, p_cycle_end date, p_leftover bigint, p_currency text, p_limits jsonb
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
  v_limits_applied int;
begin
  if exists (select 1 from cycle_reviews where user_id = p_user and cycle_end = p_cycle_end and allocation_chosen) then
    return;
  end if;
  insert into cycle_rollovers (user_id, cycle_end, leftover, leftover_currency, rule_source, entries)
  values (p_user, p_cycle_end, p_leftover, p_currency, 'pending', cycle_entries(p_user, p_cycle_end))
  on conflict (user_id, cycle_end) do nothing
  returning id into v_id;
  if not found then return; end if;

  update categories c set monthly_limit = (l->>'monthly_limit')::bigint
    from jsonb_array_elements(coalesce(p_limits, '[]'::jsonb)) l
   where c.id = (l->>'category_id')::uuid and c.user_id = p_user and (l->>'monthly_limit')::bigint >= 0;
  get diagnostics v_limits_applied = row_count;
  update cycle_rollovers set limits_applied = v_limits_applied where id = v_id;
end;
$$;

revoke execute on function public.hold_cycle_leftover(uuid, date, bigint, text, jsonb) from public, anon, authenticated;
grant execute on function public.hold_cycle_leftover(uuid, date, bigint, text, jsonb) to service_role;

create or replace function public.allocate_cycle_leftover(
  p_cycle_end date, p_carry bigint, p_savings bigint, p_goals jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  r cycle_rollovers%rowtype;
  v_today date;
  v_entry transactions%rowtype;
  v_entries jsonb := '[]'::jsonb;
  part record;
  v_note text := 'Leftover from cycle ending ' || p_cycle_end::text;
begin
  if v_user is null then raise insufficient_privilege; end if;
  select * into r from cycle_rollovers
   where user_id = v_user and cycle_end = p_cycle_end and rule_source = 'pending'
   for update;
  if not found then return false; end if;

  select (now() at time zone coalesce(timezone, 'UTC'))::date into v_today
    from user_settings where user_id = v_user;
  if v_today is null or v_today <= p_cycle_end then raise exception 'This cycle is still open'; end if;
  if p_carry is null or p_savings is null or p_carry < 0 or p_savings < 0
     or jsonb_typeof(p_goals) is distinct from 'array' then
    raise exception 'The leftover doesn''t add up';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_goals) as g(goal_id uuid, amount bigint)
    group by g.goal_id having g.goal_id is null or count(*) > 1 or not bool_and(coalesce(g.amount, 0) > 0)
  ) or p_carry + p_savings + coalesce(
    (select sum(g.amount) from jsonb_to_recordset(p_goals) as g(goal_id uuid, amount bigint)), 0
  ) <> r.leftover then
    raise exception 'The leftover doesn''t add up';
  end if;

  -- These are controlled ledger writes for this user's closed cycle.
  perform set_config('savefirst.bypass', 'on', true);
  for part in
    select 'carry_over' as kind, p_carry as amount, null::uuid as goal_id where p_carry > 0
    union all
    select 'savings_transfer', p_savings, null::uuid where p_savings > 0
    union all
    select 'savings_transfer', g.amount, g.goal_id
      from jsonb_to_recordset(p_goals) as g(goal_id uuid, amount bigint)
  loop
    if part.goal_id is not null then
      perform 1 from savings_goals g where g.id = part.goal_id and g.user_id = v_user
        and not exists (select 1 from savings_goals child where child.parent_id = g.id)
        for update;
      if not found then raise exception 'Goal not found'; end if;
    end if;
    insert into transactions (user_id, type, amount, date, counts_from, note, source)
    values (v_user, part.kind, part.amount, p_cycle_end,
      case when part.kind = 'carry_over' then v_today end, v_note, 'rollover')
    returning * into v_entry;
    if v_entry.base_currency is distinct from r.leftover_currency then
      update transactions set base_currency = r.leftover_currency where id = v_entry.id
      returning * into v_entry;
    end if;
    if part.goal_id is not null then
      insert into goal_contributions (user_id, goal_id, transaction_id, amount, date)
      values (v_user, part.goal_id, v_entry.id, part.amount, p_cycle_end);
    end if;
    v_entries := v_entries || jsonb_build_array(to_jsonb(v_entry));
  end loop;
  perform set_config('savefirst.bypass', 'off', true);

  -- Include only the allocation rows in the original snapshot. Later expense edits still count.
  update cycle_rollovers set carried = p_carry, saved = p_savings, to_goals = p_goals,
    rule_source = 'review', seen_at = now(), entries = r.entries || v_entries
   where id = r.id;
  return true;
end;
$$;

revoke execute on function public.allocate_cycle_leftover(date, bigint, bigint, jsonb) from public, anon;
grant execute on function public.allocate_cycle_leftover(date, bigint, bigint, jsonb) to authenticated;

commit;
