-- Preview invitation details only for the confirmed adult recipient.
create function public.get_family_invitation(p_token text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('familyName', f.name)
  from public.family_invitations i
  join public.families f on f.id = i.family_id
  join auth.users u on u.id = auth.uid()
  where p_token ~ '^[a-f0-9]{64}$'
    and i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and i.email = lower(u.email) and u.email_confirmed_at is not null
    and public.supervised_status(u.id) = 'adult'
    and i.resolved_at is null and i.expires_at > now()
$$;

revoke all on function public.get_family_invitation(text) from public, anon;
grant execute on function public.get_family_invitation(text) to authenticated;

create or replace function public.get_family_supervision(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.user_id, 'name', p.display_name, 'status', public.supervised_status(p.user_id),
    'familyId', g.family_id, 'smsApproved', exists (select 1 from public.teen_sms_approvals s where s.teen_id = p.user_id),
    'schedule', (select jsonb_build_object('amount', a.amount,'cadence', a.cadence,'start', a.start_on)
      from public.family_allowance_schedules a where a.teen_id = p.user_id),
    -- A current weekly or monthly occurrence falls within the last 31 days.
    -- Payment dates belong to the selected report, and can differ from their scheduled dates.
    'recentPaidOccurrences', (select coalesce(jsonb_agg(a.scheduled_for), '[]')
      from public.family_allowance_payments a where a.teen_id = p.user_id
        and a.scheduled_for between public.supervised_today() - 31 and public.supervised_today()),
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
