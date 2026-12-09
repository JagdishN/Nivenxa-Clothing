-- NIVENXA LIVING: EXPENSE RESPONSIBILITY, CATEGORY FUNDING POLICIES AND WATER-SUPPLY ROUTING (package 6h, v1). PROPOSED, NOT APPLIED to any database. A separate release, applied AFTER 20261219 (package 6d). It does not edit any earlier file.
-- Owner decisions E1, E3 and the water-supply correction (Dec 2026). Approval-gated configuration (E4) and budget reconciliation (T3) are NOT in this package.
-- WHAT IT ADDS
--   1. RESPONSIBLE PARTY (E1), kept separate from "paid by" and from "recovery method": for each expense the flats that bear it: all flats (the default; no row), the flats of selected BLOCKS, selected individual FLATS, or the ASSOCIATION (no flat is charged).
--      Structured relational mappings (biz_expense_responsibility with biz_expense_responsibility_blocks and _flats), no JSON. The responsible flats are resolved from the CURRENT block membership when recovery is created. Scope changes need a reason and are refused once
--      recovery has started. An expense whose responsibility is not "all flats" NEVER enters the common maintenance pool; it is recovered only from its responsible flats through an optional 2 to 24 month schedule (biz_create_responsible_recovery_schedule,
--      which uses the existing schedule engine with every other flat exempt).
--   2. CATEGORY FUNDING POLICIES (E3): effective-dated, append-only defaults per category (system or the apartment's own): the fund the expense is funded from (operating, reserve, event) and the recovery treatment (none = the association bears it; pool = enters the actual-expense
--      pool; schedule = an explicit 2 to 24 month schedule). System categories have seeded defaults; a custom category with no policy defaults to "association bears it". Adding or selecting a category never creates a resident charge. Under a fixed-type maintenance policy
--      "pool" resolves to NO recovery (ordinary expenses are covered by existing maintenance income). An authorised expense-level override needs a reason and is recorded (biz_expense_treatment_overrides).
--   3. WATER-SUPPLY ROUTING: a per-apartment, effective-dated mode: "water_billing" (the default: water-supply expenses belong to water billing and are never in the pool) or "maintenance_pool" (water is included in maintenance, so eligible water-supply expenses enter the actual-expense pool).
--      An expense can never be in both: a water-linked expense is never in the pool, an expense in the pool cannot be linked to water, and a cost-recovery water tariff cannot start under the maintenance_pool mode. A MIXED arrangement is supported expense by expense (linked expenses to water
--      billing, unlinked ones to the pool) without duplicate recovery.
-- REPLACES (same signature and result): biz_i_policy_basis (the pool now honours responsibility and the water-supply mode).
do $$
begin
  if to_regprocedure('public.biz_i_policy_basis(uuid,date,integer,date,uuid)') is null or to_regclass('public.biz_policy_expense_basis') is null then raise exception 'the maintenance policies migration (20261219, package 6d) must be applied first'; end if;
  if position('WATER_SUPPLY' in pg_get_functiondef('public.biz_i_policy_basis(uuid,date,integer,date,uuid)'::regprocedure)) = 0 then raise exception 'biz_i_policy_basis is not the expected package 6d implementation; refusing to overwrite it'; end if;
  if to_regclass('public.biz_expense_responsibility') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Tables ═══
create table public.biz_expense_responsibility (
  expense_id uuid primary key,
  apartment_id uuid not null,
  scope text not null check (scope in ('all_flats', 'blocks', 'flats', 'association')),
  reason text check (reason is null or length(trim(reason)) between 3 and 300),
  set_by uuid not null,
  set_at timestamptz not null default now(),
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict,
  unique (expense_id, apartment_id),
  check (scope = 'all_flats' or reason is not null)
);
create table public.biz_expense_responsibility_blocks (
  expense_id uuid not null,
  apartment_id uuid not null,
  block_id uuid not null,
  primary key (expense_id, block_id),
  foreign key (expense_id, apartment_id) references public.biz_expense_responsibility (expense_id, apartment_id) on delete cascade,
  foreign key (block_id, apartment_id) references public.fnd_blocks (id, apartment_id) on delete restrict
);
create table public.biz_expense_responsibility_flats (
  expense_id uuid not null,
  apartment_id uuid not null,
  flat_id uuid not null,
  primary key (expense_id, flat_id),
  foreign key (expense_id, apartment_id) references public.biz_expense_responsibility (expense_id, apartment_id) on delete cascade,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict
);
create table public.biz_category_policies (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  category_code text not null check (category_code ~ '^[A-Z][A-Z0-9_]{1,40}$'),
  effective_from date not null check (effective_from = date_trunc('month', effective_from)::date),
  fund_kind text not null check (fund_kind in ('operating', 'reserve', 'event')),
  recovery text not null check (recovery in ('none', 'pool', 'schedule')),
  reason text not null check (length(trim(reason)) between 3 and 300),
  set_by uuid not null,
  set_at timestamptz not null default now(),
  unique (apartment_id, category_code, effective_from)
);
create table public.biz_expense_treatment_overrides (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  expense_id uuid not null,
  default_decision text not null check (default_decision in ('none', 'recover')),
  chosen_decision text not null check (chosen_decision in ('none', 'recover')),
  reason text not null check (length(trim(reason)) between 3 and 300),
  set_by uuid not null,
  set_at timestamptz not null default now(),
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict
);
create table public.biz_water_supply_modes (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  effective_from date not null check (effective_from = date_trunc('month', effective_from)::date),
  mode text not null check (mode in ('water_billing', 'maintenance_pool')),
  reason text not null check (length(trim(reason)) between 3 and 300),
  set_by uuid not null,
  set_at timestamptz not null default now(),
  unique (apartment_id, effective_from)
);
create trigger biz_category_policies_immutable before update or delete on public.biz_category_policies for each row execute function public.biz_i_forbid_change();
create trigger biz_treatment_overrides_immutable before update or delete on public.biz_expense_treatment_overrides for each row execute function public.biz_i_forbid_change();
create trigger biz_water_supply_modes_immutable before update or delete on public.biz_water_supply_modes for each row execute function public.biz_i_forbid_change();
create trigger biz_responsibility_no_delete before delete on public.biz_expense_responsibility for each row execute function public.biz_i_forbid_change();

-- ═══ 2. Internal helpers ═══
create function public.biz_i_water_supply_mode(p_apartment uuid, p_month date) returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select mode from public.biz_water_supply_modes where apartment_id = p_apartment and effective_from <= date_trunc('month', p_month)::date order by effective_from desc limit 1), 'water_billing')
$$;
-- the flats that bear an expense: every billable flat unless a responsibility row narrows it
create function public.biz_i_responsible_flats(p_expense uuid) returns setof uuid language sql stable security definer set search_path = '' as $$
  select f.id from public.biz_expenses e join public.living_flats f on f.apartment_id = e.apartment_id and not f.excluded_from_billing and f.merged_into_flat_id is null
    left join public.biz_expense_responsibility r on r.expense_id = e.id
   where e.id = p_expense and coalesce(r.scope, 'all_flats') <> 'association'
     and (coalesce(r.scope, 'all_flats') = 'all_flats'
          or (r.scope = 'blocks' and exists (select 1 from public.fnd_flat_details d join public.biz_expense_responsibility_blocks rb on rb.block_id = d.block_id and rb.expense_id = e.id where d.flat_id = f.id))
          or (r.scope = 'flats' and exists (select 1 from public.biz_expense_responsibility_flats rf where rf.expense_id = e.id and rf.flat_id = f.id)))
$$;
-- the category default in force for a month: an apartment policy, else the system default, else (a custom category) the association bears it
create function public.biz_i_category_default(p_apartment uuid, p_category text, p_month date) returns table (fund_kind text, recovery text, from_policy boolean) language plpgsql stable security definer set search_path = '' as $$
declare p public.biz_category_policies;
begin
  select * into p from public.biz_category_policies where apartment_id = p_apartment and category_code = p_category and effective_from <= date_trunc('month', p_month)::date order by effective_from desc limit 1;
  if p.id is not null then return query select p.fund_kind, p.recovery, true; return; end if;
  if p_category = 'CAPITAL_ASSET' then return query select 'reserve'::text, 'none'::text, false; return; end if;
  if p_category = 'EVENT' then return query select 'event'::text, 'none'::text, false; return; end if;
  if exists (select 1 from public.biz_expense_categories where apartment_id is null and code = p_category) then return query select 'operating'::text, 'pool'::text, false; return; end if;
  return query select 'operating'::text, 'none'::text, false;
end $$;
-- the pool: package 6d's rules plus the responsibility and the water-supply mode
create or replace function public.biz_i_policy_basis(p_apartment uuid, p_month date, p_lag int, p_policy_start date, p_period uuid) returns table (expense_id uuid, amount numeric, expense_month date, description text)
language sql stable security definer set search_path = '' as $$
  select e.id, e.amount, date_trunc('month', e.expense_date)::date, e.description
    from public.biz_expenses e
   where e.apartment_id = p_apartment and e.status = 'recognised' and e.recovery_decision = 'recover' and e.treatment = 'operating' and e.category_code <> 'EVENT'
     and (e.category_code <> 'WATER_SUPPLY' or public.biz_i_water_supply_mode(p_apartment, date_trunc('month', e.expense_date)::date) = 'maintenance_pool')
     and not exists (select 1 from public.biz_water_expense_links l where l.expense_id = e.id)
     and not exists (select 1 from public.biz_recovery_schedules s where s.expense_id = e.id and s.status in ('active', 'completed'))
     and not exists (select 1 from public.biz_expense_responsibility r where r.expense_id = e.id and r.scope <> 'all_flats')
     and not exists (select 1 from public.biz_policy_expense_basis b where b.expense_id = e.id and (p_period is null or b.period_id <> p_period))
     and date_trunc('month', e.expense_date)::date <= (date_trunc('month', p_month) - make_interval(months => p_lag))::date
     and date_trunc('month', e.expense_date)::date >= (date_trunc('month', p_policy_start) - make_interval(months => p_lag))::date
   order by e.expense_date, e.id
$$;

-- ═══ 3. Responsibility ═══
create function public.biz_set_expense_responsibility(p_expense uuid, p_scope text, p_block_ids uuid[] default null, p_flat_ids uuid[] default null, p_reason text default null) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; b uuid; f uuid;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(p_scope, '') not in ('all_flats', 'blocks', 'flats', 'association') then raise exception 'responsibility is all flats, selected blocks, selected flats or the association' using errcode = '22023'; end if;
  if e.status in ('rejected', 'voided') then raise exception 'the expense is %', e.status using errcode = '55000'; end if;
  if p_scope <> 'all_flats' and (p_reason is null or length(trim(p_reason)) < 3) then raise exception 'a reason is required when the responsibility is not all flats' using errcode = '22023'; end if;
  if p_scope = 'blocks' and (coalesce(array_length(p_block_ids, 1), 0) = 0 or p_flat_ids is not null) then raise exception 'name at least one block (and no flats)' using errcode = '22023'; end if;
  if p_scope = 'flats' and (coalesce(array_length(p_flat_ids, 1), 0) = 0 or p_block_ids is not null) then raise exception 'name at least one flat (and no blocks)' using errcode = '22023'; end if;
  if p_scope in ('all_flats', 'association') and (p_block_ids is not null or p_flat_ids is not null) then raise exception 'this responsibility names no blocks or flats' using errcode = '22023'; end if;
  if p_scope = 'association' and e.recovery_decision = 'recover' then raise exception 'an expense decided "recover from flats" cannot be the association''s responsibility; change the recovery decision first' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_recovery_schedules where expense_id = e.id and status in ('active', 'completed')) or exists (select 1 from public.biz_policy_expense_basis where expense_id = e.id) then raise exception 'recovery of this expense has started; its responsibility can no longer change' using errcode = '55000'; end if;
  if p_scope = 'blocks' then foreach b in array p_block_ids loop if not exists (select 1 from public.fnd_blocks where id = b and apartment_id = e.apartment_id) then raise exception 'block % is not in this apartment', b using errcode = '22023'; end if; end loop; end if;
  if p_scope = 'flats' then foreach f in array p_flat_ids loop if not exists (select 1 from public.living_flats where id = f and apartment_id = e.apartment_id and not excluded_from_billing and merged_into_flat_id is null) then raise exception 'flat % is not a billable flat of this apartment', f using errcode = '22023'; end if; end loop; end if;
  delete from public.biz_expense_responsibility_blocks where expense_id = e.id; delete from public.biz_expense_responsibility_flats where expense_id = e.id;
  insert into public.biz_expense_responsibility (expense_id, apartment_id, scope, reason, set_by) values (e.id, e.apartment_id, p_scope, nullif(trim(coalesce(p_reason, '')), ''), auth.uid())
    on conflict (expense_id) do update set scope = excluded.scope, reason = excluded.reason, set_by = excluded.set_by, set_at = now();
  if p_scope = 'blocks' then insert into public.biz_expense_responsibility_blocks (expense_id, apartment_id, block_id) select e.id, e.apartment_id, x from (select distinct unnest(p_block_ids) x) q; end if;
  if p_scope = 'flats' then insert into public.biz_expense_responsibility_flats (expense_id, apartment_id, flat_id) select e.id, e.apartment_id, x from (select distinct unnest(p_flat_ids) x) q; end if;
  perform public.fnd_audit(e.apartment_id, 'expense_responsibility_set', 'expense', e.id::text, jsonb_build_object('scope', p_scope, 'blocks', p_block_ids, 'flats', p_flat_ids, 'reason', p_reason));
end $$;
-- the optional 2 to 24 month recovery schedule of an expense, from its responsible flats only
create function public.biz_create_responsible_recovery_schedule(p_expense uuid, p_months int, p_first_cycle date, p_allocation text default 'equal') returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v_exempt uuid[];
begin
  select * into e from public.biz_expenses where id = p_expense;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_months is null or p_months < 2 or p_months > 24 then raise exception 'an individual recovery schedule runs over 2 to 24 months' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_expense_responsibility where expense_id = e.id and scope = 'association') then raise exception 'the association bears this expense; there is nothing to recover from flats' using errcode = '55000'; end if;
  if not exists (select 1 from public.biz_i_responsible_flats(e.id)) then raise exception 'no billable flat is responsible for this expense' using errcode = '55000'; end if;
  select coalesce(array_agg(f.id), '{}') into v_exempt from public.living_flats f where f.apartment_id = e.apartment_id and not f.excluded_from_billing and f.merged_into_flat_id is null and f.id not in (select public.biz_i_responsible_flats(e.id));
  return public.biz_create_recovery_schedule(e.id, null, p_months, p_first_cycle, coalesce(p_allocation, 'equal'), v_exempt, null);
end $$;
-- an expense that is already in the automatic pool cannot be given a schedule (6d), and one whose responsibility is not "all flats" cannot enter the pool (above); linking an expense to water billing is refused while it is in the pool
create function public.biz_i_water_link_pool_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.biz_policy_expense_basis where expense_id = new.expense_id) then raise exception 'this expense is recovered through the maintenance pool and cannot also be recovered through water billing' using errcode = '55000'; end if;
  return new;
end $$;
create trigger biz_water_link_pool_guard before insert on public.biz_water_expense_links for each row execute function public.biz_i_water_link_pool_guard();

-- ═══ 4. Water-supply routing ═══
create function public.biz_set_water_supply_mode(p_apartment uuid, p_effective_from date, p_mode text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; t uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_effective_from is null or p_effective_from <> date_trunc('month', p_effective_from)::date then raise exception 'a mode takes effect on the first day of a month' using errcode = '22023'; end if;
  if coalesce(p_mode, '') not in ('water_billing', 'maintenance_pool') then raise exception 'water-supply expenses go to water billing or to the maintenance pool' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:watermode:' || p_apartment::text, 0));
  if exists (select 1 from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'maintenance' and month >= p_effective_from and status in ('published', 'collection', 'closed')) then raise exception 'a maintenance period from that month onwards is already published; the mode applies only prospectively' using errcode = '55000'; end if;
  t := public.biz_water_tariff_in_force(p_apartment, p_effective_from);
  if p_mode = 'maintenance_pool' and t is not null and exists (select 1 from public.biz_water_tariffs where id = t and method = 'cost_recovery') then raise exception 'the water tariff in force recovers the supply cost through water billing; the same cost cannot also go through the maintenance pool' using errcode = '22023'; end if;
  insert into public.biz_water_supply_modes (apartment_id, effective_from, mode, reason, set_by) values (p_apartment, p_effective_from, p_mode, trim(p_reason), auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'water_supply_mode_set', 'water_supply_mode', v::text, jsonb_build_object('effective_from', p_effective_from, 'mode', p_mode, 'reason', p_reason));
  return v;
end $$;
create function public.biz_i_water_tariff_mode_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.method = 'cost_recovery' and public.biz_i_water_supply_mode(new.apartment_id, new.effective_from) = 'maintenance_pool' then raise exception 'a cost-recovery water tariff cannot start while water-supply expenses go through the maintenance pool; change the water-supply mode first' using errcode = '22023'; end if;
  return new;
end $$;
create trigger biz_water_tariff_mode_guard before insert on public.biz_water_tariffs for each row execute function public.biz_i_water_tariff_mode_guard();

-- ═══ 5. Category policies and expense-level overrides ═══
create function public.biz_set_category_policy(p_apartment uuid, p_category text, p_effective_from date, p_fund_kind text, p_recovery text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; cat public.biz_expense_categories;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_effective_from is null or p_effective_from <> date_trunc('month', p_effective_from)::date then raise exception 'a policy takes effect on the first day of a month' using errcode = '22023'; end if;
  if coalesce(p_fund_kind, '') not in ('operating', 'reserve', 'event') or coalesce(p_recovery, '') not in ('none', 'pool', 'schedule') then raise exception 'unknown funding or recovery treatment' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  select * into cat from public.biz_expense_categories where code = p_category and (apartment_id is null or apartment_id = p_apartment) order by apartment_id nulls last limit 1;
  if cat.id is null then raise exception 'unknown expense category' using errcode = '22023'; end if;
  if p_recovery = 'pool' and (cat.default_treatment <> 'operating' or p_category = 'EVENT' or p_fund_kind <> 'operating') then raise exception 'only ordinary operating expenses funded from the operating fund can enter the maintenance pool' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_expenses where apartment_id = p_apartment and category_code = p_category and recovery_decision <> 'undecided' and date_trunc('month', expense_date)::date >= p_effective_from and status = 'recognised' and exists (select 1 from public.biz_policy_expense_basis b join public.biz_maint_periods mp on mp.id = b.period_id where b.expense_id = biz_expenses.id and mp.status in ('published', 'collection', 'closed'))) then
    raise exception 'expenses of this category from that month are already recovered through published bills; the policy applies only prospectively' using errcode = '55000'; end if;
  insert into public.biz_category_policies (apartment_id, category_code, effective_from, fund_kind, recovery, reason, set_by) values (p_apartment, p_category, p_effective_from, p_fund_kind, p_recovery, trim(p_reason), auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'category_policy_set', 'category_policy', v::text, jsonb_build_object('category', p_category, 'effective_from', p_effective_from, 'fund_kind', p_fund_kind, 'recovery', p_recovery, 'reason', p_reason));
  return v;
end $$;
-- (callable by managers) what a new expense of a category would default to in a month, including what the apartment's maintenance policy makes of it
create function public.biz_expense_treatment_default(p_apartment uuid, p_category text, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare d record; pol public.biz_maintenance_policies; v_dec text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into d from public.biz_i_category_default(p_apartment, p_category, p_month);
  select * into pol from public.biz_maintenance_policies where id = public.biz_i_policy_for(p_apartment, p_month);
  v_dec := case d.recovery when 'schedule' then 'recover' when 'pool' then case when pol.method = 'actual_expenses' then 'recover' else 'none' end else 'none' end;
  return jsonb_build_object('category', p_category, 'fund_kind', d.fund_kind, 'recovery', d.recovery, 'from_policy', d.from_policy, 'recovery_decision', v_dec, 'needs_schedule', d.recovery = 'schedule',
    'note', case when d.recovery = 'pool' and coalesce(pol.method, '') <> 'actual_expenses' then 'ordinary expenses are covered by the existing maintenance income under the current maintenance policy; no resident charge is created' else null end);
end $$;
-- apply the default to an expense whose recovery has not been decided
create function public.biz_apply_category_default(p_expense uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; d jsonb;
begin
  select * into e from public.biz_expenses where id = p_expense;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.recovery_decision <> 'undecided' then return jsonb_build_object('applied', false, 'decision', e.recovery_decision); end if;
  d := public.biz_expense_treatment_default(e.apartment_id, e.category_code, e.expense_date);
  perform public.biz_decide_recovery(e.id, d->>'recovery_decision');
  return d || jsonb_build_object('applied', true);
end $$;
-- an authorised override of the default decision, with a reason, before the expense is recognised
create function public.biz_override_expense_recovery(p_expense uuid, p_decision text, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; d jsonb;
begin
  select * into e from public.biz_expenses where id = p_expense;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(p_decision, '') not in ('none', 'recover') then raise exception 'the decision must be none or recover' using errcode = '22023'; end if;
  d := public.biz_expense_treatment_default(e.apartment_id, e.category_code, e.expense_date);
  if p_decision <> d->>'recovery_decision' then
    if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required to override the category default' using errcode = '22023'; end if;
    insert into public.biz_expense_treatment_overrides (apartment_id, expense_id, default_decision, chosen_decision, reason, set_by) values (e.apartment_id, e.id, d->>'recovery_decision', p_decision, trim(p_reason), auth.uid());
    perform public.fnd_audit(e.apartment_id, 'expense_treatment_overridden', 'expense', e.id::text, jsonb_build_object('default', d->>'recovery_decision', 'chosen', p_decision, 'reason', p_reason));
  end if;
  perform public.biz_decide_recovery(e.id, p_decision);
end $$;

-- ═══ 6. Views ═══
create view public.biz_v_expense_responsibility with (security_barrier = true) as
  select r.expense_id, r.apartment_id, r.scope, r.reason, r.set_by, r.set_at,
         (select count(*) from public.biz_expense_responsibility_blocks b where b.expense_id = r.expense_id)::int as blocks,
         (select count(*) from public.biz_expense_responsibility_flats f where f.expense_id = r.expense_id)::int as flats
    from public.biz_expense_responsibility r where public.fnd_is_manager(r.apartment_id);
create view public.biz_v_category_policies with (security_barrier = true) as
  select p.*, lead(p.effective_from) over (partition by p.apartment_id, p.category_code order by p.effective_from) as superseded_from from public.biz_category_policies p where public.fnd_is_manager(p.apartment_id);
create view public.biz_v_water_supply_modes with (security_barrier = true) as
  select m.*, lead(m.effective_from) over (partition by m.apartment_id order by m.effective_from) as superseded_from from public.biz_water_supply_modes m where public.fnd_is_manager(m.apartment_id);
create view public.biz_v_expense_treatment_overrides with (security_barrier = true) as
  select o.* from public.biz_expense_treatment_overrides o where public.fnd_is_manager(o.apartment_id);

-- ═══ 7. Row-level security and privileges ═══
do $$
declare t text; v text; f text;
begin
  foreach t in array array['biz_expense_responsibility', 'biz_expense_responsibility_blocks', 'biz_expense_responsibility_flats', 'biz_category_policies', 'biz_expense_treatment_overrides', 'biz_water_supply_modes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fnd_is_manager(apartment_id))', t || '_manager_read', t);
  end loop;
  foreach v in array array['biz_v_expense_responsibility', 'biz_v_category_policies', 'biz_v_water_supply_modes', 'biz_v_expense_treatment_overrides'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
  foreach f in array array['biz_i_water_supply_mode(uuid,date)', 'biz_i_responsible_flats(uuid)', 'biz_i_category_default(uuid,text,date)', 'biz_i_water_link_pool_guard()', 'biz_i_water_tariff_mode_guard()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['biz_set_expense_responsibility(uuid,text,uuid[],uuid[],text)', 'biz_create_responsible_recovery_schedule(uuid,integer,date,text)', 'biz_set_water_supply_mode(uuid,date,text,text)', 'biz_set_category_policy(uuid,text,date,text,text,text)',
                           'biz_expense_treatment_default(uuid,text,date)', 'biz_apply_category_default(uuid)', 'biz_override_expense_recovery(uuid,text,text)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  if has_table_privilege('authenticated', 'public.biz_expense_responsibility', 'INSERT, UPDATE, DELETE') or has_table_privilege('authenticated', 'public.biz_category_policies', 'INSERT, UPDATE, DELETE') or has_function_privilege('authenticated', 'public.biz_i_policy_basis(uuid,date,integer,date,uuid)', 'EXECUTE') then raise exception 'unexpected privileges'; end if;
end $$;
