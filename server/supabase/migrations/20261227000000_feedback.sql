-- v11: contact form and in-app feedback. Rows are written only by POST /api/feedback through
-- submit_feedback (service role). No client policies: nobody reads feedback from the app.
-- submit_feedback limits 5 messages an hour per IP hash and per account, and 200 an hour in all.
-- Rows older than a year are removed on insert. Re-runnable.

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  ref text not null,
  topic text not null check (topic in ('feedback', 'bug', 'question', 'privacy', 'idea', 'other')),
  rating smallint check (rating between 1 and 5),
  message text not null check (char_length(message) between 10 and 2000),
  name text check (char_length(name) <= 80),
  email text check (char_length(email) <= 254),
  device text check (char_length(device) <= 300),
  page text check (char_length(page) <= 200),
  source text not null check (source in ('contact', 'in-app')),
  user_id uuid references auth.users (id) on delete set null,
  ip_hash text,
  created_at timestamptz not null default now()
);
alter table public.feedback enable row level security;
create index if not exists feedback_created_idx on public.feedback (created_at);
create index if not exists feedback_ip_idx on public.feedback (ip_hash, created_at);
create index if not exists feedback_user_idx on public.feedback (user_id, created_at);

create or replace function public.submit_feedback(
  p_topic text,
  p_rating smallint,
  p_message text,
  p_name text,
  p_email text,
  p_device text,
  p_page text,
  p_source text,
  p_user_id uuid,
  p_ip_hash text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref text := 'SF-' || lpad(floor(random() * 1000000)::int::text, 6, '0');
begin
  if (select count(*) from public.feedback where created_at > now() - interval '1 hour') >= 200
    or (p_ip_hash is not null and (select count(*) from public.feedback
          where ip_hash = p_ip_hash and created_at > now() - interval '1 hour') >= 5)
    or (p_user_id is not null and (select count(*) from public.feedback
          where user_id = p_user_id and created_at > now() - interval '1 hour') >= 5)
  then
    raise exception 'Too many messages' using errcode = 'P0429';
  end if;
  insert into public.feedback (ref, topic, rating, message, name, email, device, page, source, user_id, ip_hash)
  values (v_ref, p_topic, p_rating, btrim(p_message), nullif(btrim(p_name), ''), nullif(btrim(p_email), ''),
          p_device, p_page, p_source, p_user_id, p_ip_hash);
  delete from public.feedback where created_at < now() - interval '1 year';
  return v_ref;
end;
$$;
revoke execute on function public.submit_feedback(text, smallint, text, text, text, text, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.submit_feedback(text, smallint, text, text, text, text, text, text, uuid, text) to service_role;
