-- v12: loan bills carry their loan, and the data download includes loans (plans/v12-handoff-plan.md
-- D1, Phase 6). Re-runnable.

-- ---------------------------------------------------------------- loan bills carry debt_id
-- A recorded recurring bill has external_id 'recurring:<item id>:<month>'. Every way of recording
-- one (several RPCs) goes through this trigger: if an open loan is linked to that bill, the entry
-- gets its debt_id. Runs as the caller, so RLS keeps it to their own loans.
create or replace function public.link_debt_payment()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item text := split_part(new.external_id, ':', 2);
begin
  if new.debt_id is null and new.type = 'expense' and new.external_id like 'recurring:%'
     and v_item ~ '^[0-9a-f-]{36}$' then
    select d.id into new.debt_id
      from public.debts d
     where d.user_id = new.user_id and d.recurring_item_id = v_item::uuid and d.closed_on is null
     order by d.start_date desc
     limit 1;
  end if;
  return new;
end;
$$;
drop trigger if exists transactions_link_debt on public.transactions;
create trigger transactions_link_debt before insert on public.transactions
  for each row execute function public.link_debt_payment();

-- Linking a loan to a bill (or moving it to another) takes that bill's entries from the loan's
-- start; entries the old bill linked are let go. Payments logged by hand keep their link.
create or replace function public.relink_debt_payments()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.recurring_item_id is not null then
    update public.transactions
       set debt_id = null
     where user_id = new.user_id and debt_id = new.id
       and external_id like 'recurring:' || old.recurring_item_id || ':%';
  end if;
  if new.recurring_item_id is not null then
    update public.transactions
       set debt_id = new.id
     where user_id = new.user_id and type = 'expense' and debt_id is null and date >= new.start_date
       and external_id like 'recurring:' || new.recurring_item_id || ':%';
  end if;
  return null;
end;
$$;
drop trigger if exists debts_relink_payments on public.debts;
create trigger debts_relink_payments after insert or update of recurring_item_id, start_date on public.debts
  for each row execute function public.relink_debt_payments();

-- ---------------------------------------------------------------- data download
-- The trips version, plus loans; investment values and people were missing too.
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
