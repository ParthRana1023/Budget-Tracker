-- Short-lived consent after SaveFirst's server has completed the Google OAuth exchange.
create table public.google_signup_intents (
  subject text primary key,
  intent_id uuid not null default gen_random_uuid(),
  email text not null,
  terms_version date not null,
  policy_version date not null,
  expires_at timestamptz not null default now() + interval '2 minutes'
);
alter table public.google_signup_intents enable row level security;
revoke all on public.google_signup_intents from public, anon, authenticated;

create function public.reserve_google_signup(p_subject text, p_email text, p_terms_version date, p_policy_version date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare reservation uuid;
begin
  if p_subject is null or p_subject !~ '^[A-Za-z0-9_-]{1,255}$'
     or length(coalesce(p_email, '')) not between 3 and 254
     or p_terms_version is null or p_policy_version is null then
    raise exception 'invalid_google_signup' using errcode = '22023';
  end if;
  delete from public.google_signup_intents where expires_at <= now();
  insert into public.google_signup_intents (subject, email, terms_version, policy_version)
  values (p_subject, lower(p_email), p_terms_version, p_policy_version)
  on conflict (subject) do update set
    intent_id = gen_random_uuid(), email = excluded.email, terms_version = excluded.terms_version,
    policy_version = excluded.policy_version, expires_at = excluded.expires_at
  returning intent_id into reservation;
  return reservation;
end;
$$;

create function public.clear_google_signup(p_subject text, p_intent uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.google_signup_intents where subject = p_subject and intent_id = p_intent
$$;

revoke all on function public.reserve_google_signup(text, text, date, date),
  public.clear_google_signup(text, uuid) from public, anon, authenticated;
grant execute on function public.reserve_google_signup(text, text, date, date),
  public.clear_google_signup(text, uuid) to service_role;

create or replace function public.require_adult_signup(event jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  metadata jsonb := event #> '{user,user_metadata}';
  provider text := event #>> '{user,app_metadata,provider}';
begin
  if provider = 'google' then
    if (metadata->'email_verified') = 'true'::jsonb and exists (
      select 1 from public.google_signup_intents g
      where g.subject = coalesce(metadata->>'provider_id', metadata->>'sub')
        and g.email = lower(event #>> '{user,email}') and g.expires_at > now()
    ) then return '{}'::jsonb; end if;
    return jsonb_build_object('error', jsonb_build_object('http_code', 403,
      'message', 'Start Google registration from the SaveFirst signup page.'));
  end if;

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

create or replace function public.record_signup_choices()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  consent public.google_signup_intents%rowtype;
begin
  if new.raw_app_meta_data->>'provider' = 'google' then
    delete from public.google_signup_intents g
    where new.raw_user_meta_data->'email_verified' = 'true'::jsonb
      and g.subject = coalesce(new.raw_user_meta_data->>'provider_id', new.raw_user_meta_data->>'sub')
      and g.email = lower(new.email) and g.expires_at > now()
    returning g.* into consent;
    if not found then raise insufficient_privilege; end if;
    insert into public.privacy_choices (user_id, purpose, allowed, notice_version) values
      (new.id, 'adult_signup', true, consent.policy_version::text),
      (new.id, 'terms', true, consent.terms_version::text);
    update public.user_settings set policy_version = consent.policy_version, policy_accepted_at = now()
    where user_id = new.id;
  elsif new.raw_user_meta_data->'adult_declared' = 'true'::jsonb
     and new.raw_user_meta_data->>'policy_version' ~ '^\d{4}-\d{2}-\d{2}$'
     and new.raw_user_meta_data->>'terms_version' ~ '^\d{4}-\d{2}-\d{2}$' then
    insert into public.privacy_choices (user_id, purpose, allowed, notice_version) values
      (new.id, 'adult_signup', true, new.raw_user_meta_data->>'policy_version'),
      (new.id, 'terms', true, new.raw_user_meta_data->>'terms_version');
  end if;
  return new;
end;
$$;
