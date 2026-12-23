-- NIVENXA LIVING: EFFECTIVE-DATED MAINTENANCE POLICIES AND ACTUAL-EXPENSE MAINTENANCE (package 6d, v1). PROPOSED, NOT APPLIED to any database. A separate release, applied AFTER 20261215 (package 6, water extensions) because it replaces
-- biz_calculate_period, whose current implementation is the package 6 one. It does not edit any earlier file.
-- WHAT THE EXISTING ENGINE ALREADY SUPPORTED (reused, not duplicated): equal, area, fixed (an amount per flat), flat_type, hybrid (equal share + area share), consumption and custom charge methods; recovery schedules and instalments for single expenses.
-- WHAT THIS PACKAGE ADDS
--   1. biz_maintenance_policies: ONE effective-dated, append-only policy per apartment and month. Exactly seven system-supported methods (no user-defined formulas):
--        actual_expenses | equal | area | fixed (a fixed monthly amount per flat) | rate_per_area (a fixed rate per square foot, e.g. 3.00) | flat_type | hybrid.
--      Six are mapped onto the EXISTING charge methods; the only new engine method is rate_per_area. A policy may state that it already covers common water (includes_common_water); the database then refuses to recover common water a second time.
--   2. biz_i_charge_amounts: the per-flat arithmetic of every charge method, extracted once and used by BOTH the draft calculation and the preview, so a preview cannot drift from the bill.
--   3. biz_set_maintenance_policy (administrators; audited; never reaches a published month), biz_maintenance_preview (read-only), biz_apply_maintenance_policy (turns the policy of the month into the period's regular charge).
--   4. Actual-expense maintenance: the basis is only RECOGNISED expenses decided "recover from flats", operating (not capital or prepaid), not an event, not a water-supply expense (water costs belong to water billing), not water-linked, not already scheduled for recovery in instalments and not already recovered by another
--      policy period. Paid or unpaid does not matter; a resident-funded expense is one expense (reimbursements and advances are payments, never expenses). Expense months from (start of the unbroken actual-expense policy run - lag) up to (billing month - lag) are included, so an expense
--      recognised late is recovered in the next open cycle and never reaches an earlier one. biz_policy_expense_basis records which expense went into which period (one expense, once).
--   5. Protections: a recovery schedule cannot be created for an expense already in a policy basis; voiding an expense that is in a published basis is refused (reverse with an adjustment); voiding one in an unpublished basis withdraws the policy charge.
--   6. Views: biz_v_maintenance_policies, biz_v_policy_expense_basis, biz_v_maintenance_policy_issues (readiness).
-- REPLACES (same signature and result): biz_calculate_period (adds rate_per_area, uses biz_i_charge_amounts, refuses double recovery of common water). biz_maint_charges accepts the method rate_per_area.
-- NOT CHANGED: any published bill, any ledger entry, the water tariff tables, the expense tables. Billing TIMING beyond the expense lag (advance or arrears for fixed methods, budget reconciliation) is NOT in this package: see Stage1-Reports/Business-Module/Billing-Timing-Review.md.
do $$
begin
  if to_regclass('public.biz_water_tariffs') is null or to_regprocedure('public.biz_water_prepare_period(uuid)') is null then raise exception 'the water extensions migration (20261215, package 6) must be applied first'; end if;
  if position('Common Water Consumption' in pg_get_functiondef('public.biz_calculate_period(uuid)'::regprocedure)) = 0 then raise exception 'biz_calculate_period is not the expected package 6 implementation; refusing to overwrite it'; end if;
  if to_regclass('public.biz_maintenance_policies') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Tables ═══
create table public.biz_maintenance_policies (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  effective_from date not null check (effective_from = date_trunc('month', effective_from)::date),
  method text not null check (method in ('actual_expenses', 'equal', 'area', 'fixed', 'rate_per_area', 'flat_type', 'hybrid')),
  allocation text check (allocation in ('equal', 'area')),                       -- actual_expenses only: how the pooled amount is shared
  monthly_amount numeric(20, 3) check (monthly_amount is null or monthly_amount > 0),   -- equal/area/hybrid: the monthly total; fixed: the amount per flat
  rate_per_sqft numeric(20, 4) check (rate_per_sqft is null or rate_per_sqft > 0),
  flat_type_rates jsonb check (flat_type_rates is null or jsonb_typeof(flat_type_rates) = 'object'),
  equal_share numeric check (equal_share is null or (equal_share >= 0 and equal_share <= 1)),
  includes_common_water boolean not null default false,
  expense_lag_months int check (expense_lag_months in (0, 1)),                   -- actual_expenses only: 1 = arrears (the previous month's expenses), 0 = the same month
  note text check (note is null or length(note) <= 300),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (apartment_id, effective_from),
  check ((method = 'actual_expenses') = (allocation is not null and expense_lag_months is not null)),
  check ((method in ('equal', 'area', 'fixed', 'hybrid')) = (monthly_amount is not null)),
  check ((method = 'rate_per_area') = (rate_per_sqft is not null)),
  check ((method = 'flat_type') = (flat_type_rates is not null)),
  check ((method = 'hybrid') = (equal_share is not null))
);
create trigger biz_policies_immutable before update or delete on public.biz_maintenance_policies for each row execute function public.biz_i_forbid_change();
create table public.biz_policy_expense_basis (
  expense_id uuid primary key,
  apartment_id uuid not null,
  period_id uuid not null,
  charge_id uuid not null references public.biz_maint_charges (id) on delete cascade,
  amount numeric(20, 3) not null check (amount > 0),
  expense_month date not null,
  created_at timestamptz not null default now(),
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict,
  foreign key (period_id, apartment_id) references public.biz_maint_periods (id, apartment_id) on delete restrict
);
create index biz_policy_basis_period_idx on public.biz_policy_expense_basis (period_id);
create function public.biz_i_policy_basis_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then raise exception 'a policy expense basis row is never changed' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_maint_periods where id = old.period_id and status in ('published', 'collection', 'closed')) then raise exception 'the expenses recovered by a published maintenance period are immutable' using errcode = '55000'; end if;
  return old;
end $$;
create trigger biz_policy_basis_guard before update or delete on public.biz_policy_expense_basis for each row execute function public.biz_i_policy_basis_guard();
alter table public.biz_maint_charges drop constraint biz_maint_charges_method_check;
alter table public.biz_maint_charges add constraint biz_maint_charges_method_check check (method in ('equal', 'fixed', 'area', 'flat_type', 'consumption', 'hybrid', 'custom', 'rate_per_area'));
alter table public.biz_maint_charges drop constraint biz_maint_charges_check;
alter table public.biz_maint_charges add constraint biz_maint_charges_check check (method in ('fixed', 'flat_type', 'rate_per_area') or total_amount is not null);

-- ═══ 2. The per-flat arithmetic of the charge methods, written once ═══
create function public.biz_i_charge_amounts(p_method text, p_total numeric, p_params jsonb, p_description text, p_flats uuid[], p_areas numeric[], p_types text[], p_digits int) returns numeric[] language plpgsql stable set search_path = '' as $$
declare n int := coalesce(array_length(p_flats, 1), 0); amts numeric[] := array_fill(0::numeric, array[greatest(n, 1)]); i int; v_amt numeric; v_es numeric; p1 numeric[]; p2 numeric[];
begin
  if p_method = 'equal' then amts := public.biz_i_apportion(p_total, array_fill(1::numeric, array[n]), p_digits);
  elsif p_method = 'fixed' then
    v_amt := (p_params->>'amount_per_flat')::numeric;
    if v_amt is null or v_amt <= 0 or v_amt <> round(v_amt, p_digits) then raise exception 'charge "%": a valid amount_per_flat is required', p_description using errcode = '22023'; end if;
    amts := array_fill(v_amt, array[n]);
  elsif p_method = 'area' then
    for i in 1..n loop if p_areas[i] is null then raise exception 'charge "%": flat % has no area', p_description, p_flats[i] using errcode = '22023'; end if; end loop;
    amts := public.biz_i_apportion(p_total, p_areas, p_digits);
  elsif p_method = 'rate_per_area' then
    v_amt := (p_params->>'rate_per_sqft')::numeric;
    if v_amt is null or v_amt <= 0 then raise exception 'charge "%": a rate per square foot above zero is required', p_description using errcode = '22023'; end if;
    for i in 1..n loop
      if p_areas[i] is null then raise exception 'charge "%": flat % has no area', p_description, p_flats[i] using errcode = '22023'; end if;
      amts[i] := round(v_amt * p_areas[i], p_digits);
    end loop;
  elsif p_method = 'flat_type' then
    for i in 1..n loop
      if p_types[i] is null then raise exception 'charge "%": flat % has no flat type', p_description, p_flats[i] using errcode = '22023'; end if;
      v_amt := (p_params->'rates'->>p_types[i])::numeric;
      if v_amt is null then raise exception 'charge "%": no rate for flat type %', p_description, p_types[i] using errcode = '22023'; end if;
      amts[i] := v_amt;
    end loop;
  elsif p_method = 'hybrid' then
    v_es := (p_params->>'equal_share')::numeric;
    if v_es is null or v_es < 0 or v_es > 1 then raise exception 'charge "%": equal_share must be between 0 and 1', p_description using errcode = '22023'; end if;
    for i in 1..n loop if p_areas[i] is null then raise exception 'charge "%": flat % has no area', p_description, p_flats[i] using errcode = '22023'; end if; end loop;
    v_amt := round(p_total * v_es, p_digits);
    p1 := case when v_amt > 0 then public.biz_i_apportion(v_amt, array_fill(1::numeric, array[n]), p_digits) else array_fill(0::numeric, array[n]) end;
    p2 := case when p_total - v_amt > 0 then public.biz_i_apportion(p_total - v_amt, p_areas, p_digits) else array_fill(0::numeric, array[n]) end;
    for i in 1..n loop amts[i] := p1[i] + p2[i]; end loop;
  else raise exception 'charge "%": unknown method %', p_description, p_method using errcode = '22023';
  end if;
  return amts;
end $$;

-- ═══ 3. biz_calculate_period: the package 6 function with rate_per_area, the shared arithmetic and no double recovery of common water ═══
create or replace function public.biz_calculate_period(p_period uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; v_digits int; v_flats uuid[]; v_areas numeric[]; v_types text[]; n int; c public.biz_maint_charges; r record; w numeric[]; amts numeric[]; i int; j int; v_bill uuid; v_es numeric; p1 numeric[]; p2 numeric[]; v_amt numeric; v_units numeric; v_items int := 0; v_cw numeric; v_cwalloc text; v_cwest boolean;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.status not in ('draft', 'calculated') then raise exception 'a published period cannot be recalculated' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || per.apartment_id::text, 0));
  v_digits := public.biz_i_digits(per.apartment_id, per.month);
  select array_agg(f.id order by f.flat_no, f.id), array_agg(f.sq_ft order by f.flat_no, f.id), array_agg(a.flat_type order by f.flat_no, f.id) into v_flats, v_areas, v_types
    from public.living_flats f left join public.biz_flat_attributes a on a.flat_id = f.id where f.apartment_id = per.apartment_id and not f.excluded_from_billing and f.merged_into_flat_id is null;
  n := coalesce(array_length(v_flats, 1), 0);
  if n = 0 then raise exception 'the apartment has no billable flats' using errcode = '22023'; end if;
  delete from public.biz_maint_bill_items where bill_id in (select id from public.biz_maint_bills where period_id = per.id);
  delete from public.biz_maint_bills where period_id = per.id;
  for c in select * from public.biz_maint_charges where period_id = per.id order by created_at, id loop
    amts := array_fill(0::numeric, array[n]);
    if c.method in ('equal', 'fixed', 'area', 'flat_type', 'rate_per_area', 'hybrid') then amts := public.biz_i_charge_amounts(c.method, c.total_amount, c.params, c.description, v_flats, v_areas, v_types, v_digits);
    elsif c.method = 'consumption' then
      w := '{}';
      for i in 1..n loop
        select units into v_units from public.biz_maint_consumption_inputs where period_id = per.id and flat_id = v_flats[i];
        if v_units is null then raise exception 'charge "%": the consumption reading for flat % is missing', c.description, v_flats[i] using errcode = '22023'; end if;
        w[i] := v_units;
      end loop;
      amts := public.biz_i_apportion(c.total_amount, w, v_digits);
    elsif c.method = 'custom' then
      for i in 1..n loop amts[i] := coalesce((c.params->'amounts'->>(v_flats[i])::text)::numeric, 0); if amts[i] < 0 then raise exception 'charge "%": a per-flat amount is negative', c.description using errcode = '22023'; end if; end loop;
      if (select coalesce(sum(a), 0) from unnest(amts) a) <> c.total_amount then raise exception 'charge "%": the per-flat amounts do not add up to the charge total', c.description using errcode = '22023'; end if;
    end if;
    for i in 1..n loop
      continue when amts[i] <= 0;
      insert into public.biz_maint_bills (apartment_id, period_id, flat_id) values (per.apartment_id, per.id, v_flats[i]) on conflict (period_id, flat_id) do update set total = 0 returning id into v_bill;
      insert into public.biz_maint_bill_items (apartment_id, bill_id, kind, description, amount, charge_id, inputs)
      values (per.apartment_id, v_bill, 'regular', c.description, amts[i], c.id, jsonb_build_object('method', c.method, 'charge_total', c.total_amount, 'params', c.params, 'area', v_areas[i], 'flat_type', v_types[i], 'flat_count', n));
      v_items := v_items + 1;
    end loop;
  end loop;
  -- the system-defined, read-only COMMON WATER CONSUMPTION component of a regular maintenance period: filled from the water billing of the same month (common meters or the manual estimate); absent when common water is not to be recovered
  if per.period_kind = 'maintenance' and per.seq = 1 then
    select s.common_recovered, s.rule->>'common_allocation', s.common_estimated into v_cw, v_cwalloc, v_cwest from public.biz_water_period_snapshots s join public.biz_maint_periods wp on wp.id = s.period_id
     where s.apartment_id = per.apartment_id and s.month = per.month and wp.period_kind = 'water' and wp.status in ('calculated', 'published', 'collection', 'closed') order by wp.seq desc limit 1;
    if coalesce(v_cw, 0) > 0 then
      if exists (select 1 from public.biz_maintenance_policies q where q.id = public.biz_i_policy_for(per.apartment_id, per.month) and q.includes_common_water) then
        raise exception 'the maintenance policy in force already covers common water, but the water billing of this month recovers it separately; that would recover it twice (change the water tariff to absorb common water or change the policy)' using errcode = '22023';
      end if;
      if coalesce(v_cwalloc, 'equal') = 'area' then
        for i in 1..n loop if v_areas[i] is null then raise exception 'common water: flat % has no area', v_flats[i] using errcode = '22023'; end if; end loop;
        amts := public.biz_i_apportion(v_cw, v_areas, v_digits);
      else amts := public.biz_i_apportion(v_cw, array_fill(1::numeric, array[n]), v_digits); end if;
      for i in 1..n loop
        continue when amts[i] <= 0;
        insert into public.biz_maint_bills (apartment_id, period_id, flat_id) values (per.apartment_id, per.id, v_flats[i]) on conflict (period_id, flat_id) do update set total = 0 returning id into v_bill;
        insert into public.biz_maint_bill_items (apartment_id, bill_id, kind, description, amount, inputs)
        values (per.apartment_id, v_bill, 'regular', 'Common Water Consumption', amts[i], jsonb_build_object('method', 'common_water', 'read_only', true, 'amount_total', v_cw, 'allocation', coalesce(v_cwalloc, 'equal'), 'estimated', coalesce(v_cwest, false), 'flat_count', n, 'area', v_areas[i]));
        v_items := v_items + 1;
      end loop;
    end if;
  end if;
  -- recovery instalments due this month (read only: status stays 'scheduled' until publication)
  for r in select i.*, s.expense_id, s.allocation_method, x.description as expense_description,
                  (select count(*) from public.biz_recovery_instalments y where y.schedule_id = s.id and y.status in ('scheduled', 'published')) as inst_count
             from public.biz_recovery_instalments i join public.biz_recovery_schedules s on s.id = i.schedule_id join public.biz_expenses x on x.id = s.expense_id
            where per.period_kind = 'maintenance' and i.apartment_id = per.apartment_id and i.cycle_month = per.month and i.status = 'scheduled' and s.status = 'active' and (per.seq = 1 or i.kind <> 'scheduled') order by i.created_at, i.id loop
    select array_agg(x.flat_id order by f.flat_no, f.id), array_agg(x.weight order by f.flat_no, f.id) into v_flats, w from public.biz_recovery_flat_weights x join public.living_flats f on f.id = x.flat_id where x.schedule_id = r.schedule_id;   -- stable order (flat number): the rounding remainder always goes to the same flats
    amts := public.biz_i_apportion(r.amount, w, v_digits);
    for j in 1..array_length(v_flats, 1) loop
      continue when amts[j] <= 0;
      insert into public.biz_maint_bills (apartment_id, period_id, flat_id) values (per.apartment_id, per.id, v_flats[j]) on conflict (period_id, flat_id) do update set total = 0 returning id into v_bill;
      insert into public.biz_maint_bill_items (apartment_id, bill_id, kind, description, amount, instalment_id, inputs)
      values (per.apartment_id, v_bill, 'recovery', 'Recovery: ' || left(r.expense_description, 120) || ' (instalment ' || r.seq || ')', amts[j], r.id,
              jsonb_build_object('schedule', r.schedule_id, 'expense', r.expense_id, 'allocation', r.allocation_method, 'weight', w[j], 'instalment_amount', r.amount, 'instalment_seq', r.seq, 'instalments_in_schedule', r.inst_count));
      v_items := v_items + 1;
    end loop;
  end loop;
  update public.biz_maint_bills b set total = (select coalesce(sum(i.amount), 0) from public.biz_maint_bill_items i where i.bill_id = b.id) where b.period_id = per.id;
  if v_items = 0 then raise exception 'nothing to bill: add a charge or schedule a recovery instalment for this month' using errcode = '22023'; end if;
  update public.biz_maint_periods set status = 'calculated', calc_hash = public.biz_i_hash_period(per.id), calculated_at = now() where id = per.id;
  return jsonb_build_object('items', v_items, 'bills', (select count(*) from public.biz_maint_bills where period_id = per.id), 'total', (select sum(total) from public.biz_maint_bills where period_id = per.id));
end $$;

-- ═══ 4. Policy helpers ═══
create function public.biz_i_policy_for(p_apartment uuid, p_month date) returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.biz_maintenance_policies where apartment_id = p_apartment and effective_from <= date_trunc('month', p_month)::date order by effective_from desc limit 1
$$;
-- the recognised expenses an actual-expense policy recovers in billing month p_month (see the header for the rules); p_policy_start is the start of the unbroken actual-expense run
create function public.biz_i_policy_basis(p_apartment uuid, p_month date, p_lag int, p_policy_start date, p_period uuid) returns table (expense_id uuid, amount numeric, expense_month date, description text)
language sql stable security definer set search_path = '' as $$
  select e.id, e.amount, date_trunc('month', e.expense_date)::date, e.description
    from public.biz_expenses e
   where e.apartment_id = p_apartment and e.status = 'recognised' and e.recovery_decision = 'recover' and e.treatment = 'operating' and e.category_code not in ('EVENT', 'WATER_SUPPLY')
     and not exists (select 1 from public.biz_water_expense_links l where l.expense_id = e.id)
     and not exists (select 1 from public.biz_recovery_schedules s where s.expense_id = e.id and s.status in ('active', 'completed'))
     and not exists (select 1 from public.biz_policy_expense_basis b where b.expense_id = e.id and (p_period is null or b.period_id <> p_period))
     and date_trunc('month', e.expense_date)::date <= (date_trunc('month', p_month) - make_interval(months => p_lag))::date
     and date_trunc('month', e.expense_date)::date >= (date_trunc('month', p_policy_start) - make_interval(months => p_lag))::date
   order by e.expense_date, e.id
$$;
-- the first month of the UNBROKEN run of actual-expense policies that ends with the policy in force: a new version of the same method (a changed allocation) does not move the window, a switch to another method and back does
create function public.biz_i_policy_run_start(p_policy uuid) returns date language sql stable security definer set search_path = '' as $$
  select min(q.effective_from) from public.biz_maintenance_policies q, public.biz_maintenance_policies cur
   where cur.id = p_policy and q.apartment_id = cur.apartment_id and q.method = 'actual_expenses' and q.effective_from <= cur.effective_from
     and q.effective_from > coalesce((select max(o.effective_from) from public.biz_maintenance_policies o where o.apartment_id = cur.apartment_id and o.method <> 'actual_expenses' and o.effective_from < cur.effective_from), date '1900-01-01')
$$;
-- the charge a policy produces: method, total, parameters and description (for the actual-expense policy the pooled basis total is passed in)
create function public.biz_i_policy_spec(p_policy uuid, p_basis_total numeric) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p public.biz_maintenance_policies;
begin
  select * into p from public.biz_maintenance_policies where id = p_policy;
  return case p.method
    when 'actual_expenses' then jsonb_build_object('method', p.allocation, 'total', p_basis_total, 'params', '{}'::jsonb, 'description', 'Maintenance: actual common expenses')
    when 'equal' then jsonb_build_object('method', 'equal', 'total', p.monthly_amount, 'params', '{}'::jsonb, 'description', 'Monthly maintenance (equal share)')
    when 'area' then jsonb_build_object('method', 'area', 'total', p.monthly_amount, 'params', '{}'::jsonb, 'description', 'Monthly maintenance (by area)')
    when 'fixed' then jsonb_build_object('method', 'fixed', 'total', null, 'params', jsonb_build_object('amount_per_flat', p.monthly_amount), 'description', 'Monthly maintenance (fixed per flat)')
    when 'rate_per_area' then jsonb_build_object('method', 'rate_per_area', 'total', null, 'params', jsonb_build_object('rate_per_sqft', p.rate_per_sqft), 'description', 'Monthly maintenance (rate per sq ft)')
    when 'flat_type' then jsonb_build_object('method', 'flat_type', 'total', null, 'params', jsonb_build_object('rates', p.flat_type_rates), 'description', 'Monthly maintenance (by flat type)')
    when 'hybrid' then jsonb_build_object('method', 'hybrid', 'total', p.monthly_amount, 'params', jsonb_build_object('equal_share', p.equal_share), 'description', 'Monthly maintenance (equal and area share)')
  end;
end $$;
-- (callable by signed-in members, because views and screens read it) the policy in force for a month
create function public.biz_maintenance_policy_in_force(p_apartment uuid, p_month date) returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.fnd_is_member(p_apartment) then return null; end if;
  return public.biz_i_policy_for(p_apartment, p_month);
end $$;

-- ═══ 5. Configuration, preview and application ═══
create function public.biz_set_maintenance_policy(p_apartment uuid, p_effective_from date, p_method text, p_monthly_amount numeric default null, p_rate_per_sqft numeric default null, p_flat_type_rates jsonb default null, p_equal_share numeric default null,
  p_allocation text default null, p_includes_common_water boolean default false, p_expense_lag_months int default null, p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_digits int; k text; t uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_effective_from is null or p_effective_from <> date_trunc('month', p_effective_from)::date then raise exception 'a maintenance policy takes effect on the first day of a month' using errcode = '22023'; end if;
  if coalesce(p_method, '') not in ('actual_expenses', 'equal', 'area', 'fixed', 'rate_per_area', 'flat_type', 'hybrid') then raise exception 'unknown maintenance method' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:maintpolicy:' || p_apartment::text, 0));
  v_digits := public.biz_i_digits(p_apartment, p_effective_from);
  if p_method = 'actual_expenses' then
    if coalesce(p_allocation, '') not in ('equal', 'area') then raise exception 'actual-expense maintenance is shared equally or by area' using errcode = '22023'; end if;
    if coalesce(p_expense_lag_months, 1) not in (0, 1) then raise exception 'the expense lag is 0 (the same month) or 1 (arrears)' using errcode = '22023'; end if;
    if p_monthly_amount is not null or p_rate_per_sqft is not null or p_flat_type_rates is not null or p_equal_share is not null then raise exception 'actual-expense maintenance takes no amount, rate or share' using errcode = '22023'; end if;
  else
    if p_allocation is not null or p_expense_lag_months is not null then raise exception 'an allocation and an expense lag belong only to actual-expense maintenance' using errcode = '22023'; end if;
    if p_method in ('equal', 'area', 'fixed', 'hybrid') and (p_monthly_amount is null or p_monthly_amount <= 0 or p_monthly_amount <> round(p_monthly_amount, v_digits)) then raise exception 'a monthly amount above zero (with no more decimals than the currency) is required' using errcode = '22023'; end if;
    if p_method not in ('equal', 'area', 'fixed', 'hybrid') and p_monthly_amount is not null then raise exception 'this method takes no monthly amount' using errcode = '22023'; end if;
    if p_method = 'rate_per_area' and (p_rate_per_sqft is null or p_rate_per_sqft <= 0) then raise exception 'a rate per square foot above zero is required' using errcode = '22023'; end if;
    if p_method <> 'rate_per_area' and p_rate_per_sqft is not null then raise exception 'a rate per square foot belongs only to the rate-per-area method' using errcode = '22023'; end if;
    if p_method = 'flat_type' then
      if p_flat_type_rates is null or jsonb_typeof(p_flat_type_rates) <> 'object' or p_flat_type_rates = '{}'::jsonb then raise exception 'a rate for each flat type is required' using errcode = '22023'; end if;
      for k in select key from jsonb_each(p_flat_type_rates) loop
        if (p_flat_type_rates->>k) !~ '^[0-9]+(\.[0-9]+)?$' or (p_flat_type_rates->>k)::numeric <= 0 then raise exception 'the rate for flat type % must be a number above zero', k using errcode = '22023'; end if;
      end loop;
    elsif p_flat_type_rates is not null then raise exception 'flat-type rates belong only to the flat-type method' using errcode = '22023'; end if;
    if p_method = 'hybrid' and (p_equal_share is null or p_equal_share < 0 or p_equal_share > 1) then raise exception 'the hybrid method needs an equal share between 0 and 1' using errcode = '22023'; end if;
    if p_method <> 'hybrid' and p_equal_share is not null then raise exception 'an equal share belongs only to the hybrid method' using errcode = '22023'; end if;
  end if;
  if exists (select 1 from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'maintenance' and month >= p_effective_from and status in ('published', 'collection', 'closed')) then
    raise exception 'a maintenance period from that month onwards is already published; a policy effective then would alter published bills' using errcode = '55000'; end if;
  t := public.biz_water_tariff_in_force(p_apartment, p_effective_from);
  if p_includes_common_water and t is not null and exists (select 1 from public.biz_water_tariffs where id = t and common_treatment = 'recover') then
    raise exception 'the water tariff in force recovers common water separately; a policy that already covers common water would recover it twice (change the tariff to absorb it, or do not state that the policy covers it)' using errcode = '22023'; end if;
  update public.biz_maint_periods set status = 'draft' where apartment_id = p_apartment and period_kind = 'maintenance' and month >= p_effective_from and status = 'calculated';
  insert into public.biz_maintenance_policies (apartment_id, effective_from, method, allocation, monthly_amount, rate_per_sqft, flat_type_rates, equal_share, includes_common_water, expense_lag_months, note, created_by)
  values (p_apartment, p_effective_from, p_method, p_allocation, p_monthly_amount, p_rate_per_sqft, p_flat_type_rates, p_equal_share, coalesce(p_includes_common_water, false), case when p_method = 'actual_expenses' then coalesce(p_expense_lag_months, 1) end, p_note, auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'maintenance_policy_set', 'maintenance_policy', v::text, jsonb_build_object('effective_from', p_effective_from, 'method', p_method, 'monthly_amount', p_monthly_amount, 'rate_per_sqft', p_rate_per_sqft, 'allocation', p_allocation, 'includes_common_water', coalesce(p_includes_common_water, false)));
  return v;
end $$;

create function public.biz_maintenance_preview(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; pol public.biz_maintenance_policies; spec jsonb; v_digits int; v_flats uuid[]; v_nos text[]; v_areas numeric[]; v_types text[]; amts numeric[]; i int; n int; v_total numeric; v_basis jsonb := '[]'::jsonb; v_per uuid; v_warn jsonb := '[]'::jsonb; v_cw numeric; out_flats jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into pol from public.biz_maintenance_policies where id = public.biz_i_policy_for(p_apartment, v_month);
  if pol.id is null then return jsonb_build_object('month', v_month, 'policy', null, 'message', 'no maintenance policy is in force for this month'); end if;
  select id into v_per from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'maintenance' and month = v_month and seq = 1;
  v_digits := public.biz_i_digits(p_apartment, v_month);
  select array_agg(f.id order by f.flat_no, f.id), array_agg(f.flat_no order by f.flat_no, f.id), array_agg(f.sq_ft order by f.flat_no, f.id), array_agg(a.flat_type order by f.flat_no, f.id) into v_flats, v_nos, v_areas, v_types
    from public.living_flats f left join public.biz_flat_attributes a on a.flat_id = f.id where f.apartment_id = p_apartment and not f.excluded_from_billing and f.merged_into_flat_id is null;
  n := coalesce(array_length(v_flats, 1), 0);
  if n = 0 then raise exception 'the apartment has no billable flats' using errcode = '22023'; end if;
  if pol.method = 'actual_expenses' then
    select coalesce(sum(b.amount), 0), coalesce(jsonb_agg(jsonb_build_object('expense_id', b.expense_id, 'description', b.description, 'amount', b.amount, 'expense_month', b.expense_month) order by b.expense_month, b.expense_id), '[]'::jsonb)
      into v_total, v_basis from public.biz_i_policy_basis(p_apartment, v_month, pol.expense_lag_months, public.biz_i_policy_run_start(pol.id), v_per) b;
  end if;
  spec := public.biz_i_policy_spec(pol.id, v_total);
  if pol.method = 'actual_expenses' and v_total = 0 then amts := array_fill(0::numeric, array[n]);
  else amts := public.biz_i_charge_amounts(spec->>'method', nullif(spec->>'total', '')::numeric, spec->'params', spec->>'description', v_flats, v_areas, v_types, v_digits); end if;
  for i in 1..n loop out_flats := out_flats || jsonb_build_array(jsonb_build_object('flat_id', v_flats[i], 'flat_no', v_nos[i], 'amount', amts[i])); end loop;
  select s.common_recovered into v_cw from public.biz_water_period_snapshots s join public.biz_maint_periods wp on wp.id = s.period_id where s.apartment_id = p_apartment and s.month = v_month and wp.period_kind = 'water' and wp.status in ('calculated', 'published', 'collection', 'closed') order by wp.seq desc limit 1;
  if pol.includes_common_water and coalesce(v_cw, 0) > 0 then v_warn := v_warn || to_jsonb('the water billing of this month recovers common water separately; the policy already covers it, so the maintenance calculation will be refused until one of them is changed'::text); end if;
  if pol.method = 'actual_expenses' and v_total = 0 then v_warn := v_warn || to_jsonb('no eligible expenses for this month: the period can still carry other charges'::text); end if;
  return jsonb_build_object('month', v_month, 'policy', pol.id, 'method', pol.method, 'effective_from', pol.effective_from, 'includes_common_water', pol.includes_common_water, 'charge_method', spec->>'method', 'description', spec->>'description',
    'total', (select coalesce(sum(a), 0) from unnest(amts) a), 'flats', out_flats, 'basis', v_basis, 'warnings', v_warn, 'applied', exists (select 1 from public.biz_maint_charges c where c.period_id = v_per and c.params ? 'policy_id' and (c.params->>'policy_id')::uuid = pol.id));
end $$;

create function public.biz_apply_maintenance_policy(p_period uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; pol public.biz_maintenance_policies; spec jsonb; v_total numeric := null; v_charge uuid; v_n int := 0; r record; v_ids uuid[]; c record;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.period_kind <> 'maintenance' or per.seq <> 1 then raise exception 'a maintenance policy applies to the regular maintenance period of a month' using errcode = '55000'; end if;
  if per.status not in ('draft', 'calculated') then raise exception 'a published period cannot be changed' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || per.apartment_id::text, 0));
  select * into pol from public.biz_maintenance_policies where id = public.biz_i_policy_for(per.apartment_id, per.month);
  if pol.id is null then raise exception 'no maintenance policy is in force for this month' using errcode = '22023'; end if;
  for c in select id from public.biz_maint_charges where period_id = per.id and params ? 'policy_id' loop
    delete from public.biz_maint_bill_items where charge_id = c.id;
    delete from public.biz_maint_charges where id = c.id;     -- its expense basis rows go with it
  end loop;
  if pol.method = 'actual_expenses' then
    select coalesce(sum(amount), 0), array_agg(expense_id) into v_total, v_ids from public.biz_i_policy_basis(per.apartment_id, per.month, pol.expense_lag_months, public.biz_i_policy_run_start(pol.id), per.id);
    if v_total = 0 then
      update public.biz_maint_periods set status = 'draft' where id = per.id and status = 'calculated';
      return jsonb_build_object('policy', pol.id, 'charge', null, 'total', 0, 'expenses', 0);
    end if;
  end if;
  spec := public.biz_i_policy_spec(pol.id, v_total);
  insert into public.biz_maint_charges (apartment_id, period_id, description, method, total_amount, params)
  values (per.apartment_id, per.id, spec->>'description', spec->>'method', nullif(spec->>'total', '')::numeric, (spec->'params') || jsonb_build_object('policy_id', pol.id, 'policy_method', pol.method)) returning id into v_charge;
  if pol.method = 'actual_expenses' then
    for r in select * from public.biz_i_policy_basis(per.apartment_id, per.month, pol.expense_lag_months, public.biz_i_policy_run_start(pol.id), per.id) loop
      insert into public.biz_policy_expense_basis (expense_id, apartment_id, period_id, charge_id, amount, expense_month) values (r.expense_id, per.apartment_id, per.id, v_charge, r.amount, r.expense_month);
      v_n := v_n + 1;
    end loop;
  end if;
  update public.biz_maint_periods set status = 'draft' where id = per.id and status = 'calculated';
  perform public.fnd_audit(per.apartment_id, 'maintenance_policy_applied', 'maintenance_period', per.id::text, jsonb_build_object('policy', pol.id, 'method', pol.method, 'charge', v_charge, 'total', v_total, 'expenses', v_n));
  return jsonb_build_object('policy', pol.id, 'charge', v_charge, 'total', v_total, 'expenses', v_n);
end $$;

-- ═══ 6. Protections against recovering an expense twice ═══
create function public.biz_i_schedule_basis_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.biz_policy_expense_basis where expense_id = new.expense_id) then raise exception 'this expense is recovered through the actual-expense maintenance policy and cannot also have a recovery schedule' using errcode = '55000'; end if;
  return new;
end $$;
create trigger biz_schedule_basis_guard before insert on public.biz_recovery_schedules for each row execute function public.biz_i_schedule_basis_guard();
create function public.biz_i_expense_void_basis_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare b record;
begin
  if new.status = 'voided' and old.status <> 'voided' then
    for b in select x.charge_id, x.period_id, p.status from public.biz_policy_expense_basis x join public.biz_maint_periods p on p.id = x.period_id where x.expense_id = new.id loop
      if b.status in ('published', 'collection', 'closed') then raise exception 'this expense has been recovered through a published maintenance bill; reverse it with an adjustment first' using errcode = '55000'; end if;
      delete from public.biz_maint_bill_items where charge_id = b.charge_id;
      delete from public.biz_maint_charges where id = b.charge_id;      -- the pooled charge is withdrawn; applying the policy again rebuilds it without this expense
      update public.biz_maint_periods set status = 'draft' where id = b.period_id and status = 'calculated';
    end loop;
  end if;
  return new;
end $$;
create trigger biz_expense_void_basis_guard before update of status on public.biz_expenses for each row execute function public.biz_i_expense_void_basis_guard();

-- ═══ 7. Views ═══
create view public.biz_v_maintenance_policies with (security_barrier = true) as
  select p.id, p.apartment_id, p.effective_from, p.method, p.allocation, p.monthly_amount, p.rate_per_sqft, p.flat_type_rates, p.equal_share, p.includes_common_water, p.expense_lag_months, p.note, p.created_by, p.created_at,
         p.id = public.biz_maintenance_policy_in_force(p.apartment_id, current_date) as in_force_now,
         lead(p.effective_from) over (partition by p.apartment_id order by p.effective_from) as superseded_from
    from public.biz_maintenance_policies p where public.fnd_is_manager(p.apartment_id);
create view public.biz_v_policy_expense_basis with (security_barrier = true) as
  select b.expense_id, b.apartment_id, b.period_id, b.charge_id, b.amount, b.expense_month, per.month as billing_month, per.status as period_status, e.description, e.category_code, e.funding, e.status as expense_status
    from public.biz_policy_expense_basis b join public.biz_maint_periods per on per.id = b.period_id join public.biz_expenses e on e.id = b.expense_id where public.fnd_is_manager(b.apartment_id);
-- readiness: an open regular period whose (fixed or derived) policy has not been applied, an applied policy that has since been superseded, and common water that would be recovered twice.
-- (An actual-expense policy is not flagged as unapplied here: with no eligible expense there is nothing to apply; the preview shows the pooled basis.)
create view public.biz_v_maintenance_policy_issues with (security_barrier = true) as
  select p.apartment_id, p.id as period_id, p.month, 'policy_not_applied'::text as issue, 'A maintenance policy is in force for this month but has not been applied to the period.'::text as message
    from public.biz_maint_periods p join public.biz_maintenance_policies q on q.id = public.biz_maintenance_policy_in_force(p.apartment_id, p.month) and q.method <> 'actual_expenses'
   where p.period_kind = 'maintenance' and p.seq = 1 and p.status in ('draft', 'calculated') and public.fnd_is_manager(p.apartment_id)
     and not exists (select 1 from public.biz_maint_charges c where c.period_id = p.id and c.params ? 'policy_id')
  union all
  select p.apartment_id, p.id, p.month, 'policy_superseded', 'The policy applied to this period has been superseded; apply the current policy again.'
    from public.biz_maint_periods p join public.biz_maint_charges c on c.period_id = p.id and c.params ? 'policy_id'
   where p.period_kind = 'maintenance' and p.seq = 1 and p.status in ('draft', 'calculated') and public.fnd_is_manager(p.apartment_id) and (c.params->>'policy_id')::uuid <> public.biz_maintenance_policy_in_force(p.apartment_id, p.month)
  union all
  select p.apartment_id, p.id, p.month, 'common_water_twice', 'The maintenance policy covers common water and the water tariff also recovers it separately.'
    from public.biz_maint_periods p join public.biz_maintenance_policies q on q.id = public.biz_maintenance_policy_in_force(p.apartment_id, p.month) and q.includes_common_water
    join public.biz_water_tariffs t on t.id = public.biz_water_tariff_in_force(p.apartment_id, p.month) and t.common_treatment = 'recover'
   where p.period_kind = 'maintenance' and p.seq = 1 and p.status in ('draft', 'calculated') and public.fnd_is_manager(p.apartment_id);

-- ═══ 8. Row-level security and privileges ═══
do $$
declare t text; v text; f text;
begin
  foreach t in array array['biz_maintenance_policies', 'biz_policy_expense_basis'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fnd_is_manager(apartment_id))', t || '_manager_read', t);
  end loop;
  foreach v in array array['biz_v_maintenance_policies', 'biz_v_policy_expense_basis', 'biz_v_maintenance_policy_issues'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
  foreach f in array array['biz_i_charge_amounts(text,numeric,jsonb,text,uuid[],numeric[],text[],integer)', 'biz_i_policy_for(uuid,date)', 'biz_i_policy_basis(uuid,date,integer,date,uuid)', 'biz_i_policy_spec(uuid,numeric)', 'biz_i_policy_run_start(uuid)', 'biz_i_policy_basis_guard()', 'biz_i_schedule_basis_guard()', 'biz_i_expense_void_basis_guard()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['biz_maintenance_policy_in_force(uuid,date)', 'biz_set_maintenance_policy(uuid,date,text,numeric,numeric,jsonb,numeric,text,boolean,integer,text)', 'biz_maintenance_preview(uuid,date)', 'biz_apply_maintenance_policy(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ═══ 9. Assertions ═══
do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.biz_maintenance_policies'::regclass) or not (select relrowsecurity from pg_class where oid = 'public.biz_policy_expense_basis'::regclass) then raise exception 'RLS is not enabled on a package table'; end if;
  if has_table_privilege('authenticated', 'public.biz_maintenance_policies', 'INSERT, UPDATE, DELETE') or has_table_privilege('authenticated', 'public.biz_policy_expense_basis', 'INSERT, UPDATE, DELETE') then raise exception 'unexpected write privileges'; end if;
  if has_function_privilege('authenticated', 'public.biz_i_charge_amounts(text,numeric,jsonb,text,uuid[],numeric[],text[],integer)', 'EXECUTE') or has_function_privilege('authenticated', 'public.biz_i_policy_basis(uuid,date,integer,date,uuid)', 'EXECUTE') then raise exception 'internal helpers must not be callable by clients'; end if;
  if not has_function_privilege('authenticated', 'public.biz_calculate_period(uuid)', 'EXECUTE') then raise exception 'biz_calculate_period must stay callable'; end if;
end $$;
