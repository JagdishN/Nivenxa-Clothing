-- NIVENXA LIVING: BUDGET-BASED MAINTENANCE AND BUDGET RECONCILIATION (package 6l, v1). PROPOSED, NOT APPLIED to any database. A separate release, applied AFTER 20261225 (package 6j, the approval lifecycle). It edits no earlier file; it REPLACES (same signatures)
-- biz_i_policy_spec (adds the budget method) and biz_apply_change (adds two kinds), and widens two check constraints (the policy method list, the change-request kind list).
-- WHAT IT ADDS (owner decisions of Dec 2026)
--   1. BUDGET-BASED MAINTENANCE, a distinct method beside actual_expenses and fixed: an APPROVED budget (biz_maintenance_budgets + biz_budget_lines by expense category) with an effective period of whole months and a reconciliation frequency (monthly, quarterly, half_yearly, annual).
--      Each month's recovery is the budget total divided by its months with DETERMINISTIC CUMULATIVE ROUNDING at the currency precision (the residual falls on the same months every time, so the months always sum to the approved total exactly; no even division is required) and is shared by an EXISTING allocation method (equal, area or hybrid) through the existing charge engine: the budget is a policy (method 'budget') in the same append-only effective-dated policy table.
--      A budget is created ONLY through a change request (kind maintenance_budget, structural: a new recovery method), never directly. Ordinary fixed maintenance is never reconciled as a budget.
--   2. RECONCILIATION RECORDS VARIANCE ONLY: biz_record_budget_reconciliation records, for one completed reconciliation window, five SEPARATE figures: budgeted recovery, billed amount, actual eligible expenditure (recognised operating expenses of the budgeted categories),
--      collections against the budget charges (proportion of each bill's payments) and the cash and bank balance at the end of the window; and the variances (billed less actual; budgeted less actual). Nothing is charged, credited, refunded or transferred. A window can be recorded again (a new version) if expenses are recognised late.
--   (re-recording a window after an approved outcome counts what earlier versions of the window already settled, so a shortfall or surplus is never recovered or credited twice; a carried variance stays visible in the next window, traceable to its source, and is never billed)
--   3. EVERY OUTCOME IS AN EXPLICIT AUTHORISED DECISION through the 6j lifecycle (kind budget_outcome, monetary): accept_variance and carry_forward move no money (carry_forward is recorded into the next window); charge_flats and credit_flats post controlled maintenance adjustments shared by the budget's allocation,
--      limited to the variance and decided against the latest version of the window. Refunds and transfers are not offered here (they use their own existing controlled functions and approvals).
--   4. A maintenance period after the end of the budget cannot be published until a new budget or policy is approved. Existing configuration, published bills and the ledger are unchanged.
do $$
begin
  if to_regclass('public.biz_change_requests') is null then raise exception 'the approval lifecycle (20261225, package 6j) must be applied first'; end if;
  if to_regclass('public.biz_maintenance_budgets') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Tables ═══
create table public.biz_maintenance_budgets (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  start_month date not null check (start_month = date_trunc('month', start_month)::date),
  months int not null check (months between 1 and 36),
  frequency text not null check (frequency in ('monthly', 'quarterly', 'half_yearly', 'annual')),
  allocation text not null check (allocation in ('equal', 'area', 'hybrid')),
  equal_share numeric check (equal_share is null or (equal_share >= 0 and equal_share <= 1)),
  note text check (note is null or length(note) <= 300),
  request_id uuid not null references public.biz_change_requests (id) on delete restrict,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  check ((allocation = 'hybrid') = (equal_share is not null)),
  check (months % case frequency when 'monthly' then 1 when 'quarterly' then 3 when 'half_yearly' then 6 else 12 end = 0),
  unique (id, apartment_id)
);
create table public.biz_budget_lines (
  budget_id uuid not null references public.biz_maintenance_budgets (id) on delete restrict,
  category_code text not null check (category_code ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  amount numeric(20, 3) not null check (amount > 0),
  primary key (budget_id, category_code)
);
create table public.biz_budget_reconciliations (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  budget_id uuid not null,
  window_start date not null,
  window_end date not null,
  version int not null check (version >= 1),
  budgeted numeric(20, 3) not null,
  billed numeric(20, 3) not null,
  actual_eligible numeric(20, 3) not null,
  collected numeric(20, 3) not null,
  cash_balance numeric(20, 3) not null,
  excluded_actual numeric(20, 3) not null,
  carried_in numeric(20, 3) not null,
  variance_billed numeric(20, 3) not null,      -- billed less actual eligible (positive: more recovered than spent)
  variance_budget numeric(20, 3) not null,      -- budgeted less actual eligible
  settled numeric(20, 3) not null default 0,    -- already disposed of for THIS WINDOW by outcomes applied to its earlier versions (a charge counts as -amount, a credit as +amount, an accepted or carried variance as its signed amount)
  variance_open numeric(20, 3) not null,        -- billed less actual eligible, less what earlier versions of this window already settled: the only amount an outcome may deal with
  carried_from_id uuid references public.biz_budget_reconciliations (id) on delete restrict,   -- the latest version of the previous window when that window carried a variance forward
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  foreign key (budget_id, apartment_id) references public.biz_maintenance_budgets (id, apartment_id) on delete restrict,
  unique (budget_id, window_start, version),
  unique (id, apartment_id)
);
create table public.biz_budget_reconciliation_lines (
  reconciliation_id uuid not null references public.biz_budget_reconciliations (id) on delete restrict,
  category_code text not null,
  budgeted numeric(20, 3) not null,
  actual numeric(20, 3) not null,
  primary key (reconciliation_id, category_code)
);
create table public.biz_budget_outcomes (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  reconciliation_id uuid not null unique references public.biz_budget_reconciliations (id) on delete restrict,
  request_id uuid not null references public.biz_change_requests (id) on delete restrict,
  outcome text not null check (outcome in ('accept_variance', 'carry_forward', 'charge_flats', 'credit_flats')),
  amount numeric(20, 3) not null check (amount >= 0),
  signed_variance numeric(20, 3) not null,
  period_id uuid references public.biz_maint_periods (id) on delete restrict,
  adjustments int not null default 0,
  decided_by uuid, applied_by uuid not null, applied_at timestamptz not null default now()
);
create table public.biz_change_budget (request_id uuid primary key references public.biz_change_requests (id) on delete restrict, months int not null, frequency text not null, allocation text not null, equal_share numeric, note text);
create table public.biz_change_budget_lines (request_id uuid not null references public.biz_change_requests (id) on delete restrict, category_code text not null, amount numeric(20, 3) not null, primary key (request_id, category_code));
create table public.biz_change_budget_outcome (request_id uuid primary key references public.biz_change_requests (id) on delete restrict, reconciliation_id uuid not null references public.biz_budget_reconciliations (id) on delete restrict, outcome text not null, amount numeric(20, 3) not null, period_id uuid);
do $$
declare t text;
begin
  foreach t in array array['biz_maintenance_budgets', 'biz_budget_lines', 'biz_budget_reconciliations', 'biz_budget_reconciliation_lines', 'biz_budget_outcomes', 'biz_change_budget', 'biz_change_budget_lines', 'biz_change_budget_outcome'] loop
    execute format('create trigger %I before update or delete on public.%I for each row execute function public.biz_i_forbid_change()', t || '_immutable', t);
  end loop;
end $$;

-- the policy table learns the budget method (a policy of method budget names its budget); the request kinds learn the two budget kinds
alter table public.biz_maintenance_policies add column budget_id uuid references public.biz_maintenance_budgets (id) on delete restrict;
alter table public.biz_maintenance_policies drop constraint biz_maintenance_policies_method_check;
alter table public.biz_maintenance_policies add constraint biz_maintenance_policies_method_check check (method in ('actual_expenses', 'equal', 'area', 'fixed', 'rate_per_area', 'flat_type', 'hybrid', 'budget'));
alter table public.biz_maintenance_policies add constraint biz_maintenance_policies_budget_check check ((method = 'budget') = (budget_id is not null));
alter table public.biz_change_requests drop constraint biz_change_requests_kind_check;
alter table public.biz_change_requests add constraint biz_change_requests_kind_check check (kind in ('billing_config', 'water_supply_mode', 'category_policy', 'maintenance_policy', 'water_tariff', 'supplementary_period', 'service_gap_decision', 'approval_rule', 'maintenance_budget', 'budget_outcome'));

-- ═══ 2. Helpers ═══
create function public.biz_i_budget_total(p_budget uuid) returns numeric language sql stable security definer set search_path = '' as $$ select coalesce(sum(amount), 0) from public.biz_budget_lines where budget_id = p_budget $$;
create function public.biz_i_freq_months(p_frequency text) returns int language sql immutable set search_path = '' as $$ select case p_frequency when 'monthly' then 1 when 'quarterly' then 3 when 'half_yearly' then 6 else 12 end $$;
-- the budget's recovery for the months from..to (inclusive), by CUMULATIVE rounding: cum(n) = round(total * n / months, digits), recovery = cum(to + 1) - cum(from). Deterministic, and the months of the whole budget (or of any run of windows) sum to the approved total exactly, with the rounding residual falling on the same months every time
create function public.biz_i_budget_amount(p_budget uuid, p_from date, p_to date) returns numeric language plpgsql stable security definer set search_path = '' as $$
declare b public.biz_maintenance_budgets; v_total numeric; v_digits int; v_i int; v_j int;
begin
  select * into b from public.biz_maintenance_budgets where id = p_budget;
  v_total := public.biz_i_budget_total(b.id);
  v_digits := public.biz_i_digits(b.apartment_id, p_to);
  v_i := (extract(year from age(date_trunc('month', p_from), b.start_month)) * 12 + extract(month from age(date_trunc('month', p_from), b.start_month)))::int;
  v_j := (extract(year from age(date_trunc('month', p_to), b.start_month)) * 12 + extract(month from age(date_trunc('month', p_to), b.start_month)))::int;
  if v_i < 0 or v_j >= b.months or v_j < v_i then return round(v_total / b.months * (greatest(v_j, v_i) - v_i + 1), v_digits); end if;      -- outside the budget (only a preview can ask): the unrounded share
  return round(v_total * (v_j + 1) / b.months, v_digits) - round(v_total * v_i / b.months, v_digits);
end $$;
-- the charge a policy produces (replaces package 6d's: adds the budget method, whose monthly total is the budget divided by its months)
create function public.biz_i_policy_spec(p_policy uuid, p_basis_total numeric, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p public.biz_maintenance_policies; b public.biz_maintenance_budgets;
begin
  select * into p from public.biz_maintenance_policies where id = p_policy;
  if p.method = 'budget' then
    select * into b from public.biz_maintenance_budgets where id = p.budget_id;
    return jsonb_build_object('method', b.allocation, 'total', case when p_month is null then public.biz_i_budget_total(b.id) / b.months else public.biz_i_budget_amount(b.id, p_month, p_month) end, 'params', case when b.allocation = 'hybrid' then jsonb_build_object('equal_share', b.equal_share) else '{}'::jsonb end, 'description', 'Maintenance: approved budget');
  end if;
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
create or replace function public.biz_i_policy_spec(p_policy uuid, p_basis_total numeric) returns jsonb language sql stable security definer set search_path = '' as $$ select public.biz_i_policy_spec(p_policy, p_basis_total, null) $$;
-- the eligible expenditure: recognised operating expenses decided "recover from flats", not events, not water supply, not water-linked, not scheduled in instalments, not already pooled by an actual-expense policy
create function public.biz_i_budget_expenses(p_apartment uuid, p_from date, p_to date) returns table (expense_id uuid, category_code text, amount numeric) language sql stable security definer set search_path = '' as $$
  select e.id, e.category_code, e.amount from public.biz_expenses e
   where e.apartment_id = p_apartment and e.status = 'recognised' and e.recovery_decision = 'recover' and e.treatment = 'operating' and e.category_code not in ('EVENT', 'WATER_SUPPLY')
     and not exists (select 1 from public.biz_water_expense_links l where l.expense_id = e.id)
     and not exists (select 1 from public.biz_recovery_schedules s where s.expense_id = e.id and s.status in ('active', 'completed'))
     and not exists (select 1 from public.biz_policy_expense_basis b where b.expense_id = e.id)
     and date_trunc('month', e.expense_date)::date between date_trunc('month', p_from)::date and date_trunc('month', p_to)::date
$$;
-- the flats sharing a budget amount (the existing charge engine), one row per billable flat
create function public.biz_i_budget_split(p_budget uuid, p_total numeric) returns table (flat_id uuid, amount numeric) language plpgsql stable security definer set search_path = '' as $$
declare b public.biz_maintenance_budgets; v_flats uuid[]; v_areas numeric[]; v_types text[]; amts numeric[]; v_digits int;
begin
  select * into b from public.biz_maintenance_budgets where id = p_budget;
  v_digits := public.biz_i_digits(b.apartment_id, current_date);
  select array_agg(f.id order by f.flat_no, f.id), array_agg(f.sq_ft order by f.flat_no, f.id), array_agg(a.flat_type order by f.flat_no, f.id) into v_flats, v_areas, v_types
    from public.living_flats f left join public.biz_flat_attributes a on a.flat_id = f.id where f.apartment_id = b.apartment_id and not f.excluded_from_billing and f.merged_into_flat_id is null;
  if v_flats is null then raise exception 'the apartment has no billable flats' using errcode = '22023'; end if;
  amts := public.biz_i_charge_amounts(b.allocation, p_total, case when b.allocation = 'hybrid' then jsonb_build_object('equal_share', b.equal_share) else '{}'::jsonb end, 'budget', v_flats, v_areas, v_types, v_digits);
  return query select x.f, amts[x.i] from unnest(v_flats) with ordinality as x(f, i);
end $$;

-- ═══ 3. Install an approved budget (only inside the apply of a budget request, or its rolled-back what-if) ═══
create function public.biz_i_budget_install(p_request uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare q public.biz_change_requests; d public.biz_change_budget; v_total numeric; v_digits int; v_monthly numeric; v_bud uuid; v_end date;
begin
  select * into q from public.biz_change_requests where id = p_request;
  perform public.biz_i_gate(q.apartment_id, 'maintenance_budget');
  select * into d from public.biz_change_budget where request_id = q.id;
  select coalesce(sum(amount), 0) into v_total from public.biz_change_budget_lines where request_id = q.id;
  if v_total <= 0 then raise exception 'a budget needs at least one expense category with an amount' using errcode = '22023'; end if;
  v_digits := public.biz_i_digits(q.apartment_id, q.effective_from);
  if v_total <> round(v_total, v_digits) or exists (select 1 from public.biz_change_budget_lines where request_id = q.id and amount <> round(amount, v_digits)) then raise exception 'budget amounts have no more decimals than the currency' using errcode = '22023'; end if;
  v_monthly := round(v_total / d.months, v_digits);       -- indicative only: each month's recovery is cumulatively rounded and the months sum to the approved total exactly
  if d.months % public.biz_i_freq_months(d.frequency) <> 0 then raise exception 'the budget months must be a whole number of reconciliation periods' using errcode = '22023'; end if;
  v_end := (q.effective_from + make_interval(months => d.months - 1))::date;
  if exists (select 1 from public.biz_maintenance_budgets b where b.apartment_id = q.apartment_id and b.start_month <= v_end and (b.start_month + make_interval(months => b.months - 1))::date >= q.effective_from) then raise exception 'another approved budget already covers part of this period' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_maint_periods where apartment_id = q.apartment_id and period_kind = 'maintenance' and month >= q.effective_from and status in ('published', 'collection', 'closed')) then
    raise exception 'a maintenance period from that month onwards is already published; a budget effective then would alter published bills' using errcode = '55000'; end if;
  update public.biz_maint_periods set status = 'draft' where apartment_id = q.apartment_id and period_kind = 'maintenance' and month >= q.effective_from and status = 'calculated';
  insert into public.biz_maintenance_budgets (apartment_id, start_month, months, frequency, allocation, equal_share, note, request_id, created_by) values (q.apartment_id, q.effective_from, d.months, d.frequency, d.allocation, d.equal_share, d.note, q.id, auth.uid()) returning id into v_bud;
  insert into public.biz_budget_lines (budget_id, category_code, amount) select v_bud, category_code, amount from public.biz_change_budget_lines where request_id = q.id;
  insert into public.biz_maintenance_policies (apartment_id, effective_from, method, includes_common_water, note, created_by, budget_id) values (q.apartment_id, q.effective_from, 'budget', false, d.note, auth.uid(), v_bud);
  perform public.fnd_audit(q.apartment_id, 'maintenance_budget_set', 'maintenance_budget', v_bud::text, jsonb_build_object('start_month', q.effective_from, 'months', d.months, 'frequency', d.frequency, 'allocation', d.allocation, 'total', v_total, 'monthly', v_monthly));
  return v_bud;
end $$;

create function public.biz_propose_maintenance_budget(p_apartment uuid, p_start_month date, p_months int, p_frequency text, p_allocation text, p_equal_share numeric, p_lines jsonb, p_note text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; l jsonb; v_total numeric := 0;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'at least one budget line (category and amount) is required' using errcode = '22023'; end if;
  if p_months is null or p_months not between 1 and 36 then raise exception 'a budget covers 1 to 36 months' using errcode = '22023'; end if;
  if coalesce(p_frequency, '') not in ('monthly', 'quarterly', 'half_yearly', 'annual') then raise exception 'the reconciliation frequency is monthly, quarterly, half_yearly or annual' using errcode = '22023'; end if;
  if coalesce(p_allocation, '') not in ('equal', 'area', 'hybrid') then raise exception 'a budget is shared equally, by area or by a hybrid of both' using errcode = '22023'; end if;
  if (p_allocation = 'hybrid') <> (p_equal_share is not null) or (p_equal_share is not null and (p_equal_share < 0 or p_equal_share > 1)) then raise exception 'the equal share (0 to 1) belongs only to the hybrid allocation' using errcode = '22023'; end if;
  v := public.biz_i_new_request(p_apartment, 'maintenance_budget', 'structural', p_start_month, p_reason);
  insert into public.biz_change_budget values (v, p_months, p_frequency, p_allocation, p_equal_share, p_note);
  for l in select * from jsonb_array_elements(p_lines) loop
    if coalesce(l->>'category', '') !~ '^[A-Z][A-Z0-9_]{1,40}$' or coalesce(l->>'amount', '') !~ '^[0-9]+(\.[0-9]+)?$' or (l->>'amount')::numeric <= 0 then raise exception 'each budget line needs an expense category code and an amount above zero' using errcode = '22023'; end if;
    insert into public.biz_change_budget_lines values (v, l->>'category', (l->>'amount')::numeric);
    v_total := v_total + (l->>'amount')::numeric;
  end loop;
  begin perform public.biz_i_budget_install(v); perform public.biz_i_rollback_marker(); exception when sqlstate 'NX001' then null; end;
  perform public.biz_i_finish_request(v, v_total, true, null);     -- the amount to be recovered over the budget period; no base to express a percentage, so a percentage threshold is treated as met
  return v;
end $$;

-- ═══ 4. Reconciliation: records the variance, changes nothing ═══
create function public.biz_record_budget_reconciliation(p_budget uuid, p_window_start date) returns uuid language plpgsql security definer set search_path = '' as $$
declare b public.biz_maintenance_budgets; v_fm int; v_end date; v_digits int; v_wm int; v_total numeric; v_monthly numeric; v_budgeted numeric; v_billed numeric; v_actual numeric; v_excl numeric; v_coll numeric; v_cash numeric; v_carry numeric := 0; v_settled numeric := 0; v_si int; v_ver int; v_id uuid; r record; v_prev public.biz_budget_reconciliations; v_pol uuid[];
begin
  select * into b from public.biz_maintenance_budgets where id = p_budget;
  if b.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(b.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:budgetrec:' || b.id::text, 0));
  v_fm := public.biz_i_freq_months(b.frequency);
  if p_window_start is null or p_window_start < b.start_month or p_window_start >= (b.start_month + make_interval(months => b.months))::date or (extract(year from age(p_window_start, b.start_month)) * 12 + extract(month from age(p_window_start, b.start_month)))::int % v_fm <> 0 then
    raise exception 'the reconciliation window must start at the beginning of a % reconciliation period of this budget', b.frequency using errcode = '22023'; end if;
  v_wm := v_fm;
  v_end := (p_window_start + make_interval(months => v_wm - 1))::date;
  if (v_end + interval '1 month')::date > current_date then raise exception 'the window has not ended yet (it ends with %)', to_char(v_end, 'Mon YYYY') using errcode = '55000'; end if;
  v_digits := public.biz_i_digits(b.apartment_id, v_end);
  v_total := public.biz_i_budget_total(b.id);
  v_budgeted := public.biz_i_budget_amount(b.id, p_window_start, v_end);
  v_si := (extract(year from age(p_window_start, b.start_month)) * 12 + extract(month from age(p_window_start, b.start_month)))::int;
  select array_agg(id) into v_pol from public.biz_maintenance_policies where budget_id = b.id;
  select coalesce(sum(it.amount), 0) into v_billed from public.biz_maint_bill_items it join public.biz_maint_bills bl on bl.id = it.bill_id join public.biz_maint_periods per on per.id = bl.period_id join public.biz_maint_charges c on c.id = it.charge_id
   where bl.status = 'published' and per.period_kind = 'maintenance' and per.month between p_window_start and v_end and c.params ? 'policy_id' and (c.params->>'policy_id')::uuid = any (v_pol);
  select coalesce(round(sum(public.biz_i_bill_paid(x.bill_id) * x.items / nullif(x.total, 0)), v_digits), 0) into v_coll from (
    select bl.id as bill_id, bl.total, sum(it.amount) as items from public.biz_maint_bill_items it join public.biz_maint_bills bl on bl.id = it.bill_id join public.biz_maint_periods per on per.id = bl.period_id join public.biz_maint_charges c on c.id = it.charge_id
     where bl.status = 'published' and per.period_kind = 'maintenance' and per.month between p_window_start and v_end and c.params ? 'policy_id' and (c.params->>'policy_id')::uuid = any (v_pol) group by bl.id, bl.total) x;
  select coalesce(sum(e.amount) filter (where exists (select 1 from public.biz_budget_lines l where l.budget_id = b.id and l.category_code = e.category_code)), 0), coalesce(sum(e.amount) filter (where not exists (select 1 from public.biz_budget_lines l where l.budget_id = b.id and l.category_code = e.category_code)), 0)
    into v_actual, v_excl from public.biz_i_budget_expenses(b.apartment_id, p_window_start, v_end) e;
  select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end), 0) into v_cash from public.fnd_ledger_entries e join public.fnd_ledger_accounts ac on ac.id = e.account_id join public.fnd_ledger_transactions t on t.id = e.txn_id where e.apartment_id = b.apartment_id and ac.code in ('CASH', 'BANK') and t.txn_date <= (v_end + interval '1 month' - interval '1 day')::date;
  select * into v_prev from public.biz_budget_reconciliations p where p.budget_id = b.id and p.window_start = (p_window_start - make_interval(months => v_wm))::date order by p.version desc limit 1;
  if v_prev.id is not null then       -- everything carried forward out of the previous window, by every version of it: visible here, never billed or credited
    select coalesce(sum(o.signed_variance), 0) into v_carry from public.biz_budget_outcomes o join public.biz_budget_reconciliations pr on pr.id = o.reconciliation_id where pr.budget_id = b.id and pr.window_start = v_prev.window_start and o.outcome = 'carry_forward';
    if v_carry = 0 and not exists (select 1 from public.biz_budget_outcomes o join public.biz_budget_reconciliations pr on pr.id = o.reconciliation_id where pr.budget_id = b.id and pr.window_start = v_prev.window_start and o.outcome = 'carry_forward') then v_prev.id := null; end if;
  end if;
  -- what earlier versions of THIS window already settled: re-recording after an approved adjustment must not recover or credit the same shortfall or surplus twice
  select coalesce(sum(case o.outcome when 'charge_flats' then -o.amount when 'credit_flats' then o.amount else o.signed_variance end), 0) into v_settled
    from public.biz_budget_outcomes o join public.biz_budget_reconciliations pr on pr.id = o.reconciliation_id where pr.budget_id = b.id and pr.window_start = p_window_start;
  select coalesce(max(version), 0) + 1 into v_ver from public.biz_budget_reconciliations where budget_id = b.id and window_start = p_window_start;
  insert into public.biz_budget_reconciliations (apartment_id, budget_id, window_start, window_end, version, budgeted, billed, actual_eligible, collected, cash_balance, excluded_actual, carried_in, variance_billed, variance_budget, settled, variance_open, carried_from_id, recorded_by)
  values (b.apartment_id, b.id, p_window_start, v_end, v_ver, v_budgeted, v_billed, v_actual, v_coll, round(v_cash, v_digits), v_excl, v_carry, round(v_billed - v_actual, v_digits), round(v_budgeted - v_actual, v_digits), round(v_settled, v_digits), round(v_billed - v_actual - v_settled, v_digits), v_prev.id, auth.uid()) returning id into v_id;
  for r in select l.category_code, round(l.amount * (v_si + v_wm) / b.months, v_digits) - round(l.amount * v_si / b.months, v_digits) as bud, coalesce((select sum(e.amount) from public.biz_i_budget_expenses(b.apartment_id, p_window_start, v_end) e where e.category_code = l.category_code), 0) as act from public.biz_budget_lines l where l.budget_id = b.id loop
    insert into public.biz_budget_reconciliation_lines values (v_id, r.category_code, r.bud, r.act);
  end loop;
  perform public.fnd_audit(b.apartment_id, 'budget_reconciliation_recorded', 'maintenance_budget', b.id::text, jsonb_build_object('reconciliation', v_id, 'window_start', p_window_start, 'version', v_ver, 'budgeted', v_budgeted, 'billed', v_billed, 'actual', v_actual, 'collected', v_coll, 'variance_billed', round(v_billed - v_actual, v_digits), 'settled', v_settled, 'variance_open', round(v_billed - v_actual - v_settled, v_digits)));
  return v_id;
end $$;

-- ═══ 5. Outcomes: only through the approval lifecycle ═══
create function public.biz_i_outcome_check(p_rec uuid, p_outcome text, p_amount numeric, p_period uuid, p_for_apply boolean) returns void language plpgsql security definer set search_path = '' as $$
declare r public.biz_budget_reconciliations; b public.biz_maintenance_budgets; per public.biz_maint_periods; v_digits int;
begin
  select * into r from public.biz_budget_reconciliations where id = p_rec;
  if r.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  select * into b from public.biz_maintenance_budgets where id = r.budget_id;
  v_digits := public.biz_i_digits(r.apartment_id, r.window_end);
  if exists (select 1 from public.biz_budget_reconciliations n where n.budget_id = r.budget_id and n.window_start = r.window_start and n.version > r.version) then raise exception 'a newer version of this reconciliation has been recorded; decide the outcome on the latest version' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_budget_outcomes o where o.reconciliation_id = r.id) then raise exception 'an outcome has already been applied to this reconciliation' using errcode = '55000'; end if;
  if not p_for_apply and exists (select 1 from public.biz_change_budget_outcome d join public.biz_change_requests q on q.id = d.request_id where d.reconciliation_id = r.id and q.status in ('proposed', 'approved', 'applying')) then raise exception 'an outcome for this reconciliation is already pending' using errcode = '55000'; end if;
  if p_outcome not in ('accept_variance', 'carry_forward', 'charge_flats', 'credit_flats') then raise exception 'unknown outcome' using errcode = '22023'; end if;
  if p_outcome = 'carry_forward' and r.window_end >= (b.start_month + make_interval(months => b.months - 1))::date then raise exception 'there is no later reconciliation window to carry the variance into' using errcode = '22023'; end if;
  if p_outcome in ('accept_variance', 'carry_forward') then
    if r.variance_open = 0 and r.settled <> 0 then raise exception 'nothing is left to decide: the variance of this window has already been settled' using errcode = '55000'; end if;
    if p_amount is distinct from abs(r.variance_open) or p_period is not null then raise exception 'accepting or carrying the variance moves no money: its amount is the recorded variance and no period is named' using errcode = '22023'; end if;
  else
    if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, v_digits) then raise exception 'an amount above zero (with no more decimals than the currency) is required' using errcode = '22023'; end if;
    if p_outcome = 'charge_flats' and p_amount > -r.variance_open then raise exception 'flats can be charged at most the shortfall still open after earlier settlements (%)', greatest(-r.variance_open, 0) using errcode = '22023'; end if;
    if p_outcome = 'credit_flats' and p_amount > r.variance_open then raise exception 'flats can be credited at most the surplus still open after earlier settlements (%)', greatest(r.variance_open, 0) using errcode = '22023'; end if;
    select * into per from public.biz_maint_periods where id = p_period;
    if per.id is null or per.apartment_id <> r.apartment_id or per.period_kind <> 'maintenance' or per.status not in ('published', 'collection') then raise exception 'the adjustment is posted against a published maintenance period of this apartment' using errcode = '55000'; end if;
  end if;
end $$;
create function public.biz_propose_budget_outcome(p_reconciliation uuid, p_outcome text, p_amount numeric, p_period uuid, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; r public.biz_budget_reconciliations; b public.biz_maintenance_budgets;
begin
  select * into r from public.biz_budget_reconciliations where id = p_reconciliation;
  if r.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  perform public.biz_i_outcome_check(r.id, p_outcome, p_amount, p_period, false);
  select * into b from public.biz_maintenance_budgets where id = r.budget_id;
  v := public.biz_i_new_request(r.apartment_id, 'budget_outcome', 'monetary', date_trunc('month', current_date)::date, p_reason);
  insert into public.biz_change_budget_outcome values (v, r.id, p_outcome, p_amount, p_period);
  perform public.biz_i_finish_request(v, case when p_outcome in ('charge_flats', 'credit_flats') then p_amount else 0 end, true, public.biz_i_budget_total(b.id));
  return v;
end $$;
create function public.biz_i_outcome_apply(p_request uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare q public.biz_change_requests; d public.biz_change_budget_outcome; r public.biz_budget_reconciliations; v_id uuid; v_n int := 0; s record;
begin
  select * into q from public.biz_change_requests where id = p_request;
  perform public.biz_i_gate(q.apartment_id, 'budget_outcome');
  select * into d from public.biz_change_budget_outcome where request_id = q.id;
  perform public.biz_i_outcome_check(d.reconciliation_id, d.outcome, d.amount, d.period_id, true);
  select * into r from public.biz_budget_reconciliations where id = d.reconciliation_id;
  if d.outcome in ('charge_flats', 'credit_flats') then
    for s in select * from public.biz_i_budget_split(r.budget_id, d.amount) where amount > 0 loop
      perform public.biz_post_adjustment(d.period_id, s.flat_id, case d.outcome when 'charge_flats' then 'charge' else 'credit' end, s.amount, 'Budget reconciliation ' || to_char(r.window_start, 'Mon YYYY') || ' to ' || to_char(r.window_end, 'Mon YYYY') || ' (' || d.outcome || ')', 'budget:' || q.id::text || ':' || s.flat_id::text);
      v_n := v_n + 1;
    end loop;
  end if;
  insert into public.biz_budget_outcomes (apartment_id, reconciliation_id, request_id, outcome, amount, signed_variance, period_id, adjustments, decided_by, applied_by) values (q.apartment_id, r.id, q.id, d.outcome, d.amount, r.variance_open, d.period_id, v_n, q.decided_by, auth.uid()) returning id into v_id;
  perform public.fnd_audit(q.apartment_id, 'budget_outcome_applied', 'maintenance_budget', r.budget_id::text, jsonb_build_object('reconciliation', r.id, 'outcome', d.outcome, 'amount', d.amount, 'adjustments', v_n));
  return v_id;
end $$;

-- a maintenance period after the end of the approved budget is not published until a new budget or policy covers it
create function public.biz_i_budget_end_guard() returns trigger language plpgsql security invoker set search_path = '' as $$
declare v_bud public.biz_maintenance_budgets;
begin
  if new.status = 'published' and old.status is distinct from 'published' and new.period_kind = 'maintenance' then
    select b.* into v_bud from public.biz_maintenance_policies p join public.biz_maintenance_budgets b on b.id = p.budget_id where p.id = public.biz_i_policy_for(new.apartment_id, new.month);
    if v_bud.id is not null and new.month > (v_bud.start_month + make_interval(months => v_bud.months - 1))::date then
      raise exception 'the approved budget ended in %: approve a new budget or maintenance policy before publishing this month', to_char((v_bud.start_month + make_interval(months => v_bud.months - 1))::date, 'Mon YYYY') using errcode = '55000'; end if;
  end if;
  return new;
end $$;
create trigger biz_budget_end_guard before update on public.biz_maint_periods for each row execute function public.biz_i_budget_end_guard();

-- the three callers of the policy charge, now passing the month (otherwise unchanged)
create or replace function public.biz_maintenance_preview(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
  spec := public.biz_i_policy_spec(pol.id, v_total, v_month);
  if pol.method = 'actual_expenses' and v_total = 0 then amts := array_fill(0::numeric, array[n]);
  else amts := public.biz_i_charge_amounts(spec->>'method', nullif(spec->>'total', '')::numeric, spec->'params', spec->>'description', v_flats, v_areas, v_types, v_digits); end if;
  for i in 1..n loop out_flats := out_flats || jsonb_build_array(jsonb_build_object('flat_id', v_flats[i], 'flat_no', v_nos[i], 'amount', amts[i])); end loop;
  select s.common_recovered into v_cw from public.biz_water_period_snapshots s join public.biz_maint_periods wp on wp.id = s.period_id where s.apartment_id = p_apartment and s.month = v_month and wp.period_kind = 'water' and wp.status in ('calculated', 'published', 'collection', 'closed') order by wp.seq desc limit 1;
  if pol.includes_common_water and coalesce(v_cw, 0) > 0 then v_warn := v_warn || to_jsonb('the water billing of this month recovers common water separately; the policy already covers it, so the maintenance calculation will be refused until one of them is changed'::text); end if;
  if pol.method = 'actual_expenses' and v_total = 0 then v_warn := v_warn || to_jsonb('no eligible expenses for this month: the period can still carry other charges'::text); end if;
  return jsonb_build_object('month', v_month, 'policy', pol.id, 'method', pol.method, 'effective_from', pol.effective_from, 'includes_common_water', pol.includes_common_water, 'charge_method', spec->>'method', 'description', spec->>'description',
    'total', (select coalesce(sum(a), 0) from unnest(amts) a), 'flats', out_flats, 'basis', v_basis, 'warnings', v_warn, 'applied', exists (select 1 from public.biz_maint_charges c where c.period_id = v_per and c.params ? 'policy_id' and (c.params->>'policy_id')::uuid = pol.id));
end $$;
create or replace function public.biz_apply_maintenance_policy(p_period uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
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
  spec := public.biz_i_policy_spec(pol.id, v_total, per.month);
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
create or replace function public.biz_i_policy_obligation(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare pol public.biz_maintenance_policies; spec jsonb; v_flats uuid[]; v_nos text[]; v_areas numeric[]; v_types text[]; amts numeric[]; i int; n int; lines jsonb := '[]'; v_digits int;
begin
  select * into pol from public.biz_maintenance_policies where id = public.biz_i_policy_for(p_apartment, p_month);
  if pol.id is null then return jsonb_build_object('kind', 'ambiguous', 'note', 'no maintenance policy was in force for this service month', 'lines', '[]'::jsonb); end if;
  if pol.method in ('actual_expenses') then return jsonb_build_object('kind', 'ambiguous', 'note', 'the policy in force for this service month (' || pol.method || ') depends on that month''s expense pool, which cannot be established after the fact', 'lines', '[]'::jsonb); end if;
  select array_agg(f.id order by f.flat_no, f.id), array_agg(f.flat_no order by f.flat_no, f.id), array_agg(f.sq_ft order by f.flat_no, f.id), array_agg(a.flat_type order by f.flat_no, f.id) into v_flats, v_nos, v_areas, v_types
    from public.living_flats f left join public.biz_flat_attributes a on a.flat_id = f.id
   where f.apartment_id = p_apartment and not f.excluded_from_billing and f.merged_into_flat_id is null and f.created_at < (date_trunc('month', p_month) + interval '1 month');
  n := coalesce(array_length(v_flats, 1), 0);
  if n = 0 then return jsonb_build_object('kind', 'ambiguous', 'note', 'no flat can be shown to have been billable in this service month', 'lines', '[]'::jsonb); end if;
  v_digits := public.biz_i_digits(p_apartment, p_month);
  spec := public.biz_i_policy_spec(pol.id, null, p_month);
  begin
    amts := public.biz_i_charge_amounts(spec->>'method', nullif(spec->>'total', '')::numeric, spec->'params', spec->>'description', v_flats, v_areas, v_types, v_digits);
  exception when others then
    return jsonb_build_object('kind', 'ambiguous', 'note', 'the obligation cannot be computed from the recorded flat attributes: ' || left(sqlerrm, 160), 'lines', '[]'::jsonb);
  end;
  for i in 1..n loop
    if amts[i] > 0 then lines := lines || jsonb_build_array(jsonb_build_object('flat', v_flats[i], 'key', pol.id::text, 'description', coalesce(spec->>'description', 'Maintenance'), 'amount', amts[i], 'policy', pol.id)); end if;
  end loop;
  return jsonb_build_object('kind', 'gap', 'note', 'computed from the maintenance policy in force for the service month (version effective ' || pol.effective_from || ') and the flats billable then; recorded areas and attributes are those held now', 'lines', lines);
end $$;

-- apply: the 6j function, now also applying the two budget kinds (revalidation, stale and the rest unchanged)
create or replace function public.biz_apply_change(p_request uuid, p_confirm boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare q public.biz_change_requests; rule jsonb; d1 public.biz_change_billing_config; d3 public.biz_change_category_policy; d2 public.biz_change_supply_mode; d4 public.biz_change_maintenance_policy; d5 public.biz_change_water_tariff; d6 public.biz_change_supplementary; d7 public.biz_change_gap_decision; d8 public.biz_change_approval_rule;
  v_result uuid; v_imp numeric; v_known boolean; v_base numeric; v_extra boolean; v_why text; v_rates jsonb; v_slabs jsonb; v_cslabs jsonb; v_old jsonb; v_new jsonb; v_prev public.biz_maintenance_policies; v_rule_id uuid; r record; v_rb numeric;
begin
  select * into q from public.biz_change_requests where id = p_request for update;
  if q.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(q.apartment_id) then raise exception 'an approved change is applied by an administrator' using errcode = '42501'; end if;
  if q.status <> 'approved' then raise exception 'only an approved change can be applied (it is %)', q.status using errcode = '55000'; end if;
  if p_confirm is distinct from true then raise exception 'confirm the application explicitly' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:changeapply:' || q.apartment_id::text, 0));
  -- revalidation 1: the decider may still decide under the rule in force now, and the rule has not become stricter than the decision allowed
  rule := public.biz_i_rule(q.apartment_id, q.class, q.effective_from);
  if not public.biz_i_user_may_decide(q.apartment_id, q.decided_by, rule) then v_why := 'the person who approved it no longer holds a deciding role under the approval rule'; end if;
  if v_why is null and q.decided_by = q.proposed_by and (rule->>'mode' = 'maker_checker' or (q.extra_approval and not (coalesce((rule->>'self')::boolean, false) and public.biz_i_sole_decider(q.apartment_id, rule)))) then v_why := 'the approval rule now needs a different person to approve it'; end if;
  if v_why is null and rule->>'mode' = 'maker_checker' and q.rule_mode <> 'maker_checker' and q.decided_by = q.proposed_by then v_why := 'the approval rule became stricter after the decision'; end if;
  -- revalidation 2: the impact is recalculated with the same what-if as at proposal and must not meet a threshold the proposal did not
  if v_why is null then
    update public.biz_change_requests set status = 'applying' where id = q.id;
    perform set_config('nivenxa.cfg_apply', q.kind || ':' || q.id::text, true);
    if q.kind = 'maintenance_policy' then
      select * into d4 from public.biz_change_maintenance_policy where request_id = q.id;
      select jsonb_object_agg(flat_type, rate) into v_rates from public.biz_change_policy_type_rates where request_id = q.id;
      select * into v_prev from public.biz_maintenance_policies where id = public.biz_i_policy_for(q.apartment_id, (q.effective_from - interval '1 month')::date);
      v_old := public.biz_i_policy_obligation(q.apartment_id, q.effective_from);
      begin
        perform public.biz_set_maintenance_policy(q.apartment_id, q.effective_from, d4.method, d4.monthly_amount, d4.rate_per_sqft, v_rates, d4.equal_share, d4.allocation, d4.includes_common_water, d4.expense_lag_months, d4.note);
        v_new := public.biz_i_policy_obligation(q.apartment_id, q.effective_from);
        perform public.biz_i_rollback_marker();
      exception when sqlstate 'NX001' then null; when others then v_why := 'the change can no longer be applied: ' || left(sqlerrm, 200); end;
      if v_why is null then
        v_known := v_new->>'kind' = 'gap' and (v_old->>'kind' = 'gap' or v_prev.id is null);
        if v_known then v_base := case when v_old->>'kind' = 'gap' then coalesce((select sum((l->>'amount')::numeric) from jsonb_array_elements(v_old->'lines') l), 0) else 0 end; v_imp := coalesce((select sum((l->>'amount')::numeric) from jsonb_array_elements(v_new->'lines') l), 0) - v_base; end if;
      end if;
    elsif q.kind in ('service_gap_decision', 'budget_outcome') then
      v_known := true; v_imp := coalesce(q.impact_amount, 0); v_base := q.impact_base;
    else v_known := coalesce(q.impact_known, false); v_imp := q.impact_amount; v_base := q.impact_base; end if;
    if v_why is null and q.kind in ('maintenance_policy', 'service_gap_decision', 'budget_outcome') then
      v_extra := case rule->>'mode' when 'maker_checker' then true when 'threshold' then q.class = 'structural' or not coalesce(v_known, false) or (rule->>'amount' is not null and abs(coalesce(v_imp, 0)) >= (rule->>'amount')::numeric) or (rule->>'percent' is not null and (coalesce(v_base, 0) <= 0 or abs(coalesce(v_imp, 0)) / v_base * 100 >= (rule->>'percent')::numeric)) else false end;
      if v_extra and not q.extra_approval and q.decided_by = q.proposed_by and not (coalesce((rule->>'self')::boolean, false) and public.biz_i_sole_decider(q.apartment_id, rule)) then v_why := 'the financial impact now meets a threshold that required a second approver when it was proposed'; end if;
    end if;
  end if;
  -- apply (inside a sub-transaction: any refusal by the live function makes the change stale and applies nothing)
  if v_why is null then
    begin
      if q.kind = 'billing_config' then
        select * into d1 from public.biz_change_billing_config where request_id = q.id;
        v_result := public.biz_set_billing_config(q.apartment_id, q.effective_from, d1.due_mode, d1.due_days, d1.due_day, d1.min_days_after_publication, d1.maintenance_timing, d1.water_fixed_timing, d1.note);
      elsif q.kind = 'water_supply_mode' then
        select * into d2 from public.biz_change_supply_mode where request_id = q.id; v_result := public.biz_set_water_supply_mode(q.apartment_id, q.effective_from, d2.mode, q.reason);
      elsif q.kind = 'category_policy' then
        select * into d3 from public.biz_change_category_policy where request_id = q.id; v_result := public.biz_set_category_policy(q.apartment_id, d3.category, q.effective_from, d3.fund_kind, d3.recovery, q.reason);
      elsif q.kind = 'maintenance_policy' then
        v_result := public.biz_set_maintenance_policy(q.apartment_id, q.effective_from, d4.method, d4.monthly_amount, d4.rate_per_sqft, v_rates, d4.equal_share, d4.allocation, d4.includes_common_water, d4.expense_lag_months, d4.note);
      elsif q.kind = 'water_tariff' then
        select * into d5 from public.biz_change_water_tariff where request_id = q.id;
        select jsonb_agg(jsonb_build_object('from', from_units, 'to', to_units, 'rate', rate) order by slab_no) into v_slabs from public.biz_change_tariff_slabs where request_id = q.id and scope = 'individual';
        select jsonb_agg(jsonb_build_object('from', from_units, 'to', to_units, 'rate', rate) order by slab_no) into v_cslabs from public.biz_change_tariff_slabs where request_id = q.id and scope = 'common';
        v_result := public.biz_water_set_tariff(q.apartment_id, q.effective_from, d5.method, d5.common_treatment, d5.rate, d5.slab_mode, v_slabs, d5.common_allocation, d5.nonmetered_basis, d5.nonmetered_amount, d5.hybrid_equal_share, d5.deemed_source, d5.deemed_units, d5.note, d5.common_valuation, d5.common_rate, d5.common_slab_mode, v_cslabs, d5.common_meter_mode);
      elsif q.kind = 'supplementary_period' then
        select * into d6 from public.biz_change_supplementary where request_id = q.id; v_result := public.biz_create_supplementary_period(q.apartment_id, d6.month, d6.reference, d6.period_reason, true);
      elsif q.kind = 'service_gap_decision' then
        select * into d7 from public.biz_change_gap_decision where request_id = q.id; v_result := public.biz_decide_service_gap(d7.gap_id, d7.decision, q.reason, d7.target_month, d7.instalments, true);
      elsif q.kind = 'approval_rule' then
        select * into d8 from public.biz_change_approval_rule where request_id = q.id;
        insert into public.biz_approval_rules (apartment_id, class, effective_from, mode, threshold_amount, threshold_percent, self_approval, reason, created_by) values (q.apartment_id, d8.rule_class, q.effective_from, d8.mode, d8.threshold_amount, d8.threshold_percent, d8.self_approval, q.reason, auth.uid()) returning id into v_rule_id;
        insert into public.biz_approval_rule_roles (rule_id, apartment_id, role, can_propose, can_decide) select v_rule_id, q.apartment_id, role, can_propose, can_decide from public.biz_change_approval_rule_roles where request_id = q.id;
        v_result := v_rule_id;
      elsif q.kind = 'maintenance_budget' then
        v_result := public.biz_i_budget_install(q.id);
      elsif q.kind = 'budget_outcome' then
        v_result := public.biz_i_outcome_apply(q.id);
      end if;
    exception when others then v_why := 'the live configuration refused it: ' || left(sqlerrm, 200);
    end;
  end if;
  perform set_config('nivenxa.cfg_apply', '', true);
  if v_why is not null then
    update public.biz_change_requests set status = 'stale', status_note = v_why where id = q.id;
    perform public.fnd_audit(q.apartment_id, 'change_stale', 'change_request', q.id::text, jsonb_build_object('kind', q.kind, 'why', v_why));
    return jsonb_build_object('applied', false, 'status', 'stale', 'why', v_why);
  end if;
  update public.biz_change_requests set status = 'applied', applied_by = auth.uid(), applied_at = now(), result_ref = v_result where id = q.id;
  perform public.fnd_audit(q.apartment_id, 'change_applied', 'change_request', q.id::text, jsonb_build_object('kind', q.kind, 'result', v_result, 'effective_from', q.effective_from));
  return jsonb_build_object('applied', true, 'status', 'applied', 'result', v_result);
end $$;

-- ═══ 6. Views, row-level security and privileges ═══
create view public.biz_v_maintenance_budgets with (security_barrier = true) as
  select b.id as budget_id, b.apartment_id, b.start_month, (b.start_month + make_interval(months => b.months - 1))::date as end_month, b.months, b.frequency, b.allocation, b.equal_share, (select coalesce(sum(l.amount), 0) from public.biz_budget_lines l where l.budget_id = b.id) as total, (select coalesce(sum(l.amount), 0) from public.biz_budget_lines l where l.budget_id = b.id) / b.months as monthly_amount, b.note, b.request_id,
         (select p.id from public.biz_maintenance_policies p where p.budget_id = b.id) as policy_id
    from public.biz_maintenance_budgets b where public.fnd_is_manager(b.apartment_id);
create view public.biz_v_budget_lines with (security_barrier = true) as
  select l.budget_id, b.apartment_id, l.category_code, l.amount from public.biz_budget_lines l join public.biz_maintenance_budgets b on b.id = l.budget_id where public.fnd_is_manager(b.apartment_id);
create view public.biz_v_budget_reconciliations with (security_barrier = true) as
  select r.id as reconciliation_id, r.apartment_id, r.budget_id, r.window_start, r.window_end, r.version,
         not exists (select 1 from public.biz_budget_reconciliations n where n.budget_id = r.budget_id and n.window_start = r.window_start and n.version > r.version) as is_latest,
         r.budgeted, r.billed, r.actual_eligible, r.collected, r.cash_balance, r.excluded_actual, r.carried_in, r.carried_from_id, r.variance_billed, r.variance_budget, r.settled, r.variance_open, r.recorded_by, r.recorded_at,
         o.outcome, o.amount as outcome_amount, o.period_id as outcome_period_id, o.applied_at as outcome_applied_at
    from public.biz_budget_reconciliations r left join public.biz_budget_outcomes o on o.reconciliation_id = r.id where public.fnd_is_manager(r.apartment_id);
create view public.biz_v_budget_reconciliation_lines with (security_barrier = true) as
  select l.reconciliation_id, r.apartment_id, l.category_code, l.budgeted, l.actual from public.biz_budget_reconciliation_lines l join public.biz_budget_reconciliations r on r.id = l.reconciliation_id where public.fnd_is_manager(r.apartment_id);
do $$
declare t text; v text; f text;
begin
  foreach t in array array['biz_maintenance_budgets', 'biz_budget_lines', 'biz_budget_reconciliations', 'biz_budget_reconciliation_lines', 'biz_budget_outcomes', 'biz_change_budget', 'biz_change_budget_lines', 'biz_change_budget_outcome'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  create policy biz_maintenance_budgets_manager_read on public.biz_maintenance_budgets for select to authenticated using (public.fnd_is_manager(apartment_id));
  create policy biz_budget_reconciliations_manager_read on public.biz_budget_reconciliations for select to authenticated using (public.fnd_is_manager(apartment_id));
  create policy biz_budget_outcomes_manager_read on public.biz_budget_outcomes for select to authenticated using (public.fnd_is_manager(apartment_id));
  create policy biz_budget_lines_manager_read on public.biz_budget_lines for select to authenticated using (exists (select 1 from public.biz_maintenance_budgets b where b.id = budget_id and public.fnd_is_manager(b.apartment_id)));
  create policy biz_budget_reconciliation_lines_manager_read on public.biz_budget_reconciliation_lines for select to authenticated using (exists (select 1 from public.biz_budget_reconciliations b where b.id = reconciliation_id and public.fnd_is_manager(b.apartment_id)));
  foreach t in array array['biz_change_budget', 'biz_change_budget_lines', 'biz_change_budget_outcome'] loop
    execute format('create policy %I on public.%I for select to authenticated using (exists (select 1 from public.biz_change_requests q where q.id = request_id and public.fnd_is_manager(q.apartment_id)))', t || '_manager_read', t);
  end loop;
  foreach v in array array['biz_v_maintenance_budgets', 'biz_v_budget_lines', 'biz_v_budget_reconciliations', 'biz_v_budget_reconciliation_lines'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
  foreach f in array array['biz_i_budget_total(uuid)', 'biz_i_freq_months(text)', 'biz_i_budget_expenses(uuid,date,date)', 'biz_i_budget_split(uuid,numeric)', 'biz_i_budget_install(uuid)', 'biz_i_outcome_check(uuid,text,numeric,uuid,boolean)', 'biz_i_outcome_apply(uuid)', 'biz_i_budget_end_guard()', 'biz_i_policy_spec(uuid,numeric)', 'biz_i_policy_spec(uuid,numeric,date)', 'biz_i_budget_amount(uuid,date,date)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['biz_propose_maintenance_budget(uuid,date,integer,text,text,numeric,jsonb,text,text)', 'biz_propose_budget_outcome(uuid,text,numeric,uuid,text)', 'biz_record_budget_reconciliation(uuid,date)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  if has_table_privilege('authenticated', 'public.biz_maintenance_budgets', 'INSERT, UPDATE, DELETE') or has_table_privilege('authenticated', 'public.biz_budget_reconciliations', 'INSERT, UPDATE, DELETE') or has_function_privilege('authenticated', 'public.biz_i_budget_install(uuid)', 'EXECUTE') then raise exception 'unexpected privileges'; end if;
end $$;
