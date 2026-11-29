-- SaveFirst v4 (2026-12-02): end-of-cycle review and rollover (handoff v4 §8, as agreed in
-- plans/v4-handoff-plan.md). Re-runnable.
--
-- The cycle's leftover (the old cycle's real safe to spend at payday, when above 0) is placed in full:
-- carry + savings + goals = leftover. The review (cycle_reviews) saves the split as proportions
-- (basis points adding up to 10000) and any limit changes; at payday the cycle-rollover job applies
-- them to the actual leftover (apply_cycle_rollover) and records what it did (cycle_rollovers), which
-- the Dashboard shows once. No review for a cycle: the last review's split, else carry it all.
--
-- Carry: one carry_over entry dated the old cycle's last day, counting from the next cycle's first
-- day (counts_from): it lowers the old cycle's safe to spend and raises the new one's.
-- Savings and goals: savings transfers with source 'rollover' (goals with a contribution), which
-- count outside the savings target, like windfall savings.

-- ---------------------------------------------------------------- carry_over entries
alter table public.transactions drop constraint if exists transactions_type_check;
alter table public.transactions add constraint transactions_type_check
  check (type in ('expense', 'income', 'savings_transfer', 'reserve_transfer', 'card_payment', 'carry_over'));
alter table public.transactions drop constraint if exists transactions_counts_from_check;
alter table public.transactions add constraint transactions_counts_from_check
  check (counts_from is null
         or (type = 'income' and counts_from > date and counts_from <= date + 5)
         or (type = 'carry_over' and counts_from = date + 1));
alter table public.transactions drop constraint if exists transactions_carry_over_check;
alter table public.transactions add constraint transactions_carry_over_check
  check (type <> 'carry_over' or (amount > 0 and counts_from is not null and category_id is null and payment_method is null));

-- ---------------------------------------------------------------- reviews
create table if not exists public.cycle_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- The last day of the cycle reviewed.
  cycle_end date not null,
  -- { carry, savings, goals: [{ goal_id, share }] } in basis points, adding up to 10000.
  rule jsonb not null,
  -- Limit changes for the next cycle: [{ category_id, monthly_limit }].
  limits jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, cycle_end)
);

create or replace function public.rollover_rule_ok(p_rule jsonb)
returns boolean
language sql
immutable
set search_path = public
as $$
  select jsonb_typeof(p_rule) = 'object'
     and coalesce((p_rule->>'carry')::int, 0) >= 0
     and coalesce((p_rule->>'savings')::int, 0) >= 0
     and jsonb_typeof(coalesce(p_rule->'goals', '[]'::jsonb)) = 'array'
     and not exists (select 1 from jsonb_array_elements(coalesce(p_rule->'goals', '[]'::jsonb)) g
                      where coalesce(g->>'goal_id', '') = '' or coalesce((g->>'share')::int, 0) <= 0)
     and coalesce((p_rule->>'carry')::int, 0) + coalesce((p_rule->>'savings')::int, 0)
       + coalesce((select sum((g->>'share')::int) from jsonb_array_elements(coalesce(p_rule->'goals', '[]'::jsonb)) g), 0) = 10000
$$;
alter table public.cycle_reviews drop constraint if exists cycle_reviews_rule_check;
alter table public.cycle_reviews add constraint cycle_reviews_rule_check check (public.rollover_rule_ok(rule));
alter table public.cycle_reviews drop constraint if exists cycle_reviews_limits_check;
alter table public.cycle_reviews add constraint cycle_reviews_limits_check check (jsonb_typeof(limits) = 'array');

alter table public.cycle_reviews enable row level security;
drop policy if exists "Users manage their own cycle reviews" on public.cycle_reviews;
create policy "Users manage their own cycle reviews" on public.cycle_reviews
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- what payday did
create table if not exists public.cycle_rollovers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  cycle_end date not null,
  leftover bigint not null check (leftover >= 0),
  carried bigint not null default 0 check (carried >= 0),
  saved bigint not null default 0 check (saved >= 0),
  -- [{ goal_id, amount }]
  to_goals jsonb not null default '[]'::jsonb,
  rule_source text not null check (rule_source in ('review', 'last', 'default')),
  limits_applied int not null default 0,
  seen_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, cycle_end)
);
alter table public.cycle_rollovers enable row level security;
drop policy if exists "Users read their own rollovers" on public.cycle_rollovers;
create policy "Users read their own rollovers" on public.cycle_rollovers
  for select using (auth.uid() = user_id);
-- The Dashboard notice marks it seen; nothing else is changed by the user.
drop policy if exists "Users mark their own rollovers seen" on public.cycle_rollovers;
create policy "Users mark their own rollovers seen" on public.cycle_rollovers
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke insert, update, delete on public.cycle_rollovers from authenticated;
grant select on public.cycle_rollovers to authenticated;
grant update (seen_at) on public.cycle_rollovers to authenticated;

-- ---------------------------------------------------------------- apply_cycle_rollover
-- Run by the cycle-rollover job (service role) once per user and cycle: records the rollover and
-- places the leftover as worked out by the app (lib/rollover.mjs), then applies the review's limits
-- (p_limits: the review's own, never a reused one). A second call for the same cycle does nothing
-- and returns false. Every part must be placed: carry + savings + goals = leftover.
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
  update cycle_rollovers set limits_applied = v_n where user_id = p_user and cycle_end = p_cycle_end;
  return true;
end;
$$;
revoke execute on function public.apply_cycle_rollover(uuid, date, bigint, bigint, bigint, jsonb, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.apply_cycle_rollover(uuid, date, bigint, bigint, bigint, jsonb, text, jsonb, text) to service_role;
