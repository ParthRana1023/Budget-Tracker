alter table public.google_signup_intents
  add column display_name text check (display_name is null or char_length(display_name) between 1 and 80);

create function public.reserve_google_signup(p_subject text, p_email text, p_terms_version date, p_policy_version date, p_display_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare reservation uuid;
begin
  p_display_name := nullif(btrim(p_display_name), '');
  if p_subject is null or p_subject !~ '^[A-Za-z0-9_-]{1,255}$'
     or length(coalesce(p_email, '')) not between 3 and 254
     or p_terms_version is null or p_policy_version is null
     or char_length(p_display_name) > 80 or p_display_name ~ '[[:cntrl:]]' then
    raise exception 'invalid_google_signup' using errcode = '22023';
  end if;
  delete from public.google_signup_intents where expires_at <= now();
  insert into public.google_signup_intents (subject, email, terms_version, policy_version, display_name)
  values (p_subject, lower(p_email), p_terms_version, p_policy_version, p_display_name)
  on conflict (subject) do update set
    intent_id = gen_random_uuid(), email = excluded.email, terms_version = excluded.terms_version,
    policy_version = excluded.policy_version, display_name = excluded.display_name,
    expires_at = excluded.expires_at
  returning intent_id into reservation;
  return reservation;
end;
$$;

-- Accept requests already in flight when the signup form is deployed.
create or replace function public.reserve_google_signup(p_subject text, p_email text, p_terms_version date, p_policy_version date)
returns uuid language sql security definer set search_path = '' as $$
  select public.reserve_google_signup(p_subject, p_email, p_terms_version, p_policy_version, null::text)
$$;

revoke all on function public.reserve_google_signup(text, text, date, date, text) from public, anon, authenticated;
grant execute on function public.reserve_google_signup(text, text, date, date, text) to service_role;

create or replace function public.record_signup_choices()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  consent public.google_signup_intents%rowtype;
  signup_name text := nullif(btrim(new.raw_user_meta_data->>'display_name'), '');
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
    update public.user_settings set policy_version = consent.policy_version, policy_accepted_at = now(),
      display_name = coalesce(consent.display_name, display_name)
    where user_id = new.id;
  elsif new.raw_user_meta_data->'adult_declared' = 'true'::jsonb
     and new.raw_user_meta_data->>'policy_version' ~ '^\d{4}-\d{2}-\d{2}$'
     and new.raw_user_meta_data->>'terms_version' ~ '^\d{4}-\d{2}-\d{2}$' then
    insert into public.privacy_choices (user_id, purpose, allowed, notice_version) values
      (new.id, 'adult_signup', true, new.raw_user_meta_data->>'policy_version'),
      (new.id, 'terms', true, new.raw_user_meta_data->>'terms_version');
    if char_length(signup_name) between 1 and 80 and signup_name !~ '[[:cntrl:]]' then
      update public.user_settings set display_name = signup_name
      where user_id = new.id and display_name is null;
    end if;
  end if;
  return new;
end;
$$;
