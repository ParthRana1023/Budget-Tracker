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
