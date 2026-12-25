-- Adult families and invitations
-- Families are a directory, not a grant to read another account's ledger.
create table public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  organizer_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.family_members (
  family_id uuid not null references public.families(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (family_id, user_id)
);
create index on public.family_members (user_id);

create table public.family_invitations (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  email text not null,
  token_hash text not null unique,
  expires_at timestamptz not null default now() + interval '7 days',
  resolved_at timestamptz,
  resolution text check (resolution in ('accepted', 'declined', 'revoked'))
);
create index on public.family_invitations (family_id);

alter table public.families enable row level security;
alter table public.family_members enable row level security;
alter table public.family_invitations enable row level security;
revoke all on public.families, public.family_members, public.family_invitations from anon, authenticated, public;

create function public.get_my_families()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', f.id, 'name', f.name, 'organizer', f.organizer_id = auth.uid(),
    'members', (select jsonb_agg(jsonb_build_object(
      'id', m.user_id, 'name', coalesce(nullif(s.display_name, ''), 'Family member'),
      'organizer', f.organizer_id = m.user_id, 'isYou', m.user_id = auth.uid()
    ) order by m.joined_at) from public.family_members m
      left join public.user_settings s on s.user_id = m.user_id where m.family_id = f.id),
    'invitations', case when f.organizer_id = auth.uid() then (
      select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'expiresAt', i.expires_at)), '[]')
      from public.family_invitations i where i.family_id = f.id and i.resolved_at is null and i.expires_at > now()
    ) else '[]'::jsonb end
  ) order by f.created_at), '[]')
  from public.families f join public.family_members self on self.family_id = f.id
  where self.user_id = auth.uid()
$$;

create function public.create_family(p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  result uuid;
begin
  if actor is null then raise insufficient_privilege; end if;
  if length(btrim(coalesce(p_name, ''))) not between 1 and 60 then
    raise exception 'invalid_family_name' using errcode = '22023';
  end if;
  -- Serialize with other family creation requests by this account.
  perform 1 from auth.users where id = actor for update;
  if (select count(*) from public.families where organizer_id = actor) >= 10 then
    raise exception 'family_limit' using errcode = '22023';
  end if;
  insert into public.families (name, organizer_id) values (btrim(p_name), actor) returning id into result;
  insert into public.family_members (family_id, user_id) values (result, actor);
  return result;
end;
$$;

create function public.invite_family_adult(p_family uuid, p_email text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  address text := lower(btrim(coalesce(p_email, '')));
  token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  perform 1 from public.families where id = p_family and organizer_id = auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  if length(address) > 254 or address !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'invalid_invitation_email' using errcode = '22023';
  end if;
  if (select count(*) from public.family_invitations where family_id = p_family and expires_at > now()) >= 30 then
    raise exception 'invitation_limit' using errcode = '22023';
  end if;
  update public.family_invitations set resolved_at = now(), resolution = 'revoked'
  where family_id = p_family and email = address and resolved_at is null;
  insert into public.family_invitations (family_id, email, token_hash)
  values (p_family, address, encode(sha256(convert_to(token, 'UTF8')), 'hex'));
  return token;
end;
$$;

create function public.respond_family_invitation(p_token text, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  invitation public.family_invitations%rowtype;
begin
  if actor is null then raise insufficient_privilege; end if;
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' or p_accept is null then
    raise exception 'invalid_family_invitation' using errcode = '22023';
  end if;
  select i.* into invitation
  from public.family_invitations i join auth.users u on u.id = actor
  where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and i.email = lower(u.email) and u.email_confirmed_at is not null
    and i.resolved_at is null and i.expires_at > now()
  for update of i;
  if not found then raise exception 'invalid_family_invitation' using errcode = '22023'; end if;
  if p_accept then
    insert into public.family_members (family_id, user_id) values (invitation.family_id, actor) on conflict do nothing;
  end if;
  update public.family_invitations
  set resolved_at = now(), resolution = case when p_accept then 'accepted' else 'declined' end
  where id = invitation.id;
end;
$$;

create function public.remove_family_member(p_family uuid, p_member uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  organizer uuid;
begin
  select organizer_id into organizer from public.families where id = p_family for update;
  if auth.uid() is null or not found or (auth.uid() <> organizer and auth.uid() is distinct from p_member) then
    raise insufficient_privilege;
  end if;
  if p_member = organizer then raise exception 'organizer_cannot_leave' using errcode = '22023'; end if;
  delete from public.family_members where family_id = p_family and user_id = p_member;
end;
$$;

create function public.revoke_family_invitation(p_invite uuid)
returns void language sql security definer set search_path = '' as $$
  update public.family_invitations i set resolved_at = now(), resolution = 'revoked'
  from public.families f where i.id = p_invite and i.family_id = f.id
    and f.organizer_id = auth.uid() and i.resolved_at is null
$$;

create function public.delete_family(p_family uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.families where id = p_family and organizer_id = auth.uid()
$$;

revoke all on function public.get_my_families(), public.create_family(text),
  public.invite_family_adult(uuid, text), public.respond_family_invitation(text, boolean),
  public.remove_family_member(uuid, uuid), public.revoke_family_invitation(uuid),
  public.delete_family(uuid) from public, anon;
grant execute on function public.get_my_families(), public.create_family(text),
  public.invite_family_adult(uuid, text), public.respond_family_invitation(text, boolean),
  public.remove_family_member(uuid, uuid), public.revoke_family_invitation(uuid),
  public.delete_family(uuid) to authenticated;

-- Supervised accounts and guardian consent
-- Supervision is separate from adult family membership and is never inferred from a login claim.
create table public.supervised_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (length(btrim(display_name)) between 1 and 60),
  adult_on date not null,
  accepted_at timestamptz,
  graduated_at timestamptz
);
create table public.supervised_guardians (
  teen_id uuid not null references public.supervised_profiles(user_id) on delete cascade,
  guardian_id uuid not null references auth.users(id) on delete cascade,
  family_id uuid not null,
  consent_version text not null,
  verification_reference text not null,
  consent_at timestamptz not null default now(),
  slot smallint not null check (slot in (1, 2)),
  primary key (teen_id, guardian_id),
  unique (teen_id, slot),
  foreign key (family_id, guardian_id) references public.family_members(family_id, user_id) on delete cascade
);
create index on public.supervised_guardians (guardian_id);
create table public.supervised_guardian_requests (
  id uuid primary key default gen_random_uuid(),
  teen_id uuid not null references public.supervised_profiles(user_id) on delete cascade,
  requester_id uuid not null,
  guardian_id uuid not null,
  family_id uuid not null,
  expires_at timestamptz not null default now() + interval '7 days',
  unique (teen_id, guardian_id),
  foreign key (teen_id, requester_id) references public.supervised_guardians(teen_id, guardian_id) on delete cascade,
  foreign key (family_id, guardian_id) references public.family_members(family_id, user_id) on delete cascade
);
create table public.supervised_enrollments (
  id uuid primary key default gen_random_uuid(),
  guardian_id uuid not null references auth.users(id) on delete cascade,
  family_id uuid not null,
  email text not null,
  display_name text not null,
  adult_on date not null,
  consent_version text not null,
  verification_reference text not null,
  expires_at timestamptz not null default now() + interval '15 minutes',
  foreign key (family_id, guardian_id) references public.family_members(family_id, user_id) on delete cascade
);
create table public.teen_sms_approvals (
  teen_id uuid primary key references public.supervised_profiles(user_id) on delete cascade,
  guardian_id uuid not null,
  approved_at timestamptz not null default now(),
  foreign key (teen_id, guardian_id) references public.supervised_guardians(teen_id, guardian_id) on delete cascade
);
create table public.family_allowance_schedules (
  teen_id uuid primary key references public.supervised_profiles(user_id) on delete cascade,
  amount bigint not null check (amount between 1 and 100000000),
  cadence text not null check (cadence in ('weekly', 'monthly')),
  start_on date not null
);
create table public.family_allowance_payments (
  id uuid primary key,
  teen_id uuid not null references public.supervised_profiles(user_id) on delete cascade,
  payer_id uuid references auth.users(id) on delete set null,
  amount bigint not null check (amount between 1 and 100000000),
  paid_on date not null,
  scheduled_for date,
  teen_entry uuid references public.transactions(id) on delete set null,
  adult_entry uuid references public.transactions(id) on delete set null,
  unique (teen_id, scheduled_for)
);
create index on public.family_allowance_payments (teen_id, paid_on desc);

alter table public.supervised_profiles enable row level security;
alter table public.supervised_guardians enable row level security;
alter table public.supervised_guardian_requests enable row level security;
alter table public.supervised_enrollments enable row level security;
alter table public.teen_sms_approvals enable row level security;
alter table public.family_allowance_schedules enable row level security;
alter table public.family_allowance_payments enable row level security;
revoke all on public.supervised_profiles, public.supervised_guardians, public.supervised_enrollments,
  public.supervised_guardian_requests, public.teen_sms_approvals, public.family_allowance_schedules, public.family_allowance_payments
from public, anon, authenticated;

create function public.supervised_today() returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;

create function public.supervised_status(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
      when p.graduated_at is not null then 'adult'
      when p.adult_on <= public.supervised_today() then 'graduation'
      when not exists (select 1 from public.supervised_guardians g where g.teen_id = p.user_id) then 'suspended'
      when p.accepted_at is null then 'invited'
      else 'supervised'
    end
    from public.supervised_profiles p where p.user_id = p_user
  ), 'adult')
$$;

create function public.my_supervised_status() returns text
language sql stable security definer set search_path = '' as $$
  select public.supervised_status(auth.uid())
$$;

create function public.is_supervising(p_teen uuid, p_guardian uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.supervised_status(p_teen) in ('invited', 'supervised')
    and exists (select 1 from public.supervised_guardians where teen_id = p_teen and guardian_id = p_guardian)
$$;

create function public.can_use_budget() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.supervised_status(auth.uid()) in ('adult', 'supervised')
$$;

-- This RPC is only callable by the service after verification. The app currently only supplies
-- synthetic verification to a local database. Enabling real enrollment requires a verifier.
create function public.reserve_supervised_enrollment(
  p_guardian uuid, p_family uuid, p_email text, p_name text, p_adult_on date, p_verification text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare enrollment uuid;
begin
  if public.supervised_status(p_guardian) <> 'adult'
    or not exists (select 1 from public.family_members where family_id = p_family and user_id = p_guardian) then
    raise insufficient_privilege;
  end if;
  if p_adult_on is null or p_adult_on <= public.supervised_today()
    or p_adult_on > (public.supervised_today() + interval '5 years')::date
    or length(btrim(coalesce(p_name, ''))) not between 1 and 60
    or length(btrim(coalesce(p_verification, ''))) not between 1 and 200
    or length(coalesce(p_email, '')) > 254
    or coalesce(p_email, '') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'invalid_enrollment' using errcode = '22023';
  end if;
  delete from public.supervised_enrollments where expires_at <= now();
  insert into public.supervised_enrollments (guardian_id, family_id, email, display_name, adult_on,
    consent_version, verification_reference)
  values (p_guardian, p_family, lower(btrim(p_email)), btrim(p_name), p_adult_on, 'supervised-v1', p_verification)
  returning id into enrollment;
  return enrollment;
end;
$$;

create or replace function public.require_adult_signup(event jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  metadata jsonb := event #> '{user,user_metadata}';
begin
  if exists (
    select 1 from public.supervised_enrollments e
    where e.id::text = event #>> '{user,user_metadata,supervised_invitation}'
      and e.email = lower(event #>> '{user,email}') and e.expires_at > now()
  ) then return '{}'::jsonb; end if;
  if (metadata->'adult_declared') is distinct from 'true'::jsonb
     or coalesce(metadata->>'terms_version', '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(metadata->>'policy_version', '') !~ '^\d{4}-\d{2}-\d{2}$' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403,
      'message', 'Create your account using the SaveFirst signup form first.'));
  end if;
  return '{}'::jsonb;
end;
$$;

create function public.complete_supervised_provisioning() returns trigger
language plpgsql security definer set search_path = '' as $$
declare enrollment public.supervised_enrollments%rowtype;
begin
  if new.raw_user_meta_data->>'supervised_invitation' is null then return new; end if;
  delete from public.supervised_enrollments e
  where e.id::text = new.raw_user_meta_data->>'supervised_invitation'
    and e.email = lower(new.email) and e.expires_at > now()
  returning e.* into enrollment;
  if not found then raise insufficient_privilege; end if;
  insert into public.supervised_profiles (user_id, display_name, adult_on)
  values (new.id, enrollment.display_name, enrollment.adult_on);
  insert into public.supervised_guardians (teen_id, guardian_id, family_id, consent_version, verification_reference, slot)
  values (new.id, enrollment.guardian_id, enrollment.family_id, enrollment.consent_version, enrollment.verification_reference, 1);
  -- Supabase app metadata is server-controlled. The private profile remains the source of truth.
  update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}') || '{"savefirst_supervised":true}'
  where id = new.id;
  update public.user_settings
  set display_name = enrollment.display_name, currency = 'INR', timezone = 'Asia/Kolkata'
  where user_id = new.id;
  return new;
end;
$$;
-- This runs after the existing on_auth_user_created trigger has initialized settings.
create trigger zz_complete_supervised_provisioning after insert on auth.users
for each row execute function public.complete_supervised_provisioning();

create function public.request_supervised_guardian(p_teen uuid, p_guardian uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare family uuid;
begin
  if not public.is_supervising(p_teen, auth.uid()) or p_guardian = auth.uid() then raise insufficient_privilege; end if;
  select family_id into family from public.supervised_guardians where teen_id = p_teen and guardian_id = auth.uid();
  insert into public.supervised_guardian_requests (teen_id, requester_id, guardian_id, family_id)
  values (p_teen, auth.uid(), p_guardian, family)
  on conflict (teen_id, guardian_id) do update set requester_id = excluded.requester_id, expires_at = now() + interval '7 days';
end;
$$;

create function public.get_my_guardian_requests()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'familyName', f.name)), '[]')
  from public.supervised_guardian_requests r join public.families f on f.id = r.family_id
  where r.guardian_id = auth.uid() and r.expires_at > now() and public.is_supervising(r.teen_id, r.requester_id)
$$;

create function public.add_supervised_guardian(p_request uuid, p_guardian uuid, p_verification text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  request public.supervised_guardian_requests%rowtype;
  free_slot smallint;
begin
  select * into request from public.supervised_guardian_requests
  where id = p_request and guardian_id = p_guardian and expires_at > now();
  if not found then raise insufficient_privilege; end if;
  perform 1 from public.supervised_profiles where user_id = request.teen_id for update;
  delete from public.supervised_guardian_requests where id = p_request and guardian_id = p_guardian and expires_at > now()
  returning * into request;
  if not found then raise insufficient_privilege; end if;
  if public.supervised_status(p_guardian) <> 'adult'
    or not public.is_supervising(request.teen_id, request.requester_id)
    or length(btrim(coalesce(p_verification, ''))) not between 1 and 200 then
    raise insufficient_privilege;
  end if;
  select s.n into free_slot from (values (1), (2)) s(n)
  where not exists (select 1 from public.supervised_guardians g where g.teen_id = request.teen_id and g.slot = s.n)
  order by s.n limit 1;
  if free_slot is null then raise exception 'guardian_limit' using errcode = '22023'; end if;
  insert into public.supervised_guardians (teen_id, guardian_id, family_id, consent_version, verification_reference, slot)
  values (request.teen_id, p_guardian, request.family_id, 'supervised-v1', p_verification, free_slot);
end;
$$;

create function public.withdraw_supervised_consent(p_teen uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.supervised_guardians where teen_id = p_teen and guardian_id = auth.uid()
$$;

create function public.revoke_teen_sms_after_guardian_leaves() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.teen_sms_approvals where teen_id = old.teen_id;
  delete from public.ingest_tokens where user_id = old.teen_id;
  return old;
end;
$$;
create trigger revoke_supervised_sms after delete on public.supervised_guardians
for each row execute function public.revoke_teen_sms_after_guardian_leaves();

create function public.accept_supervised_account()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.supervised_status(auth.uid()) <> 'invited' then raise insufficient_privilege; end if;
  update public.supervised_profiles set accepted_at = now() where user_id = auth.uid() and accepted_at is null;
end;
$$;

create function public.graduate_supervised_account(p_terms_version text, p_policy_version text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.supervised_status(auth.uid()) <> 'graduation' or p_terms_version !~ '^\d{4}-\d{2}-\d{2}$'
    or p_policy_version !~ '^\d{4}-\d{2}-\d{2}$' or p_terms_version is null or p_policy_version is null then
    raise insufficient_privilege;
  end if;
  update public.supervised_profiles set graduated_at = now() where user_id = auth.uid() and graduated_at is null;
  if found then
    delete from public.supervised_guardians where teen_id = auth.uid();
    update auth.users set raw_app_meta_data = raw_app_meta_data - 'savefirst_supervised',
      raw_user_meta_data = raw_user_meta_data - 'supervised_invitation' where id = auth.uid();
    insert into public.privacy_choices (user_id, purpose, allowed, notice_version)
    values (auth.uid(), 'adult_signup', true, p_policy_version), (auth.uid(), 'terms', true, p_terms_version);
  end if;
end;
$$;

create function public.cancel_supervised_enrollment(p_id uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.supervised_enrollments where id = p_id
$$;

revoke all on function public.supervised_status(uuid), public.is_supervising(uuid, uuid),
  public.reserve_supervised_enrollment(uuid, uuid, text, text, date, text), public.cancel_supervised_enrollment(uuid),
  public.complete_supervised_provisioning(), public.add_supervised_guardian(uuid, uuid, text),
  public.request_supervised_guardian(uuid, uuid), public.get_my_guardian_requests(),
  public.revoke_teen_sms_after_guardian_leaves(), public.my_supervised_status(),
  public.can_use_budget(), public.withdraw_supervised_consent(uuid), public.accept_supervised_account(),
  public.graduate_supervised_account(text, text) from public, anon, authenticated;
grant execute on function public.reserve_supervised_enrollment(uuid, uuid, text, text, date, text),
  public.add_supervised_guardian(uuid, uuid, text), public.cancel_supervised_enrollment(uuid) to service_role;
grant execute on function public.my_supervised_status(), public.can_use_budget(), public.withdraw_supervised_consent(uuid),
  public.accept_supervised_account(), public.graduate_supervised_account(text, text),
  public.request_supervised_guardian(uuid, uuid), public.get_my_guardian_requests() to authenticated;

-- Allowance accounting and budget permissions
-- Use the normal ledger so a teen retains their history when supervision ends.
alter table public.transactions drop constraint transactions_payment_method_check;
alter table public.transactions add constraint transactions_payment_method_check
  check (payment_method in ('upi', 'debit_card', 'credit_card', 'cash', 'other', 'offset', 'guardian_card'));

create function public.family_adult_only() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.supervised_status(case when tg_table_name = 'families' then (to_jsonb(new)->>'organizer_id')::uuid
    else (to_jsonb(new)->>'user_id')::uuid end) <> 'adult' then raise insufficient_privilege; end if;
  return new;
end;
$$;
create trigger family_organizer_adult before insert or update on public.families
for each row execute function public.family_adult_only();
create trigger family_member_adult before insert or update on public.family_members
for each row execute function public.family_adult_only();

-- This applies even when an older client calls a legacy write RPC that bypasses RLS.
create function public.guard_teen_budget_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  target uuid;
  status text;
begin
  target := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  status := public.supervised_status(target);
  if status <> 'adult' then
    if tg_table_name in ('credit_cards', 'debts', 'debt_payments', 'push_subscriptions', 'trips', 'people', 'recurring_items')
      or status <> 'supervised' then raise insufficient_privilege; end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

do $$
declare relation text;
begin
  foreach relation in array array['credit_cards','debts','debt_payments','push_subscriptions','trips','people','recurring_items']
  loop
    execute format('create trigger supervised_budget_write before insert or update on public.%I for each row execute function public.guard_teen_budget_write()', relation);
  end loop;
  -- Preserve ownership policies and add the active-account requirement to data a teen may use.
  foreach relation in array array['transactions','categories','savings_goals','goal_contributions','bank_drafts',
      'investments','investment_values','investment_interest','ingest_tokens','income_sources']
  loop
    execute format('create policy supervised_budget_access on public.%I as restrictive for all to authenticated using (public.can_use_budget()) with check (public.can_use_budget())', relation);
    execute format('create trigger supervised_budget_write before insert or update on public.%I for each row execute function public.guard_teen_budget_write()', relation);
  end loop;
end;
$$;

create function public.guard_allowance_entry() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  linked_id text;
begin
  if tg_op <> 'INSERT' and old.source = 'family_allowance' then linked_id := old.external_id; end if;
  if tg_op <> 'DELETE' and new.source = 'family_allowance' then linked_id := new.external_id; end if;
  if linked_id is not null and current_setting('savefirst.allowance_entry', true) is distinct from linked_id then
    if tg_op <> 'DELETE' or exists (select 1 from auth.users where id = old.user_id) then
      raise exception 'edit_in_family' using errcode = '42501';
    end if;
  end if;
  if tg_op <> 'DELETE' and public.supervised_status(new.user_id) = 'supervised'
    and (new.type not in ('expense', 'income', 'savings_transfer') or new.card_id is not null or new.payment_method = 'credit_card') then
    raise insufficient_privilege;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
create trigger guard_family_allowance_entry before insert or update or delete on public.transactions
for each row execute function public.guard_allowance_entry();

create function public.guard_supervised_currency() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.currency <> 'INR' and public.supervised_status(new.user_id) <> 'adult' then
    raise exception 'supervised_budget_requires_inr' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger supervised_budget_currency before update of currency on public.user_settings
for each row execute function public.guard_supervised_currency();

create function public.save_family_allowance_schedule(p_teen uuid, p_amount bigint, p_cadence text, p_start date)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_supervising(p_teen, auth.uid()) then raise insufficient_privilege; end if;
  if p_amount is null then
    delete from public.family_allowance_schedules where teen_id = p_teen;
    return;
  end if;
  insert into public.family_allowance_schedules (teen_id, amount, cadence, start_on)
  values (p_teen, p_amount, p_cadence, p_start)
  on conflict (teen_id) do update set amount = excluded.amount, cadence = excluded.cadence, start_on = excluded.start_on;
end;
$$;

create function public.save_family_allowance_payment(
  p_id uuid, p_teen uuid, p_amount bigint, p_day date, p_scheduled date default null,
  p_remove boolean default false, p_edit boolean default false
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  previous public.family_allowance_payments%rowtype;
  plan public.family_allowance_schedules%rowtype;
  guardian_category uuid;
  teen_entry uuid;
  adult_entry uuid;
  entry_key text := 'family_allowance:' || p_id::text;
  scheduled_month date;
begin
  perform 1 from public.supervised_profiles where user_id = p_teen for update;
  if p_id is null or not public.is_supervising(p_teen, actor) or public.supervised_status(p_teen) <> 'supervised' then
    raise insufficient_privilege;
  end if;
  select * into previous from public.family_allowance_payments where id = p_id;
  if found and (previous.payer_id is distinct from actor or previous.teen_id <> p_teen) then raise insufficient_privilege; end if;
  perform set_config('savefirst.allowance_entry', entry_key, true);
  if p_remove then
    if previous.id is not null then
      delete from public.family_allowance_payments where id = p_id;
      delete from public.transactions where id in (previous.teen_entry, previous.adult_entry);
    end if;
    return;
  end if;
  if p_amount is null or p_amount not between 1 and 100000000 or p_day is null or p_day > public.supervised_today() then
    raise exception 'invalid_payment' using errcode = '22023';
  end if;
  -- Both rows are INR. A non-INR guardian must use an INR-paying co-guardian.
  perform 1 from public.user_settings where user_id = actor and currency = 'INR' for update;
  if not found then raise exception 'allowance_requires_inr' using errcode = '22023'; end if;

  if previous.id is not null then
    if previous.scheduled_for is distinct from p_scheduled then
      raise exception 'cannot_reschedule_payment' using errcode = '22023';
    end if;
    if not p_edit then
      if previous.amount = p_amount and previous.paid_on = p_day then return; end if;
      raise exception 'allowance_request_reused' using errcode = '22023';
    end if;
    update public.transactions set amount = p_amount, date = p_day where id in (previous.teen_entry, previous.adult_entry);
    update public.income_sources set amount = p_amount, received_date = p_day where transaction_id = previous.teen_entry;
    update public.family_allowance_payments set amount = p_amount, paid_on = p_day where id = p_id;
    return;
  end if;
  if p_edit then raise exception 'unknown_allowance_payment' using errcode = '22023'; end if;
  if p_scheduled is not null then
    select * into plan from public.family_allowance_schedules where teen_id = p_teen for share;
    scheduled_month := date_trunc('month', p_scheduled)::date;
    if not found or p_scheduled < plan.start_on or p_scheduled > public.supervised_today() or
      (plan.cadence = 'weekly' and mod(p_scheduled - plan.start_on, 7) <> 0) or
      (plan.cadence = 'monthly' and p_scheduled <> scheduled_month +
        least(extract(day from plan.start_on)::int - 1, (scheduled_month + interval '1 month')::date - scheduled_month - 1)) then
      raise exception 'invalid_allowance_occurrence' using errcode = '22023';
    end if;
  end if;

  select id into guardian_category from public.categories
  where user_id = actor and is_active and type = 'flexible' and lower(name) = 'family allowance' order by id limit 1;
  if guardian_category is null then
    insert into public.categories (user_id, name, type) values (actor, 'Family allowance', 'flexible') returning id into guardian_category;
  end if;
  insert into public.transactions (user_id, amount, type, date, note, source, external_id, payment_method)
  values (p_teen, p_amount, 'income', p_day, 'Family allowance', 'family_allowance', entry_key, 'other')
  returning id into teen_entry;
  insert into public.income_sources (user_id, name, type, status, amount, received_date, transaction_id)
  values (p_teen, 'Family allowance', 'other', 'received', p_amount, p_day, teen_entry);
  insert into public.transactions (user_id, amount, type, date, note, source, external_id, payment_method, category_id)
  values (actor, p_amount, 'expense', p_day, 'Family allowance', 'family_allowance', entry_key, 'other', guardian_category)
  returning id into adult_entry;
  insert into public.family_allowance_payments (id, teen_id, payer_id, amount, paid_on, scheduled_for, teen_entry, adult_entry)
  values (p_id, p_teen, actor, p_amount, p_day, p_scheduled, teen_entry, adult_entry);
end;
$$;

create function public.get_family_supervision(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.user_id, 'name', p.display_name, 'status', public.supervised_status(p.user_id),
    'familyId', g.family_id, 'smsApproved', exists (select 1 from public.teen_sms_approvals s where s.teen_id = p.user_id),
    'schedule', (select jsonb_build_object('amount', a.amount,'cadence', a.cadence,'start', a.start_on)
      from public.family_allowance_schedules a where a.teen_id = p.user_id),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'amount', a.amount, 'date', a.paid_on,
      'scheduledFor', a.scheduled_for, 'canEdit', a.payer_id = auth.uid()) order by a.paid_on desc, a.id), '[]')
      from public.family_allowance_payments a where a.teen_id = p.user_id and a.paid_on between p_from and p_to),
    'categories', (select coalesce(jsonb_agg(jsonb_build_object('name', totals.name, 'amount', totals.amount) order by totals.amount desc), '[]')
      from (select coalesce(c.name, 'Uncategorized') as name, sum(t.amount) as amount
        from public.transactions t left join public.categories c on c.id = t.category_id and c.user_id = t.user_id
        where t.user_id = p.user_id and t.type = 'expense' and t.date between p_from and p_to
        group by coalesce(c.name, 'Uncategorized')) totals)
  )), '[]')
  from public.supervised_guardians g join public.supervised_profiles p on p.user_id = g.teen_id
  where g.guardian_id = auth.uid() and public.is_supervising(p.user_id, auth.uid())
    and p_to - p_from between 0 and 366
$$;

create function public.get_my_supervision()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('status', public.supervised_status(auth.uid()), 'name', p.display_name,
    'guardians', (select coalesce(jsonb_agg(coalesce(nullif(s.display_name, ''), 'Guardian')), '[]') from public.supervised_guardians g
      left join public.user_settings s on s.user_id = g.guardian_id where g.teen_id = p.user_id
        and public.is_supervising(p.user_id, g.guardian_id)),
    'smsApproved', exists (select 1 from public.teen_sms_approvals s where s.teen_id = p.user_id))
  from public.supervised_profiles p where p.user_id = auth.uid()
$$;

revoke all on function public.family_adult_only(), public.guard_teen_budget_write(), public.guard_allowance_entry(),
  public.guard_supervised_currency(),
  public.save_family_allowance_schedule(uuid, bigint, text, date),
  public.save_family_allowance_payment(uuid, uuid, bigint, date, date, boolean, boolean),
  public.get_family_supervision(date, date), public.get_my_supervision() from public, anon, authenticated;
grant execute on function public.save_family_allowance_schedule(uuid, bigint, text, date),
  public.save_family_allowance_payment(uuid, uuid, bigint, date, date, boolean, boolean),
  public.get_family_supervision(date, date), public.get_my_supervision() to authenticated;

-- Supervised bank messages and budget tools
create function public.set_teen_sms_approval(p_teen uuid, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_enabled is null or not public.is_supervising(p_teen, auth.uid()) then raise insufficient_privilege; end if;
  perform 1 from public.user_settings where user_id = p_teen for update;
  if not public.is_supervising(p_teen, auth.uid()) then raise insufficient_privilege; end if;
  if p_enabled then
    insert into public.teen_sms_approvals (teen_id, guardian_id) values (p_teen, auth.uid())
    on conflict (teen_id) do update set guardian_id = excluded.guardian_id, approved_at = now();
  else
    delete from public.teen_sms_approvals where teen_id = p_teen;
    delete from public.ingest_tokens where user_id = p_teen;
  end if;
end;
$$;

create or replace function public.set_bank_sms_privacy(p_enabled boolean, p_notice_version text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  status text;
  issued_token text;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  if p_enabled is null or p_notice_version is distinct from 'bank-sms-v1' then
    raise exception 'invalid_bank_sms_choice' using errcode = '22023';
  end if;
  perform 1 from public.user_settings where user_id = uid for update;
  status := public.supervised_status(uid);
  if p_enabled then
    if status <> 'adult' and (status <> 'supervised' or not exists (
      select 1 from public.teen_sms_approvals a where a.teen_id = uid and public.is_supervising(uid, a.guardian_id)
    )) then raise insufficient_privilege; end if;
    issued_token := public.create_ingest_token();
  else
    delete from public.ingest_tokens where user_id = uid;
    if status <> 'adult' then delete from public.teen_sms_approvals where teen_id = uid; end if;
  end if;
  insert into public.privacy_choices (user_id, purpose, allowed, notice_version)
  values (uid, 'bank_sms', p_enabled, p_notice_version);
  return issued_token;
end;
$$;

-- Keep the existing import/deduplication path and check supervision at the draft write boundary.
create function public.guard_supervised_bank_draft() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.supervised_status(new.user_id) <> 'adult' then
    if public.supervised_status(new.user_id) <> 'supervised' or not exists (
      select 1 from public.teen_sms_approvals a where a.teen_id = new.user_id and public.is_supervising(new.user_id, a.guardian_id)
    ) then raise exception 'invalid_token' using errcode = '28000'; end if;
    if new.currency is distinct from 'INR' then
      raise exception 'unsupported_teen_currency' using errcode = '22023';
    end if;
    new.last4 := null;
    new.card_id := null;
    new.upi_ref := null;
  end if;
  return new;
end;
$$;
create trigger guard_supervised_bank_draft before insert on public.bank_drafts
for each row execute function public.guard_supervised_bank_draft();

create function public.review_supervised_bank_draft(p_draft uuid, p_log boolean, p_category uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  draft public.bank_drafts%rowtype;
  entry uuid;
begin
  if p_log is null or public.supervised_status(actor) <> 'supervised' then raise insufficient_privilege; end if;
  select * into draft from public.bank_drafts where id = p_draft and user_id = actor and status = 'new' for update;
  if not found then return; end if;
  if p_log then
    if draft.amount <= 0 or draft.currency <> 'INR' then raise exception 'invalid_bank_draft' using errcode = '22023'; end if;
    if p_category is not null and not exists (select 1 from public.categories c where id = p_category and user_id = actor and is_active) then
      raise insufficient_privilege;
    end if;
    insert into public.transactions (user_id, type, amount, date, payment_method, source, external_id, payee, category_id)
    values (actor, case when draft.kind = 'credit' then 'income' else 'expense' end, draft.amount, draft.sms_date,
      case when draft.kind = 'card' then 'guardian_card' else 'other' end,
      'sms', 'sms:' || draft.dedupe_key, draft.payee, case when draft.kind = 'credit' then null else p_category end)
    returning id into entry;
    if draft.kind = 'credit' then
      insert into public.income_sources (user_id, name, type, status, amount, received_date, transaction_id)
      values (actor, coalesce(draft.payee, 'Bank credit'), 'other', 'received', draft.amount, draft.sms_date, entry);
    end if;
    perform public.log_bank_draft(draft.id, entry);
  else
    update public.bank_drafts set status = 'dismissed', done_at = now() where id = p_draft;
  end if;
end;
$$;

revoke all on function public.set_teen_sms_approval(uuid, boolean), public.guard_supervised_bank_draft(),
  public.review_supervised_bank_draft(uuid, boolean, uuid) from public, anon, authenticated;
grant execute on function public.set_teen_sms_approval(uuid, boolean), public.review_supervised_bank_draft(uuid, boolean, uuid) to authenticated;
create function public.save_supervised_entry(p_id uuid, p_type text, p_amount bigint, p_date date, p_category uuid, p_method text, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  entry public.transactions%rowtype;
  result uuid;
begin
  if public.supervised_status(actor) <> 'supervised' then raise insufficient_privilege; end if;
  if p_type is null or p_type not in ('expense', 'income') or p_amount is null or p_amount not between 1 and 100000000
    or p_date is null or p_date > public.supervised_today() or length(coalesce(p_note, '')) > 300
    or coalesce(p_method, '') not in ('other','cash','upi','debit_card','guardian_card') then
    raise exception 'invalid_teen_entry' using errcode = '22023';
  end if;
  if p_category is not null and not exists (
    select 1 from public.categories where id = p_category and user_id = actor and is_active
  ) then raise insufficient_privilege; end if;
  if p_id is null then
    insert into public.transactions (user_id, type, amount, date, category_id, payment_method, note, source)
    values (actor, p_type, p_amount, p_date, case when p_type = 'expense' then p_category end,
      case when p_type = 'expense' then p_method else 'other' end, nullif(btrim(p_note), ''), 'manual')
    returning id into result;
  else
    select * into entry from public.transactions where id = p_id and user_id = actor and source in ('manual','sms') for update;
    if not found or entry.type <> p_type then raise insufficient_privilege; end if;
    update public.transactions set amount = p_amount, date = p_date, category_id = case when p_type = 'expense' then p_category end,
      payment_method = case when p_type = 'expense' then p_method else 'other' end, note = nullif(btrim(p_note), '')
    where id = p_id;
    result := p_id;
  end if;
  if p_type = 'income' then
    update public.income_sources set amount = p_amount, received_date = p_date, name = coalesce(nullif(btrim(p_note), ''), 'Other income')
    where user_id = actor and transaction_id = result;
    if not found then
      insert into public.income_sources (user_id, name, type, status, amount, received_date, transaction_id)
      values (actor, coalesce(nullif(btrim(p_note), ''), 'Other income'), 'other', 'received', p_amount, p_date, result);
    end if;
  end if;
  return result;
end;
$$;

revoke all on function public.save_supervised_entry(uuid, text, bigint, date, uuid, text, text) from public, anon;
grant execute on function public.save_supervised_entry(uuid, text, bigint, date, uuid, text, text) to authenticated;
create function public.my_supervised_month_totals() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.category_id, 'amount', s.amount)), '[]') from (
    select category_id, sum(amount) as amount from public.transactions
    where user_id = auth.uid() and type = 'expense' and public.supervised_status(auth.uid()) = 'supervised'
      and date >= date_trunc('month', public.supervised_today())::date and date <= public.supervised_today()
    group by category_id
  ) s
$$;
revoke all on function public.my_supervised_month_totals() from public, anon;
grant execute on function public.my_supervised_month_totals() to authenticated;
create table public.supervised_holding_contributions (
  id uuid primary key,
  holding_id uuid not null references public.investments(id) on delete cascade,
  amount bigint not null check (amount between 1 and 100000000),
  recorded_at timestamptz not null default now()
);
alter table public.supervised_holding_contributions enable row level security;
revoke all on public.supervised_holding_contributions from public, anon, authenticated;

create function public.add_supervised_holding_contribution(p_id uuid, p_holding uuid, p_amount bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare recorded uuid;
begin
  if public.supervised_status(auth.uid()) <> 'supervised' then raise insufficient_privilege; end if;
  perform 1 from public.investments where id = p_holding and user_id = auth.uid() and closed_on is null for update;
  if not found then raise insufficient_privilege; end if;
  insert into public.supervised_holding_contributions (id, holding_id, amount) values (p_id, p_holding, p_amount)
  on conflict (id) do nothing returning id into recorded;
  if recorded is null then
    if not exists (select 1 from public.supervised_holding_contributions where id = p_id and holding_id = p_holding and amount = p_amount) then
      raise exception 'holding_request_reused' using errcode = '22023';
    end if;
    return;
  end if;
  update public.investments set amount = amount + p_amount where id = p_holding;
end;
$$;
revoke all on function public.add_supervised_holding_contribution(uuid, uuid, bigint) from public, anon;
grant execute on function public.add_supervised_holding_contribution(uuid, uuid, bigint) to authenticated;
