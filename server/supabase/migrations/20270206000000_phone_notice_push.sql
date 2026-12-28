-- All notice pushes use the existing delivery queue and the account's registered devices.
create function public.queue_notice_push(p_user uuid, p_ref text, p_title text, p_body text, p_url text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  deliveries jsonb;
begin
  select jsonb_agg(jsonb_build_object('channel', 'push', 'preference', 'notices', 'subscription_id', s.id,
    'payload', jsonb_build_object('title', p_title, 'body', p_body, 'url', p_url, 'tag', p_ref)))
  into deliveries from public.push_subscriptions s where s.user_id = p_user;
  if deliveries is null then return false; end if;
  return public.queue_notification(p_user, 'bill', array['notice:' || p_ref], deliveries);
end;
$$;

revoke all on function public.queue_notice_push(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.queue_notice_push(uuid, text, text, text, text) to service_role;

create function public.push_new_bank_draft()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.queue_notice_push(new.user_id, 'bank-draft:' || new.id, 'New bank message',
    'A bank message is ready to review in SaveFirst.', '/dashboard?bankMessages=1');
  return new;
end;
$$;
revoke all on function public.push_new_bank_draft() from public, anon, authenticated;

create trigger push_new_bank_draft after insert on public.bank_drafts
for each row when (new.status = 'new') execute function public.push_new_bank_draft();

create function public.push_family_invitation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.queue_notice_push(u.id, 'family:' || new.id, 'Family invitation',
    'You have a family invitation to review in SaveFirst.', '/dashboard?scroll=notices')
  from auth.users u where lower(u.email) = new.email and u.email_confirmed_at is not null;
  return new;
end;
$$;
revoke all on function public.push_family_invitation() from public, anon, authenticated;

create trigger push_family_invitation after insert on public.family_invitations
for each row when (new.resolved_at is null) execute function public.push_family_invitation();

-- A signed-in client can report notices that depend on this app session. Lock-screen copy and
-- destination are selected here. The account can only queue its own predefined notices.
create function public.queue_session_notices(p_refs text[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  ref text;
  kind text;
  title text;
  body text;
  target text;
  remaining int;
begin
  if actor is null then raise insufficient_privilege; end if;
  if coalesce(cardinality(p_refs), 0) > 20 then raise exception 'Too many notices'; end if;
  if not exists (select 1 from public.push_subscriptions where user_id = actor) then return; end if;
  -- Session-originated notices can't consume an unbounded share of the delivery queue.
  perform pg_advisory_xact_lock(hashtextextended(actor::text, 76429));
  select 30 - count(*) into remaining from public.notification_log n
  where n.user_id = actor and n.kind = 'bill' and n.sent_at > now() - interval '1 day'
    and n.ref ~ '^notice:(base-wait|rates|release|google-avatar)(:|$)';
  for ref in select distinct unnest(p_refs) order by 1 loop
    kind := split_part(ref, ':', 1);
    if kind <> 'family' and remaining <= 0 then continue; end if;
    target := '/dashboard?scroll=notices';
    case kind
      when 'base-wait' then
        if ref !~ '^base-wait:[0-9]{4}-[0-9]{2}-[0-9]{2}$' then continue; end if;
        title := 'Base currency'; body := 'Open SaveFirst to retry your currency switch.';
      when 'rates' then
        if ref !~ '^rates:(stale|updated):[0-9]{4}-[0-9]{2}-[0-9]{2}$' then continue; end if;
        title := 'Exchange rates'; body := 'There’s an exchange rate update in your dashboard notices.';
      when 'family' then
        if not exists (select 1 from public.family_invitations i join auth.users u on u.id = actor
          where i.email = lower(u.email) and u.email_confirmed_at is not null and i.resolved_at is null
            and i.expires_at > now() and 'family:' || i.id = ref) then continue; end if;
        title := 'Family invitation'; body := 'You have a family invitation to review in SaveFirst.';
      when 'release' then
        if ref !~ '^release:r-[0-9]{4}-[0-9]{2}-[0-9]{2}$' then continue; end if;
        title := 'What’s new in SaveFirst'; body := 'See what changed in SaveFirst.'; target := '/whats-new';
      when 'google-avatar' then
        if ref <> 'google-avatar' then continue; end if;
        title := 'SaveFirst profile'; body := 'You have a profile setup option in SaveFirst.'; target := '/dashboard';
      else continue;
    end case;
    if public.queue_notice_push(actor, ref, title, body, target) and kind <> 'family' then
      remaining := remaining - 1;
    end if;
  end loop;
end;
$$;

revoke all on function public.queue_session_notices(text[]) from public, anon;
grant execute on function public.queue_session_notices(text[]) to authenticated;
