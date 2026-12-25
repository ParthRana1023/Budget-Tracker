-- Keep the existing avatar column for older clients, but store only an owner-scoped object path.
update storage.buckets set public = false where id = 'avatars';

drop policy if exists "Users can read their own avatars" on storage.objects;
create policy "Users can read their own avatars" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

update public.user_settings s
set avatar_url = (
  select o.name from storage.objects o
  where o.bucket_id = 'avatars'
    and o.name ~ ('^' || s.user_id::text || '/[A-Za-z0-9_-]+\.(png|jpe?g|webp)$')
    and o.name = regexp_replace(s.avatar_url, '^https?://[^/]+/storage/v1/object/public/avatars/', '')
)
where s.avatar_url is not null;

alter table public.user_settings add constraint avatar_owner_path
  check (avatar_url is null or avatar_url ~ ('^' || user_id::text || '/[A-Za-z0-9_-]+\.(png|jpe?g|webp)$'));

-- Older callers can still send the legacy input. It is discarded before it can be stored.
create or replace function public.discard_bank_draft_text()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.raw := null;
  return new;
end;
$$;

revoke all on function public.discard_bank_draft_text() from public;

create trigger discard_bank_draft_text before insert or update of raw on public.bank_drafts
  for each row execute function public.discard_bank_draft_text();

update public.bank_drafts set raw = null where raw is not null;

create table public.privacy_choices (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  purpose text not null check (purpose in ('bank_sms', 'adult_signup', 'terms')),
  allowed boolean not null,
  notice_version text not null,
  recorded_at timestamptz not null default now()
);
alter table public.privacy_choices enable row level security;
revoke all on public.privacy_choices from public, anon, authenticated;
grant select on public.privacy_choices to authenticated;
create policy "Users can read their own privacy choices" on public.privacy_choices for select to authenticated
  using (user_id = (select auth.uid()));
create index privacy_choices_user_idx on public.privacy_choices (user_id, recorded_at);

-- Enable as a Before User Created hook alongside the client rollout. Existing sign-ins are unaffected.
create or replace function public.require_adult_signup(event jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  metadata jsonb := event #> '{user,user_metadata}';
begin
  if (metadata->'adult_declared') is distinct from 'true'::jsonb
     or coalesce(metadata->>'terms_version', '') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(metadata->>'policy_version', '') !~ '^\d{4}-\d{2}-\d{2}$' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 403,
      'message', 'Create your account using the SaveFirst signup form first.'));
  end if;
  return '{}'::jsonb;
end;
$$;

revoke all on function public.require_adult_signup(jsonb) from public, anon, authenticated;
grant execute on function public.require_adult_signup(jsonb) to supabase_auth_admin;

create or replace function public.record_signup_choices()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.raw_user_meta_data->'adult_declared' = 'true'::jsonb
     and new.raw_user_meta_data->>'policy_version' ~ '^\d{4}-\d{2}-\d{2}$'
     and new.raw_user_meta_data->>'terms_version' ~ '^\d{4}-\d{2}-\d{2}$' then
    insert into public.privacy_choices (user_id, purpose, allowed, notice_version) values
      (new.id, 'adult_signup', true, new.raw_user_meta_data->>'policy_version'),
      (new.id, 'terms', true, new.raw_user_meta_data->>'terms_version');
  end if;
  return new;
end;
$$;

revoke all on function public.record_signup_choices() from public;
create trigger on_auth_user_privacy_choices after insert on auth.users
  for each row execute function public.record_signup_choices();

revoke execute on function public.create_ingest_token() from public, anon, authenticated;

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

revoke all on function public.set_bank_sms_privacy(boolean, text) from public, anon;
grant execute on function public.set_bank_sms_privacy(boolean, text) to authenticated;

revoke delete on public.ingest_tokens from authenticated;

-- Run from an approved daily job. The retention schedule and any holds are reviewed before enabling it.
create or replace function public.purge_expired_pending_bank_drafts()
returns bigint language sql security definer set search_path = '' as $$
  with expired as (
    delete from public.bank_drafts where status = 'new' and created_at < now() - interval '30 days'
    returning 1
  ) select count(*) from expired;
$$;

revoke all on function public.purge_expired_pending_bank_drafts() from public, anon, authenticated;
grant execute on function public.purge_expired_pending_bank_drafts() to service_role;

-- Lock the active token through draft insertion so revocation and ingestion are ordered.
create or replace function public.ingest_bank_sms(p_token text, p_draft jsonb)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid;
  v_key text := p_draft->>'dedupe_key';
  v_kind text := p_draft->>'kind';
  v_last4 text := nullif(p_draft->>'last4', '');
  v_card uuid;
  v_id uuid;
begin
  -- Same error for a malformed and an unknown token.
  if p_token is null or p_token !~ '^sf_[0-9a-f]{64}$' then
    raise exception 'invalid_token' using errcode = '28000';
  end if;
  update ingest_tokens set last_used_at = now()
   where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') returning user_id into uid;
  if uid is null then
    raise exception 'invalid_token' using errcode = '28000';
  end if;

  if (select count(*) from bank_drafts where user_id = uid and created_at > now() - interval '1 day') >= 200 then
    raise exception 'draft_limit' using errcode = '54000';
  end if;
  -- Finished drafts are kept 30 days (undo, "already logged" checks), then dropped.
  delete from bank_drafts where user_id = uid and status <> 'new' and done_at < now() - interval '30 days';

  -- Already in the ledger from an earlier draft of the same SMS.
  if exists (select 1 from transactions where user_id = uid and external_id = 'sms:' || v_key) then
    return 'duplicate';
  end if;

  -- The route can't see the user's cards, so the last 4 digits are matched here.
  if v_last4 is not null and v_kind <> 'credit' then
    select id into v_card from credit_cards
     where user_id = uid and last4 = v_last4 and archived_at is null
     order by created_at limit 1;
    if v_card is not null then v_kind := 'card'; end if;
  end if;

  insert into bank_drafts (user_id, kind, amount, currency, payee, last4, card_id, upi_ref, sms_date, dedupe_key)
  values (
    uid, v_kind, (p_draft->>'amount')::bigint, coalesce(p_draft->>'currency', 'INR'),
    nullif(p_draft->>'payee', ''), v_last4, v_card, nullif(p_draft->>'upi_ref', ''),
    coalesce((p_draft->>'sms_date')::date, current_date), v_key
  )
  on conflict (user_id, dedupe_key) do nothing
  returning id into v_id;
  return case when v_id is null then 'duplicate' else 'new' end;
end;
$$;
revoke execute on function public.ingest_bank_sms(text, jsonb) from public;
grant execute on function public.ingest_bank_sms(text, jsonb) to anon, authenticated;


create or replace function public.export_my_data()
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Not authenticated'; end if;
  return jsonb_build_object(
    'exportedAt', now(),
    'amountsIn', 'minor units', -- of `currency`: paise for INR, cents for USD, whole yen for JPY
    'currency', (select s.currency from user_settings s where s.user_id = v_user),
    'profile', (select jsonb_build_object('email', auth.jwt()->>'email', 'name', s.display_name,
                       'hasPhoto', s.avatar_url is not null, 'memberSince', s.created_at)
                  from user_settings s where s.user_id = v_user),
    'plan', (select jsonb_build_object('salary', s.take_home_pay, 'payday', s.month_start_day,
                    'saveFirstPct', s.savings_pct,
                    'saveFirstAmount', s.savings_amount)
               from user_settings s where s.user_id = v_user),
    'planHistory', coalesce((select jsonb_agg(to_jsonb(p) - 'user_id' - 'id' order by p.created_at)
                               from plan_changes p where p.user_id = v_user), '[]'),
    'preferences', (select to_jsonb(s) - 'user_id' - 'take_home_pay' - 'month_start_day' - 'savings_pct' - 'savings_amount'
                              - 'display_name' - 'avatar_url'
                      from user_settings s where s.user_id = v_user),
    'categories', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' order by c.name)
                              from categories c where c.user_id = v_user), '[]'),
    'investments', coalesce((select jsonb_agg(to_jsonb(i) - 'user_id' order by i.start_date)
                               from investments i where i.user_id = v_user), '[]'),
    'investmentInterest', coalesce((select jsonb_agg(to_jsonb(i) - 'user_id' order by i.date)
                                      from investment_interest i where i.user_id = v_user), '[]'),
    'investmentValues', coalesce((select jsonb_agg(to_jsonb(v) - 'user_id' order by v.date)
                                    from investment_values v where v.user_id = v_user), '[]'),
    'loans', coalesce((select jsonb_agg(to_jsonb(d) - 'user_id' order by d.start_date)
                         from debts d where d.user_id = v_user), '[]'),
    'loanPayments', coalesce((select jsonb_agg(to_jsonb(p) - 'user_id' order by p.date)
                                from debt_payments p where p.user_id = v_user), '[]'),
    'netWorthMonths', coalesce((select jsonb_agg(to_jsonb(n) - 'user_id' order by n.month)
                                  from net_worth_months n where n.user_id = v_user), '[]'),
    'dismissedSuggestions', coalesce((select jsonb_agg(to_jsonb(f) - 'user_id' order by f.dismissed_on)
                                        from forecast_dismissals f where f.user_id = v_user), '[]'),
    'oneCycleLimits', coalesce((select jsonb_agg(to_jsonb(l) - 'user_id' order by l.cycle_start)
                                  from category_cycle_limits l where l.user_id = v_user), '[]'),
    'cards', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' order by c.created_at)
                         from credit_cards c where c.user_id = v_user), '[]'),
    'trips', coalesce((select jsonb_agg(to_jsonb(t) - 'user_id' order by t.start_date)
                         from trips t where t.user_id = v_user), '[]'),
    'people', coalesce((select jsonb_agg(to_jsonb(p) - 'user_id' order by p.name)
                          from people p where p.user_id = v_user), '[]'),
    'bankDrafts', coalesce((select jsonb_agg(
                                      to_jsonb(b) - 'user_id' - 'raw' - 'dedupe_key' - 'upi_ref' order by b.created_at)
                                from bank_drafts b where b.user_id = v_user), '[]'),
    'signInHistory', coalesce((select jsonb_agg(to_jsonb(e) - 'user_id' - 'session_id' - 'id' order by e.created_at)
                                    from sign_in_events e where e.user_id = v_user), '[]'),
    'privacyChoices', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' - 'id' order by c.recorded_at)
                                     from privacy_choices c where c.user_id = v_user), '[]'),
    'entries', coalesce((select jsonb_agg(
                                  case when t.external_id like 'sms:%' then to_jsonb(t) - 'user_id' - 'external_id'
                                       else to_jsonb(t) - 'user_id' end order by t.date, t.created_at)
                           from transactions t where t.user_id = v_user), '[]'),
    'recurring', coalesce((select jsonb_agg(to_jsonb(r) - 'user_id' order by r.created_at)
                             from recurring_items r where r.user_id = v_user), '[]'),
    'goals', coalesce((select jsonb_agg(to_jsonb(g) - 'user_id' order by g.created_at)
                         from savings_goals g where g.user_id = v_user), '[]'),
    'goalContributions', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' order by c.date)
                                     from goal_contributions c where c.user_id = v_user), '[]'),
    'incomeOnHold', coalesce((select jsonb_agg(to_jsonb(i) - 'user_id' order by i.created_at)
                                from income_sources i where i.user_id = v_user and i.status = 'expected'), '[]')
  );
end;
$$;
revoke execute on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;
