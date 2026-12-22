-- Refresh the split trigger for databases that applied the original ledger tools migration.
-- That version used e as both a PL/pgSQL variable and a JSON element alias.
create or replace function public.transaction_split()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_e jsonb;
  v_parts jsonb := '[]'::jsonb;
  v_n int;
  v_i int := 0;
  v_used bigint := 0;
  v_a bigint;
begin
  if tg_op = 'UPDATE' and new.split is not null and new.split is not distinct from old.split then
    if new.type <> 'expense' or coalesce(new.from_reserve, false) or new.category_id is distinct from old.category_id then
      new.split := null;
    elsif new.amount <> old.amount then
      v_n := jsonb_array_length(new.split);
      for v_e in select x from jsonb_array_elements(new.split) x loop
        v_i := v_i + 1;
        v_a := case when v_i = v_n then new.amount - v_used
                    else floor((v_e->>'amount')::numeric * new.amount / old.amount)::bigint end;
        v_used := v_used + v_a;
        v_parts := v_parts || jsonb_build_array(jsonb_set(v_e, '{amount}', to_jsonb(v_a)));
      end loop;
      new.split := v_parts;
    end if;
  end if;
  if new.split is not null and jsonb_typeof(new.split) = 'array' then
    if exists (
      select 1 from jsonb_array_elements(new.split) e
       where not exists (select 1 from categories c
                          where c.id::text = e->>'category_id' and c.user_id = new.user_id)
    ) then
      raise exception 'Category not found';
    end if;
    new.category_id := (new.split->0->>'category_id')::uuid;
  end if;
  return new;
end;
$$;
