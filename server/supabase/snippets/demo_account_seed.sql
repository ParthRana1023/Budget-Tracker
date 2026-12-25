-- SaveFirst demo reset. Run the whole file in Supabase SQL Editor as postgres.
-- DESTRUCTIVE: replaces the existing budget of parth.rana1100@gmail.com.
-- Export anything you want to keep first. Requires the current repository migrations.
-- Populates six completed pay cycles plus the current one to date. Dates follow
-- Asia/Kolkata, payday is the 1st, and money is stored in integer paise.
-- Keeps login, consent and security records, and real family memberships. Revokes
-- the old bank SMS token. No messages are sent or additional Auth accounts created.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '90s';
set local search_path = public, extensions;

create temporary table demo_categories (
  key text primary key, id uuid not null default gen_random_uuid(), label text not null,
  kind text not null, budget_rupees integer not null, due_day smallint
) on commit drop;
create temporary table demo_months (
  slot integer primary key, starts date not null, ends date not null, cutoff date not null,
  salary bigint not null, savings bigint not null
) on commit drop;
create temporary table demo_receipt (receipt jsonb) on commit drop;

do $demo$
declare
  target_email constant text := 'parth.rana1100@gmail.com';
  uid uuid;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  this_month date := date_trunc('month', today)::date;
  first_month date := (this_month - interval '6 months')::date;
  m record; bill record; expense record; trip_seed record;
  entry_day date; statement_day_date date; entry_id uuid; shared_id uuid; trip_id uuid;
  salary_rule uuid; car_rule uuid; card_hdfc uuid; card_sbi uuid; card_ref uuid;
  car_loan uuid; laptop_loan uuid;
  car_emi_rupees constant integer := 2960;
  laptop_emi constant bigint := 250000;
  emergency uuid; holiday uuid; stay uuid; rail uuid; laptop_goal uuid; course uuid;
  fd uuid; rd uuid; sip uuid; gold uuid; matured_fd uuid;
  renewed_principal constant bigint := 3150000;
  family_ref uuid;
  amount_paise bigint; payment bigint; fx numeric;
  card_carry bigint; prior_carry bigint := 0; cycle_income bigint;
  fixed_total bigint; flexible_total bigint; interest_saved bigint; regular_saved bigint;
  leftover bigint; to_carry bigint; to_save bigint; to_goal bigint;
  opening_bank constant bigint := 13450000;
  opening_cash constant bigint := 420000;
  bank bigint; wallet bigint; instalments bigint;
begin
  select id into strict uid from auth.users where lower(email) = target_email for update;
  perform pg_advisory_xact_lock(hashtextextended('savefirst-demo:' || uid::text, 0));
  if exists (select 1 from public.supervised_profiles where user_id = uid)
     or exists (select 1 from public.supervised_guardians where guardian_id = uid)
     or exists (select 1 from public.family_allowance_payments a
                where a.payer_id = uid or a.teen_id = uid
                   or exists (select 1 from public.transactions t where t.user_id = uid
                               and t.id in (a.teen_entry,a.adult_entry))) then
    raise exception 'The demo account has linked supervision or allowance records. Reset aborted.';
  end if;

  -- The application uses this transaction-local bypass for historical ledger locks.
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub',uid,'role','authenticated')::text, true);
  perform set_config('savefirst.bypass', 'on', true);

  delete from public.bank_drafts where user_id = uid;
  delete from public.ingest_tokens where user_id = uid;
  delete from public.forecast_dismissals where user_id = uid;
  delete from public.category_cycle_limits where user_id = uid;
  delete from public.cycle_reviews where user_id = uid;
  delete from public.cycle_rollovers where user_id = uid;
  delete from public.net_worth_months where user_id = uid;
  delete from public.goal_contributions where user_id = uid;
  delete from public.income_sources where user_id = uid;
  delete from public.debt_payments where user_id = uid;
  delete from public.investment_interest where user_id = uid;
  delete from public.investment_values where user_id = uid;
  delete from public.transactions where user_id = uid;
  delete from public.debts where user_id = uid;
  delete from public.trips where user_id = uid;
  delete from public.investments where user_id = uid;
  delete from public.savings_goals where user_id = uid;
  delete from public.recurring_items where user_id = uid;
  delete from public.credit_cards where user_id = uid;
  delete from public.categories where user_id = uid;
  delete from public.plan_changes where user_id = uid;
  delete from public.people where user_id = uid;

  insert into public.user_settings(user_id) values (uid) on conflict (user_id) do nothing;
  perform set_config('savefirst.set_base_currency','on',true);
  update public.user_settings
     set currency = 'INR', currency_next = null, currency_from = null, month_start_day = 1,
         take_home_pay = 14250000, savings_pct = 25, savings_amount = null, onboarded_at = first_month::timestamptz,
         timezone = 'Asia/Kolkata',
         display_name = 'Parth', number_format = 'indian', recaps = true,
         balance_amount = opening_bank, balance_as_of = first_month, bank_amount = null,
         bank_date = null, bank_checked_at = null, bank_check_payments = null,
         cash_amount = opening_cash, cash_as_of = first_month, cash_from = first_month,
         cash_seen = '{}', cash_low = 70000, cash_check_payments = null,
         payoff_extra = 350000, payoff_method = 'avalanche',
         email_notifications = false, push_bills = false, push_weekly = false, push_cards = false,
         push_category_alerts = false, push_pace = false, push_price_up = false, push_debt = false,
         push_net_worth = false, push_short = false, push_recurring_found = false, updated_at = now()
   where user_id = uid;
  perform set_config('savefirst.set_base_currency','off',true);

  insert into pg_temp.demo_months
  select i,d,(d + interval '1 month')::date - 1,least(today,(d + interval '1 month')::date - 1),
         case when i < 3 then 11400000 else 14250000 end,
         case when i < 3 then 2508000 else 3562500 end
  from generate_series(0,6) i
  cross join lateral (select (first_month + make_interval(months => i))::date as d) dates;

  insert into public.plan_changes(user_id,field,from_value,to_value,applies,effective_from,created_at)
  values (uid,'salary',null,11400000,'start',first_month,first_month::timestamptz),
         (uid,'payday',null,1,'start',first_month,first_month::timestamptz),
         (uid,'save_pct',null,22,'start',first_month,first_month::timestamptz),
         (uid,'salary',11400000,14250000,'next',(first_month + interval '3 months')::date,
            (first_month + interval '3 months - 4 days')::timestamptz),
         (uid,'save_pct',22,25,'next',(first_month + interval '3 months')::date,
            (first_month + interval '3 months - 4 days')::timestamptz);

  insert into pg_temp.demo_categories(key,label,kind,budget_rupees,due_day)
  values ('rent','Rent','fixed',24500,3), ('electric','Electricity','fixed',1800,20),
         ('internet','Internet','fixed',999,5), ('phone','Mobile Recharge','fixed',599,7),
         ('insurance','Insurance','fixed',1350,19), ('emi','Car EMI','fixed',car_emi_rupees,8),
         ('groceries','Groceries','flexible',6800,null), ('dining','Dining out','flexible',5500,null),
         ('transport','Transport','flexible',4100,null), ('fuel','Fuel','flexible',4200,null),
         ('shopping','Shopping','flexible',4400,null), ('health','Health','flexible',2800,null),
         ('entertainment','Entertainment','flexible',2500,null), ('gifts','Gifts','flexible',2400,null),
         ('travel','Travel','flexible',4200,null), ('home','Home','flexible',3600,null);
  insert into public.categories(id,user_id,name,type,monthly_limit,due_day,created_at)
  select id,uid,label,kind,budget_rupees * 100,due_day,first_month::timestamptz from pg_temp.demo_categories;

  insert into public.credit_cards(user_id,name,statement_day,due_day,opening_balance,last4,reminders,reminder_day,created_at)
  values (uid,'HDFC Millennia',17,6,782500,'4108',true,3,(first_month - 32)::timestamptz)
  returning id into card_hdfc;
  insert into public.credit_cards(user_id,name,statement_day,due_day,opening_balance,last4,reminders,reminder_day,created_at)
  values (uid,'SBI Cashback',23,12,267500,'9026',true,10,(first_month - 18)::timestamptz)
  returning id into card_sbi;

  insert into public.recurring_items(user_id,name,amount,type,income_type,day_of_month,starts_on,created_at)
  values (uid,'Monthly salary',14250000,'income','salary',1,first_month,first_month::timestamptz)
  returning id into salary_rule;
  insert into public.recurring_items
    (user_id,name,amount,type,category_id,day_of_month,payment_method,card_id,starts_on,created_at)
  select uid,b.label,b.rupees * 100,'expense',d.id,b.day,b.method,
         case when b.method = 'credit_card' then card_sbi end,first_month,first_month::timestamptz
  from (values ('rent','Apartment rent',24500,3,'upi'), ('internet','Home broadband',999,5,'credit_card'),
        ('phone','Postpaid mobile plan',599,7,'debit_card'), ('emi','Car loan EMI',car_emi_rupees,8,'other'),
        ('insurance','Health insurance premium',1350,19,'upi'), ('electric','Electricity bill',1800,20,'upi'),
        ('entertainment','Music subscription',149,11,'credit_card'), ('health','Gym membership',1350,14,'upi'),
        ('home','Home cleaning',850,24,'upi')) b(key,label,rupees,day,method)
  join pg_temp.demo_categories d on d.key = b.key;
  select id into strict car_rule from public.recurring_items where user_id = uid and name = 'Car loan EMI';
  insert into public.recurring_items
    (user_id,name,amount,type,category_id,day_of_month,payment_method,card_id,
     original_amount,original_currency,fx_rate,fx_date,starts_on,created_at)
  select uid,'Cloud backup',42315,'expense',id,16,'credit_card',card_sbi,499,'USD',84.8,today,first_month,first_month::timestamptz
  from pg_temp.demo_categories where key = 'home';

  insert into public.debts
    (user_id,name,kind,lender,principal,rate,tenure_months,start_date,emi,recurring_item_id,paid_before)
  values (uid,'Car loan','car','Neighbourhood Bank',6500000,8.65,24,
          (first_month - interval '10 months')::date + 7,car_emi_rupees * 100,car_rule,9)
  returning id into car_loan;
  insert into public.debts(user_id,name,kind,lender,principal,rate,tenure_months,start_date,emi)
  values (uid,'Laptop instalments','consumer','Retail finance',12 * laptop_emi,0,12,first_month - 18,laptop_emi)
  returning id into laptop_loan;

  insert into public.people(user_id,name,note,created_at)
  values (uid,'Mira','Flatmate; we split groceries and household bills',first_month::timestamptz),
         (uid,'Kabir','Friend from work and the Goa trip',first_month::timestamptz),
         (uid,'Anika','Weekend hikes and group bookings',first_month::timestamptz),
         (uid,'Dev','Family meals and train tickets',first_month::timestamptz);

  insert into public.savings_goals(user_id,name,target_amount,saved_before,created_at)
  values (uid,'Emergency fund',27000000,4100000,first_month::timestamptz) returning id into emergency;
  insert into public.savings_goals(user_id,name,target_amount,target_date,created_at)
  values (uid,'Winter holiday',5900000,today + 50,first_month::timestamptz) returning id into holiday;
  insert into public.savings_goals(user_id,parent_id,name,target_amount,target_date,saved_before,created_at)
  values (uid,holiday,'Stay and activities',3600000,today + 50,520000,first_month::timestamptz) returning id into stay;
  insert into public.savings_goals(user_id,parent_id,name,target_amount,target_date,saved_before,created_at)
  values (uid,holiday,'Rail and airport transfers',2300000,today + 43,300000,first_month::timestamptz) returning id into rail;
  insert into public.savings_goals
    (user_id,name,target_amount,target_date,saved_before,original_amount,original_currency,fx_rate,fx_date,created_at)
  values (uid,'New laptop',10625000,today + 105,1250000,125000,'USD',85,today,first_month::timestamptz)
  returning id into laptop_goal;
  insert into public.savings_goals(user_id,name,target_amount,target_date,saved_before,created_at)
  values (uid,'Photography course',1800000,(first_month + interval '4 months')::date,600000,first_month::timestamptz)
  returning id into course;

  insert into public.investments(user_id,kind,name,amount,rate,compound,payout,start_date,maturity_date,created_at)
  values (uid,'fd','Emergency fund fixed deposit',9500000,7.10,true,'maturity',first_month - 65,today + 83,first_month::timestamptz)
  returning id into fd;
  insert into public.investments(user_id,kind,name,amount,rate,compound,payout,start_date,maturity_date,created_at)
  values (uid,'rd','Monthly recurring deposit',350000,6.9,true,'maturity',first_month + 8,today + 172,first_month::timestamptz)
  returning id into rd;
  insert into public.investments(user_id,kind,name,amount,start_date,created_at)
  values (uid,'sip','Broad market index SIP',650000,first_month - 83,first_month::timestamptz) returning id into sip;
  insert into public.investments(user_id,kind,name,amount,start_date,created_at)
  values (uid,'gold','Gold ETF',3800000,first_month - 39,first_month::timestamptz) returning id into gold;
  insert into public.investments(user_id,kind,name,amount,rate,payout,start_date,maturity_date,created_at)
  values (uid,'fd','Short-term fixed deposit',2800000,6.55,'maturity',first_month - 120,
          (first_month + interval '2 months')::date + 9,first_month::timestamptz) returning id into matured_fd;
  -- Reinvest the maturity proceeds with a small top-up later that month.
  insert into public.investments(user_id,kind,name,amount,rate,compound,payout,start_date,maturity_date,created_at)
  values (uid,'fd','Renewed fixed deposit',renewed_principal,6.85,true,'maturity',
          (first_month + interval '2 months')::date + 14,
          (first_month + interval '14 months')::date + 14,
          ((first_month + interval '2 months')::date + 14)::timestamptz);

  -- Completed, active and upcoming trips, including bookings and repayments.
  for trip_seed in
    select x.*, case when x.slot = 6 then greatest(this_month,today - 2) else dm.starts + x.day_offset end as leaves
    from (values (0,12,'Pune family visit','Pune','family',10800,3,1680,2700),
                 (2,16,'Coastal weekend','Goa','leisure',22400,5,3400,7800),
                 (4, 7,'Client workshop','Hyderabad','work',14500,3,3150,4800),
                 (6, 0,'Weekend in Jaipur','Jaipur','leisure',15500,5,2400,6200))
      x(slot,day_offset,title,destination,kind,budget,days,travel,hotel)
    join pg_temp.demo_months dm on dm.slot = x.slot
  loop
    insert into public.trips
      (user_id,name,start_date,end_date,pre_from,fund,trip_limit,people,destination,currency,kind,notes,ended_at)
    values (uid,trip_seed.title,trip_seed.leaves,trip_seed.leaves + trip_seed.days - 1,
            case when trip_seed.slot = 6 then trip_seed.leaves else trip_seed.leaves - 4 end,
            'safe',trip_seed.budget * 100,array['Kabir','Anika'],trip_seed.destination,'INR',trip_seed.kind,
            'Transport, stay and meals tracked separately.',
            case when trip_seed.slot < 6 then (trip_seed.leaves + trip_seed.days)::timestamptz end)
    returning id into trip_id;
    entry_day := case when trip_seed.slot = 6 then trip_seed.leaves else trip_seed.leaves - 4 end;
    insert into public.transactions(user_id,category_id,amount,type,date,note,payee,payment_method,trip_id,created_at)
    select uid,id,trip_seed.travel * 100,'expense',entry_day,'Train tickets','IRCTC','upi',trip_id,entry_day::timestamptz
    from pg_temp.demo_categories where key = 'travel';
    entry_day := case when trip_seed.slot = 6 then trip_seed.leaves else trip_seed.leaves - 2 end;
    insert into public.transactions
      (user_id,category_id,amount,type,date,note,payee,payment_method,trip_id,shares,split_mode,created_at)
    select uid,id,trip_seed.hotel * 100,'expense',entry_day,'Hotel stay','Station House','upi',trip_id,
           jsonb_build_object('Kabir',trip_seed.hotel * 25),'custom',entry_day::timestamptz
    from pg_temp.demo_categories where key = 'travel' returning id into shared_id;
    insert into public.transactions(user_id,category_id,amount,type,date,note,payee,payment_method,trip_id,created_at)
    select uid,d.id,(650 + trip_seed.slot * 45 + n * 125) * 100,'expense',trip_seed.leaves + n,
           case when n % 2 = 0 then 'Lunch and street food' else 'Local taxis and metro' end,
           case when n % 2 = 0 then 'Local café' else 'City transport' end,'upi',trip_id,(trip_seed.leaves + n)::timestamptz
    from generate_series(0,trip_seed.days - 1) n
    join pg_temp.demo_categories d on d.key = case when n % 2 = 0 then 'dining' else 'transport' end
    where trip_seed.leaves + n <= today;
    if trip_seed.slot < 6 then
      insert into public.transactions(user_id,amount,type,date,note,payee,payment_method,trip_id,repays,created_at)
      values (uid,trip_seed.hotel * 25,'repayment',trip_seed.leaves + trip_seed.days,'Hotel share back','Kabir','upi',
              trip_id,shared_id,(trip_seed.leaves + trip_seed.days)::timestamptz);
    end if;
  end loop;
  insert into public.trips (user_id,name,start_date,end_date,pre_from,fund,goal_id,people,destination,currency,kind,notes)
  values (uid,'Winter break in Kochi',today + 40,today + 45,today,'goal',holiday,
          array['Mira','Dev'],'Kochi','INR','family','Flights and a stay near Fort Kochi.')
  returning id into trip_id;
  perform public.save_trip_expense(null,trip_id,jsonb_build_object(
    'date',today,'amount',420000,'category_id',(select id from pg_temp.demo_categories where key = 'travel'),
    'note','Advance hotel booking','payee','Fort Kochi Guesthouse','payment_method','upi'));

  for m in select * from pg_temp.demo_months order by slot loop
    insert into public.transactions(user_id,amount,type,date,note,payee,source,external_id,created_at)
    values (uid,m.salary,'income',m.starts,'Monthly salary','Studio North','recurring',
            format('recurring:%s:%s',salary_rule,to_char(m.starts,'YYYY-MM')),m.starts::timestamptz)
    returning id into entry_id;
    insert into public.income_sources(user_id,name,type,status,amount,received_date,transaction_id,created_at)
    values (uid,'Monthly salary','salary','received',m.salary,m.starts,entry_id,m.starts::timestamptz);

    if m.slot in (1,3,5) then
      perform public.record_received_income(case when m.slot = 3 then 'Project completion bonus' else 'Weekend design work' end,
                                            (8400 + 900 * m.slot) * 100,m.starts + 10,'other');
    end if;
    for bill in select * from public.recurring_items where user_id = uid and type = 'expense' order by day_of_month loop
      entry_day := m.starts + bill.day_of_month - 1;
      -- Leave this month's electricity bill outstanding so Bills & recurring shows an action.
      if entry_day > m.cutoff or (m.slot = 6 and bill.name = 'Electricity bill') then continue; end if;
      fx := 83.95 + m.slot * 0.23;
      amount_paise := case when bill.name = 'Electricity bill' then (1460 + ((m.slot * 193) % 680)) * 100
                           when bill.original_currency is not null then round(bill.original_amount * fx)::bigint
                           else bill.amount end;
      insert into public.transactions
        (user_id,category_id,amount,type,date,note,payee,payment_method,card_id,source,external_id,
         original_amount,original_currency,fx_rate,fx_date,created_at)
      values (uid,bill.category_id,amount_paise,'expense',entry_day,bill.name,
              case when bill.name = 'Apartment rent' then 'Lakeview Properties' else bill.name end,
              bill.payment_method,bill.card_id,'recurring',format('recurring:%s:%s',bill.id,to_char(m.starts,'YYYY-MM')),
              bill.original_amount,bill.original_currency,case when bill.original_currency is not null then fx end,
              case when bill.original_currency is not null then entry_day end,entry_day::timestamptz)
      returning id into entry_id;
      if bill.id = car_rule and m.slot in (2,5) then
        -- Keep a single linked payment for this EMI, with the additional principal included.
        amount_paise := (2000 + 300 * m.slot) * 100;
        update public.transactions set amount = amount + amount_paise, note = 'Car loan EMI and principal prepayment'
         where id = entry_id and user_id = uid;
        update public.debt_payments set prepaid = amount_paise where transaction_id = entry_id and user_id = uid;
      end if;
    end loop;

    -- A different mix of categories, shops and payment methods each month, including quiet days.
    for expense in
      select day_no,n,
             keys[1 + ((day_no * 5 + m.slot * 7 + n * 3) % cardinality(keys))] as key
      from generate_series(0,m.cutoff - m.starts) day_no
      cross join lateral (select array['groceries','dining','transport','fuel','shopping','health',
               'dining','entertainment','groceries','home','gifts','transport'] as keys) available
      cross join generate_series(0,case when (day_no + m.slot) % 5 = 0 then 1 else 0 end) n
      where day_no = 0 or (day_no + m.slot * 2) % 7 not in (2,6)
    loop
      entry_day := m.starts + expense.day_no;
      insert into public.transactions(user_id,category_id,amount,type,date,note,payee,payment_method,card_id,created_at)
      select uid,d.id,(v.base + ((expense.day_no * 97 + m.slot * 173 + expense.n * 61) % v.spread)) * 100,
             'expense',entry_day,v.description,v.payees[1 + ((expense.day_no + m.slot + expense.n) % cardinality(v.payees))],
             p.method,case when p.method = 'credit_card' then
                          case when v.key in ('fuel','shopping') then card_hdfc else card_sbi end end,
             entry_day::timestamptz + make_interval(hours => 9 + expense.n)
      from (values
        ('groceries',array['BigBasket','Neighbourhood Market','DMart'],'Weekly groceries',340,710),
        ('dining',array['Corner Cafe','Udupi Kitchen','The Lunch Room'],'Meal out',180,610),
        ('transport',array['Metro card','Uber','City Autos'],'Local travel',75,220),
        ('fuel',array['IndianOil','Shell'],'Fuel top-up',650,1050),
        ('shopping',array['Decathlon','Westside','Local Books'],'Personal shopping',420,1250),
        ('health',array['Wellness Pharmacy','City Clinic'],'Health essentials',130,540),
        ('entertainment',array['PVR','BookMyShow'],'Weekend plans',240,620),
        ('home',array['IKEA','Corner Hardware','Household Store'],'Home supplies',260,610),
        ('gifts',array['Paper Trail','The Plant Shop'],'Gift',310,820)
      ) v(key,payees,description,base,spread)
      join pg_temp.demo_categories d on d.key = v.key
      cross join lateral (select case
        when v.key in ('health','transport') and expense.day_no > 0 and (expense.day_no + m.slot) % 3 = 0 then 'cash'
        when v.key in ('dining','shopping','fuel','gifts') and (expense.day_no + m.slot) % 3 <> 0 then 'credit_card'
        when expense.day_no % 5 = 0 then 'debit_card' else 'upi' end as method) p
      where v.key = expense.key;
    end loop;

    -- Late-cycle errands fill quieter days in the public snapshot's comparison week.
    if m.slot = 6 then
      insert into public.transactions(user_id,category_id,amount,type,date,note,payee,payment_method,created_at)
      select uid,d.id,e.rupees * 100,'expense',m.starts + e.day_offset,e.note,e.payee,'upi',
             (m.starts + e.day_offset)::timestamptz
      from (values (22,'transport',320,'Metro card top-up','Metro card'),
                   (25,'groceries',780,'Weekend groceries','Neighbourhood Market'))
        e(day_offset,key,rupees,note,payee)
      join pg_temp.demo_categories d on d.key = e.key
      where m.starts + e.day_offset <= today;
    end if;

    if m.starts + 13 <= today then
      insert into public.transactions(user_id,category_id,amount,type,date,note,payee,payment_method,split,created_at)
      select uid,g.id,(2100 + m.slot * 87) * 100,'expense',m.starts + 13,'Groceries and household supplies','DMart','debit_card',
             jsonb_build_array(jsonb_build_object('category_id',g.id,'amount',(1470 + m.slot * 87) * 100),
                               jsonb_build_object('category_id',h.id,'amount',63000)),(m.starts + 13)::timestamptz
      from pg_temp.demo_categories g cross join pg_temp.demo_categories h where g.key = 'groceries' and h.key = 'home';
    end if;
    if m.slot in (1,4,5) then
      insert into public.transactions(user_id,category_id,amount,type,date,note,payee,payment_method,card_id,created_at)
      select uid,id,case m.slot when 1 then 695000 when 4 then 895000 else 548000 end,'expense',m.starts + 21,
             case m.slot when 1 then 'New work chair' when 4 then 'Car service and tyres' else 'Festival gifts' end,
             case m.slot when 1 then 'Urban Ladder' when 4 then 'City Auto Works' else 'Local artisan market' end,
             'credit_card',card_hdfc,(m.starts + 21)::timestamptz
      from pg_temp.demo_categories where key = case m.slot when 1 then 'home' when 4 then 'fuel' else 'gifts' end;
    end if;

    if m.starts + 1 <= today then
      insert into public.transactions(user_id,amount,type,date,note,created_at)
      values (uid,(1000 + 45 * m.slot) * 100,'cash_withdrawal',m.starts + 1,'ATM withdrawal',(m.starts + 1)::timestamptz);
      perform public.record_goal_contribution(emergency,(7800 + 200 * m.slot) * 100,m.starts + 1,'Monthly emergency savings','cycle');
      perform public.record_goal_contribution(stay,(3900 + 110 * m.slot) * 100,m.starts + 1,'Holiday accommodation','cycle');
      perform public.record_goal_contribution(rail,195000,m.starts + 1,'Holiday transport','cycle');
      perform public.record_goal_contribution(laptop_goal,260000,m.starts + 1,'Laptop fund','cycle');
    end if;
    if m.starts + 3 <= today then
      insert into public.transactions(user_id,category_id,amount,type,date,note,payee,payment_method,created_at)
      select uid,id,(670 + 45 * m.slot) * 100,'expense',m.starts + 3,'Produce and spices','Sunday market','cash',
             (m.starts + 3)::timestamptz from pg_temp.demo_categories where key = 'groceries';
    end if;
    if m.slot = 3 then
      perform public.record_goal_contribution(course,1200000,m.starts + 2,'Finished saving for the photography course','cycle');
    end if;
    if m.slot = 4 then
      insert into public.transactions
        (user_id,category_id,amount,type,date,note,payee,payment_method,from_goal,goal_cover,created_at)
      select uid,id,1800000,'expense',m.starts + 5,'Photography course','Weekend Photo School','upi',course,1800000,
             (m.starts + 5)::timestamptz from pg_temp.demo_categories where key = 'entertainment'
      returning id into entry_id;
      insert into public.goal_contributions(user_id,goal_id,transaction_id,amount,date,created_at)
      values (uid,course,entry_id,-1800000,m.starts + 5,(m.starts + 5)::timestamptz);
    end if;

    if m.starts + 4 <= today then
      insert into public.transactions
        (user_id,category_id,amount,type,date,note,payee,payment_method,shares,split_mode,created_at)
      select uid,id,(2500 + 150 * m.slot) * 100,'expense',m.starts + 4,'Friends’ dinner','The Courtyard','upi',
             jsonb_build_object('Mira',88000,'Kabir',76000),'custom',(m.starts + 4)::timestamptz
      from pg_temp.demo_categories where key = 'dining' returning id into shared_id;
      if m.slot < 6 then
        insert into public.transactions(user_id,amount,type,date,note,payee,payment_method,repays,created_at)
        values (uid,88000,'repayment',m.starts + 12,'Dinner share back','Mira','upi',shared_id,(m.starts + 12)::timestamptz);
      end if;
    end if;
    if m.starts + 8 <= today then
      insert into public.transactions(user_id,category_id,amount,type,date,note,payee,paid_by,my_share,created_at)
      select uid,id,182000,'expense',m.starts + 8,'Airport cab','City Cabs','Anika',63000,(m.starts + 8)::timestamptz
      from pg_temp.demo_categories where key = 'transport' returning id into shared_id;
      if m.slot in (0,2,4) then
        insert into public.transactions(user_id,amount,type,date,note,payee,payment_method,repays,created_at)
        values (uid,63000,'settlement',m.starts + 10,'Cab share settled','Anika','upi',shared_id,(m.starts + 10)::timestamptz);
      end if;
    end if;

    foreach card_ref in array array[card_hdfc,card_sbi] loop
      select m.starts + b.due_day - 1,(m.starts - interval '1 month')::date + b.statement_day - 1,b.opening_balance
        into entry_day,statement_day_date,payment
      from public.credit_cards b where b.id = card_ref and b.user_id = uid;
      if entry_day > m.cutoff then continue; end if;
      select greatest(0,payment + coalesce(sum(case when t.type = 'expense' then t.amount else -t.amount end),0))
        into payment from public.transactions t where t.user_id = uid and t.card_id = card_ref
        and ((t.type = 'expense' and t.date <= statement_day_date) or (t.type = 'card_payment' and t.date < entry_day));
      if payment > 0 then
        insert into public.transactions(user_id,amount,type,date,note,card_id,created_at)
        values (uid,payment,'card_payment',entry_day,'Card statement payment',card_ref,entry_day::timestamptz);
      end if;
    end loop;
    if m.starts + 11 <= today then
      amount_paise := case when m.slot = 3 then 250000 else 0 end;
      insert into public.transactions(user_id,debt_id,category_id,date,amount,type,note,payee,payment_method,created_at)
      select uid,laptop_loan,id,m.starts + 11,laptop_emi + amount_paise,'expense','Laptop instalment','Retail finance','other',
             (m.starts + 11)::timestamptz from pg_temp.demo_categories where key = 'shopping'
      returning id into entry_id;
      update public.debt_payments set prepaid = amount_paise where user_id = uid and transaction_id = entry_id;
    end if;

    -- Investment value history and examples of paid-out and retained interest.
    insert into public.investment_values(user_id,investment_id,date,value,created_at)
    values (uid,sip,m.cutoff,(array[26750,31120,39650,45120,55310,59300,69240])[m.slot+1] * 100,m.cutoff::timestamptz),
           (uid,gold,m.cutoff,(array[37620,38350,37840,39710,40440,39825,41970])[m.slot+1] * 100,m.cutoff::timestamptz);
    if m.slot = 2 then
      perform public.close_investment(matured_fd,m.starts + 9,2892300,92300,
        jsonb_build_object('spend',32300,'savings',40000,'goals',
          jsonb_build_array(jsonb_build_object('goal_id',laptop_goal,'amount',20000))),null);
    elsif m.slot in (1,4) then
      perform public.record_interest(fd,155000 + 11500 * m.slot,m.starts + 16,'{"keep":true}'::jsonb);
    end if;
  end loop;
  insert into public.category_cycle_limits(user_id,category_id,cycle_start,monthly_limit,created_at)
  select uid,id,(first_month + interval '5 months')::date,745000,(first_month + interval '5 months')::timestamptz
  from pg_temp.demo_categories where key = 'gifts';

  insert into public.transactions(user_id,amount,type,date,note,created_at)
  values (uid,21000,'cash_correction',(first_month + interval '4 months')::date + 15,
          'Extra cash found while counting the wallet',(first_month + interval '4 months')::timestamptz + interval '15 days');

  -- Calculate the completed paydays using the same basis as the sample budget:
  -- spend counted at the user's share, fixed bills reserved to at least their budget,
  -- and outstanding card debt at the start of each cycle.
  for m in select * from pg_temp.demo_months where slot < 6 order by slot loop
    select coalesce(sum(amount),0) into cycle_income
    from public.transactions where user_id = uid and type = 'income' and date between m.starts and m.ends;
    select coalesce(sum(amount) filter (where source = 'interest'),0),
           coalesce(sum(amount) filter (where source = 'manual'),0)
      into interest_saved,regular_saved
    from public.transactions where user_id = uid and type = 'savings_transfer'
      and date between m.starts and m.ends;
    select coalesce(sum(greatest(cat.monthly_limit,coalesce(actual.total,0))),0) into fixed_total
    from public.categories cat
    left join lateral (
      select sum(t.amount) total from public.transactions t
       where t.user_id = uid and t.category_id = cat.id and t.type = 'expense' and t.trip_id is null
         and t.date between m.starts and m.ends
    ) actual on true where cat.user_id = uid and cat.type = 'fixed';
    select coalesce(sum(greatest(0,coalesce(t.my_share,t.amount - coalesce(parts.total,0)) - coalesce(t.goal_cover,0))),0)
      into flexible_total
    from public.transactions t
    left join public.categories cat on cat.id = t.category_id and cat.user_id = uid
    left join lateral (select sum(value::bigint) total from jsonb_each_text(t.shares)) parts on true
    where t.user_id = uid and t.type = 'expense' and t.date between m.starts and m.ends
      and (t.trip_id is not null or cat.type is distinct from 'fixed');
    select coalesce(sum(greatest(0,b.opening_balance + coalesce(history.net,0))),0) into card_carry
    from public.credit_cards b left join lateral (
      select sum(case when t.type = 'expense' then t.amount else -t.amount end) net
      from public.transactions t where t.user_id = uid and t.card_id = b.id and t.date < m.starts
        and t.type in ('expense','card_payment')
    ) history on true where b.user_id = uid;

    leftover := greatest(0,cycle_income + prior_carry - greatest(m.savings,regular_saved)
                        - interest_saved - fixed_total - flexible_total - card_carry);
    -- A slightly different split each month. Calculate the last part as the residual.
    to_goal := leftover * 20 / 100;
    to_save := leftover * (71 - m.slot) / 100;
    to_carry := leftover - to_goal - to_save;
    insert into public.cycle_reviews(user_id,cycle_end,rule,created_at)
    values (uid,m.ends,jsonb_build_object('carry',(9+m.slot)*100,'savings',(71-m.slot)*100,
            'goals',jsonb_build_array(jsonb_build_object('goal_id',emergency,'share',2000))),
            (m.ends - 2)::timestamptz);
    perform public.apply_cycle_rollover(uid,m.ends,leftover,to_carry,to_save,
      case when to_goal > 0 then jsonb_build_array(jsonb_build_object('goal_id',emergency,'amount',to_goal))
           else '[]'::jsonb end,'review','[]'::jsonb,'Payday · previous cycle leftover');
    prior_carry := to_carry;
  end loop;
  update public.cycle_rollovers set seen_at = now() where user_id = uid and cycle_end < this_month - 1;

  -- Mirror the ledger's bank and wallet signs, investment maturity, renewal and scheduled instalments.
  select opening_bank + coalesce(sum(case
          when t.paid_by is not null or t.payment_method in ('credit_card','cash','offset') then 0
          when t.type in ('income','repayment') then t.amount
          when t.type in ('expense','settlement','card_payment','cash_withdrawal') then -t.amount
          else 0 end),0)
    into bank from public.transactions t where t.user_id = uid and t.date between first_month and today;
  select coalesce(sum(i.amount),0) into instalments
  from public.investments i cross join generate_series(0,18) n
  where i.user_id = uid and i.id in (rd,sip)
    and (i.start_date + make_interval(months => n))::date between first_month and today;
  bank := bank + 2800000 - renewed_principal - instalments;
  select opening_cash + coalesce(sum(case
          when type in ('cash_withdrawal','cash_correction') then amount
          when payment_method = 'cash' and type in ('income','repayment') then amount
          when payment_method = 'cash' and type in ('expense','settlement') then -amount
          else 0 end),0)
    into wallet from public.transactions where user_id = uid and date between first_month and today;
  if bank < 0 or wallet < 0 then raise exception 'Demo bank or wallet balance would be negative'; end if;
  update public.transactions set created_at = now() where user_id = uid and date = today and created_at > now();
  update public.user_settings
     set bank_amount = bank, bank_date = today, bank_checked_at = now(), cash_amount = wallet, cash_as_of = today,
         cash_seen = array(select id from public.transactions where user_id = uid and date = today)
   where user_id = uid;

  -- Opening manual statement snapshot. Subsequent history is derived from the seeded ledger.
  insert into public.net_worth_months(user_id,month,bank,investments,cash,cards,created_at,updated_at)
  select uid,to_char(first_month - 1,'YYYY-MM'),opening_bank,
         coalesce((select sum(amount) from public.investments
                   where user_id = uid and id in (fd,gold,matured_fd)),0) +
         coalesce((select sum(i.amount) from public.investments i cross join generate_series(0,6) n
                   where i.user_id = uid and i.id = sip
                     and (i.start_date + make_interval(months => n))::date < first_month),0),
         opening_cash,(select sum(opening_balance) from public.credit_cards where user_id = uid),
         first_month::timestamptz,first_month::timestamptz;

  -- Review queue: one debit, one card purchase and one credit. No stored message text.
  insert into public.bank_drafts(user_id,kind,amount,currency,payee,last4,card_id,sms_date,dedupe_key)
  values (uid,'debit',73200,'INR','Green Basket',null,null,today,'savefirst-demo-debit'),
         (uid,'card',164900,'INR','Paper and Pen','4108',card_hdfc,today,'savefirst-demo-card'),
         (uid,'credit',96000,'INR','Mira',null,null,today,'savefirst-demo-credit');

  -- Seed a private demo family only when it does not replace a real membership.
  if not exists (select 1 from public.family_members where user_id = uid) then
    insert into public.families(organizer_id,name) values (uid,'Demo household') returning id into family_ref;
    insert into public.family_members(family_id,user_id) values (family_ref,uid);
  else
    select f.id into family_ref from public.families f
    where f.organizer_id = uid and f.name = 'Demo household'
      and not exists (select 1 from public.family_members member where member.family_id = f.id and member.user_id <> uid)
    order by f.created_at limit 1;
  end if;
  if family_ref is not null then
    delete from public.family_invitations where family_id = family_ref and email = 'mira@example.invalid';
    insert into public.family_invitations(family_id,email,token_hash,expires_at)
    values (family_ref,'mira@example.invalid',
            replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-',''),now() + interval '7 days');
  end if;

  if (select count(*) from public.cycle_rollovers where user_id = uid) <> 6
     or (select count(distinct date_trunc('month',date)) from public.transactions
         where user_id = uid and type = 'income') <> 7
     or (select count(*) from public.debt_payments where user_id = uid and debt_id = car_loan) < 6 then
    raise exception 'Demo history is incomplete; reset rolled back';
  end if;
  insert into pg_temp.demo_receipt
  select jsonb_build_object(
    'account',target_email,'from_date',first_month,'through_date',today,'completed_cycles',6,
    'ledger_entries',(select count(*) from public.transactions where user_id = uid),
    'categories',(select count(*) from public.categories where user_id = uid),
    'recurring_items',(select count(*) from public.recurring_items where user_id = uid),
    'goals',(select count(*) from public.savings_goals where user_id = uid),
    'cards',(select count(*) from public.credit_cards where user_id = uid),
    'loans',(select count(*) from public.debts where user_id = uid),
    'investments',(select count(*) from public.investments where user_id = uid),
    'trips',(select count(*) from public.trips where user_id = uid),
    'people',(select count(*) from public.people where user_id = uid),
    'bank_drafts',(select count(*) from public.bank_drafts where user_id = uid),
    'tracked_bank_rupees',round(bank / 100.0,2),'wallet_rupees',round(wallet / 100.0,2));
end
$demo$;

select receipt as demo_reset from pg_temp.demo_receipt;
commit;
