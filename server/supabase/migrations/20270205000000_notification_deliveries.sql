-- Claim the logical reminder and store all destinations in one transaction. Existing
-- notification_log rows still suppress reminders sent before the queue was introduced.
create table public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  preference text not null,
  channel text not null check (channel in ('email', 'push')),
  subscription_id uuid references public.push_subscriptions(id) on delete cascade,
  payload jsonb not null,
  available_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 day',
  check ((channel = 'push') = (subscription_id is not null))
);
create index notification_deliveries_available on public.notification_deliveries (available_at, id);
alter table public.notification_deliveries enable row level security;
revoke all on public.notification_deliveries from anon, authenticated;
grant select, insert, update, delete on public.notification_deliveries to service_role;

create function public.queue_notification(p_user uuid, p_kind text, p_refs text[], p_deliveries jsonb)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
begin
  insert into notification_log (user_id, kind, ref)
  select p_user, p_kind, ref from unnest(p_refs) as refs(ref) order by ref
  on conflict do nothing;
  if not found then return false; end if;

  insert into notification_deliveries (user_id, preference, channel, subscription_id, payload, expires_at)
  select p_user, d.preference, d.channel, d.subscription_id, d.payload,
    case when d.preference = 'account' then 'infinity'::timestamptz else now() + interval '1 day' end
  from jsonb_to_recordset(p_deliveries) as d(preference text, channel text, subscription_id uuid, payload jsonb)
  where d.channel = 'email' or exists (
    select 1 from push_subscriptions s where s.id = d.subscription_id and s.user_id = p_user for key share
  );
  return found;
end;
$$;

revoke execute on function public.queue_notification(uuid, text, text[], jsonb) from public, anon, authenticated;
grant execute on function public.queue_notification(uuid, text, text[], jsonb) to service_role;
