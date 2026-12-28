begin;

-- Preserve limits that may have contributed a hold to a recorded rollover. Future limits
-- are for planning, so rerunning the setup must not capture them as outstanding holds.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'trips' and column_name = 'legacy_trip_limit'
  ) then
    alter table public.trips add column legacy_trip_limit bigint check (legacy_trip_limit > 0);

    update public.trips t
       set legacy_trip_limit = t.trip_limit
     where t.fund = 'safe'
       and t.trip_limit > 0
       and exists (
         select 1 from public.cycle_rollovers r
          where r.user_id = t.user_id and r.cycle_end >= t.start_date
       );
  end if;
end;
$$;

commit;
