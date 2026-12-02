-- Delete an investment as if it was never added: every entry its interest or closing made
-- (goal contributions go with them, on delete cascade), its interest rows, then the investment.
-- Money moving into or out of it is worked out from the row, so that goes too.
create or replace function public.delete_investment(p_inv uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  if not exists (select 1 from investments where id = p_inv and user_id = auth.uid()) then
    raise exception 'Investment not found';
  end if;
  delete from transactions where user_id = auth.uid() and investment_id = p_inv;
  delete from investments where id = p_inv and user_id = auth.uid();
end;
$$;
grant execute on function public.delete_investment(uuid) to authenticated;
