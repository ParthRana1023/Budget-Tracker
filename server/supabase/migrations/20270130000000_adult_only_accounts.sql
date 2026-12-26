begin;

-- Stop the upgrade before removing access controls if a previous install has real data.
-- Hold these tables against writes between the preflight and removal.
lock table auth.users, public.transactions, public.supervised_profiles in share row exclusive mode;
do $$
begin
  if exists (select 1 from public.supervised_profiles)
     or exists (select 1 from auth.users where raw_app_meta_data ? 'savefirst_supervised'
                                           or raw_user_meta_data ? 'supervised_invitation') then
    raise exception 'Cannot retire supervision while supervised accounts exist.';
  end if;

  if exists (select 1 from public.transactions where payment_method = 'guardian_card' or source = 'family_allowance')
     or exists (select 1 from public.family_allowance_payments)
     or exists (select 1 from public.supervised_holding_contributions) then
    raise exception 'Cannot retire supervision while supervised ledger records exist.';
  end if;
end;
$$;

create or replace function public.require_adult_signup(event jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  metadata jsonb := event #> '{user,user_metadata}';
  provider text := event #>> '{user,app_metadata,provider}';
begin
  if metadata ? 'supervised_invitation' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403,
      'message', 'SaveFirst accounts are available to people aged 18 or older.'));
  end if;
  if provider = 'google' then
    if (metadata->'email_verified') = 'true'::jsonb and exists (
      select 1 from public.google_signup_intents g
      where g.subject = coalesce(metadata->>'provider_id', metadata->>'sub')
        and g.email = lower(event #>> '{user,email}') and g.expires_at > now()
    ) then return '{}'::jsonb; end if;
    return jsonb_build_object('error', jsonb_build_object('http_code', 403,
      'message', 'Start Google registration from the SaveFirst signup page.'));
  end if;

  if (metadata->'adult_declared') is distinct from 'true'::jsonb
     or coalesce(metadata->>'terms_version', '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(metadata->>'policy_version', '') !~ '^\d{4}-\d{2}-\d{2}$' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403,
      'message', 'Create your account using the SaveFirst signup form first.'));
  end if;
  return '{}'::jsonb;
end;
$$;

create or replace function public.set_bank_sms_privacy(p_enabled boolean, p_notice_version text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  issued_token text;
begin
  if uid is null then raise exception 'not_signed_in' using errcode = '28000'; end if;
  if p_enabled is null or p_notice_version is distinct from 'bank-sms-v1' then
    raise exception 'invalid_bank_sms_choice' using errcode = '22023';
  end if;

  -- Serialize choices for this account, even when a token has not been issued yet.
  perform 1 from public.user_settings where user_id = uid for update;
  if p_enabled then
    issued_token := public.create_ingest_token();
  else
    delete from public.ingest_tokens where user_id = uid;
  end if;
  insert into public.privacy_choices (user_id, purpose, allowed, notice_version)
  values (uid, 'bank_sms', p_enabled, p_notice_version);
  return issued_token;
end;
$$;

-- Preview invitation details only for the confirmed adult recipient.
create or replace function public.get_family_invitation(p_token text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('familyName', f.name)
  from public.family_invitations i
  join public.families f on f.id = i.family_id
  join auth.users u on u.id = auth.uid()
  where p_token ~ '^[a-f0-9]{64}$'
    and i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and i.email = lower(u.email) and u.email_confirmed_at is not null
    and i.resolved_at is null and i.expires_at > now()
$$;

revoke all on function public.get_family_invitation(text) from public, anon;
grant execute on function public.get_family_invitation(text) to authenticated;

create index if not exists family_invitations_pending_email_idx on public.family_invitations (email, expires_at)
  where resolved_at is null;

create or replace function public.get_my_family_invitations()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'familyName', f.name)
    order by i.expires_at, i.id), '[]'::jsonb)
  from auth.users u
  join public.family_invitations i on i.email = lower(u.email)
  join public.families f on f.id = i.family_id
  where u.id = auth.uid() and u.email_confirmed_at is not null
    and i.resolved_at is null and i.expires_at > now()
$$;

-- Both invitation entry points recheck the recipient and resolve the same row.
create or replace function public.respond_to_my_family_invitation(p_invite uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  address text;
  family uuid;
begin
  if actor is null then raise insufficient_privilege; end if;
  select lower(u.email) into address from auth.users u where u.id = actor and u.email_confirmed_at is not null;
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

-- Remove supervision-specific guards. Keep ownership policies on the underlying data.
drop trigger zz_complete_supervised_provisioning on auth.users;
drop trigger family_organizer_adult on public.families;
drop trigger family_member_adult on public.family_members;
drop trigger revoke_supervised_sms on public.supervised_guardians;
drop trigger guard_family_allowance_entry on public.transactions;
drop trigger supervised_budget_currency on public.user_settings;
drop trigger guard_supervised_bank_draft on public.bank_drafts;

do $$
declare relation text;
begin
  foreach relation in array array['transactions','categories','savings_goals','goal_contributions','bank_drafts',
      'investments','investment_values','investment_interest','ingest_tokens','income_sources']
  loop
    execute format('drop policy supervised_budget_access on public.%I', relation);
  end loop;
  foreach relation in array array['credit_cards','debts','debt_payments','push_subscriptions','trips','people','recurring_items',
      'transactions','categories','savings_goals','goal_contributions','bank_drafts',
      'investments','investment_values','investment_interest','ingest_tokens','income_sources']
  loop
    execute format('drop trigger supervised_budget_write on public.%I', relation);
  end loop;
end;
$$;

alter table public.transactions drop constraint transactions_payment_method_check;
alter table public.transactions add constraint transactions_payment_method_check
  check (payment_method in ('upi', 'debit_card', 'credit_card', 'cash', 'other', 'offset'));

drop function public.complete_supervised_provisioning(),
  public.reserve_supervised_enrollment(uuid, uuid, text, text, date, text),
  public.cancel_supervised_enrollment(uuid),
  public.request_supervised_guardian(uuid, uuid),
  public.get_my_guardian_requests(),
  public.add_supervised_guardian(uuid, uuid, text),
  public.withdraw_supervised_consent(uuid),
  public.revoke_teen_sms_after_guardian_leaves(),
  public.accept_supervised_account(),
  public.graduate_supervised_account(text, text),
  public.family_adult_only(),
  public.guard_teen_budget_write(),
  public.guard_allowance_entry(),
  public.guard_supervised_currency(),
  public.save_family_allowance_schedule(uuid, bigint, text, date),
  public.save_family_allowance_payment(uuid, uuid, bigint, date, date, boolean, boolean),
  public.get_family_supervision(date, date),
  public.get_my_supervision(),
  public.set_teen_sms_approval(uuid, boolean),
  public.guard_supervised_bank_draft(),
  public.review_supervised_bank_draft(uuid, boolean, uuid),
  public.save_supervised_entry(uuid, text, bigint, date, uuid, text, text),
  public.my_supervised_month_totals(),
  public.add_supervised_holding_contribution(uuid, uuid, bigint),
  public.my_supervised_status(),
  public.is_supervising(uuid, uuid),
  public.can_use_budget();

drop function public.supervised_status(uuid);
drop function public.supervised_today();

drop table public.supervised_guardian_requests, public.teen_sms_approvals,
  public.family_allowance_schedules, public.family_allowance_payments, public.supervised_holding_contributions,
  public.supervised_enrollments, public.supervised_guardians, public.supervised_profiles;

commit;
