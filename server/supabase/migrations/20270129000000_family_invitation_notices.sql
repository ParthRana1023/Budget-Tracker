create index family_invitations_pending_email_idx on public.family_invitations (email, expires_at)
  where resolved_at is null;

create function public.get_my_family_invitations()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'familyName', f.name)
    order by i.expires_at, i.id), '[]'::jsonb)
  from auth.users u
  join public.family_invitations i on i.email = lower(u.email)
  join public.families f on f.id = i.family_id
  where u.id = auth.uid() and u.email_confirmed_at is not null
    and public.supervised_status(u.id) = 'adult'
    and i.resolved_at is null and i.expires_at > now()
$$;

-- Both invitation entry points recheck the recipient and resolve the same row.
create function public.respond_to_my_family_invitation(p_invite uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  address text;
  family uuid;
begin
  if actor is null then raise insufficient_privilege; end if;
  if public.supervised_status(actor) = 'adult' then
    select lower(u.email) into address from auth.users u where u.id = actor and u.email_confirmed_at is not null;
  end if;
  if address is null or p_accept is null then
    raise exception 'invalid_family_invitation' using errcode = '22023';
  end if;

  -- Lock the family before its invitation, matching the order used by replacements and disbanding.
  perform 1 from public.families f
  where f.id = (select i.family_id from public.family_invitations i where i.id = p_invite and i.email = address)
  for update;
  if not found then raise exception 'invalid_family_invitation' using errcode = '22023'; end if;

  update public.family_invitations i
  set resolved_at = now(), resolution = case when p_accept then 'accepted' else 'declined' end
  where i.id = p_invite and i.email = address and i.resolved_at is null and i.expires_at > now()
  returning i.family_id into family;
  if not found then raise exception 'invalid_family_invitation' using errcode = '22023'; end if;

  if p_accept then
    insert into public.family_members (family_id, user_id) values (family, actor) on conflict do nothing;
  end if;
end;
$$;

create or replace function public.respond_family_invitation(p_token text, p_accept boolean)
returns void language sql security definer set search_path = '' as $$
  select public.respond_to_my_family_invitation((
    select i.id from public.family_invitations i
    where p_token ~ '^[a-f0-9]{64}$'
      and i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  ), p_accept)
$$;

revoke all on function public.get_my_family_invitations(),
  public.respond_to_my_family_invitation(uuid, boolean) from public, anon;
grant execute on function public.get_my_family_invitations(),
  public.respond_to_my_family_invitation(uuid, boolean) to authenticated;

create or replace function public.get_my_supervision()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('status', public.supervised_status(auth.uid()), 'name', p.display_name,
    'familyName', (select min(f.name) from public.supervised_guardians g
      join public.families f on f.id = g.family_id
      where g.teen_id = p.user_id and public.is_supervising(p.user_id, g.guardian_id)),
    'guardians', (select coalesce(jsonb_agg(coalesce(nullif(s.display_name, ''), 'Guardian')), '[]') from public.supervised_guardians g
      left join public.user_settings s on s.user_id = g.guardian_id where g.teen_id = p.user_id
        and public.is_supervising(p.user_id, g.guardian_id)),
    'smsApproved', exists (select 1 from public.teen_sms_approvals s where s.teen_id = p.user_id))
  from public.supervised_profiles p where p.user_id = auth.uid()
$$;
