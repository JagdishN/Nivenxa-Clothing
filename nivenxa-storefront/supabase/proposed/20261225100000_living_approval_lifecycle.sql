-- NIVENXA LIVING: APPROVAL-GATED FINANCIAL CONFIGURATION (package 6j, v1). PROPOSED, NOT APPLIED to any database. A separate release, applied AFTER 20261224 (package 6i; which needs 6g and 6, and so 6d) and 20261223 (package 6h). It edits no earlier file; it REPLACES
-- (same signatures, one added first statement) biz_set_billing_config, biz_set_water_supply_mode, biz_set_category_policy, biz_set_maintenance_policy, biz_water_set_tariff, biz_create_supplementary_period and biz_decide_service_gap, so that none of them can run except through a change request.
-- WHAT IT ADDS (owner decisions of Dec 2026)
--   1. ONE approval rule set per apartment (biz_approval_rules + roles): class monetary or structural, effective-dated, append-only; mode administrator_only (the default when no rule exists: administrators propose and decide, self-approval allowed, no threshold), maker_checker
--      (never self-approval) or threshold (an absolute amount, a percentage or both; meeting EITHER needs a second approver; no default value is ever inserted). Permission-based: roles admin, treasurer, secretary, auditor may be named as proposers and as deciders.
--   2. ONE change-request lifecycle (proposed, approved, rejected, withdrawn, applied, stale) with typed relational detail per kind (no JSON): billing timing, water-supply mode, category funding policy, maintenance policy, water tariff, supplementary period, service-gap decision, approval rule.
--      Monetary changes follow the rule and its thresholds; structural changes (billing timing, supply mode, recovery methods, allocation methods, a change of maintenance or tariff method, approval rules) always need an explicit decision whatever their immediate amount; under a threshold rule a structural change
--      needs the second approver. A change of the approval rule that weakens it (a lower mode, a higher or removed threshold, newly allowed self-approval) is decided under the stricter of the old and new rule.
--   3. IMPACT PREVIEW from the REAL calculation: the maintenance policy's monthly total comes from the live function run inside a what-if that is rolled back; a change whose impact cannot be determined (tariffs, supplementary charges, actual-expense policies) counts as meeting every threshold.
--   4. PENDING NEVER AFFECTS BILLING: a proposal writes only the request tables; the live configuration changes only when an administrator APPLIES an approved request, which first revalidates the decider's permission, the rule in force, the impact and the effective period (the live function's own checks). Anything that no longer holds makes the request STALE and applies nothing.
--   5. NO BYPASS: the seven configuration functions call biz_i_gate first and refuse (42501) unless this very transaction is proposing (a what-if) or applying that request.
--   6. Existing configuration is the baseline: nothing is created, backfilled or approved for it. Facilities and services and other non-financial settings are not gated.
-- NOT IN THIS PACKAGE: budget-based maintenance and its reconciliation (the next package, on this lifecycle).
do $$
begin
  if to_regclass('public.biz_service_gaps') is null or to_regclass('public.biz_category_policies') is null then raise exception 'the billing timing completion (20261224, package 6i) and responsibility and funding (20261223, package 6h) migrations must be applied first'; end if;
  if to_regclass('public.biz_change_requests') is not null then raise exception 'this migration has already been applied'; end if;
end $$;
-- ═══ 1. Approval rules (one set), the one change-request lifecycle and typed detail ═══
create table public.biz_approval_rules (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  class text not null check (class in ('monetary', 'structural')),
  effective_from date not null check (effective_from = date_trunc('month', effective_from)::date),
  mode text not null check (mode in ('administrator_only', 'maker_checker', 'threshold')),
  threshold_amount numeric(20, 3) check (threshold_amount is null or threshold_amount > 0),
  threshold_percent numeric(9, 3) check (threshold_percent is null or (threshold_percent > 0 and threshold_percent <= 1000)),
  self_approval boolean not null default false,
  reason text,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (apartment_id, class, effective_from),
  check ((mode = 'threshold') = (threshold_amount is not null or threshold_percent is not null)),
  check (mode <> 'maker_checker' or not self_approval)
);
create table public.biz_approval_rule_roles (
  rule_id uuid not null references public.biz_approval_rules (id) on delete restrict,
  apartment_id uuid not null,
  role text not null check (role in ('admin', 'treasurer', 'secretary', 'auditor')),
  can_propose boolean not null default false,
  can_decide boolean not null default false,
  primary key (rule_id, role),
  check (can_propose or can_decide)
);
create trigger biz_approval_rules_immutable before update or delete on public.biz_approval_rules for each row execute function public.biz_i_forbid_change();
create trigger biz_approval_rule_roles_immutable before update or delete on public.biz_approval_rule_roles for each row execute function public.biz_i_forbid_change();
create table public.biz_change_requests (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  kind text not null check (kind in ('billing_config', 'water_supply_mode', 'category_policy', 'maintenance_policy', 'water_tariff', 'supplementary_period', 'service_gap_decision', 'approval_rule')),
  class text not null check (class in ('monetary', 'structural')),
  status text not null check (status in ('proposing', 'proposed', 'approved', 'rejected', 'withdrawn', 'applying', 'applied', 'stale')),
  effective_from date check (effective_from is null or effective_from = date_trunc('month', effective_from)::date),
  reason text not null check (length(trim(reason)) between 10 and 300),
  proposed_by uuid not null,
  proposed_at timestamptz not null default now(),
  rule_id uuid references public.biz_approval_rules (id) on delete restrict,
  rule_mode text,
  extra_approval boolean not null default false,
  impact_known boolean,
  impact_amount numeric(20, 3),
  impact_base numeric(20, 3),
  impact_percent numeric(12, 3),
  decided_by uuid, decided_at timestamptz, decision_note text,
  applied_by uuid, applied_at timestamptz, result_ref uuid, status_note text,
  unique (id, apartment_id)
);
create index biz_change_requests_apt on public.biz_change_requests (apartment_id, status);
create function public.biz_i_change_request_guard() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'change requests are never deleted' using errcode = '55000'; end if;
  if (to_jsonb(new) - 'status' - 'rule_id' - 'rule_mode' - 'extra_approval' - 'impact_known' - 'impact_amount' - 'impact_base' - 'impact_percent' - 'decided_by' - 'decided_at' - 'decision_note' - 'applied_by' - 'applied_at' - 'result_ref' - 'status_note')
     is distinct from (to_jsonb(old) - 'status' - 'rule_id' - 'rule_mode' - 'extra_approval' - 'impact_known' - 'impact_amount' - 'impact_base' - 'impact_percent' - 'decided_by' - 'decided_at' - 'decision_note' - 'applied_by' - 'applied_at' - 'result_ref' - 'status_note') then
    raise exception 'what a change request proposes cannot be edited; withdraw it and propose again' using errcode = '55000'; end if;
  if old.status in ('rejected', 'withdrawn', 'applied', 'stale') then raise exception 'a % change request is closed', old.status using errcode = '55000'; end if;
  return new;
end $$;
create trigger biz_change_requests_guard before update or delete on public.biz_change_requests for each row execute function public.biz_i_change_request_guard();
-- typed detail, one narrow table per kind (the same fields the live configuration function takes; nothing is stored as JSON)
create table public.biz_change_billing_config (request_id uuid primary key references public.biz_change_requests (id) on delete restrict, due_mode text not null, due_days int, due_day int, min_days_after_publication int not null, maintenance_timing text not null, water_fixed_timing text not null, note text);
create table public.biz_change_supply_mode (request_id uuid primary key references public.biz_change_requests (id) on delete restrict, mode text not null);
create table public.biz_change_category_policy (request_id uuid primary key references public.biz_change_requests (id) on delete restrict, category text not null, fund_kind text not null, recovery text not null);
create table public.biz_change_maintenance_policy (request_id uuid primary key references public.biz_change_requests (id) on delete restrict, method text not null, monthly_amount numeric(20, 3), rate_per_sqft numeric(20, 6), equal_share numeric, allocation text, includes_common_water boolean not null, expense_lag_months int, note text);
create table public.biz_change_policy_type_rates (request_id uuid not null references public.biz_change_requests (id) on delete restrict, flat_type text not null, rate numeric(20, 3) not null, primary key (request_id, flat_type));
create table public.biz_change_water_tariff (request_id uuid primary key references public.biz_change_requests (id) on delete restrict, method text not null, common_treatment text not null, rate numeric, slab_mode text, common_allocation text not null, nonmetered_basis text, nonmetered_amount numeric, hybrid_equal_share numeric, deemed_source text, deemed_units numeric, note text, common_valuation text not null, common_rate numeric, common_slab_mode text, common_meter_mode text not null);
create table public.biz_change_tariff_slabs (request_id uuid not null references public.biz_change_requests (id) on delete restrict, scope text not null check (scope in ('individual', 'common')), slab_no int not null, from_units numeric not null, to_units numeric, rate numeric not null, primary key (request_id, scope, slab_no));
create table public.biz_change_supplementary (request_id uuid primary key references public.biz_change_requests (id) on delete restrict, month date not null, reference text not null, period_reason text not null);
create table public.biz_change_gap_decision (request_id uuid primary key references public.biz_change_requests (id) on delete restrict, gap_id uuid not null references public.biz_service_gaps (id) on delete restrict, decision text not null, target_month date, instalments int);
create table public.biz_change_approval_rule (request_id uuid primary key references public.biz_change_requests (id) on delete restrict, rule_class text not null, mode text not null, threshold_amount numeric, threshold_percent numeric, self_approval boolean not null);
create table public.biz_change_approval_rule_roles (request_id uuid not null references public.biz_change_requests (id) on delete restrict, role text not null, can_propose boolean not null, can_decide boolean not null, primary key (request_id, role));
do $$
declare t text;
begin
  foreach t in array array['biz_change_billing_config', 'biz_change_supply_mode', 'biz_change_category_policy', 'biz_change_maintenance_policy', 'biz_change_policy_type_rates', 'biz_change_water_tariff', 'biz_change_tariff_slabs', 'biz_change_supplementary', 'biz_change_gap_decision', 'biz_change_approval_rule', 'biz_change_approval_rule_roles'] loop
    execute format('create trigger %I before update or delete on public.%I for each row execute function public.biz_i_forbid_change()', t || '_immutable', t);
  end loop;
end $$;

-- ═══ 2. The gate, the rule lookup and the shared request steps ═══
-- the configuration functions of the packages below call this first: they run only while a change request of that kind is being PROPOSED (a rolled-back what-if) or APPLIED by this very transaction
create function public.biz_i_gate(p_apartment uuid, p_kind text) returns void language plpgsql stable security definer set search_path = '' as $$
declare m text := coalesce(current_setting('nivenxa.cfg_apply', true), ''); v_id uuid;
begin
  begin v_id := nullif(split_part(m, ':', 2), '')::uuid; exception when others then v_id := null; end;
  if v_id is null or split_part(m, ':', 1) <> p_kind or not exists (select 1 from public.biz_change_requests r where r.id = v_id and r.kind = p_kind and r.apartment_id = p_apartment and r.status in ('proposing', 'applying')) then
    raise exception 'this configuration changes only through a change request: propose it, have it approved, then apply it' using errcode = '42501'; end if;
end $$;
-- the rule in force: {rule_id, mode, amount, percent, self, proposers[], deciders[]}; with no rule the default is administrator-only (administrators propose and decide, self-approval allowed, no threshold)
create function public.biz_i_rule(p_apartment uuid, p_class text, p_on date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.biz_approval_rules;
begin
  select * into r from public.biz_approval_rules where apartment_id = p_apartment and class = p_class and effective_from <= date_trunc('month', coalesce(p_on, current_date))::date order by effective_from desc limit 1;
  if r.id is null then return jsonb_build_object('rule_id', null, 'mode', 'administrator_only', 'amount', null, 'percent', null, 'self', true, 'proposers', jsonb_build_array('admin'), 'deciders', jsonb_build_array('admin')); end if;
  return jsonb_build_object('rule_id', r.id, 'mode', r.mode, 'amount', r.threshold_amount, 'percent', r.threshold_percent, 'self', r.self_approval,
    'proposers', (select coalesce(jsonb_agg(role order by role), '[]'::jsonb) from public.biz_approval_rule_roles where rule_id = r.id and can_propose),
    'deciders', (select coalesce(jsonb_agg(role order by role), '[]'::jsonb) from public.biz_approval_rule_roles where rule_id = r.id and can_decide));
end $$;
create function public.biz_i_roles(p_rule jsonb, p_key text) returns text[] language sql immutable set search_path = '' as $$ select coalesce(array(select jsonb_array_elements_text(p_rule->p_key)), '{}'::text[]) $$;
-- is p_user one of the people who may decide under the rule, and is the apartment effectively run by that single person
create function public.biz_i_user_may_decide(p_apartment uuid, p_user uuid, p_rule jsonb) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
                  where m.apartment_id = p_apartment and m.user_id = p_user and m.status = 'active' and m.valid_during @> current_date and r.valid_during @> current_date and r.role = any (public.biz_i_roles(p_rule, 'deciders')))
$$;
create function public.biz_i_sole_decider(p_apartment uuid, p_rule jsonb) returns boolean language sql stable security definer set search_path = '' as $$
  select (select count(distinct m.user_id) from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
           where m.apartment_id = p_apartment and m.status = 'active' and m.valid_during @> current_date and r.valid_during @> current_date and r.role = any (public.biz_i_roles(p_rule, 'deciders'))) <= 1
$$;
create function public.biz_i_new_request(p_apartment uuid, p_kind text, p_class text, p_effective date, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; rule jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_effective is null or p_effective <> date_trunc('month', p_effective)::date then raise exception 'the effective month is the first day of a month' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 10 then raise exception 'a reason of at least 10 characters is required' using errcode = '22023'; end if;
  rule := public.biz_i_rule(p_apartment, p_class, p_effective);
  if not public.fnd_has_role(p_apartment, public.biz_i_roles(rule, 'proposers')) then raise exception 'you may not propose this kind of change under the apartment''s approval rule' using errcode = '42501'; end if;
  insert into public.biz_change_requests (apartment_id, kind, class, status, effective_from, reason, proposed_by) values (p_apartment, p_kind, p_class, 'proposing', p_effective, trim(p_reason), auth.uid()) returning id into v;
  perform set_config('nivenxa.cfg_apply', p_kind || ':' || v::text, true);
  return v;
end $$;
-- evaluate the rule against the impact and close the proposing step
create function public.biz_i_finish_request(p_request uuid, p_impact numeric, p_known boolean, p_base numeric, p_force_extra boolean default false) returns void language plpgsql security definer set search_path = '' as $$
declare q public.biz_change_requests; rule jsonb; v_pct numeric; v_extra boolean := false;
begin
  select * into q from public.biz_change_requests where id = p_request;
  rule := public.biz_i_rule(q.apartment_id, q.class, q.effective_from);
  v_pct := case when p_known and coalesce(p_base, 0) > 0 then round(abs(p_impact) / p_base * 100, 3) end;
  v_extra := case rule->>'mode'
    when 'maker_checker' then true
    when 'threshold' then q.class = 'structural' or not coalesce(p_known, false) or (rule->>'amount' is not null and abs(coalesce(p_impact, 0)) >= (rule->>'amount')::numeric) or (rule->>'percent' is not null and (v_pct is null or v_pct >= (rule->>'percent')::numeric))
    else false end or coalesce(p_force_extra, false);
  update public.biz_change_requests set status = 'proposed', rule_id = nullif(rule->>'rule_id', '')::uuid, rule_mode = rule->>'mode', extra_approval = v_extra, impact_known = coalesce(p_known, false), impact_amount = case when p_known then p_impact end, impact_base = case when p_known then p_base end, impact_percent = v_pct where id = p_request;
  perform set_config('nivenxa.cfg_apply', '', true);
  perform public.fnd_audit(q.apartment_id, 'change_proposed', 'change_request', q.id::text, jsonb_build_object('kind', q.kind, 'class', q.class, 'effective_from', q.effective_from, 'mode', rule->>'mode', 'extra_approval', v_extra, 'impact_known', coalesce(p_known, false), 'impact', case when p_known then p_impact end, 'percent', v_pct, 'reason', q.reason));
end $$;
-- a what-if that always rolls back: the real configuration function runs, the exact calculation is read, then the sub-transaction is undone
create function public.biz_i_rollback_marker() returns void language plpgsql as $$ begin raise exception 'what-if rolled back' using errcode = 'NX001'; end $$;

-- ═══ 3. Propose functions ═══
create function public.biz_propose_billing_config(p_apartment uuid, p_effective_from date, p_due_mode text, p_due_days int, p_due_day int, p_min_days_after_publication int, p_maintenance_timing text, p_water_fixed_timing text, p_note text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  v := public.biz_i_new_request(p_apartment, 'billing_config', 'structural', p_effective_from, p_reason);
  insert into public.biz_change_billing_config values (v, p_due_mode, p_due_days, p_due_day, coalesce(p_min_days_after_publication, 0), p_maintenance_timing, p_water_fixed_timing, p_note);
  begin   -- validate exactly as the live function would, then undo
    perform public.biz_set_billing_config(p_apartment, p_effective_from, p_due_mode, p_due_days, p_due_day, coalesce(p_min_days_after_publication, 0), p_maintenance_timing, p_water_fixed_timing, p_note);
    perform public.biz_i_rollback_marker();
  exception when sqlstate 'NX001' then null; end;
  perform public.biz_i_finish_request(v, null, false, null);
  return v;
end $$;
create function public.biz_propose_water_supply_mode(p_apartment uuid, p_effective_from date, p_mode text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  v := public.biz_i_new_request(p_apartment, 'water_supply_mode', 'structural', p_effective_from, p_reason);
  insert into public.biz_change_supply_mode values (v, p_mode);
  begin perform public.biz_set_water_supply_mode(p_apartment, p_effective_from, p_mode, p_reason); perform public.biz_i_rollback_marker(); exception when sqlstate 'NX001' then null; end;
  perform public.biz_i_finish_request(v, null, false, null);
  return v;
end $$;
create function public.biz_propose_category_policy(p_apartment uuid, p_category text, p_effective_from date, p_fund_kind text, p_recovery text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  v := public.biz_i_new_request(p_apartment, 'category_policy', 'structural', p_effective_from, p_reason);
  insert into public.biz_change_category_policy values (v, p_category, p_fund_kind, p_recovery);
  begin perform public.biz_set_category_policy(p_apartment, p_category, p_effective_from, p_fund_kind, p_recovery, p_reason); perform public.biz_i_rollback_marker(); exception when sqlstate 'NX001' then null; end;
  perform public.biz_i_finish_request(v, null, false, null);
  return v;
end $$;
-- maintenance policy: the monthly total under the new policy is read from the REAL calculation inside a what-if; a change of method is structural, a change of amount monetary
create function public.biz_propose_maintenance_policy(p_apartment uuid, p_effective_from date, p_method text, p_monthly_amount numeric, p_rate_per_sqft numeric, p_flat_type_rates jsonb, p_equal_share numeric, p_allocation text, p_includes_common_water boolean, p_expense_lag_months int, p_note text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_class text; v_prev public.biz_maintenance_policies; old_ob jsonb; new_ob jsonb; v_old numeric := 0; v_new numeric := 0; v_known boolean := false; k text;
begin
  select * into v_prev from public.biz_maintenance_policies where id = public.biz_i_policy_for(p_apartment, (p_effective_from - interval '1 month')::date);
  v_class := case when v_prev.id is null or v_prev.method is distinct from p_method then 'structural' else 'monetary' end;
  v := public.biz_i_new_request(p_apartment, 'maintenance_policy', v_class, p_effective_from, p_reason);
  insert into public.biz_change_maintenance_policy values (v, p_method, p_monthly_amount, p_rate_per_sqft, p_equal_share, p_allocation, coalesce(p_includes_common_water, false), p_expense_lag_months, p_note);
  if p_flat_type_rates is not null then for k in select jsonb_object_keys(p_flat_type_rates) loop insert into public.biz_change_policy_type_rates values (v, k, (p_flat_type_rates->>k)::numeric); end loop; end if;
  old_ob := public.biz_i_policy_obligation(p_apartment, p_effective_from);
  begin
    perform public.biz_set_maintenance_policy(p_apartment, p_effective_from, p_method, p_monthly_amount, p_rate_per_sqft, p_flat_type_rates, p_equal_share, p_allocation, coalesce(p_includes_common_water, false), p_expense_lag_months, p_note);
    new_ob := public.biz_i_policy_obligation(p_apartment, p_effective_from);
    perform public.biz_i_rollback_marker();
  exception when sqlstate 'NX001' then null; end;
  if new_ob->>'kind' = 'gap' and (old_ob->>'kind' = 'gap' or v_prev.id is null) then
    v_known := true; v_new := coalesce((select sum((l->>'amount')::numeric) from jsonb_array_elements(new_ob->'lines') l), 0); v_old := case when old_ob->>'kind' = 'gap' then coalesce((select sum((l->>'amount')::numeric) from jsonb_array_elements(old_ob->'lines') l), 0) else 0 end;
  end if;
  perform public.biz_i_finish_request(v, v_new - v_old, v_known, v_old);
  return v;
end $$;
create function public.biz_propose_water_tariff(p_apartment uuid, p_effective_from date, p_method text, p_common_treatment text, p_rate numeric, p_slab_mode text, p_slabs jsonb, p_common_allocation text, p_nonmetered_basis text, p_nonmetered_amount numeric, p_hybrid_equal_share numeric, p_deemed_source text, p_deemed_units numeric, p_note text,
  p_common_valuation text, p_common_rate numeric, p_common_slab_mode text, p_common_slabs jsonb, p_common_meter_mode text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; t public.biz_water_tariffs; v_class text; s jsonb; k int := 0;
begin
  select * into t from public.biz_water_tariffs where id = public.biz_water_tariff_in_force(p_apartment, (p_effective_from - interval '1 month')::date);
  v_class := case when t.id is null or (t.method, t.common_treatment, t.common_allocation, t.nonmetered_basis, t.common_valuation, t.slab_mode, t.common_meter_mode) is distinct from (p_method, p_common_treatment, p_common_allocation, p_nonmetered_basis, p_common_valuation, p_slab_mode, p_common_meter_mode) then 'structural' else 'monetary' end;
  v := public.biz_i_new_request(p_apartment, 'water_tariff', v_class, p_effective_from, p_reason);
  insert into public.biz_change_water_tariff values (v, p_method, p_common_treatment, p_rate, p_slab_mode, p_common_allocation, p_nonmetered_basis, p_nonmetered_amount, p_hybrid_equal_share, p_deemed_source, p_deemed_units, p_note, p_common_valuation, p_common_rate, p_common_slab_mode, p_common_meter_mode);
  for s in select value from jsonb_array_elements(coalesce(p_slabs, '[]'::jsonb)) loop k := k + 1; insert into public.biz_change_tariff_slabs values (v, 'individual', k, (s->>'from')::numeric, nullif(s->>'to', '')::numeric, (s->>'rate')::numeric); end loop;
  k := 0; for s in select value from jsonb_array_elements(coalesce(p_common_slabs, '[]'::jsonb)) loop k := k + 1; insert into public.biz_change_tariff_slabs values (v, 'common', k, (s->>'from')::numeric, nullif(s->>'to', '')::numeric, (s->>'rate')::numeric); end loop;
  begin
    perform public.biz_water_set_tariff(p_apartment, p_effective_from, p_method, p_common_treatment, p_rate, p_slab_mode, p_slabs, p_common_allocation, p_nonmetered_basis, p_nonmetered_amount, p_hybrid_equal_share, p_deemed_source, p_deemed_units, p_note, p_common_valuation, p_common_rate, p_common_slab_mode, p_common_slabs, p_common_meter_mode);
    perform public.biz_i_rollback_marker();
  exception when sqlstate 'NX001' then null; end;
  perform public.biz_i_finish_request(v, null, false, null);   -- the monetary effect of a tariff depends on future readings: it is treated as not determinable, which under a threshold rule needs the extra approval
  return v;
end $$;
create function public.biz_propose_supplementary_period(p_apartment uuid, p_month date, p_reference text, p_period_reason text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  v := public.biz_i_new_request(p_apartment, 'supplementary_period', 'monetary', date_trunc('month', p_month)::date, p_reason);
  insert into public.biz_change_supplementary values (v, date_trunc('month', p_month)::date, p_reference, p_period_reason);
  begin perform public.biz_create_supplementary_period(p_apartment, p_month, p_reference, p_period_reason, true); perform public.biz_i_rollback_marker(); exception when sqlstate 'NX001' then null; end;
  perform public.biz_i_finish_request(v, null, false, null);   -- its charges are not defined yet
  return v;
end $$;
create function public.biz_propose_service_gap_decision(p_gap uuid, p_decision text, p_target_month date, p_instalments int, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; g public.biz_service_gaps; v_total numeric;
begin
  select * into g from public.biz_service_gaps where id = p_gap;
  if g.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  select coalesce(sum(amount), 0) into v_total from public.biz_service_gap_lines where gap_id = g.id;
  v := public.biz_i_new_request(g.apartment_id, 'service_gap_decision', 'monetary', (select c.effective_from from public.biz_billing_config c where c.id = g.config_id), p_reason);
  insert into public.biz_change_gap_decision values (v, p_gap, p_decision, p_target_month, p_instalments);
  begin perform public.biz_decide_service_gap(p_gap, p_decision, p_reason, p_target_month, p_instalments, true); perform public.biz_i_rollback_marker(); exception when sqlstate 'NX001' then null; end;
  perform public.biz_i_finish_request(v, v_total, true, v_total);   -- the amount the decision recovers, defers, spreads or writes off
  return v;
end $$;
-- a change of the approval rule is always structural; weakening a rule (a lower mode, a higher threshold, a removed threshold) is decided under the STRICTER of the old and the new rule
create function public.biz_propose_approval_rule(p_apartment uuid, p_class text, p_effective_from date, p_mode text, p_threshold_amount numeric, p_threshold_percent numeric, p_self_approval boolean, p_proposer_roles text[], p_decider_roles text[], p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; cur jsonb; r text; v_rank_old int; v_rank_new int; v_weak boolean := false;
begin
  if p_class not in ('monetary', 'structural') or coalesce(p_mode, '') not in ('administrator_only', 'maker_checker', 'threshold') then raise exception 'class is monetary or structural; mode is administrator_only, maker_checker or threshold' using errcode = '22023'; end if;
  if (p_mode = 'threshold') <> (p_threshold_amount is not null or p_threshold_percent is not null) then raise exception 'a threshold rule states an absolute amount, a percentage or both; the other modes state none (no default threshold exists)' using errcode = '22023'; end if;
  if p_mode = 'maker_checker' and coalesce(p_self_approval, false) then raise exception 'maker-checker never allows self-approval' using errcode = '22023'; end if;
  if coalesce(array_length(p_proposer_roles, 1), 0) = 0 or coalesce(array_length(p_decider_roles, 1), 0) = 0 or exists (select 1 from unnest(p_proposer_roles || p_decider_roles) x where x not in ('admin', 'treasurer', 'secretary', 'auditor')) then raise exception 'name at least one proposer role and one decider role (admin, treasurer, secretary, auditor)' using errcode = '22023'; end if;
  v := public.biz_i_new_request(p_apartment, 'approval_rule', 'structural', p_effective_from, p_reason);
  insert into public.biz_change_approval_rule values (v, p_class, p_mode, p_threshold_amount, p_threshold_percent, coalesce(p_self_approval, false));
  foreach r in array (select array(select distinct x from unnest(p_proposer_roles || p_decider_roles) x)) loop insert into public.biz_change_approval_rule_roles values (v, r, r = any (p_proposer_roles), r = any (p_decider_roles)); end loop;
  cur := public.biz_i_rule(p_apartment, p_class, p_effective_from);
  v_rank_old := case cur->>'mode' when 'maker_checker' then 2 when 'threshold' then 1 else 0 end; v_rank_new := case p_mode when 'maker_checker' then 2 when 'threshold' then 1 else 0 end;
  v_weak := v_rank_new < v_rank_old or (v_rank_new = v_rank_old and p_mode = 'threshold' and ((cur->>'amount' is not null and (p_threshold_amount is null or p_threshold_amount > (cur->>'amount')::numeric)) or (cur->>'percent' is not null and (p_threshold_percent is null or p_threshold_percent > (cur->>'percent')::numeric))))
            or (coalesce(p_self_approval, false) and not coalesce((cur->>'self')::boolean, false) and cur->>'rule_id' is not null);
  perform public.biz_i_finish_request(v, null, false, null, v_weak);
  return v;
end $$;

-- ═══ 4. Decide, withdraw, apply ═══
create function public.biz_decide_change(p_request uuid, p_approve boolean, p_note text, p_confirm boolean) returns void language plpgsql security definer set search_path = '' as $$
declare q public.biz_change_requests; rule jsonb; v_self boolean;
begin
  select * into q from public.biz_change_requests where id = p_request for update;
  if q.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if q.status <> 'proposed' then raise exception 'only a proposed change can be decided (it is %)', q.status using errcode = '55000'; end if;
  if p_confirm is distinct from true then raise exception 'confirm the decision explicitly' using errcode = '22023'; end if;
  if p_note is null or length(trim(p_note)) < 3 then raise exception 'a decision note is required' using errcode = '22023'; end if;
  rule := public.biz_i_rule(q.apartment_id, q.class, q.effective_from);
  if not public.biz_i_user_may_decide(q.apartment_id, auth.uid(), rule) then raise exception 'you may not decide this kind of change under the apartment''s approval rule' using errcode = '42501'; end if;
  v_self := auth.uid() = q.proposed_by;
  if v_self and p_approve and (rule->>'mode' = 'maker_checker' or q.extra_approval) and not (rule->>'mode' <> 'maker_checker' and coalesce((rule->>'self')::boolean, false) and public.biz_i_sole_decider(q.apartment_id, rule)) then
    raise exception 'a different person must approve this change (maker-checker, or an impact that meets the threshold)' using errcode = '42501'; end if;
  update public.biz_change_requests set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note) where id = q.id;
  perform public.fnd_audit(q.apartment_id, case when p_approve then 'change_approved' else 'change_rejected' end, 'change_request', q.id::text, jsonb_build_object('kind', q.kind, 'self', v_self, 'note', trim(p_note)));
end $$;
create function public.biz_withdraw_change(p_request uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare q public.biz_change_requests;
begin
  select * into q from public.biz_change_requests where id = p_request for update;
  if q.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if auth.uid() <> q.proposed_by and not public.fnd_is_admin(q.apartment_id) then raise exception 'only the proposer or an administrator can withdraw a change' using errcode = '42501'; end if;
  if q.status not in ('proposed', 'approved') then raise exception 'only a pending change can be withdrawn (it is %)', q.status using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  update public.biz_change_requests set status = 'withdrawn', status_note = trim(p_reason) where id = q.id;
  perform public.fnd_audit(q.apartment_id, 'change_withdrawn', 'change_request', q.id::text, jsonb_build_object('kind', q.kind, 'reason', trim(p_reason)));
end $$;
-- apply: an administrator executes an APPROVED change after revalidating the permission of the decider, the rule in force, the impact and the effective period; if anything no longer holds it becomes STALE and nothing is applied
create function public.biz_apply_change(p_request uuid, p_confirm boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare q public.biz_change_requests; rule jsonb; d1 public.biz_change_billing_config; d3 public.biz_change_category_policy; d2 public.biz_change_supply_mode; d4 public.biz_change_maintenance_policy; d5 public.biz_change_water_tariff; d6 public.biz_change_supplementary; d7 public.biz_change_gap_decision; d8 public.biz_change_approval_rule;
  v_result uuid; v_imp numeric; v_known boolean; v_base numeric; v_extra boolean; v_why text; v_rates jsonb; v_slabs jsonb; v_cslabs jsonb; v_old jsonb; v_new jsonb; v_prev public.biz_maintenance_policies; v_rule_id uuid; r record;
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
    elsif q.kind = 'service_gap_decision' then
      v_known := true; v_imp := coalesce(q.impact_amount, 0); v_base := q.impact_base;
    else v_known := coalesce(q.impact_known, false); v_imp := q.impact_amount; v_base := q.impact_base; end if;
    if v_why is null and q.kind in ('maintenance_policy', 'service_gap_decision') then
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

-- ═══ 5. The seven configuration functions, now gated ═══
create or replace function public.biz_set_billing_config(p_apartment uuid, p_effective_from date, p_due_mode text, p_due_days int default null, p_due_day int default null, p_min_days_after_publication int default 0,
  p_maintenance_timing text default 'current', p_water_fixed_timing text default 'current', p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  perform public.biz_i_gate(p_apartment, 'billing_config');
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  -- (role check performed by the change-request lifecycle)
  if p_effective_from is null or p_effective_from <> date_trunc('month', p_effective_from)::date then raise exception 'a billing configuration takes effect on the first day of a month' using errcode = '22023'; end if;
  if coalesce(p_due_mode, '') not in ('days_after_publication', 'fixed_day') then raise exception 'the due date is a number of days after publication or a fixed day of the billing month' using errcode = '22023'; end if;
  if p_due_mode = 'days_after_publication' and (p_due_days is null or p_due_days not between 0 and 120 or p_due_day is not null or coalesce(p_min_days_after_publication, 0) <> 0) then raise exception 'days after publication needs a number of days (0 to 120) and nothing else' using errcode = '22023'; end if;
  if p_due_mode = 'fixed_day' and (p_due_day is null or p_due_day not between 1 and 31 or p_due_days is not null or coalesce(p_min_days_after_publication, 0) not between 0 and 60) then raise exception 'a fixed day needs a day of the month (1 to 31) and a minimum number of days after publication (0 to 60)' using errcode = '22023'; end if;
  if coalesce(p_maintenance_timing, '') not in ('current', 'arrears') or coalesce(p_water_fixed_timing, '') not in ('current', 'arrears') then raise exception 'timing is current or arrears' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:billingcfg:' || p_apartment::text, 0));
  if exists (select 1 from public.biz_maint_periods where apartment_id = p_apartment and coalesce(billing_month, month) >= p_effective_from and status in ('published', 'collection', 'closed')) then
    raise exception 'a period from that month onwards is already published; billing timing applies only prospectively, from a later month' using errcode = '55000'; end if;
  update public.biz_maint_periods set status = 'draft' where apartment_id = p_apartment and coalesce(billing_month, month) >= p_effective_from and status = 'calculated';
  insert into public.biz_billing_config (apartment_id, effective_from, due_mode, due_days, due_day, min_days_after_publication, maintenance_timing, water_fixed_timing, note, created_by)
  values (p_apartment, p_effective_from, p_due_mode, p_due_days, p_due_day, case when p_due_mode = 'fixed_day' then coalesce(p_min_days_after_publication, 0) else 0 end, p_maintenance_timing, p_water_fixed_timing, p_note, auth.uid()) returning id into v;
  perform public.biz_i_detect_transition(v);
  perform public.fnd_audit(p_apartment, 'billing_config_set', 'billing_config', v::text, jsonb_build_object('effective_from', p_effective_from, 'due_mode', p_due_mode, 'due_days', p_due_days, 'due_day', p_due_day, 'maintenance_timing', p_maintenance_timing, 'water_fixed_timing', p_water_fixed_timing));
  return v;
end $$;
create or replace function public.biz_set_water_supply_mode(p_apartment uuid, p_effective_from date, p_mode text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; t uuid;
begin
  perform public.biz_i_gate(p_apartment, 'water_supply_mode');
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  -- (role check performed by the change-request lifecycle)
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
create or replace function public.biz_set_category_policy(p_apartment uuid, p_category text, p_effective_from date, p_fund_kind text, p_recovery text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; cat public.biz_expense_categories;
begin
  perform public.biz_i_gate(p_apartment, 'category_policy');
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  -- (role check performed by the change-request lifecycle)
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
create or replace function public.biz_set_maintenance_policy(p_apartment uuid, p_effective_from date, p_method text, p_monthly_amount numeric default null, p_rate_per_sqft numeric default null, p_flat_type_rates jsonb default null, p_equal_share numeric default null,
  p_allocation text default null, p_includes_common_water boolean default false, p_expense_lag_months int default null, p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_digits int; k text; t uuid;
begin
  perform public.biz_i_gate(p_apartment, 'maintenance_policy');
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  -- (role check performed by the change-request lifecycle)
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
create or replace function public.biz_water_set_tariff(p_apartment uuid, p_effective_from date, p_method text, p_common_treatment text, p_rate numeric default null, p_slab_mode text default null, p_slabs jsonb default null, p_common_allocation text default 'equal', p_nonmetered_basis text default null, p_nonmetered_amount numeric default null,
  p_hybrid_equal_share numeric default null, p_deemed_source text default null, p_deemed_units numeric default null, p_note text default null,
  p_common_valuation text default 'tariff', p_common_rate numeric default null, p_common_slab_mode text default null, p_common_slabs jsonb default null, p_common_meter_mode text default 'consolidated') returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid; s jsonb; k int := 0;
begin
  perform public.biz_i_gate(p_apartment, 'water_tariff');
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  -- (role check performed by the change-request lifecycle)
  if p_effective_from is null or p_effective_from <> date_trunc('month', p_effective_from)::date then raise exception 'a tariff takes effect on the first day of a month' using errcode = '22023'; end if;
  if coalesce(p_method, '') not in ('cost_recovery', 'rate', 'slab') then raise exception 'unknown tariff method' using errcode = '22023'; end if;
  if p_method = 'rate' and (p_rate is null or p_rate <= 0) then raise exception 'a rate per unit above zero is required' using errcode = '22023'; end if;
  if p_method <> 'rate' and p_rate is not null then raise exception 'a rate is only used by the single-rate method' using errcode = '22023'; end if;
  if p_method = 'slab' and coalesce(p_slab_mode, '') not in ('progressive', 'whole_volume') then raise exception 'slab mode must be progressive or whole_volume' using errcode = '22023'; end if;
  if p_method <> 'slab' and (p_slab_mode is not null or coalesce(jsonb_array_length(p_slabs), 0) > 0) then raise exception 'slabs are only used by the slab method' using errcode = '22023'; end if;
  if coalesce(p_common_treatment, '') not in ('not_applicable', 'recover', 'absorb') then raise exception 'common-area water must be not_applicable, recover or absorb' using errcode = '22023'; end if;
  if coalesce(p_common_allocation, '') not in ('equal', 'area') then raise exception 'common water is shared equally or by area' using errcode = '22023'; end if;
  if coalesce(p_common_valuation, '') not in ('tariff', 'flat_rate', 'slabs') then raise exception 'common water is valued by the tariff, a flat rate or common-area slabs' using errcode = '22023'; end if;
  if coalesce(p_common_meter_mode, '') not in ('consolidated', 'independent') then raise exception 'several common meters are consolidated or calculated independently' using errcode = '22023'; end if;
  if p_common_valuation = 'flat_rate' and (p_common_rate is null or p_common_rate <= 0) then raise exception 'a common-water rate above zero is required' using errcode = '22023'; end if;
  if p_common_valuation <> 'flat_rate' and p_common_rate is not null then raise exception 'a common-water rate is only used by the flat-rate valuation' using errcode = '22023'; end if;
  if p_common_valuation = 'slabs' and coalesce(p_common_slab_mode, '') not in ('progressive', 'whole_volume') then raise exception 'common-area slabs are progressive or whole_volume' using errcode = '22023'; end if;
  if p_common_valuation <> 'slabs' and (p_common_slab_mode is not null or coalesce(jsonb_array_length(p_common_slabs), 0) > 0) then raise exception 'common-area slabs are only used by the slab valuation' using errcode = '22023'; end if;
  if p_method = 'cost_recovery' and p_common_valuation <> 'tariff' then raise exception 'with cost recovery the common water is valued from the cost, not by a rate or slabs' using errcode = '22023'; end if;
  if p_common_treatment = 'not_applicable' and p_common_valuation <> 'tariff' then raise exception 'common water is not applicable, so it has no valuation' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:watercfg:' || p_apartment::text, 0));
  if p_method = 'slab' then perform public.biz_i_water_validate_slabs(p_slabs); end if;
  if p_common_valuation = 'slabs' then perform public.biz_i_water_validate_slabs(p_common_slabs); end if;
  if p_nonmetered_basis is not null and p_nonmetered_basis not in ('equal', 'area', 'hybrid', 'fixed', 'deemed') then raise exception 'unknown non-metered basis' using errcode = '22023'; end if;
  if p_nonmetered_basis in ('equal', 'area', 'hybrid', 'fixed') and (p_nonmetered_amount is null or p_nonmetered_amount < 0) then raise exception 'this non-metered basis needs an amount (per flat for fixed, the monthly total for equal, area and hybrid)' using errcode = '22023'; end if;
  if p_nonmetered_basis = 'hybrid' and (p_hybrid_equal_share is null or p_hybrid_equal_share < 0 or p_hybrid_equal_share > 1) then raise exception 'the hybrid basis needs an equal share between 0 and 1' using errcode = '22023'; end if;
  if p_nonmetered_basis = 'deemed' and coalesce(p_deemed_source, '') not in ('fixed_units', 'metered_average', 'area_rate') then raise exception 'deemed consumption needs a source: fixed_units, metered_average or area_rate' using errcode = '22023'; end if;
  if p_nonmetered_basis = 'deemed' and p_deemed_source = 'fixed_units' and (p_deemed_units is null or p_deemed_units < 0) then raise exception 'fixed deemed units are required' using errcode = '22023'; end if;
  perform public.biz_i_water_month_guard(p_apartment, p_effective_from);
  insert into public.biz_water_tariffs (apartment_id, effective_from, method, rate_per_unit, slab_mode, common_treatment, common_allocation, common_valuation, common_rate, common_slab_mode, common_meter_mode, nonmetered_basis, nonmetered_amount, hybrid_equal_share, deemed_source, deemed_units, note, created_by)
  values (p_apartment, p_effective_from, p_method, p_rate, p_slab_mode, p_common_treatment, p_common_allocation, p_common_valuation, p_common_rate, p_common_slab_mode, p_common_meter_mode, p_nonmetered_basis, p_nonmetered_amount, p_hybrid_equal_share, p_deemed_source, p_deemed_units, p_note, auth.uid()) returning id into v;
  if p_method = 'slab' then
    k := 0;
    for s in select value from jsonb_array_elements(p_slabs) loop k := k + 1; insert into public.biz_water_tariff_slabs (tariff_id, apartment_id, scope, slab_no, from_units, to_units, rate) values (v, p_apartment, 'individual', k, (s->>'from')::numeric, (s->>'to')::numeric, (s->>'rate')::numeric); end loop;
  end if;
  if p_common_valuation = 'slabs' then
    k := 0;
    for s in select value from jsonb_array_elements(p_common_slabs) loop k := k + 1; insert into public.biz_water_tariff_slabs (tariff_id, apartment_id, scope, slab_no, from_units, to_units, rate) values (v, p_apartment, 'common', k, (s->>'from')::numeric, (s->>'to')::numeric, (s->>'rate')::numeric); end loop;
  end if;
  perform public.fnd_audit(p_apartment, 'water_tariff_set', 'water_tariff', v::text, jsonb_build_object('effective_from', p_effective_from, 'method', p_method, 'slab_mode', p_slab_mode, 'common_treatment', p_common_treatment, 'common_valuation', p_common_valuation, 'common_meter_mode', p_common_meter_mode, 'nonmetered_basis', p_nonmetered_basis));
  return v;
end $$;
create or replace function public.biz_create_supplementary_period(p_apartment uuid, p_month date, p_reference text, p_reason text, p_confirm boolean) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_month date := date_trunc('month', p_month)::date; v_seq int;
begin
  perform public.biz_i_gate(p_apartment, 'supplementary_period');
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  -- (role check performed by the change-request lifecycle)
  if p_confirm is distinct from true then raise exception 'confirm the supplementary period explicitly' using errcode = '22023'; end if;
  if p_reference is null or length(trim(p_reference)) not between 3 and 60 then raise exception 'a reference of 3 to 60 characters is required (it identifies this supplementary period)' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 10 then raise exception 'a reason of at least 10 characters is required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:period:' || p_apartment::text, 0));
  select coalesce(max(seq), 0) into v_seq from public.biz_maint_periods where apartment_id = p_apartment and month = v_month and period_kind = 'maintenance';
  if v_seq = 0 then raise exception 'a supplementary period needs the regular period to exist first' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_maint_periods where apartment_id = p_apartment and month = v_month and lower(trim(supplementary_reference)) = lower(trim(p_reference))) then raise exception 'a supplementary period with that reference already exists for the month' using errcode = '23505'; end if;
  insert into public.biz_maint_periods (apartment_id, month, seq, created_by, supplementary_reference, supplementary_reason, supplementary_authorised_by, supplementary_authorised_at) values (p_apartment, v_month, v_seq + 1, auth.uid(), trim(p_reference), trim(p_reason), auth.uid(), now()) returning id into v;
  perform public.fnd_audit(p_apartment, 'supplementary_period_created', 'maintenance_period', v::text, jsonb_build_object('month', v_month, 'seq', v_seq + 1, 'reference', trim(p_reference), 'reason', trim(p_reason)));
  return v;
end $$;
create or replace function public.biz_decide_service_gap(p_gap uuid, p_decision text, p_reason text, p_target_month date, p_instalments int, p_confirm boolean) returns uuid language plpgsql security definer set search_path = '' as $$
declare g public.biz_service_gaps; cfg public.biz_billing_config; v uuid; v_start date; v_n int; j int; r record; v_digits int; amts numeric[];
begin
  select * into g from public.biz_service_gaps where id = p_gap for update;
  if g.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  perform public.biz_i_gate(g.apartment_id, 'service_gap_decision');
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  -- (role check performed by the change-request lifecycle)
  if g.status <> 'open' then raise exception 'this service gap is already %', g.status using errcode = '55000'; end if;
  if p_confirm is distinct from true then raise exception 'confirm the decision explicitly' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 10 then raise exception 'a reason of at least 10 characters is required' using errcode = '22023'; end if;
  if coalesce(p_decision, '') not in ('recover', 'recover_adjustment', 'defer', 'spread', 'waive', 'confirm_covered') then raise exception 'decision is recover, recover_adjustment, defer, spread, waive or confirm_covered' using errcode = '22023'; end if;
  select * into cfg from public.biz_billing_config where id = g.config_id;
  if g.kind = 'ambiguous' and p_decision not in ('waive', 'confirm_covered') then raise exception 'the obligation for this service month could not be established from evidence (policy, tariff, flats), so no amount can be recovered; waive it, confirm it was covered, or bill it through an authorised supplementary period' using errcode = '22023'; end if;
  if g.kind = 'gap' and p_decision = 'confirm_covered' then raise exception 'a gap has no earlier coverage to confirm' using errcode = '22023'; end if;
  v_n := case p_decision when 'recover' then 1 when 'recover_adjustment' then 1 when 'defer' then 1 when 'spread' then p_instalments else null end;
  if p_decision in ('recover', 'recover_adjustment', 'defer', 'spread') then
    v_start := case when p_decision in ('recover', 'recover_adjustment') then coalesce(p_target_month, cfg.effective_from) else p_target_month end;
    if v_start is null or v_start <> date_trunc('month', v_start)::date then raise exception 'a target month (first day of a month) is required' using errcode = '22023'; end if;
    if v_start < cfg.effective_from or (p_decision = 'defer' and v_start <= cfg.effective_from) or v_start > (cfg.effective_from + interval '24 months')::date then raise exception 'the target month must not precede the change and must be within 24 months of it (a deferral is later than the change month)' using errcode = '22023'; end if;
    if p_decision = 'spread' and (v_n is null or v_n not between 2 and 24) then raise exception 'a spread needs 2 to 24 instalments' using errcode = '22023'; end if;
    if exists (select 1 from public.biz_maint_periods p where p.apartment_id = g.apartment_id and p.seq = 1 and p.period_kind = case when g.stream = 'maintenance' then 'maintenance' else 'water' end and coalesce(p.billing_month, p.month) >= v_start and p.status in ('published', 'collection', 'closed')) then
      raise exception 'a period from the target month onwards is already published; choose a later month' using errcode = '55000'; end if;
  end if;
  insert into public.biz_service_gap_decisions (gap_id, apartment_id, decision, reason, target_month, instalments, decided_by) values (g.id, g.apartment_id, p_decision, trim(p_reason), v_start, v_n, auth.uid()) returning id into v;
  if p_decision in ('recover', 'recover_adjustment', 'defer', 'spread') then
    v_digits := public.biz_i_digits(g.apartment_id, g.service_month);
    for r in select * from public.biz_service_gap_lines where gap_id = g.id order by flat_id, charge_key loop
      amts := public.biz_i_apportion(r.amount, array_fill(1::numeric, array[v_n]), v_digits);
      for j in 1..v_n loop
        continue when amts[j] <= 0;
        insert into public.biz_service_gap_schedule (gap_id, decision_id, apartment_id, flat_id, charge_key, description, instalment_no, target_month, amount, via_adjustment)
        values (g.id, v, g.apartment_id, r.flat_id, r.charge_key, r.description, j, (v_start + make_interval(months => j - 1))::date, amts[j], p_decision = 'recover_adjustment');
      end loop;
    end loop;
  end if;
  update public.biz_service_gaps set status = 'decided' where id = g.id;
  perform public.fnd_audit(g.apartment_id, 'service_gap_decided', 'service_gap', g.id::text, jsonb_build_object('stream', g.stream, 'service_month', g.service_month, 'kind', g.kind, 'decision', p_decision, 'target_month', v_start, 'instalments', v_n, 'reason', trim(p_reason)));
  return v;
end $$;

-- ═══ 6. Views, row-level security and privileges ═══
create view public.biz_v_change_requests with (security_barrier = true) as
  select q.id as request_id, q.apartment_id, q.kind, q.class, q.status, q.effective_from, q.reason, q.proposed_by, q.proposed_at, q.rule_mode, q.extra_approval, q.impact_known, q.impact_amount, q.impact_base, q.impact_percent,
         q.decided_by, q.decided_at, q.decision_note, q.applied_by, q.applied_at, q.result_ref, q.status_note, (q.proposed_by = auth.uid()) as proposed_by_me
    from public.biz_change_requests q where q.status <> 'proposing' and public.fnd_is_manager(q.apartment_id);
create view public.biz_v_approval_rules with (security_barrier = true) as
  select r.id as rule_id, r.apartment_id, r.class, r.effective_from, r.mode, r.threshold_amount, r.threshold_percent, r.self_approval, r.reason, r.created_by, r.created_at,
         (select coalesce(array_agg(x.role order by x.role) filter (where x.can_propose), '{}') from public.biz_approval_rule_roles x where x.rule_id = r.id) as proposer_roles,
         (select coalesce(array_agg(x.role order by x.role) filter (where x.can_decide), '{}') from public.biz_approval_rule_roles x where x.rule_id = r.id) as decider_roles
    from public.biz_approval_rules r where public.fnd_is_manager(r.apartment_id);
do $$
declare t text; v text; f text;
begin
  foreach t in array array['biz_approval_rules', 'biz_approval_rule_roles', 'biz_change_requests', 'biz_change_billing_config', 'biz_change_supply_mode', 'biz_change_category_policy', 'biz_change_maintenance_policy', 'biz_change_policy_type_rates', 'biz_change_water_tariff', 'biz_change_tariff_slabs', 'biz_change_supplementary', 'biz_change_gap_decision', 'biz_change_approval_rule', 'biz_change_approval_rule_roles'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
  grant select on public.biz_approval_rules, public.biz_approval_rule_roles, public.biz_change_requests to authenticated;
  create policy biz_approval_rules_manager_read on public.biz_approval_rules for select to authenticated using (public.fnd_is_manager(apartment_id));
  create policy biz_approval_rule_roles_manager_read on public.biz_approval_rule_roles for select to authenticated using (public.fnd_is_manager(apartment_id));
  create policy biz_change_requests_manager_read on public.biz_change_requests for select to authenticated using (public.fnd_is_manager(apartment_id));
  foreach t in array array['biz_change_billing_config', 'biz_change_supply_mode', 'biz_change_category_policy', 'biz_change_maintenance_policy', 'biz_change_policy_type_rates', 'biz_change_water_tariff', 'biz_change_tariff_slabs', 'biz_change_supplementary', 'biz_change_gap_decision', 'biz_change_approval_rule', 'biz_change_approval_rule_roles'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (exists (select 1 from public.biz_change_requests q where q.id = request_id and public.fnd_is_manager(q.apartment_id)))', t || '_manager_read', t);
  end loop;
  foreach v in array array['biz_v_change_requests', 'biz_v_approval_rules'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
  foreach f in array array['biz_i_gate(uuid,text)', 'biz_i_rule(uuid,text,date)', 'biz_i_roles(jsonb,text)', 'biz_i_user_may_decide(uuid,uuid,jsonb)', 'biz_i_sole_decider(uuid,jsonb)', 'biz_i_new_request(uuid,text,text,date,text)', 'biz_i_finish_request(uuid,numeric,boolean,numeric,boolean)', 'biz_i_rollback_marker()', 'biz_i_change_request_guard()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['biz_propose_billing_config(uuid,date,text,integer,integer,integer,text,text,text,text)', 'biz_propose_water_supply_mode(uuid,date,text,text)', 'biz_propose_category_policy(uuid,text,date,text,text,text)',
    'biz_propose_maintenance_policy(uuid,date,text,numeric,numeric,jsonb,numeric,text,boolean,integer,text,text)', 'biz_propose_water_tariff(uuid,date,text,text,numeric,text,jsonb,text,text,numeric,numeric,text,numeric,text,text,numeric,text,jsonb,text,text)',
    'biz_propose_supplementary_period(uuid,date,text,text,text)', 'biz_propose_service_gap_decision(uuid,text,date,integer,text)', 'biz_propose_approval_rule(uuid,text,date,text,numeric,numeric,boolean,text[],text[],text)',
    'biz_decide_change(uuid,boolean,text,boolean)', 'biz_withdraw_change(uuid,text)', 'biz_apply_change(uuid,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  if has_table_privilege('authenticated', 'public.biz_change_requests', 'INSERT, UPDATE, DELETE') or has_table_privilege('authenticated', 'public.biz_approval_rules', 'INSERT, UPDATE, DELETE')  or has_table_privilege('authenticated', 'public.biz_change_water_tariff', 'INSERT, UPDATE, DELETE') or has_function_privilege('authenticated', 'public.biz_i_gate(uuid,text)', 'EXECUTE') then raise exception 'unexpected privileges'; end if;
end $$;
