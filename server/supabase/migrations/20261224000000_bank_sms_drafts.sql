-- v10: bank SMS drafts. An iOS Shortcut forwards a bank SMS to /api/ingest/sms with the user's
-- ingest token; the route parses it (client/src/lib/bankSms.mjs) and calls ingest_bank_sms, which
-- stores a draft. Drafts never touch balances: the user logs each one through Log expense (then
-- log_bank_draft) or dismisses it. Only the token's sha-256 is stored. Re-runnable.

-- Optional last 4 digits so a card alert SMS lands on the right card.
alter table public.credit_cards
  add column if not exists last4 text check (last4 is null or last4 ~ '^[0-9]{4}$');

create table if not exists public.ingest_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
alter table public.ingest_tokens enable row level security;
drop policy if exists "Users can view their own ingest token" on public.ingest_tokens;
create policy "Users can view their own ingest token" on public.ingest_tokens
  for select using (auth.uid() = user_id);
drop policy if exists "Users can revoke their own ingest token" on public.ingest_tokens;
create policy "Users can revoke their own ingest token" on public.ingest_tokens
  for delete using (auth.uid() = user_id);

create table if not exists public.bank_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('debit', 'card', 'credit')),
  amount bigint not null check (amount > 0),
  currency text not null check (public.is_supported_currency(currency)),
  payee text check (payee is null or char_length(payee) <= 120),
  last4 text check (last4 is null or last4 ~ '^[0-9]{4}$'),
  card_id uuid references public.credit_cards(id) on delete set null,
  upi_ref text check (upi_ref is null or upi_ref ~ '^[0-9]{12}$'),
  sms_date date not null,
  raw text check (raw is null or char_length(raw) <= 500),
  dedupe_key text not null check (char_length(dedupe_key) between 1 and 64),
  status text not null default 'new' check (status in ('new', 'logged', 'dismissed')),
  transaction_id uuid references public.transactions(id) on delete set null,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  unique (user_id, dedupe_key)
);
create index if not exists bank_drafts_user_status on public.bank_drafts (user_id, status, created_at);
alter table public.bank_drafts enable row level security;
drop policy if exists "Users can view their own bank drafts" on public.bank_drafts;
create policy "Users can view their own bank drafts" on public.bank_drafts
  for select using (auth.uid() = user_id);
drop policy if exists "Users can update their own bank drafts" on public.bank_drafts;
create policy "Users can update their own bank drafts" on public.bank_drafts
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users can delete their own bank drafts" on public.bank_drafts;
create policy "Users can delete their own bank drafts" on public.bank_drafts
  for delete using (auth.uid() = user_id);

-- New token for the signed-in user, replacing any old one. The plain token is returned once.
create or replace function public.create_ingest_token()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  token text := 'sf_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if uid is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;
  insert into ingest_tokens (user_id, token_hash)
  values (uid, encode(sha256(convert_to(token, 'UTF8')), 'hex'))
  on conflict (user_id) do update set token_hash = excluded.token_hash, created_at = now(), last_used_at = null;
  return token;
end;
$$;
revoke execute on function public.create_ingest_token() from public, anon;
grant execute on function public.create_ingest_token() to authenticated;

-- Called by /api/ingest/sms (anon key + token). Returns 'new' or 'duplicate'.
-- p_draft: { kind, amount, currency, payee, last4, upi_ref, sms_date, raw, dedupe_key }.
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
  select user_id into uid from ingest_tokens where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if uid is null then
    raise exception 'invalid_token' using errcode = '28000';
  end if;
  update ingest_tokens set last_used_at = now() where user_id = uid;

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

  insert into bank_drafts (user_id, kind, amount, currency, payee, last4, card_id, upi_ref, sms_date, raw, dedupe_key)
  values (
    uid, v_kind, (p_draft->>'amount')::bigint, coalesce(p_draft->>'currency', 'INR'),
    nullif(p_draft->>'payee', ''), v_last4, v_card, nullif(p_draft->>'upi_ref', ''),
    coalesce((p_draft->>'sms_date')::date, current_date), left(p_draft->>'raw', 500), v_key
  )
  on conflict (user_id, dedupe_key) do nothing
  returning id into v_id;
  return case when v_id is null then 'duplicate' else 'new' end;
end;
$$;
revoke execute on function public.ingest_bank_sms(text, jsonb) from public;
grant execute on function public.ingest_bank_sms(text, jsonb) to anon, authenticated;

-- After Log expense saved the entry: mark the draft logged and drop the SMS text.
create or replace function public.log_bank_draft(p_draft uuid, p_transaction uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if not exists (select 1 from transactions where id = p_transaction and user_id = auth.uid()) then
    raise exception 'transaction_not_found' using errcode = 'P0002';
  end if;
  update bank_drafts
     set status = 'logged', transaction_id = p_transaction, raw = null, done_at = now()
   where id = p_draft and user_id = auth.uid() and status = 'new';
  if not found then
    raise exception 'draft_not_found' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.log_bank_draft(uuid, uuid) from public, anon;
grant execute on function public.log_bank_draft(uuid, uuid) to authenticated;

-- Dismiss (p_dismiss true) or Undo a dismiss (false).
create or replace function public.dismiss_bank_draft(p_draft uuid, p_dismiss boolean default true)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  update bank_drafts
     set status = case when p_dismiss then 'dismissed' else 'new' end,
         done_at = case when p_dismiss then now() end
   where id = p_draft and user_id = auth.uid()
     and status = case when p_dismiss then 'new' else 'dismissed' end;
  if not found then
    raise exception 'draft_not_found' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.dismiss_bank_draft(uuid, boolean) from public, anon;
grant execute on function public.dismiss_bank_draft(uuid, boolean) to authenticated;
