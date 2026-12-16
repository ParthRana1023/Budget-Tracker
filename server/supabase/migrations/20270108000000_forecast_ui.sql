-- v13 forecast UI (plans/v13-ui-plan.md UI-0): a dismissed suggestion keeps the score it had, so it
-- comes back only when it gets more useful; and a category can have a different limit for one pay
-- cycle ("Dec only" from Reports > Suggestions). Re-runnable.

-- ---------------------------------------------------------------- dismissed suggestions
alter table public.forecast_dismissals add column if not exists score bigint;
alter table public.forecast_dismissals drop constraint if exists forecast_dismissals_score_check;
alter table public.forecast_dismissals add constraint forecast_dismissals_score_check check (score is null or score >= 0);

-- ---------------------------------------------------------------- one-cycle limits
-- The limit a category has for the pay cycle starting on cycle_start, in place of its monthly_limit.
-- Same-owner link to the category, gone with it.
create table if not exists public.category_cycle_limits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category_id uuid not null,
  cycle_start date not null,
  monthly_limit bigint not null check (monthly_limit >= 0),
  created_at timestamptz not null default now(),
  constraint category_cycle_limits_category_cycle_key unique (category_id, cycle_start),
  constraint category_cycle_limits_category_id_fkey foreign key (category_id, user_id)
    references public.categories (id, user_id) on delete cascade
);
create index if not exists idx_category_cycle_limits_user on public.category_cycle_limits (user_id, cycle_start);
alter table public.category_cycle_limits enable row level security;
drop policy if exists "Users can manage their own one-cycle limits" on public.category_cycle_limits;
create policy "Users can manage their own one-cycle limits" on public.category_cycle_limits
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- data download
-- The v13 forecast version plus one-cycle limits.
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
                       'photo', s.avatar_url, 'memberSince', s.created_at)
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
    'entries', coalesce((select jsonb_agg(to_jsonb(t) - 'user_id' order by t.date, t.created_at)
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
grant execute on function public.export_my_data() to authenticated;
