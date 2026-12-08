-- v7 handoff update (Dashboard: money others owe you). Re-runnable.
--
-- A repayment no longer needs a trip: money paid back for an everyday expense split with people
-- (shares), linked to it with repays or spread over that person's oldest open shares.
-- Settlements and expenses someone else paid don't need one either: the app only makes them on a
-- trip (decision D), but a cancelled trip leaves its entries behind (trip_id set null), which the
-- old rule refused.

alter table public.transactions drop constraint if exists transactions_trip_check;
alter table public.transactions add constraint transactions_trip_check check (
  (payment_method is distinct from 'offset' or type in ('repayment', 'settlement'))
  and (shares is null or (type = 'expense' and jsonb_typeof(shares) = 'object' and split is null))
  and (split_mode is null or split_mode in ('equal', 'custom', 'ratio'))
  and (goal_cover is null or (from_goal is not null and goal_cover > 0 and goal_cover <= amount))
  and (dest is null or (type = 'money_move' and dest in ('savings', 'goal')))
  and ((paid_by is null) = (my_share is null))
  and (paid_by is null or (type = 'expense' and btrim(paid_by) <> '' and shares is null
                           and split is null and payment_method is null and card_id is null
                           and my_share > 0 and my_share <= amount))
  and (repays is null or type in ('repayment', 'settlement'))
  and (via is null or (type in ('repayment', 'settlement') and btrim(via) <> ''))
  and (type not in ('repayment', 'settlement') or (payee is not null and category_id is null
                               and coalesce(payment_method, 'upi') in ('upi', 'cash', 'other', 'offset')))
);
