-- NIVENXA LIVING: FLAT AND WATER CONFIGURATION ON THE APPROVAL LIFECYCLE (package 6t, v1). PROPOSED, NOT APPLIED to any database. Applied AFTER 6s. It edits no earlier file.
-- Owner decision (Dec 2026): flat area, billing eligibility, flat type and metered/non-metered classification change what people pay, so they follow the same change-request lifecycle as every other financial setting, for administrators as well as treasurers.
--   1. Four new change-request kinds: flat_config, flat_water_mode, water_rule (the legacy rule, which still bills every apartment without a tariff) and water_basis (tariff or legacy rule). Who may propose and decide comes from the apartment's approval rule (package 6j); nothing is hardcoded.
--   2. NO BYPASS: biz_flat_config_set, biz_set_flat_attributes, biz_water_set_flat_mode, biz_water_set_rule and biz_water_set_billing_basis now refuse (42501) outside a change request. A flat import no longer rewrites EXISTING flats: their differences become one change request (new flats keep their first configuration).
--      The legacy row policy let an administrator update living_flats directly; a trigger now refuses a direct change of area, billing exclusion or merge for an apartment that uses the financial module (other apartments are unaffected).
--   3. IMPACT from the real calculations in a rolled-back what-if: per-flat amount before and after, recorded with the request. Because re-sharing a fixed total changes individual bills but not the total, the impact judged against thresholds is the larger of the total increases and the total decreases.
--   4. REVALIDATION when applied: the previous values must still be in force, no bill from the effective month may have been published since the proposal, and the impact is recalculated. Otherwise the request becomes stale and nothing changes. Published bills are never touched.
--   5. biz_water_readiness no longer demands the legacy rule from an apartment that bills by tariff, nor a reading from a non-metered flat.
do $$
begin
  if to_regprocedure('public.biz_financial_report(uuid,text,date,date,boolean)') is null or to_regclass('public.biz_change_impact') is null then raise exception 'package 6s must be applied first'; end if;
  if to_regclass('public.biz_change_flat_config') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Request kinds and typed detail (previous and proposed values; append-only) ═══
alter table public.biz_change_requests drop constraint biz_change_requests_kind_check;
alter table public.biz_change_requests add constraint biz_change_requests_kind_check check (kind in ('billing_config', 'water_supply_mode', 'category_policy', 'maintenance_policy', 'water_tariff', 'supplementary_period', 'service_gap_decision', 'approval_rule', 'maintenance_budget', 'budget_outcome', 'flat_config', 'flat_water_mode', 'water_rule', 'water_basis'));
create table public.biz_change_flat_config (
  request_id uuid not null references public.biz_change_requests (id) on delete restrict,
  flat_id uuid not null references public.living_flats (id) on delete restrict,
  chargeable_area numeric(12, 3), eligible boolean not null, flat_type text,
  prev_area numeric, prev_eligible boolean not null, prev_flat_type text,
  source text not null check (source in ('manual', 'import')), batch_id uuid,
  primary key (request_id, flat_id)
);
create table public.biz_change_flat_water_mode (request_id uuid primary key references public.biz_change_requests (id) on delete restrict, flat_id uuid not null references public.living_flats (id) on delete restrict, mode text not null, prev_mode text not null);
create table public.biz_change_water_rule (request_id uuid primary key references public.biz_change_requests (id) on delete restrict, method text not null, rate_per_unit numeric, common_policy text not null, prev_method text, prev_rate numeric, prev_common_policy text);
create table public.biz_change_water_basis (request_id uuid primary key references public.biz_change_requests (id) on delete restrict, basis text not null, legacy_until date, prev_basis text, prev_legacy_until date);
-- what each flat would pay in the effective month, before and after
create table public.biz_change_flat_effects (
  request_id uuid not null references public.biz_change_requests (id) on delete restrict,
  flat_id uuid not null references public.living_flats (id) on delete restrict,
  component text not null check (component in ('maintenance', 'water_fixed')),
  amount_before numeric(20, 3) not null, amount_after numeric(20, 3) not null,
  primary key (request_id, flat_id, component)
);
-- how many periods from the effective month were already published when the change was proposed
create table public.biz_change_published (request_id uuid primary key references public.biz_change_requests (id) on delete restrict, published_periods int not null);
do $$
declare t text;
begin
  foreach t in array array['biz_change_published', 'biz_change_flat_config', 'biz_change_flat_water_mode', 'biz_change_water_rule', 'biz_change_water_basis', 'biz_change_flat_effects'] loop
    execute format('create trigger %I before update or delete on public.%I for each row execute function public.biz_i_forbid_change()', t || '_immutable', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (exists (select 1 from public.biz_change_requests q where q.id = request_id and public.fnd_is_manager(q.apartment_id)))', t || '_manager_read', t);
  end loop;
end $$;

-- ═══ 2. The setters, now gated (same signatures) ═══
create or replace function public.biz_flat_config_set(p_flat uuid, p_from date, p_area numeric, p_eligible boolean, p_flat_type text, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_apt uuid;
begin
  select apartment_id into v_apt from public.living_flats where id = p_flat;
  if v_apt is null then raise exception 'not found' using errcode = 'PT404'; end if;
  perform public.biz_i_gate(v_apt, 'flat_config');
  return public.biz_i_flat_config_write(p_flat, p_from, p_area, p_eligible, p_flat_type, p_reason, 'manual', null);
end $$;
-- no effective date, so it could silently re-price unbilled past months: retired; use a flat_config change request
create or replace function public.biz_set_flat_attributes(p_flat uuid, p_area numeric, p_flat_type text) returns void language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'a flat''s area and type change only through a change request, from a stated month' using errcode = '42501';
end $$;
create or replace function public.biz_water_set_flat_mode(p_apartment uuid, p_flat uuid, p_effective_from date, p_mode text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  perform public.biz_i_gate(p_apartment, 'flat_water_mode');
  if p_effective_from is null or p_effective_from <> date_trunc('month', p_effective_from)::date then raise exception 'a water mode takes effect on the first day of a month' using errcode = '22023'; end if;
  if coalesce(p_mode, '') not in ('metered', 'non_metered') then raise exception 'unknown water mode' using errcode = '22023'; end if;
  if not exists (select 1 from public.living_flats where id = p_flat and apartment_id = p_apartment) then raise exception 'that flat is not in this apartment' using errcode = '22023'; end if;
  perform public.biz_i_water_month_guard(p_apartment, p_effective_from);
  insert into public.biz_water_flat_modes (apartment_id, flat_id, effective_from, mode, reason, created_by) values (p_apartment, p_flat, p_effective_from, p_mode, p_reason, auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'water_flat_mode_set', 'flat', p_flat::text, jsonb_build_object('effective_from', p_effective_from, 'mode', p_mode, 'reason', p_reason));
  return v;
end $$;
create or replace function public.biz_water_set_rule(p_apartment uuid, p_method text, p_rate numeric, p_common_policy text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  perform public.biz_i_gate(p_apartment, 'water_rule');
  insert into public.biz_water_rules (apartment_id, method, rate_per_unit, common_policy, updated_by) values (p_apartment, p_method, p_rate, p_common_policy, auth.uid())
  on conflict (apartment_id) do update set method = excluded.method, rate_per_unit = excluded.rate_per_unit, common_policy = excluded.common_policy, updated_by = excluded.updated_by, updated_at = now();
  perform public.fnd_audit(p_apartment, 'water_rule_set', 'apartment', p_apartment::text, jsonb_build_object('method', p_method, 'rate', p_rate, 'common_policy', p_common_policy));
end $$;
create or replace function public.biz_water_set_billing_basis(p_apartment uuid, p_basis text, p_legacy_until date, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  perform public.biz_i_gate(p_apartment, 'water_basis');
  if coalesce(p_basis, '') not in ('tariff', 'legacy_rule') then raise exception 'the basis is tariff or legacy_rule' using errcode = '22023'; end if;
  if p_legacy_until is not null and (p_basis <> 'tariff' or p_legacy_until <> date_trunc('month', p_legacy_until)::date) then raise exception 'a legacy-until month goes with the tariff basis and is the first of a month' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  perform public.biz_i_water_month_guard(p_apartment, coalesce(p_legacy_until, date '2000-01-01'));
  insert into public.biz_water_config (apartment_id, billing_basis, legacy_until, set_by) values (p_apartment, p_basis, p_legacy_until, auth.uid())
  on conflict (apartment_id) do update set billing_basis = excluded.billing_basis, legacy_until = excluded.legacy_until, set_by = excluded.set_by, set_at = now();
  perform public.fnd_audit(p_apartment, 'water_billing_basis_set', 'apartment', p_apartment::text, jsonb_build_object('basis', p_basis, 'legacy_until', p_legacy_until, 'reason', p_reason));
end $$;

-- ═══ 3. Impact, installation and revalidation (internal) ═══
create function public.biz_i_published_from(p_apartment uuid, p_month date) returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.biz_maint_periods where apartment_id = p_apartment and month >= p_month and status in ('published', 'collection', 'closed')
$$;
create function public.biz_i_config_obligations(p_apartment uuid, p_month date) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('maintenance', public.biz_i_policy_obligation(p_apartment, p_month), 'water_fixed', public.biz_i_water_fixed_obligation(p_apartment, p_month))
$$;
-- per flat and component, before and after (only where a figure exists on either side)
create function public.biz_i_config_effects(p_before jsonb, p_after jsonb) returns table (flat_id uuid, component text, amount_before numeric, amount_after numeric) language sql immutable set search_path = '' as $$
  with l as (
    select (x->>'flat')::uuid f, c, (x->>'amount')::numeric b, 0::numeric a from unnest(array['maintenance', 'water_fixed']) c, jsonb_array_elements(coalesce(p_before->c->'lines', '[]')) x
    union all select (x->>'flat')::uuid, c, 0, (x->>'amount')::numeric from unnest(array['maintenance', 'water_fixed']) c, jsonb_array_elements(coalesce(p_after->c->'lines', '[]')) x)
  select f, c, sum(b), sum(a) from l group by f, c
$$;
-- the judgement: {basis, impact, base, net, note}
create function public.biz_i_config_judge(p_request uuid, p_before jsonb, p_after jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare q public.biz_change_requests; t public.biz_water_tariffs; v_water boolean; v_money boolean; v_elig boolean; v_area boolean; un text[] := '{}'; up numeric; dn numeric; bs numeric; v_basis text;
begin
  select * into q from public.biz_change_requests where id = p_request;
  select * into t from public.biz_water_tariffs where id = public.biz_water_tariff_in_force(q.apartment_id, q.effective_from);
  v_water := t.id is not null or exists (select 1 from public.biz_water_rules where apartment_id = q.apartment_id) or exists (select 1 from public.biz_water_meters where apartment_id = q.apartment_id);
  if q.kind in ('water_rule', 'water_basis') then
    return jsonb_build_object('basis', 'undetermined', 'note', 'the effect depends on water that has not been used or read yet, so it cannot be known in advance'); end if;
  if p_before is null or p_after is null then return jsonb_build_object('basis', 'undetermined', 'note', 'the effect could not be calculated'); end if;
  if q.kind = 'flat_config' then
    v_money := p_before->'maintenance'->>'kind' = 'gap' and p_after->'maintenance'->>'kind' = 'gap';
    if not v_money then return jsonb_build_object('basis', 'undetermined', 'note', 'the maintenance charge of this month is not set by a policy that can be calculated in advance: ' || coalesce(p_after->'maintenance'->>'note', '')); end if;
    select bool_or(d.eligible <> d.prev_eligible), bool_or(d.chargeable_area is distinct from d.prev_area) into v_elig, v_area from public.biz_change_flat_config d where d.request_id = q.id;
    if v_water and (p_before->'water_fixed'->>'kind' = 'ambiguous' or p_after->'water_fixed'->>'kind' = 'ambiguous') then un := un || 'fixed water charges'::text; end if;
    if v_water and v_elig then un := un || 'metered water'::text; end if;
    if t.common_treatment = 'recover' and (v_elig or (v_area and t.common_allocation = 'area')) then un := un || 'common-area water'::text; end if;
    if exists (select 1 from public.biz_maint_charges c join public.biz_maint_periods p on p.id = c.period_id where p.apartment_id = q.apartment_id and p.month >= q.effective_from and p.status in ('draft', 'calculated') and p.period_kind = 'maintenance' and nullif(c.params->>'policy_id', '') is null) then un := un || 'charges entered by hand'::text; end if;
  else
    if p_before->'water_fixed'->>'kind' not in ('gap', 'none') or p_after->'water_fixed'->>'kind' not in ('gap', 'none') then return jsonb_build_object('basis', 'undetermined', 'note', 'the fixed water charge of this month cannot be calculated in advance: ' || coalesce(p_after->'water_fixed'->>'note', '')); end if;
    un := array['metered water of the flat'];
  end if;
  select coalesce(sum(greatest(e.amount_after - e.amount_before, 0)), 0), coalesce(sum(greatest(e.amount_before - e.amount_after, 0)), 0), coalesce(sum(e.amount_before), 0) into up, dn, bs from public.biz_i_config_effects(p_before, p_after) e
   where q.kind = 'flat_config' or e.component = 'water_fixed';
  up := round(up, public.biz_i_digits(q.apartment_id, q.effective_from)); dn := round(dn, public.biz_i_digits(q.apartment_id, q.effective_from));
  v_basis := case when cardinality(un) = 0 then 'exact' else 'partial' end;
  return jsonb_build_object('basis', v_basis, 'impact', greatest(up, dn), 'base', bs, 'net', up - dn,
    'note', 'in ' || to_char(q.effective_from, 'Mon YYYY') || ' flats would pay ' || up || ' more and ' || dn || ' less in all' || case when cardinality(un) > 0 then '; NOT included although it applies: ' || array_to_string(un, ', ') else '' end);
end $$;
-- install the proposed values through the ordinary writers (only inside a what-if or the application of the request: the writers are gated)
create function public.biz_i_config_install(p_request uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare q public.biz_change_requests; d record; v jsonb; v_ref uuid;
begin
  select * into q from public.biz_change_requests where id = p_request;
  perform public.biz_i_gate(q.apartment_id, q.kind);
  if q.kind = 'flat_config' then
    for d in select * from public.biz_change_flat_config where request_id = q.id order by flat_id loop
      if exists (select 1 from public.living_flats where id = d.flat_id and merged_into_flat_id is not null) then raise exception 'a flat merged into another flat cannot be configured' using errcode = '55000'; end if;
      v := public.biz_i_flat_config_write(d.flat_id, q.effective_from, d.chargeable_area, d.eligible, d.flat_type, q.reason, d.source, d.batch_id); v_ref := (v->>'config_id')::uuid;
    end loop;
    update public.biz_maint_periods set status = 'draft' where apartment_id = q.apartment_id and month >= q.effective_from and status = 'calculated';
  elsif q.kind = 'flat_water_mode' then
    select * into d from public.biz_change_flat_water_mode where request_id = q.id; v_ref := public.biz_water_set_flat_mode(q.apartment_id, d.flat_id, q.effective_from, d.mode, q.reason);
  elsif q.kind = 'water_rule' then
    -- the legacy rule has no effective date of its own: it prices every water month not yet published, so the month guard starts at the first unpublished one
    select * into d from public.biz_change_water_rule where request_id = q.id;
    perform public.biz_i_water_month_guard(q.apartment_id, q.effective_from);
    update public.biz_maint_periods set status = 'draft' where apartment_id = q.apartment_id and status = 'calculated';
    perform public.biz_water_set_rule(q.apartment_id, d.method, d.rate_per_unit, d.common_policy); v_ref := q.apartment_id;
  elsif q.kind = 'water_basis' then
    select * into d from public.biz_change_water_basis where request_id = q.id;
    perform public.biz_water_set_billing_basis(q.apartment_id, d.basis, d.legacy_until, q.reason); v_ref := q.apartment_id;
  else raise exception 'not a configuration this function installs' using errcode = '22023'; end if;
  return v_ref;
end $$;
-- run the what-if, record the effects and close the proposing step
create function public.biz_i_config_finish(p_request uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare q public.biz_change_requests; b jsonb; a jsonb; j jsonb; m boolean;
begin
  select * into q from public.biz_change_requests where id = p_request;
  m := q.kind in ('flat_config', 'flat_water_mode');
  if m then b := public.biz_i_config_obligations(q.apartment_id, q.effective_from); end if;
  begin
    perform public.biz_i_config_install(q.id);
    if m then a := public.biz_i_config_obligations(q.apartment_id, q.effective_from); end if;
    perform public.biz_i_rollback_marker();
  exception when sqlstate 'NX001' then null; end;
  j := public.biz_i_config_judge(q.id, b, a);
  if j->>'basis' <> 'undetermined' then
    insert into public.biz_change_flat_effects (request_id, flat_id, component, amount_before, amount_after)
      select q.id, e.flat_id, e.component, e.amount_before, e.amount_after from public.biz_i_config_effects(b, a) e where e.amount_before <> e.amount_after;
  end if;
  insert into public.biz_change_impact (request_id, basis, impact, base, source_month, note)
    values (q.id, j->>'basis', case when j->>'basis' = 'partial' then (j->>'impact')::numeric end, case when j->>'basis' = 'partial' then (j->>'base')::numeric end, q.effective_from, j->>'note');
  perform public.biz_i_finish_request(q.id, (j->>'impact')::numeric, j->>'basis' = 'exact', (j->>'base')::numeric);
  return q.id;
end $$;
-- used by biz_apply_change: {why, known, impact, base}; why is null when the request still holds
create function public.biz_i_config_revalidate(p_request uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare q public.biz_change_requests; b jsonb; a jsonb; j jsonb; m boolean; w text;
begin
  select * into q from public.biz_change_requests where id = p_request;
  m := q.kind in ('flat_config', 'flat_water_mode');
  if q.kind = 'flat_config' then
    if exists (select 1 from public.biz_change_flat_config d left join public.biz_i_flat_basis(q.apartment_id, q.effective_from) f on f.id = d.flat_id where d.request_id = q.id and (f.id is null or (f.sq_ft, not f.excluded_from_billing, f.flat_type) is distinct from (d.prev_area, d.prev_eligible, d.prev_flat_type))) then w := 'the flat''s configuration changed after this was proposed'; end if;
    if w is null and exists (select 1 from public.biz_i_published_from(q.apartment_id, q.effective_from) n where n is distinct from (select r.published_periods from public.biz_change_published r where r.request_id = q.id)) then w := 'bills from the effective month were published after this was proposed'; end if;
  elsif q.kind = 'flat_water_mode' then
    if exists (select 1 from public.biz_change_flat_water_mode d where d.request_id = q.id and d.prev_mode <> public.biz_i_flat_water_mode(d.flat_id, q.effective_from)) then w := 'the flat''s water mode changed after this was proposed'; end if;
  elsif q.kind = 'water_rule' then
    if not exists (select 1 from public.biz_change_water_rule d left join public.biz_water_rules r on r.apartment_id = q.apartment_id where d.request_id = q.id and (d.prev_method, d.prev_rate, d.prev_common_policy) is not distinct from (r.method, r.rate_per_unit, r.common_policy)) then w := 'the water rule changed after this was proposed'; end if;
  elsif not exists (select 1 from public.biz_change_water_basis d left join public.biz_water_config r on r.apartment_id = q.apartment_id where d.request_id = q.id and (d.prev_basis, d.prev_legacy_until) is not distinct from (r.billing_basis, r.legacy_until)) then w := 'the water billing basis changed after this was proposed'; end if;
  if w is not null then return jsonb_build_object('why', w); end if;
  if m then b := public.biz_i_config_obligations(q.apartment_id, q.effective_from); end if;
  begin
    perform public.biz_i_config_install(q.id);
    if m then a := public.biz_i_config_obligations(q.apartment_id, q.effective_from); end if;
    perform public.biz_i_rollback_marker();
  exception when sqlstate 'NX001' then null; when others then return jsonb_build_object('why', 'the change can no longer be applied: ' || left(sqlerrm, 200)); end;
  j := public.biz_i_config_judge(q.id, b, a);
  return jsonb_build_object('known', j->>'basis' = 'exact', 'impact', j->'impact', 'base', j->'base');
end $$;
create function public.biz_i_flat_water_mode(p_flat uuid, p_month date) returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select m.mode from public.biz_water_flat_modes m where m.flat_id = p_flat and m.effective_from <= p_month order by m.effective_from desc limit 1), 'metered')
$$;

-- ═══ 4. Propose functions ═══
-- p_rows: [{flat, area, eligible, type}]; an omitted or empty area or type means unchanged
create function public.biz_i_propose_flat_config(p_apartment uuid, p_from date, p_rows jsonb, p_reason text, p_source text, p_batch uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; r jsonb; o record; v_elig boolean; v_struct boolean; v_n int := 0;
begin
  -- an eligibility change adds or removes a payer, so it is structural; area and type alter amounts only, so they are monetary
  select coalesce(bool_or((x->>'eligible')::boolean is distinct from not f.excluded_from_billing), false) into v_struct from jsonb_array_elements(p_rows) x join public.biz_i_flat_basis(p_apartment, p_from) f on f.id = (x->>'flat')::uuid;
  v := public.biz_i_new_request(p_apartment, 'flat_config', case when v_struct then 'structural' else 'monetary' end, p_from, p_reason);
  for r in select value from jsonb_array_elements(p_rows) loop
    select * into o from public.biz_i_flat_basis(p_apartment, p_from) f where f.id = (r->>'flat')::uuid;
    if o.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
    v_elig := (r->>'eligible')::boolean;
    if v_elig is null then raise exception 'eligible or not eligible is required' using errcode = '22023'; end if;
    if (coalesce(nullif(r->>'area', '')::numeric, o.sq_ft), v_elig, coalesce(nullif(trim(r->>'type'), ''), o.flat_type)) is not distinct from (o.sq_ft, not o.excluded_from_billing, o.flat_type)
       and exists (select 1 from public.biz_flat_config where flat_id = o.id) then raise exception 'nothing would change: those are already the flat''s values in that month' using errcode = '22023'; end if;
    insert into public.biz_change_flat_config values (v, o.id, coalesce(nullif(r->>'area', '')::numeric, o.sq_ft), v_elig, coalesce(nullif(trim(r->>'type'), ''), o.flat_type), o.sq_ft, not o.excluded_from_billing, o.flat_type, p_source, p_batch);
  end loop;
  insert into public.biz_change_published values (v, public.biz_i_published_from(p_apartment, p_from));
  return public.biz_i_config_finish(v);
end $$;
create function public.biz_propose_flat_config(p_flat uuid, p_effective_from date, p_area numeric, p_eligible boolean, p_flat_type text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_apt uuid;
begin
  select apartment_id into v_apt from public.living_flats where id = p_flat;
  if v_apt is null then raise exception 'not found' using errcode = 'PT404'; end if;
  return public.biz_i_propose_flat_config(v_apt, p_effective_from, jsonb_build_array(jsonb_build_object('flat', p_flat, 'area', p_area, 'eligible', p_eligible, 'type', p_flat_type)), p_reason, 'manual', null);
end $$;
create function public.biz_propose_flat_water_mode(p_flat uuid, p_effective_from date, p_mode text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_apt uuid; v_prev text;
begin
  select apartment_id into v_apt from public.living_flats where id = p_flat;
  if v_apt is null then raise exception 'not found' using errcode = 'PT404'; end if;
  v_prev := public.biz_i_flat_water_mode(p_flat, p_effective_from);
  v := public.biz_i_new_request(v_apt, 'flat_water_mode', 'structural', p_effective_from, p_reason);
  if p_mode is not distinct from v_prev then raise exception 'nothing would change: the flat is already % in that month', replace(v_prev, '_', '-') using errcode = '22023'; end if;
  insert into public.biz_change_flat_water_mode values (v, p_flat, coalesce(p_mode, ''), v_prev);
  return public.biz_i_config_finish(v);
end $$;
create function public.biz_propose_water_rule(p_apartment uuid, p_effective_from date, p_method text, p_rate numeric, p_common_policy text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; o public.biz_water_rules;
begin
  select * into o from public.biz_water_rules where apartment_id = p_apartment;
  v := public.biz_i_new_request(p_apartment, 'water_rule', case when (o.method, o.common_policy) is distinct from (p_method, p_common_policy) then 'structural' else 'monetary' end, p_effective_from, p_reason);
  insert into public.biz_change_water_rule values (v, p_method, p_rate, p_common_policy, o.method, o.rate_per_unit, o.common_policy);
  return public.biz_i_config_finish(v);
end $$;
create function public.biz_propose_water_basis(p_apartment uuid, p_effective_from date, p_basis text, p_legacy_until date, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; o public.biz_water_config;
begin
  select * into o from public.biz_water_config where apartment_id = p_apartment;
  v := public.biz_i_new_request(p_apartment, 'water_basis', 'structural', p_effective_from, p_reason);
  insert into public.biz_change_water_basis values (v, p_basis, p_legacy_until, o.billing_basis, o.legacy_until);
  return public.biz_i_config_finish(v);
end $$;

-- ═══ 5. No direct client update of what a flat pays on ═══
create function public.biz_i_guard_flat_billing() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.fnd_money_accounts m where m.apartment_id = old.apartment_id) then
    raise exception 'a flat''s area, billing eligibility and merge change only through a change request' using errcode = '42501'; end if;
  return new;
end $$;
-- the WHEN clause sees the caller's own role; the module's functions run as their owner, so only a direct client write is stopped
create trigger living_flats_billing_guard before update on public.living_flats for each row
  when ((new.sq_ft, new.excluded_from_billing, new.merged_into_flat_id) is distinct from (old.sq_ft, old.excluded_from_billing, old.merged_into_flat_id) and current_user in ('authenticated', 'anon'))
  execute function public.biz_i_guard_flat_billing();

-- ═══ 6. Re-issued: flat import, apply and water readiness ═══
create or replace function public.biz_import_confirm(p_batch uuid, p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare b public.biz_import_batches; r record; v_flat uuid; v_block uuid; v_new int := 0; v_cfg int := 0; v_blocks int := 0; v_res int := 0; v_out jsonb; v_cur int; v_dup uuid; v_old record; v_chg jsonb := '[]'::jsonb; v_req uuid;
begin
  select * into b from public.biz_import_batches where id = p_batch for update;
  if b.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(b.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_key is null or length(trim(p_key)) < 8 then raise exception 'an idempotency key of at least 8 characters is required' using errcode = '22023'; end if;
  if b.status = 'confirmed' then
    if b.confirm_key = p_key then return b.result || jsonb_build_object('replayed', true); end if;
    raise exception 'this import was already confirmed' using errcode = '55000';
  end if;
  if b.status <> 'staged' then raise exception 'this import was discarded' using errcode = '55000'; end if;
  if b.error_count > 0 then raise exception 'the file still has % rows with errors; correct the file and stage it again', b.error_count using errcode = '55000'; end if;
  select id into v_dup from public.biz_import_batches where apartment_id = b.apartment_id and kind = b.kind and checksum = b.checksum and status = 'confirmed' and id <> b.id limit 1;
  if v_dup is not null then raise exception 'this exact file was already imported' using errcode = '23505'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || b.apartment_id::text, 0));
  if b.kind = 'flats' then
    for r in select row_no, normalized as n from public.biz_import_rows where batch_id = b.id order by row_no loop
      select id into v_flat from public.living_flats where apartment_id = b.apartment_id and lower(flat_no) = lower(r.n->>'flat_no');
      if v_flat is null then
        v_block := null;
        if r.n->>'block' is not null then
          select id into v_block from public.fnd_blocks where apartment_id = b.apartment_id and lower(code) = lower(r.n->>'block');
          if v_block is null then v_block := public.biz_add_block(b.apartment_id, r.n->>'block', r.n->>'block'); v_blocks := v_blocks + 1; end if;
        end if;
        v_flat := public.biz_add_flat(b.apartment_id, r.n->>'flat_no', v_block, null, null); v_new := v_new + 1;
      else
        -- an EXISTING flat is never rewritten by an import: a difference is proposed (a blank cell means unchanged)
        select * into v_old from public.biz_i_flat_basis(b.apartment_id, b.effective_from) x where x.id = v_flat;
        if (coalesce(nullif(r.n->>'chargeable_area', '')::numeric, v_old.sq_ft), (r.n->>'eligible')::boolean, coalesce(r.n->>'flat_type', v_old.flat_type)) is distinct from (v_old.sq_ft, not v_old.excluded_from_billing, v_old.flat_type) then
          v_chg := v_chg || jsonb_build_object('flat', v_flat, 'area', nullif(r.n->>'chargeable_area', ''), 'eligible', (r.n->>'eligible')::boolean, 'type', r.n->>'flat_type');
        end if;
        continue;
      end if;
      perform public.biz_i_flat_config_write(v_flat, b.effective_from, nullif(r.n->>'chargeable_area', '')::numeric, (r.n->>'eligible')::boolean, r.n->>'flat_type', 'Imported from ' || b.source_name, 'import', b.id);
      v_cfg := v_cfg + 1;
    end loop;
    if jsonb_array_length(v_chg) > 0 then v_req := public.biz_i_propose_flat_config(b.apartment_id, b.effective_from, v_chg, left('Imported from ' || b.source_name, 300), 'import', b.id); end if;
  else
    for r in select row_no, normalized as n from public.biz_import_rows where batch_id = b.id order by row_no loop
      select id into v_flat from public.living_flats where apartment_id = b.apartment_id and lower(flat_no) = lower(r.n->>'flat_no');
      insert into public.biz_expected_residents (apartment_id, flat_id, email, full_name, relationship, responsible, batch_id, created_by)
      values (b.apartment_id, v_flat, r.n->>'email', r.n->>'full_name', r.n->>'relationship', (r.n->>'responsible')::boolean, b.id, auth.uid()) on conflict do nothing;
      get diagnostics v_cur = row_count; v_res := v_res + v_cur;
    end loop;
  end if;
  v_out := jsonb_build_object('flats_created', v_new, 'blocks_created', v_blocks, 'configurations_added', v_cfg, 'changes_proposed', jsonb_array_length(v_chg), 'change_request_id', v_req, 'residents_expected', v_res, 'replayed', false);
  update public.biz_import_batches set status = 'confirmed', confirm_key = p_key, result = v_out, confirmed_by = auth.uid(), confirmed_at = now() where id = b.id;
  perform public.fnd_audit(b.apartment_id, 'import_confirmed', 'import_batch', b.id::text, v_out || jsonb_build_object('kind', b.kind));
  return v_out;
end $$;
create or replace function public.biz_apply_change(p_request uuid, p_confirm boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare q public.biz_change_requests; rule jsonb; d1 public.biz_change_billing_config; d3 public.biz_change_category_policy; d2 public.biz_change_supply_mode; d4 public.biz_change_maintenance_policy; d5 public.biz_change_water_tariff; d6 public.biz_change_supplementary; d7 public.biz_change_gap_decision; d8 public.biz_change_approval_rule;
  v_result uuid; v_imp numeric; v_known boolean; v_base numeric; v_extra boolean; v_why text; v_rates jsonb; v_slabs jsonb; v_cslabs jsonb; v_old jsonb; v_new jsonb; v_prev public.biz_maintenance_policies; v_rule_id uuid; r record; v_rb numeric; v_chk jsonb;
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
    elsif q.kind in ('flat_config', 'flat_water_mode', 'water_rule', 'water_basis') then
      v_chk := public.biz_i_config_revalidate(q.id); v_why := v_chk->>'why'; v_known := coalesce((v_chk->>'known')::boolean, false); v_imp := (v_chk->>'impact')::numeric; v_base := (v_chk->>'base')::numeric;
    else v_known := coalesce(q.impact_known, false); v_imp := q.impact_amount; v_base := q.impact_base; end if;
    if v_why is null and q.kind in ('maintenance_policy', 'service_gap_decision', 'budget_outcome', 'flat_config', 'flat_water_mode', 'water_rule', 'water_basis') then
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
      elsif q.kind in ('flat_config', 'flat_water_mode', 'water_rule', 'water_basis') then
        v_result := public.biz_i_config_install(q.id);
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
create or replace function public.biz_water_readiness(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_month date; per public.biz_maint_periods; rl public.biz_water_rules; items jsonb := '[]'::jsonb; r record; v_cost numeric; v_units numeric; v_est int; v_n int; v_legacy boolean;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_month is null then raise exception 'a month is required' using errcode = '22023'; end if;
  v_month := date_trunc('month', p_month)::date;
  select * into per from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'water' and month = v_month order by seq desc limit 1;
  if per.id is null then items := items || jsonb_build_object('code', 'period_missing', 'severity', 'blocker', 'message', 'The water period for this month has not been opened.');
  elsif per.status not in ('draft', 'calculated') then items := items || jsonb_build_object('code', 'period_closed', 'severity', 'info', 'message', 'This water period is already ' || per.status || '; it can no longer be prepared.'); end if;
  select * into rl from public.biz_water_rules where apartment_id = p_apartment;
  v_legacy := public.biz_water_basis_for(p_apartment, v_month) = 'legacy_rule';
  if v_legacy and rl.apartment_id is null then items := items || jsonb_build_object('code', 'rule_missing', 'severity', 'blocker', 'message', 'The water billing rule is not configured.'); end if;
  select count(*) into v_n from public.biz_i_flat_basis(p_apartment, v_month) f where f.apartment_id = p_apartment and not f.excluded_from_billing and f.merged_into_flat_id is null;
  if v_n = 0 then items := items || jsonb_build_object('code', 'no_billable_flats', 'severity', 'blocker', 'message', 'The apartment has no billable flats.'); end if;
  for r in select f.id, f.flat_no from public.biz_i_flat_basis(p_apartment, v_month) f where f.apartment_id = p_apartment and not f.excluded_from_billing and f.merged_into_flat_id is null
             and not exists (select 1 from public.biz_water_readings rd join public.biz_water_meters m on m.id = rd.meter_id where m.flat_id = f.id and rd.month = v_month) and not public.biz_i_flat_fault_excused(f.id, v_month)
             and (v_legacy or coalesce((select m.mode from public.biz_water_flat_modes m where m.flat_id = f.id and m.effective_from <= v_month order by m.effective_from desc limit 1), 'metered') = 'metered') order by f.flat_no, f.id loop
    items := items || jsonb_build_object('code', 'reading_missing', 'severity', 'blocker', 'flat_id', r.id, 'flat_no', r.flat_no,
      'has_meter', exists (select 1 from public.biz_water_meters m where m.flat_id = r.id and m.installed_on <= (v_month + interval '1 month - 1 day')::date and (m.removed_on is null or m.removed_on >= v_month)),
      'message', 'No water reading for flat ' || r.flat_no || '.');
  end loop;
  for r in select m.id, m.serial, m.scope from public.biz_water_meters m where m.apartment_id = p_apartment and m.scope in ('flat', 'common') and m.installed_on <= (v_month + interval '1 month - 1 day')::date and (m.removed_on is null or m.removed_on >= v_month)
             and not exists (select 1 from public.biz_water_readings rd where rd.meter_id = m.id and rd.month = v_month) and not public.biz_i_meter_fault_excused(m.id, v_month) and (m.scope = 'common' or m.flat_id is null or exists (select 1 from public.biz_water_readings x join public.biz_water_meters y on y.id = x.meter_id where y.flat_id = m.flat_id and x.month = v_month)) order by m.serial loop
    items := items || jsonb_build_object('code', 'meter_reading_missing', 'severity', 'blocker', 'meter_id', r.id, 'serial', r.serial, 'scope', r.scope, 'message', 'The in-service ' || r.scope || ' meter ' || r.serial || ' has no reading for this month.');
  end loop;
  for r in select m.serial from public.biz_water_meters m where m.apartment_id = p_apartment and m.scope = 'flat' and public.biz_i_meter_fault_excused(m.id, v_month) and not exists (select 1 from public.biz_water_readings rd where rd.meter_id = m.id and rd.month = v_month) order by m.serial loop
    items := items || jsonb_build_object('code', 'meter_fault_estimate', 'severity', 'warning', 'serial', r.serial, 'message', 'Meter ' || r.serial || ' is a confirmed faulty meter: it has no reading and its water charge is estimated under the broken-meter policy.');
  end loop;
  select coalesce(sum(r2.closing - r2.opening), 0), count(*) filter (where r2.estimated) into v_units, v_est from public.biz_water_readings r2 join public.biz_water_meters m on m.id = r2.meter_id where m.apartment_id = p_apartment and m.scope = 'flat' and r2.month = v_month;
  if not exists (select 1 from jsonb_array_elements(items) i where i->>'code' = 'reading_missing') and v_units <= 0 and (v_legacy or exists (select 1 from public.biz_water_meters m where m.apartment_id = p_apartment and m.scope = 'flat')) then items := items || jsonb_build_object('code', 'no_consumption', 'severity', 'blocker', 'message', 'No water consumption was recorded for the month.'); end if;
  select coalesce(sum(cost), 0) into v_cost from public.biz_water_supply_entries where apartment_id = p_apartment and month = v_month;
  if v_cost <= 0 and ((v_legacy and rl.method = 'cost_recovery') or (not v_legacy and exists (select 1 from public.biz_water_tariffs x where x.id = public.biz_water_tariff_in_force(p_apartment, v_month) and x.method = 'cost_recovery'))) then items := items || jsonb_build_object('code', 'cost_missing', 'severity', 'blocker', 'message', 'No water supply cost was recorded for the month.'); end if;
  if exists (select 1 from public.biz_water_expense_links l join public.biz_recovery_schedules s on s.expense_id = l.expense_id and s.status in ('active', 'completed') where l.apartment_id = p_apartment and l.month = v_month) then
    items := items || jsonb_build_object('code', 'double_recovery', 'severity', 'blocker', 'message', 'An expense linked to water billing also has a maintenance recovery schedule.'); end if;
  if v_est > 0 then items := items || jsonb_build_object('code', 'estimated_readings', 'severity', 'warning', 'count', v_est, 'message', v_est || ' reading(s) are estimates.'); end if;
  return jsonb_build_object('ready', not exists (select 1 from jsonb_array_elements(items) i where i->>'severity' = 'blocker'), 'period_id', per.id, 'period_status', per.status, 'items', items);
end $$;

-- ═══ 7. Views and privileges ═══
create view public.biz_v_change_details with (security_barrier = true) as
  select q.id as request_id, q.apartment_id, x.subject, x.field, x.previous, x.proposed from public.biz_change_requests q
  join lateral (
    select f.flat_no as subject, y.field, y.previous, y.proposed from public.biz_change_flat_config d join public.living_flats f on f.id = d.flat_id,
      lateral (values ('area', d.prev_area::text, d.chargeable_area::text), ('eligible', d.prev_eligible::text, d.eligible::text), ('flat_type', d.prev_flat_type, d.flat_type)) y(field, previous, proposed)
     where d.request_id = q.id and y.previous is distinct from y.proposed
    union all select f.flat_no, 'water_mode', d.prev_mode, d.mode from public.biz_change_flat_water_mode d join public.living_flats f on f.id = d.flat_id where d.request_id = q.id
    union all select null, y.field, y.previous, y.proposed from public.biz_change_water_rule d, lateral (values ('method', d.prev_method, d.method), ('rate', d.prev_rate::text, d.rate_per_unit::text), ('common_policy', d.prev_common_policy, d.common_policy)) y(field, previous, proposed)
     where d.request_id = q.id and y.previous is distinct from y.proposed
    union all select null, y.field, y.previous, y.proposed from public.biz_change_water_basis d, lateral (values ('billing_basis', d.prev_basis, d.basis), ('legacy_until', d.prev_legacy_until::text, d.legacy_until::text)) y(field, previous, proposed)
     where d.request_id = q.id and y.previous is distinct from y.proposed
  ) x on true where public.fnd_is_manager(q.apartment_id);
create view public.biz_v_change_flat_effects with (security_barrier = true) as
  select e.request_id, q.apartment_id, e.flat_id, f.flat_no, e.component, e.amount_before, e.amount_after from public.biz_change_flat_effects e join public.biz_change_requests q on q.id = e.request_id join public.living_flats f on f.id = e.flat_id where public.fnd_is_manager(q.apartment_id);
-- the dashboard counted change requests with a status that does not exist ('pending'), so requests waiting for a decision (or approved and waiting to be applied) were never shown
create or replace view public.biz_v_apartment_dashboard with (security_barrier = true) as
  select a.id as apartment_id, public.biz_apartment_today(a.id) as today,
         coalesce((select sum(balance) from public.biz_v_bank_cash_fund_balances x where x.apartment_id = a.id and x.account = 'BANK'), 0) as bank_balance,
         coalesce((select sum(balance) from public.biz_v_bank_cash_fund_balances x where x.apartment_id = a.id and x.account = 'CASH'), 0) as cash_balance,
         coalesce((select jsonb_agg(jsonb_build_object('fund', x.fund, 'kind', x.fund_kind, 'balance', x.balance) order by x.fund) from (select fund, fund_kind, sum(balance) as balance from public.biz_v_bank_cash_fund_balances y where y.apartment_id = a.id group by fund, fund_kind) x), '[]') as funds,
         coalesce((select sum(d.total) from public.biz_v_bill_dues d where d.apartment_id = a.id and d.dues_bucket = 'current'), 0) as current_billed,
         coalesce((select sum(d.paid) from public.biz_v_bill_dues d where d.apartment_id = a.id and d.dues_bucket = 'current'), 0) as current_collected,
         coalesce((select sum(d.outstanding) from public.biz_v_bill_dues d where d.apartment_id = a.id and d.dues_bucket = 'current'), 0) as current_outstanding,
         coalesce((select sum(d.outstanding) from public.biz_v_bill_dues d where d.apartment_id = a.id and d.dues_bucket = 'previous'), 0) as previous_outstanding,
         coalesce((select sum(d.outstanding) from public.biz_v_bill_dues d where d.apartment_id = a.id and d.due_status = 'overdue'), 0) as overdue_outstanding,
         coalesce((select count(*) from public.biz_v_bill_dues d where d.apartment_id = a.id and d.due_status = 'overdue'), 0) as overdue_bills,
         coalesce((select sum(case e.side when 'credit' then e.amount else -e.amount end) from public.fnd_ledger_entries e join public.fnd_ledger_accounts l on l.id = e.account_id where e.apartment_id = a.id and l.type = 'income'), 0) as income_total,
         coalesce((select sum(case e.side when 'debit' then e.amount else -e.amount end) from public.fnd_ledger_entries e join public.fnd_ledger_accounts l on l.id = e.account_id where e.apartment_id = a.id and l.type = 'expense'), 0) as expenditure_total,
         coalesce((select sum(balance) from public.biz_v_receivables_payables r where r.apartment_id = a.id and r.account = 'VENDOR_PAYABLE'), 0) as vendor_liabilities,
         coalesce((select sum(balance) from public.biz_v_receivables_payables r where r.apartment_id = a.id and r.account = 'REIMBURSEMENT_PAYABLE'), 0) as reimbursement_liabilities,
         coalesce((select sum(balance) from public.biz_v_receivables_payables r where r.apartment_id = a.id and r.account = 'RESIDENT_ADVANCE'), 0) as resident_advances,
         coalesce((select sum(i.amount) from public.biz_recovery_instalments i where i.apartment_id = a.id and i.status = 'scheduled'), 0) as recovery_scheduled,
         coalesce((select sum(i.amount) from public.biz_recovery_instalments i where i.apartment_id = a.id and i.status = 'published'), 0) as recovery_billed,
         coalesce((select sum(x.recovery_pending) from public.biz_v_expense_management x where x.apartment_id = a.id and x.recovery_decision = 'recover' and x.status = 'recognised' and x.recovery_schedule_missing), 0) as recovery_unscheduled,
         coalesce((select count(*) from public.biz_change_requests q where q.apartment_id = a.id and q.status in ('proposed', 'approved')), 0) as pending_change_requests,
         coalesce((select count(*) from public.biz_v_expense_management x where x.apartment_id = a.id and x.status in ('submitted', 'approved')), 0) as pending_expense_approvals,
         (select row_to_json(h)::jsonb - 'apartment_id' from public.biz_v_meter_health h where h.apartment_id = a.id) as meter_health
    from public.living_apartments a where public.fnd_is_manager(a.id);
do $$
declare f record; v text;
begin
  foreach v in array array['biz_v_change_details', 'biz_v_change_flat_effects'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('biz_i_published_from', 'biz_i_config_obligations', 'biz_i_config_effects', 'biz_i_config_judge', 'biz_i_config_install', 'biz_i_config_finish', 'biz_i_config_revalidate', 'biz_i_flat_water_mode', 'biz_i_propose_flat_config', 'biz_i_guard_flat_billing', 'biz_propose_flat_config', 'biz_propose_flat_water_mode', 'biz_propose_water_rule', 'biz_propose_water_basis') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname like 'biz\_propose\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  if has_table_privilege('authenticated', 'public.biz_change_flat_config', 'INSERT, UPDATE, DELETE') or has_function_privilege('authenticated', 'public.biz_i_config_install(uuid)', 'EXECUTE') then raise exception 'unexpected privileges'; end if;
end $$;
