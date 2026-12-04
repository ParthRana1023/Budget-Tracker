-- v6 handoff update (§7 "Multiple trips and auto-activation"): several open trips, planned ahead.
-- Re-runnable.
--
-- A trip's status comes from its dates (upcoming, active, finished); nothing has to switch it on, so
-- no cron. Open trips (ended_at null) can't overlap, so an expense always lands in one. Replaces D16:
-- a new trip no longer ends the active one. Cancel trip deletes a trip that hasn't been ended; its
-- entries go back to regular spending (their goal draw is put back), and restore_trip undoes that.

drop index if exists public.idx_trips_one_active;

-- The open trip (other than p_except) whose dates meet start..end, as the user-facing message.
create or replace function public.trip_overlap(p_start date, p_end date, p_except uuid)
returns text
language sql
stable
security invoker
set search_path = public
as $$
  select 'These dates overlap with ' || name || ' (' || to_char(start_date, 'FMDD Mon') || ' – '
         || to_char(end_date, 'FMDD Mon') || '). Trips can''t overlap, so expenses always land in one.'
    from trips
   where user_id = auth.uid() and ended_at is null and id is distinct from p_except
     and start_date <= p_end and end_date >= p_start
   order by start_date
   limit 1;
$$;
grant execute on function public.trip_overlap(date, date, uuid) to authenticated;

-- ---------------------------------------------------------------- add / edit a trip
-- p: { name, start_date, end_date, pre_from, fund, goal_id?, trip_limit?, people?, destination?,
-- currency?, kind?, notes? }. Refuses dates that overlap another open trip. Changing what an open
-- trip is paid from redraws its entries. Returns the id.
create or replace function public.save_trip(p_id uuid, p jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_old trips;
  v_id uuid;
  v_fund text := p->>'fund';
  v_goal uuid := case when p->>'fund' = 'goal' then nullif(p->>'goal_id', '')::uuid end;
  v_people text[] := coalesce((select array_agg(distinct btrim(x)) from jsonb_array_elements_text(coalesce(p->'people', '[]')) x
                                where btrim(x) <> ''), '{}');
  v_clash text;
  r record;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  if coalesce(btrim(p->>'name'), '') = '' then raise exception 'Give the trip a name.'; end if;
  if (p->>'end_date')::date < (p->>'start_date')::date then raise exception 'The end date has to be on or after the start date.'; end if;
  if (p->>'pre_from')::date > (p->>'start_date')::date then raise exception 'Count bookings from a day on or before the start.'; end if;
  if v_fund = 'goal' and not exists (select 1 from savings_goals where id = v_goal and user_id = v_user) then
    raise exception 'Pick a goal to pay for it from.';
  end if;
  if v_fund = 'safe' and coalesce((p->>'trip_limit')::bigint, 0) <= 0 then raise exception 'Set a trip limit.'; end if;
  if p_id is not null then
    select * into v_old from trips where id = p_id and user_id = v_user for update;
    if not found then raise exception 'Trip not found'; end if;
  end if;
  if p_id is null or v_old.ended_at is null then
    v_clash := trip_overlap((p->>'start_date')::date, (p->>'end_date')::date, p_id);
    if v_clash is not null then raise exception '%', v_clash; end if;
  end if;

  if p_id is null then
    insert into trips (user_id, name, start_date, end_date, pre_from, fund, goal_id, trip_limit, people,
                       destination, currency, kind, notes)
    values (v_user, btrim(p->>'name'), (p->>'start_date')::date, (p->>'end_date')::date, (p->>'pre_from')::date,
            v_fund, v_goal, case when v_fund = 'safe' then (p->>'trip_limit')::bigint end, v_people,
            nullif(btrim(p->>'destination'), ''), nullif(p->>'currency', ''), nullif(p->>'kind', ''),
            nullif(btrim(p->>'notes'), ''))
    returning id into v_id;
    return v_id;
  end if;

  update trips set name = btrim(p->>'name'), start_date = (p->>'start_date')::date, end_date = (p->>'end_date')::date,
         pre_from = (p->>'pre_from')::date, fund = v_fund, goal_id = v_goal,
         trip_limit = case when v_fund = 'safe' then (p->>'trip_limit')::bigint end, people = v_people,
         destination = nullif(btrim(p->>'destination'), ''), currency = nullif(p->>'currency', ''),
         kind = nullif(p->>'kind', ''), notes = nullif(btrim(p->>'notes'), ''), updated_at = now()
   where id = p_id;
  if v_old.ended_at is null and (v_old.fund <> v_fund or v_old.goal_id is distinct from v_goal) then
    for r in select id from transactions where trip_id = p_id and type = 'expense' order by date, created_at, id loop
      perform trip_draw(r.id);
    end loop;
  end if;
  return p_id;
end;
$$;
grant execute on function public.save_trip(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------- Cancel trip
-- Deletes a trip that hasn't ended. Its expenses go back to regular spending (the goal draw put
-- back); repayments lose the trip with it. Returns what restore_trip needs to undo it.
create or replace function public.cancel_trip(p_trip uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  tr trips;
  v_ids jsonb;
  r record;
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  select * into tr from trips where id = p_trip and user_id = v_user for update;
  if not found then raise exception 'Trip not found'; end if;
  if tr.ended_at is not null then raise exception 'This trip has already ended'; end if;
  select coalesce(jsonb_agg(id), '[]') into v_ids from transactions where trip_id = p_trip and user_id = v_user;
  for r in select id from transactions where trip_id = p_trip and user_id = v_user and type = 'expense' loop
    update transactions set trip_id = null where id = r.id;
    perform trip_draw(r.id);
  end loop;
  delete from trips where id = p_trip;
  return jsonb_build_object('trip', to_jsonb(tr), 'entries', v_ids);
end;
$$;
grant execute on function public.cancel_trip(uuid) to authenticated;

-- Undo of cancel_trip: the trip back as it was, its entries on it again (and drawn again).
create or replace function public.restore_trip(p jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  tr trips := jsonb_populate_record(null::trips, p->'trip');
  v_clash text;
  r record;
begin
  if v_user is null or tr.user_id is distinct from v_user then raise exception 'Not authenticated'; end if;
  v_clash := trip_overlap(tr.start_date, tr.end_date, tr.id);
  if v_clash is not null then raise exception '%', v_clash; end if;
  insert into trips select tr.*;
  for r in
    select t.id, t.type from transactions t
     where t.user_id = v_user and t.trip_id is null
       and t.id in (select (x #>> '{}')::uuid from jsonb_array_elements(coalesce(p->'entries', '[]')) x)
     order by t.date, t.created_at, t.id
  loop
    update transactions set trip_id = tr.id where id = r.id;
    if r.type = 'expense' then perform trip_draw(r.id); end if;
  end loop;
end;
$$;
grant execute on function public.restore_trip(jsonb) to authenticated;

-- ---------------------------------------------------------------- Undo of End trip
-- The leftover's rows go (their goal rows with them) and the trip is open again, unless another open
-- trip took its dates meanwhile.
create or replace function public.undo_end_trip(p_trip uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  tr trips;
  v_clash text;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into tr from trips where id = p_trip and user_id = auth.uid();
  if not found then raise exception 'Trip not found'; end if;
  v_clash := trip_overlap(tr.start_date, tr.end_date, p_trip);
  if v_clash is not null then raise exception '%', v_clash; end if;
  delete from transactions where user_id = auth.uid() and external_id = 'trip:' || p_trip;
  update trips set ended_at = null, updated_at = now() where id = p_trip;
end;
$$;
grant execute on function public.undo_end_trip(uuid) to authenticated;
