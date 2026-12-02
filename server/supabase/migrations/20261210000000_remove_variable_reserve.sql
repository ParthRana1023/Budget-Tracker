-- v5 §8 removals: variable pay, expected (on hold) income, Allocate windfall and the annual bills
-- reserve. Income is Salary or Other income, always received.
-- Old rows stay readable: received variable pay becomes other income, and past reserve_transfer /
-- from_reserve / windfall entries are kept (cycleModel still counts them, so history doesn't shift).

-- Income on hold never counted anywhere, and hosted data is test data: delete it.
delete from public.income_sources where status = 'expected';
update public.income_sources set type = 'other' where type = 'variable';
update public.recurring_items set income_type = 'other' where income_type = 'variable';

alter table public.income_sources alter column status set default 'received';
alter table public.income_sources drop constraint if exists income_sources_status_check;
alter table public.income_sources add constraint income_sources_status_check check (status = 'received');
alter table public.income_sources drop constraint if exists income_sources_type_check;
alter table public.income_sources add constraint income_sources_type_check check (type in ('salary', 'other'));
alter table public.recurring_items drop constraint if exists recurring_items_income_type_check;
alter table public.recurring_items add constraint recurring_items_income_type_check
  check (income_type in ('salary', 'other'));

-- The only thing that made reserve rows and received held income.
drop function if exists public.allocate_windfall(uuid, uuid, bigint, bigint, date, text, bigint);
drop function if exists public.allocate_windfall(uuid, uuid, bigint, bigint, date, text);
