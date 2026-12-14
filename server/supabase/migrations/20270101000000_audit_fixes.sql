-- Audit fixes (plans/audit-fixes-plan.md). Re-runnable.

-- ---------------------------------------------------------------- a new password lifts a lockout
-- A locked account (20261230000000_sign_in_lockout.sql) stayed locked for 24 hours even after the
-- owner reset the password from "Forgot password". Setting a password (reset, Account > Password,
-- or the unlock link's reset) now clears the lock and the failed tries for that account.
create or replace function public.clear_lock_on_password_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.account_locks where user_id = new.id;
  delete from public.sign_in_failures where email_hash = public.sign_in_email_hash(new.email);
  return new;
end;
$$;
revoke execute on function public.clear_lock_on_password_change() from public, anon, authenticated;

drop trigger if exists on_auth_password_changed on auth.users;
create trigger on_auth_password_changed
  after update of encrypted_password on auth.users
  for each row
  when (new.encrypted_password is distinct from old.encrypted_password)
  execute procedure public.clear_lock_on_password_change();

-- ---------------------------------------------------------------- list popups save in one transaction
-- The Categories and Recurring items popups wrote row by row, so a failure halfway left half a
-- save behind (and Undo then reverted to a state that never existed). Each popup now sends its
-- whole diff to one function: every write lands, or none does. SECURITY INVOKER, so RLS still
-- decides which rows the caller may touch; user_id on new rows is always the caller.
create or replace function public.write_own_rows(
  p_table regclass, p_cols text[], p_updates jsonb, p_deletes uuid[], p_inserts jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r jsonb;
  cols text;
begin
  if p_table not in ('public.categories'::regclass, 'public.recurring_items'::regclass) then
    raise exception 'write_own_rows: % is not allowed', p_table;
  end if;
  for r in select * from jsonb_array_elements(coalesce(p_updates, '[]'::jsonb)) loop
    select string_agg(quote_ident(k), ', ') into cols
      from jsonb_object_keys(r -> 'patch') k where k = any(p_cols);
    if cols is null then continue; end if;
    execute format('update %1$s set (%2$s) = (select %2$s from jsonb_populate_record(null::%1$s, $1)) where id = $2',
                   p_table, cols)
      using r -> 'patch', (r ->> 'id')::uuid;
  end loop;
  if cardinality(p_deletes) > 0 then
    execute format('delete from %1$s where id = any($1)', p_table) using p_deletes;
  end if;
  for r in select * from jsonb_array_elements(coalesce(p_inserts, '[]'::jsonb)) loop
    select string_agg(quote_ident(k), ', ') into cols
      from jsonb_object_keys(r) k where k = any(p_cols);
    execute format('insert into %1$s (user_id%2$s) select auth.uid()%2$s from jsonb_populate_record(null::%1$s, $1)',
                   p_table, coalesce(', ' || cols, ''))
      using r;
  end loop;
end;
$$;
revoke execute on function public.write_own_rows(regclass, text[], jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.write_own_rows(regclass, text[], jsonb, uuid[], jsonb) to authenticated;

-- p_updates: [{id, patch}], p_inserts: [row]; the shapes lib/categoryDiff.mjs builds.
create or replace function public.save_categories(p_updates jsonb, p_inserts jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
  select public.write_own_rows('public.categories',
    array['name', 'type', 'monthly_limit', 'due_day', 'is_active',
          'original_amount', 'original_currency', 'fx_rate', 'fx_date'],
    p_updates, null, p_inserts);
$$;
revoke execute on function public.save_categories(jsonb, jsonb) from public, anon;
grant execute on function public.save_categories(jsonb, jsonb) to authenticated;

-- Undo re-inserts deleted rows whole, so inserts keep every column (and their id) but user_id.
create or replace function public.save_recurring_items(p_updates jsonb, p_deletes uuid[], p_inserts jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
  select public.write_own_rows('public.recurring_items',
    array['id', 'name', 'amount', 'type', 'category_id', 'day_of_month', 'active', 'created_at',
          'starts_on', 'undone_months', 'income_type', 'skip_month', 'payment_method',
          'original_amount', 'original_currency', 'fx_rate', 'fx_date', 'card_id', 'split'],
    p_updates, p_deletes, p_inserts);
$$;
revoke execute on function public.save_recurring_items(jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.save_recurring_items(jsonb, uuid[], jsonb) to authenticated;
