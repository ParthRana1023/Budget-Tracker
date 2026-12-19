-- Keep same-day payments that were present at each check, so a replacement can
-- be recognized even if it has new transaction and group IDs.
alter table public.user_settings add column if not exists bank_check_payments jsonb;
alter table public.user_settings add column if not exists cash_check_payments jsonb;

create or replace function public.snapshot_balance_payments()
returns trigger language plpgsql security invoker set search_path = public as $$
declare
  bank_changed boolean := (new.bank_date, new.bank_checked_at) is distinct from (old.bank_date, old.bank_checked_at);
  cash_changed boolean := (new.cash_as_of, new.cash_seen) is distinct from (old.cash_as_of, old.cash_seen)
    or (new.cash_as_of is not null and new.cash_check_payments is null);
  bank_snapshot jsonb;
  cash_snapshot jsonb;
begin
  if not bank_changed and not cash_changed then return new; end if;

  select coalesce(jsonb_agg(to_jsonb(p) - 'for_bank' - 'for_cash') filter (where p.for_bank), '[]'),
         coalesce(jsonb_agg(to_jsonb(p) - 'for_bank' - 'for_cash') filter (where p.for_cash), '[]')
    into bank_snapshot, cash_snapshot
    from (
      select t.id, t.type, t.amount, t.payee, t.via, t.payment_method, t.trip_id, t.base_currency,
             t.reimbursement_id, t.pay_group,
             bank_changed and t.date = new.bank_date and t.created_at <= new.bank_checked_at
               and not (t.payment_method is not distinct from 'cash' and new.cash_from is not null and t.date >= new.cash_from) as for_bank,
             cash_changed and t.date = new.cash_as_of and t.payment_method = 'cash' and t.id = any(new.cash_seen) as for_cash
      from transactions t
      where t.user_id = new.user_id and t.date in (new.bank_date, new.cash_as_of)
        and t.type in ('repayment', 'settlement') and t.payment_method is distinct from 'offset'
    ) p;

  if bank_changed then new.bank_check_payments := bank_snapshot; end if;
  if cash_changed then new.cash_check_payments := cash_snapshot; end if;
  return new;
end;
$$;

drop trigger if exists user_settings_snapshot_balance_payments on public.user_settings;
create trigger user_settings_snapshot_balance_payments
before update of bank_date, bank_checked_at, cash_as_of, cash_seen on public.user_settings
for each row execute function public.snapshot_balance_payments();

-- A close's timestamp is distinct from updated_at, which also changes on edits and base switches.
alter table public.investments add column if not exists closed_logged_at timestamptz;

create or replace function public.stamp_investment_close()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.closed_on is distinct from old.closed_on then
    new.closed_logged_at := case when new.closed_on is not null then now() end;
  end if;
  return new;
end;
$$;

drop trigger if exists investments_stamp_close on public.investments;
create trigger investments_stamp_close before insert or update of closed_on on public.investments
for each row execute function public.stamp_investment_close();
