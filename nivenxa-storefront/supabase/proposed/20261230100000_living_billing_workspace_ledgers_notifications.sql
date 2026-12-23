-- NIVENXA Living, package 6p (LOCAL / UNAPPLIED): unified Monthly Billing workspace, apartment dashboard, flat financial ledger, resident in-app notification centre.
-- Requires 6o (and every earlier package). Adds NO change to any earlier function or view. Nothing here posts a financial entry by itself: publication still goes through biz_publish_period
-- (one call per applicable period, in ONE transaction); notifications are written by separate functions so a notification failure can never corrupt a publication.

-- ═══ 1. Workspace progress, calculation fingerprints, publications ═══
create table public.biz_billing_steps (
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  month date not null check (month = date_trunc('month', month)::date),
  step text not null check (step in ('common_maintenance', 'meter_readings', 'water_supply')),
  status text not null check (status in ('in_progress', 'complete')),
  inputs_hash text,
  note text check (note is null or length(note) <= 500),
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  primary key (apartment_id, month, step),
  check ((status = 'complete') = (inputs_hash is not null))
);
create table public.biz_billing_calculations (
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  month date not null,
  kind text not null check (kind in ('maintenance', 'water')),
  period_id uuid not null,
  inputs_hash text not null,
  calculated_by uuid not null,
  calculated_at timestamptz not null default now(),
  primary key (apartment_id, month, kind),
  foreign key (period_id, apartment_id) references public.biz_maint_periods (id, apartment_id) on delete restrict
);
create table public.biz_billing_publications (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  month date not null,
  idem_key text not null check (length(idem_key) between 8 and 120),
  maintenance_period_id uuid,
  water_period_id uuid,
  flats int not null,
  maintenance_total numeric(20, 3) not null,
  water_total numeric(20, 3) not null,
  published_by uuid not null,
  published_at timestamptz not null default now(),
  unique (apartment_id, idem_key)
);
create trigger biz_billing_publications_no_change before update or delete on public.biz_billing_publications for each row execute function public.biz_i_forbid_change();

-- ═══ 2. Input fingerprints (what a calculation depends on) ═══
-- part: 'maintenance' | 'readings' | 'supply'. Any change to a dependent row changes the fingerprint, so a calculation made before the change is stale.
create function public.biz_i_billing_inputs_hash(p_apartment uuid, p_month date, p_part text) returns text language plpgsql stable security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; j jsonb;
begin
  if p_part = 'maintenance' then
    j := jsonb_build_object(
      'charges', (select coalesce(jsonb_agg(to_jsonb(c) - 'created_at' order by c.id), '[]') from public.biz_maint_charges c join public.biz_maint_periods p on p.id = c.period_id where p.apartment_id = p_apartment and p.month = v_month and p.period_kind = 'maintenance' and p.seq = 1),
      'consumption', (select coalesce(jsonb_agg(to_jsonb(c) order by c.flat_id), '[]') from public.biz_maint_consumption_inputs c join public.biz_maint_periods p on p.id = c.period_id where p.apartment_id = p_apartment and p.month = v_month and p.period_kind = 'maintenance' and p.seq = 1),
      'instalments', (select coalesce(jsonb_agg(jsonb_build_array(i.id, i.amount, i.status) order by i.id), '[]') from public.biz_recovery_instalments i where i.apartment_id = p_apartment and i.cycle_month = v_month and i.status in ('scheduled', 'published')),
      'flats', (select coalesce(jsonb_agg(jsonb_build_array(f.id, f.flat_no, f.sq_ft, f.excluded_from_billing, f.merged_into_flat_id) order by f.id), '[]') from public.living_flats f where f.apartment_id = p_apartment),
      'attributes', (select coalesce(jsonb_agg(to_jsonb(a) order by to_jsonb(a)::text), '[]') from public.biz_flat_attributes a where a.apartment_id = p_apartment),
      'policies', (select coalesce(jsonb_agg(to_jsonb(a) order by to_jsonb(a)::text), '[]') from public.biz_maintenance_policies a where a.apartment_id = p_apartment),
      'skipped', (select coalesce(jsonb_agg(to_jsonb(a) order by to_jsonb(a)::text), '[]') from public.biz_period_skipped_service a join public.biz_maint_periods p on p.id = a.period_id where a.apartment_id = p_apartment and p.month = v_month));
  elsif p_part = 'readings' then
    j := jsonb_build_object(
      'meters', (select coalesce(jsonb_agg(jsonb_build_array(m.id, m.scope, m.flat_id, m.installed_on, m.removed_on) order by m.id), '[]') from public.biz_water_meters m where m.apartment_id = p_apartment),
      'readings', (select coalesce(jsonb_agg(jsonb_build_array(r.meter_id, r.opening, r.closing, r.estimated) order by r.meter_id), '[]') from public.biz_water_readings r where r.apartment_id = p_apartment and r.month = v_month),
      'faults', (select coalesce(jsonb_agg(jsonb_build_array(f.id, f.status, f.baseline_amount) order by f.id), '[]') from public.biz_meter_faults f where f.apartment_id = p_apartment),
      'mappings', (select coalesce(jsonb_agg(to_jsonb(a) order by to_jsonb(a)::text), '[]') from public.biz_water_meter_mappings a where a.apartment_id = p_apartment));
  elsif p_part = 'supply' then
    j := jsonb_build_object(
      'supply', (select coalesce(jsonb_agg(jsonb_build_array(s.id, s.quantity, s.cost) order by s.id), '[]') from public.biz_water_supply_entries s where s.apartment_id = p_apartment and s.month = v_month),
      'rule', (select coalesce(to_jsonb(r), '{}') from public.biz_water_rules r where r.apartment_id = p_apartment),
      'tariffs', (select coalesce(jsonb_agg(t.id order by t.id), '[]') from public.biz_water_tariffs t where t.apartment_id = p_apartment),
      'modes', (select coalesce(jsonb_agg(to_jsonb(a) order by to_jsonb(a)::text), '[]') from public.biz_water_flat_modes a where a.apartment_id = p_apartment),
      'common', (select coalesce(jsonb_agg(to_jsonb(a) order by to_jsonb(a)::text), '[]') from public.biz_water_common_estimates a where a.apartment_id = p_apartment and a.month = v_month),
      'links', (select coalesce(jsonb_agg(to_jsonb(a) order by to_jsonb(a)::text), '[]') from public.biz_water_expense_links a where a.apartment_id = p_apartment and a.month = v_month));
  else raise exception 'unknown part' using errcode = '22023'; end if;
  return encode(sha256(convert_to(j::text, 'UTF8')), 'hex');
end $$;

-- ═══ 3. The workspace state (one call returns everything the screen needs) ═══
create function public.biz_billing_workspace(p_apartment uuid, p_month date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  pm public.biz_maint_periods; pw public.biz_maint_periods;
  mr jsonb; wr jsonb; items_m jsonb; items_w jsonb; su jsonb := '[]'::jsonb;
  v_water boolean; steps jsonb := '[]'::jsonb; st public.biz_billing_steps;
  h_m text; h_r text; h_s text; cm public.biz_billing_calculations; cw public.biz_billing_calculations;
  v_cm text; v_cw text; v_blk int; v_cur text; k text; v_state text; v_snap jsonb;
  v_pub_blockers jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_month is null then raise exception 'a month is required' using errcode = '22023'; end if;
  select * into pm from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'maintenance' and month = v_month and seq = 1;
  select * into pw from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'water' and month = v_month and seq = 1;
  -- the water steps exist only for an apartment that uses water billing (a rule, a tariff, a meter, a source or an opened water period)
  v_water := pw.id is not null or exists (select 1 from public.biz_water_rules where apartment_id = p_apartment) or exists (select 1 from public.biz_water_tariffs where apartment_id = p_apartment)
             or exists (select 1 from public.biz_water_meters where apartment_id = p_apartment) or exists (select 1 from public.biz_water_sources where apartment_id = p_apartment);
  h_m := public.biz_i_billing_inputs_hash(p_apartment, v_month, 'maintenance');
  h_r := public.biz_i_billing_inputs_hash(p_apartment, v_month, 'readings');
  h_s := public.biz_i_billing_inputs_hash(p_apartment, v_month, 'supply');
  mr := public.biz_maintenance_readiness(p_apartment, v_month);
  items_m := coalesce(mr->'items', '[]');
  if v_water then wr := public.biz_water_readiness(p_apartment, v_month); items_w := coalesce(wr->'items', '[]'); su := public.biz_water_setup_issues(p_apartment, v_month); else items_w := '[]'; end if;
  select * into cm from public.biz_billing_calculations where apartment_id = p_apartment and month = v_month and kind = 'maintenance';
  select * into cw from public.biz_billing_calculations where apartment_id = p_apartment and month = v_month and kind = 'water';

  -- calculation state: none | fresh | stale | unknown (calculated outside the workspace) | published
  v_cm := case when pm.id is null then 'not_opened' when pm.status in ('published', 'collection', 'closed') then 'published' when pm.status <> 'calculated' then 'none'
               when cm.inputs_hash is null then 'unknown' when cm.inputs_hash = h_m and cm.period_id = pm.id then 'fresh' else 'stale' end;
  v_cw := case when not v_water then 'not_applicable' when pw.id is null then 'not_opened' when pw.status in ('published', 'collection', 'closed') then 'published' when pw.status <> 'calculated' then 'none'
               when cw.inputs_hash is null then 'unknown' when cw.inputs_hash = h_r || h_s and cw.period_id = pw.id then 'fresh' else 'stale' end;

  -- step 1: common maintenance
  select * into st from public.biz_billing_steps where apartment_id = p_apartment and month = v_month and step = 'common_maintenance';
  select count(*) into v_blk from jsonb_array_elements(items_m) i where i->>'severity' = 'blocker';
  steps := steps || jsonb_build_object('step', 'common_maintenance', 'order', 1, 'applicable', true, 'marked', st.status, 'marked_at', st.updated_at, 'stale', coalesce(st.status = 'complete' and st.inputs_hash is distinct from h_m, false),
    'blockers', v_blk, 'items', items_m, 'needs_period', pm.id is null);
  if v_water then
    select * into st from public.biz_billing_steps where apartment_id = p_apartment and month = v_month and step = 'meter_readings';
    select count(*) into v_blk from jsonb_array_elements(items_w) i where i->>'severity' = 'blocker' and i->>'code' in ('reading_missing', 'meter_reading_missing', 'no_consumption');
    steps := steps || jsonb_build_object('step', 'meter_readings', 'order', 2, 'applicable', true, 'marked', st.status, 'marked_at', st.updated_at, 'stale', coalesce(st.status = 'complete' and st.inputs_hash is distinct from h_r, false),
      'blockers', v_blk, 'items', (select coalesce(jsonb_agg(i), '[]') from jsonb_array_elements(items_w) i where i->>'code' in ('reading_missing', 'meter_reading_missing', 'no_consumption', 'meter_fault_estimate', 'estimated_readings'))
      || (select coalesce(jsonb_agg(jsonb_build_object('code', 'utility_estimate_available', 'severity', 'info', 'fault_id', u.id, 'meter_id', u.meter_id, 'message', 'The meter is a confirmed broken ' || m.scope || ' meter: its authorised estimate of ' || u.est_units || ' units can be entered as an estimated reading.')), '[]') from public.biz_utility_meter_faults u join public.biz_water_meters m on m.id = u.meter_id where u.apartment_id = p_apartment and u.status = 'confirmed' and not exists (select 1 from public.biz_water_readings r where r.meter_id = u.meter_id and r.month = v_month)), 'needs_period', pw.id is null);
    select * into st from public.biz_billing_steps where apartment_id = p_apartment and month = v_month and step = 'water_supply';
    select count(*) into v_blk from jsonb_array_elements(items_w) i where i->>'severity' = 'blocker' and i->>'code' in ('cost_missing', 'double_recovery');
    v_blk := v_blk + jsonb_array_length(su) - (select count(*) from jsonb_array_elements(su) i where i->>'code' = 'reading_missing');
    steps := steps || jsonb_build_object('step', 'water_supply', 'order', 3, 'applicable', true, 'marked', st.status, 'marked_at', st.updated_at, 'stale', coalesce(st.status = 'complete' and st.inputs_hash is distinct from h_s, false),
      'blockers', v_blk, 'items', (select coalesce(jsonb_agg(i), '[]') from jsonb_array_elements(items_w) i where i->>'code' in ('cost_missing', 'double_recovery')) || (select coalesce(jsonb_agg(i), '[]') from jsonb_array_elements(su) i where i->>'code' <> 'reading_missing'), 'needs_period', pw.id is null);
  end if;

  -- publication blockers: every applicable period must be calculated from the CURRENT inputs
  if v_cm = 'not_opened' or v_cm = 'none' then v_pub_blockers := v_pub_blockers || jsonb_build_object('code', 'maintenance_not_calculated', 'message', 'The maintenance bills have not been calculated.'); end if;
  if v_cm in ('stale', 'unknown') then v_pub_blockers := v_pub_blockers || jsonb_build_object('code', 'maintenance_stale', 'message', 'The maintenance bills were calculated before the inputs changed (or outside this workspace). Recalculate.'); end if;
  if v_water and v_cw in ('not_opened', 'none') then v_pub_blockers := v_pub_blockers || jsonb_build_object('code', 'water_not_calculated', 'message', 'The water bills have not been calculated.'); end if;
  if v_water and v_cw in ('stale', 'unknown') then v_pub_blockers := v_pub_blockers || jsonb_build_object('code', 'water_stale', 'message', 'The water bills were calculated before a reading, cost, rate or mapping changed (or outside this workspace). Recalculate.'); end if;
  if v_cm = 'published' and (not v_water or v_cw = 'published') then v_pub_blockers := v_pub_blockers || jsonb_build_object('code', 'already_published', 'message', 'This month has already been published.'); end if;
  select jsonb_build_object('total_cost', s.total_cost, 'recoverable', s.recoverable, 'gap', s.gap, 'common_units', s.common_units, 'estimated_readings', s.estimated_readings, 'rule', s.rule) into v_snap from public.biz_water_period_snapshots s where s.period_id = pw.id;

  return jsonb_build_object('month', v_month, 'water_applicable', v_water, 'steps', steps,
    'maintenance', jsonb_build_object('period_id', pm.id, 'period_status', pm.status, 'calculation', v_cm, 'calculated_at', cm.calculated_at),
    'water', jsonb_build_object('period_id', pw.id, 'period_status', pw.status, 'calculation', v_cw, 'calculated_at', cw.calculated_at, 'snapshot', v_snap),
    'publish_blockers', v_pub_blockers,
    'can_publish', jsonb_array_length(v_pub_blockers) = 0 and (v_cm = 'fresh' or v_cm = 'published') and (not v_water or v_cw in ('fresh', 'published')) and not (v_cm = 'published' and (not v_water or v_cw = 'published')));
end $$;

create function public.biz_billing_step_set(p_apartment uuid, p_month date, p_step text, p_status text, p_note text default null) returns void language plpgsql security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; w jsonb; s jsonb; v_hash text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_step not in ('common_maintenance', 'meter_readings', 'water_supply') or p_status not in ('in_progress', 'complete', 'reset') then raise exception 'unknown step or status' using errcode = '22023'; end if;
  if p_status = 'reset' then delete from public.biz_billing_steps where apartment_id = p_apartment and month = v_month and step = p_step; return; end if;
  w := public.biz_billing_workspace(p_apartment, v_month);
  select x into s from jsonb_array_elements(w->'steps') x where x->>'step' = p_step;
  if s is null then raise exception 'that step does not apply to this apartment' using errcode = '55000'; end if;
  if p_status = 'complete' and (s->>'blockers')::int > 0 then raise exception 'resolve the items blocking this step before marking it complete' using errcode = '55000'; end if;
  v_hash := case p_status when 'complete' then public.biz_i_billing_inputs_hash(p_apartment, v_month, case p_step when 'common_maintenance' then 'maintenance' when 'meter_readings' then 'readings' else 'supply' end) end;
  insert into public.biz_billing_steps (apartment_id, month, step, status, inputs_hash, note, updated_by) values (p_apartment, v_month, p_step, p_status, v_hash, p_note, auth.uid())
  on conflict (apartment_id, month, step) do update set status = excluded.status, inputs_hash = excluded.inputs_hash, note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
end $$;

-- ═══ 4. Calculate (opens missing periods; maintenance and water independent; refused calculations roll everything back) ═══
create function public.biz_billing_calculate(p_apartment uuid, p_month date, p_kind text default 'all') returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; pm uuid; pw uuid; v_w boolean; out jsonb := '{}'::jsonb; ps text; v_mwas boolean;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  p_kind := coalesce(p_kind, 'all');
  if p_kind not in ('all', 'maintenance', 'water') then raise exception 'unknown kind' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  v_w := exists (select 1 from public.biz_water_rules where apartment_id = p_apartment) or exists (select 1 from public.biz_water_tariffs where apartment_id = p_apartment) or exists (select 1 from public.biz_water_meters where apartment_id = p_apartment);
  -- WATER FIRST: preparing a water period returns the same month's maintenance period to draft (it carries the common-area water component), so maintenance is calculated last.
  select id, status into pm, ps from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'maintenance' and month = v_month and seq = 1;
  v_mwas := (ps = 'calculated');
  if p_kind in ('all', 'water') and v_w then
    select id, status into pw, ps from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'water' and month = v_month and seq = 1;
    if pw is null then pw := public.biz_create_water_period(p_apartment, v_month); ps := 'draft'; end if;
    if ps in ('draft', 'calculated') then
      out := out || jsonb_build_object('water', public.biz_water_prepare_period(pw));
      insert into public.biz_billing_calculations (apartment_id, month, kind, period_id, inputs_hash, calculated_by) values (p_apartment, v_month, 'water', pw, public.biz_i_billing_inputs_hash(p_apartment, v_month, 'readings') || public.biz_i_billing_inputs_hash(p_apartment, v_month, 'supply'), auth.uid())
      on conflict (apartment_id, month, kind) do update set period_id = excluded.period_id, inputs_hash = excluded.inputs_hash, calculated_by = excluded.calculated_by, calculated_at = now();
    else out := out || jsonb_build_object('water', jsonb_build_object('skipped', 'already ' || ps)); end if;
  end if;
  -- maintenance is (re)calculated when asked for, and also when a water preparation just returned an already calculated maintenance period to draft
  if p_kind in ('all', 'maintenance') or v_mwas then
    select id, status into pm, ps from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'maintenance' and month = v_month and seq = 1;
    if pm is null then pm := public.biz_create_period(p_apartment, v_month, false); ps := 'draft'; end if;
    if ps in ('draft', 'calculated') then
      out := out || jsonb_build_object('maintenance', public.biz_calculate_period(pm));
      insert into public.biz_billing_calculations (apartment_id, month, kind, period_id, inputs_hash, calculated_by) values (p_apartment, v_month, 'maintenance', pm, public.biz_i_billing_inputs_hash(p_apartment, v_month, 'maintenance'), auth.uid())
      on conflict (apartment_id, month, kind) do update set period_id = excluded.period_id, inputs_hash = excluded.inputs_hash, calculated_by = excluded.calculated_by, calculated_at = now();
    else out := out || jsonb_build_object('maintenance', jsonb_build_object('skipped', 'already ' || ps)); end if;
  end if;
  perform public.fnd_audit(p_apartment, 'billing_calculated', 'billing_month', v_month::text, jsonb_build_object('kind', p_kind));
  return out;
end $$;

-- ═══ 5. Consolidated flat preview ═══
-- One row per flat and month across the maintenance and water periods (draft, calculated or published). Net payable = this month's new charges plus dues from earlier months; advances and
-- pending reimbursements are shown separately and are applied only by the existing explicit actions (nothing here posts them).
create view public.biz_v_billing_consolidated with (security_barrier = true) as
  with b as (
    select p.apartment_id, p.month, p.period_kind, p.status as period_status, bl.flat_id,
           coalesce(sum(i.amount) filter (where p.period_kind = 'maintenance' and i.kind = 'regular'), 0) as maintenance,
           coalesce(sum(i.amount) filter (where p.period_kind = 'maintenance' and i.kind = 'recovery'), 0) as recovery,
           coalesce(sum(i.amount) filter (where p.period_kind = 'water'), 0) as water,
           coalesce(jsonb_agg(jsonb_build_object('kind', p.period_kind || ':' || i.kind, 'description', i.description, 'amount', i.amount, 'inputs', i.inputs) order by i.kind, i.description) filter (where i.id is not null), '[]') as items
      from public.biz_maint_periods p join public.biz_maint_bills bl on bl.period_id = p.id left join public.biz_maint_bill_items i on i.bill_id = bl.id
     where p.seq = 1 and public.fnd_is_manager(p.apartment_id) group by p.apartment_id, p.month, p.period_kind, p.status, bl.flat_id)
  select m.apartment_id, m.month, m.flat_id, f.flat_no,
         m.maintenance, m.recovery, coalesce(w.water, 0) as water, m.maintenance + m.recovery + coalesce(w.water, 0) as new_charges,
         coalesce((select sum(d.outstanding) from public.biz_v_bill_dues d where d.flat_id = m.flat_id and d.month < m.month and d.outstanding > 0), 0) as previous_outstanding,
         coalesce((select a.advance_balance from public.biz_v_advances a where a.flat_id = m.flat_id), 0) as advance_available,
         coalesce((select sum(r.outstanding) from public.biz_v_reimbursements r where r.flat_id = m.flat_id and r.status = 'recognised'), 0) as reimbursement_pending,
         coalesce((select sum(c.amount) from public.biz_meter_fault_charges c where c.flat_id = m.flat_id and c.month = m.month), 0) as fault_adjustments,
         m.maintenance + m.recovery + coalesce(w.water, 0) + coalesce((select sum(d.outstanding) from public.biz_v_bill_dues d where d.flat_id = m.flat_id and d.month < m.month and d.outstanding > 0), 0) as net_payable,
         m.period_status as maintenance_status, w.period_status as water_status, m.items || coalesce(w.items, '[]') as items
    from b m join public.living_flats f on f.id = m.flat_id left join b w on w.flat_id = m.flat_id and w.month = m.month and w.apartment_id = m.apartment_id and w.period_kind = 'water'
   where m.period_kind = 'maintenance'
  union all
  select w.apartment_id, w.month, w.flat_id, f.flat_no, 0, 0, w.water, w.water,
         coalesce((select sum(d.outstanding) from public.biz_v_bill_dues d where d.flat_id = w.flat_id and d.month < w.month and d.outstanding > 0), 0),
         coalesce((select a.advance_balance from public.biz_v_advances a where a.flat_id = w.flat_id), 0),
         coalesce((select sum(r.outstanding) from public.biz_v_reimbursements r where r.flat_id = w.flat_id and r.status = 'recognised'), 0),
         coalesce((select sum(c.amount) from public.biz_meter_fault_charges c where c.flat_id = w.flat_id and c.month = w.month), 0),
         w.water + coalesce((select sum(d.outstanding) from public.biz_v_bill_dues d where d.flat_id = w.flat_id and d.month < w.month and d.outstanding > 0), 0),
         null, w.period_status, w.items
    from b w join public.living_flats f on f.id = w.flat_id
   where w.period_kind = 'water' and not exists (select 1 from b m where m.period_kind = 'maintenance' and m.flat_id = w.flat_id and m.month = w.month and m.apartment_id = w.apartment_id);

-- ═══ 6. Publish the month: every applicable period in ONE transaction, idempotent ═══
create function public.biz_publish_month(p_apartment uuid, p_month date, p_key text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; w jsonb; v_old public.biz_billing_publications; pm uuid; pw uuid; rm jsonb; rw jsonb; v_mt numeric := 0; v_wt numeric := 0; v_flats int; v_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_key is null or length(p_key) not between 8 and 120 then raise exception 'an idempotency key of 8 to 120 characters is required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  select * into v_old from public.biz_billing_publications where apartment_id = p_apartment and idem_key = p_key;
  if v_old.id is not null then
    if v_old.month <> v_month then raise exception 'idempotency key % was already used for a different month', p_key using errcode = '23505'; end if;
    return jsonb_build_object('month', v_month, 'maintenance_total', v_old.maintenance_total, 'water_total', v_old.water_total, 'flats', v_old.flats, 'replayed', true);
  end if;
  w := public.biz_billing_workspace(p_apartment, v_month);
  if not (w->>'can_publish')::boolean then raise exception '%', coalesce((w->'publish_blockers'->0->>'message'), 'the month is not ready to publish') using errcode = case when w->'publish_blockers'->0->>'code' in ('maintenance_stale', 'water_stale') then '40001' else '55000' end; end if;
  pm := (w->'maintenance'->>'period_id')::uuid; pw := (w->'water'->>'period_id')::uuid;
  if w->'maintenance'->>'calculation' = 'fresh' then rm := public.biz_publish_period(pm, p_key || ':m'); v_mt := coalesce((rm->>'total_billed')::numeric, 0); end if;
  if (w->>'water_applicable')::boolean and w->'water'->>'calculation' = 'fresh' then rw := public.biz_publish_period(pw, p_key || ':w'); v_wt := coalesce((rw->>'total_billed')::numeric, 0); end if;
  select count(distinct bl.flat_id) into v_flats from public.biz_maint_bills bl where bl.period_id in (pm, pw);
  insert into public.biz_billing_publications (apartment_id, month, idem_key, maintenance_period_id, water_period_id, flats, maintenance_total, water_total, published_by) values (p_apartment, v_month, p_key, pm, pw, v_flats, v_mt, v_wt, auth.uid()) returning id into v_id;
  perform public.fnd_audit(p_apartment, 'month_published', 'billing_month', v_month::text, jsonb_build_object('maintenance', v_mt, 'water', v_wt, 'flats', v_flats));
  return jsonb_build_object('month', v_month, 'maintenance_total', v_mt, 'water_total', v_wt, 'flats', v_flats, 'replayed', false);
end $$;

-- ═══ 7. Apartment dashboard ═══
create view public.biz_v_apartment_dashboard with (security_barrier = true) as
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
         coalesce((select count(*) from public.biz_change_requests q where q.apartment_id = a.id and q.status = 'pending'), 0) as pending_change_requests,
         coalesce((select count(*) from public.biz_v_expense_management x where x.apartment_id = a.id and x.status in ('submitted', 'approved')), 0) as pending_expense_approvals,
         (select row_to_json(h)::jsonb - 'apartment_id' from public.biz_v_meter_health h where h.apartment_id = a.id) as meter_health
    from public.living_apartments a where public.fnd_is_manager(a.id);

-- ═══ 8. Flat financial ledger ═══
-- Every ledger line that touches a flat, classified, with a running balance per head. Heads: receivable (what the flat owes), advance (what the flat has paid ahead), reimbursement (what the association owes the flat).
create view public.biz_v_flat_ledger with (security_barrier = true) as
  with l as (
    select e.id as entry_id, e.apartment_id, e.flat_id, t.id as txn_id, t.txn_date, t.posted_at, t.kind as txn_kind, t.description, t.source_type, t.source_id, a.code as account, e.side, e.amount, e.memo,
           case a.code when 'MAINT_RECEIVABLE' then 'receivable' when 'RESIDENT_ADVANCE' then 'advance' when 'REIMBURSEMENT_PAYABLE' then 'reimbursement' end as head,
           (select p.period_kind from public.biz_maint_periods p where t.source_type = 'maintenance_period' and p.id = t.source_id) as source_period_kind,
           exists (select 1 from public.fnd_ledger_entries e2 join public.fnd_ledger_accounts a2 on a2.id = e2.account_id where e2.txn_id = t.id and a2.code = 'MAINT_RECEIVABLE') as touches_bill
      from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_ledger_accounts a on a.id = e.account_id
     where e.flat_id is not null and a.code in ('MAINT_RECEIVABLE', 'RESIDENT_ADVANCE', 'REIMBURSEMENT_PAYABLE')
       and (public.fnd_is_manager(e.apartment_id) or e.flat_id in (select public.fnd_my_flat_ids(e.apartment_id)))),
  c as (
    select l.*, case
        when head = 'receivable' and side = 'debit' then case txn_kind when 'bill_publication' then case when source_period_kind = 'water' then 'water_charge' else 'maintenance_charge' end when 'recovery_billing' then 'recovery_charge' when 'opening' then 'opening_balance' when 'reversal' then 'reversal' else 'adjustment_debit' end
        when head = 'receivable' and side = 'credit' then case txn_kind when 'resident_payment' then 'payment' when 'advance_application' then 'advance_applied' when 'reimbursement' then 'reimbursement_applied' when 'reversal' then 'reversal' when 'opening' then 'opening_balance' else 'adjustment_credit' end
        when head = 'advance' and side = 'credit' then case txn_kind when 'reversal' then 'reversal' else 'advance_paid' end
        when head = 'advance' and side = 'debit' then case txn_kind when 'advance_application' then 'advance_utilised' when 'refund' then 'advance_refunded' when 'reversal' then 'reversal' else 'advance_adjustment' end
        when head = 'reimbursement' and side = 'credit' then case txn_kind when 'reversal' then 'reversal' else 'spent_on_behalf' end
        when head = 'reimbursement' and side = 'debit' then case when txn_kind = 'reversal' then 'reversal' when touches_bill then 'reimbursement_applied' else 'reimbursement_paid' end
      end as line_type,
      -- receivable: debit increases what the flat owes; advance and reimbursement are liabilities of the association: credit increases them
      case when head = 'receivable' then (case side when 'debit' then amount else -amount end) else (case side when 'credit' then amount else -amount end) end as effect
      from l)
  select c.apartment_id, c.flat_id, f.flat_no, c.entry_id, c.txn_id, c.txn_date, c.posted_at, c.txn_kind, c.description, c.source_type, c.source_id, c.head, c.line_type, c.account, c.side, c.amount, c.effect, c.memo,
         sum(c.effect) over (partition by c.flat_id, c.head order by c.txn_date, c.posted_at, c.entry_id) as running_balance
    from c join public.living_flats f on f.id = c.flat_id;

create view public.biz_v_flat_position with (security_barrier = true) as
  select f.apartment_id, f.id as flat_id, f.flat_no,
         coalesce(sum(l.amount) filter (where l.line_type = 'maintenance_charge'), 0) as maintenance_charged,
         coalesce(sum(l.amount) filter (where l.line_type = 'water_charge'), 0) as water_charged,
         coalesce(sum(l.amount) filter (where l.line_type = 'recovery_charge'), 0) as recovery_charged,
         coalesce(sum(l.amount) filter (where l.line_type in ('adjustment_debit', 'opening_balance') and l.head = 'receivable' and l.side = 'debit'), 0) as other_charges,
         coalesce(sum(l.amount) filter (where l.line_type = 'payment'), 0) as payments_received,
         coalesce(sum(l.amount) filter (where l.line_type = 'advance_applied'), 0) as advance_applied_to_bills,
         coalesce(sum(l.amount) filter (where l.line_type = 'reimbursement_applied' and l.head = 'receivable'), 0) as reimbursement_applied_to_bills,
         coalesce(sum(l.effect) filter (where l.head = 'receivable'), 0) as outstanding,
         coalesce(sum(l.amount) filter (where l.line_type = 'spent_on_behalf'), 0) as spent_on_behalf,
         coalesce(sum(l.amount) filter (where l.line_type = 'reimbursement_paid'), 0) as reimbursements_received,
         coalesce(sum(l.effect) filter (where l.head = 'reimbursement'), 0) as pending_reimbursement,
         coalesce(sum(l.amount) filter (where l.line_type = 'advance_paid'), 0) as advances_paid,
         coalesce(sum(l.amount) filter (where l.line_type = 'advance_utilised'), 0) as advances_utilised,
         coalesce(sum(l.amount) filter (where l.line_type = 'advance_refunded'), 0) as advances_refunded,
         coalesce(sum(l.effect) filter (where l.head = 'advance'), 0) as advance_balance
    from public.living_flats f left join public.biz_v_flat_ledger l on l.flat_id = f.id
   where public.fnd_is_manager(f.apartment_id) or f.id in (select public.fnd_my_flat_ids(f.apartment_id)) group by f.apartment_id, f.id, f.flat_no;

-- ═══ 9. Resident notification centre (in-app only; no e-mail, SMS, WhatsApp or push) ═══
create table public.biz_notifications (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  flat_id uuid,
  audience text not null check (audience in ('flat', 'apartment', 'managers')),
  kind text not null check (kind in ('bill_published', 'payment_recorded', 'payment_reversed', 'dues_overdue', 'reimbursement', 'advance', 'announcement')),
  title text not null check (length(title) between 1 and 200),
  body text not null check (length(body) between 1 and 1000),
  data jsonb not null default '{}'::jsonb,
  ref_type text not null,
  ref_id uuid not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  check ((audience = 'flat') = (flat_id is not null)),
  unique (apartment_id, kind, ref_type, ref_id)
);
create table public.biz_notification_acks (
  notification_id uuid not null references public.biz_notifications (id) on delete restrict,
  user_id uuid not null,
  read_at timestamptz,
  acknowledged_at timestamptz,
  primary key (notification_id, user_id)
);
create trigger biz_notifications_no_change before update or delete on public.biz_notifications for each row execute function public.biz_i_forbid_change();

create view public.biz_v_my_notifications with (security_barrier = true) as
  select 'notification'::text as source, n.id, n.apartment_id, n.flat_id, f.flat_no, n.kind, n.title, n.body, n.data, n.created_at, k.read_at, k.acknowledged_at, true as needs_acknowledgement
    from public.biz_notifications n left join public.living_flats f on f.id = n.flat_id left join public.biz_notification_acks k on k.notification_id = n.id and k.user_id = auth.uid()
   where public.fnd_is_member(n.apartment_id) and (n.audience = 'apartment' or (n.audience = 'managers' and public.fnd_is_manager(n.apartment_id)) or (n.audience = 'flat' and n.flat_id in (select public.fnd_my_flat_ids(n.apartment_id))) or (n.audience = 'flat' and public.fnd_is_manager(n.apartment_id)))
  union all
  select 'fault'::text, x.id, x.apartment_id, x.flat_id, f.flat_no, 'meter_fault_' || x.kind, 'Water meter: ' || replace(x.kind, '_', ' '), x.message, jsonb_build_object('due_on', x.due_on, 'fault_id', x.fault_id), x.created_at, x.acknowledged_at, x.acknowledged_at, true
    from public.biz_meter_fault_notices x join public.living_flats f on f.id = x.flat_id
   where public.fnd_is_manager(x.apartment_id) or x.flat_id in (select public.fnd_my_flat_ids(x.apartment_id));

create function public.biz_notification_mark(p_source text, p_id uuid, p_acknowledge boolean) returns void language plpgsql security definer set search_path = '' as $$
declare n public.biz_notifications; v_ok boolean;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_source = 'fault' then
    if p_acknowledge then perform public.biz_meter_fault_acknowledge(p_id); end if;
    return;
  end if;
  if p_source <> 'notification' then raise exception 'unknown source' using errcode = '22023'; end if;
  select * into n from public.biz_notifications where id = p_id;
  if n.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  select exists (select 1 from public.biz_v_my_notifications v where v.source = 'notification' and v.id = p_id) into v_ok;
  if not v_ok then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.biz_notification_acks (notification_id, user_id, read_at, acknowledged_at) values (p_id, auth.uid(), now(), case when p_acknowledge then now() end)
  on conflict (notification_id, user_id) do update set read_at = coalesce(public.biz_notification_acks.read_at, now()), acknowledged_at = coalesce(public.biz_notification_acks.acknowledged_at, case when p_acknowledge then now() end);
end $$;

-- Creates the notices that do not exist yet (idempotent). Separate from every financial transaction: a failure here changes no money, and the function can be run again at any time.
create function public.biz_notifications_generate(p_apartment uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_b int := 0; v_p int := 0; v_r int := 0; v_o int := 0; n int;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.biz_notifications (apartment_id, flat_id, audience, kind, title, body, data, ref_type, ref_id, created_by)
  select d.apartment_id, d.flat_id, 'flat', 'bill_published', 'New ' || case when p.period_kind = 'water' then 'water' else 'maintenance' end || ' bill for ' || to_char(d.month, 'Mon YYYY'),
         'A bill of ' || d.total || ' has been published for flat ' || d.flat_no || '.' || case when d.due_date is not null then ' It is due on ' || to_char(d.due_date, 'DD Mon YYYY') || '.' else '' end,
         jsonb_build_object('amount', d.total, 'month', d.month, 'due_date', d.due_date, 'kind', p.period_kind), 'bill', d.bill_id, auth.uid()
    from public.biz_v_bill_dues d join public.biz_maint_periods p on p.id = d.period_id where d.apartment_id = p_apartment on conflict do nothing;
  get diagnostics v_b = row_count;
  insert into public.biz_notifications (apartment_id, flat_id, audience, kind, title, body, data, ref_type, ref_id, created_by)
  select r.apartment_id, r.flat_id, 'flat', case when r.status = 'posted' then 'payment_recorded' else 'payment_reversed' end,
         case when r.status = 'posted' then 'Payment received' else 'Payment reversed' end,
         case when r.status = 'posted' then 'A payment of ' || r.amount || ' was recorded for flat ' || r.flat_no || ' on ' || to_char(r.paid_date, 'DD Mon YYYY') || '.' else 'The payment of ' || r.amount || ' recorded for flat ' || r.flat_no || ' on ' || to_char(r.paid_date, 'DD Mon YYYY') || ' was reversed.' end,
         jsonb_build_object('amount', r.amount, 'paid_date', r.paid_date, 'status', r.status), 'payment', r.payment_id, auth.uid()
    from public.biz_v_resident_payments r where r.apartment_id = p_apartment and r.status in ('posted', 'reversed') on conflict do nothing;
  get diagnostics v_p = row_count;
  insert into public.biz_notifications (apartment_id, flat_id, audience, kind, title, body, data, ref_type, ref_id, created_by)
  select d.apartment_id, d.flat_id, 'flat', 'dues_overdue', 'Payment overdue for ' || to_char(d.month, 'Mon YYYY'), 'An amount of ' || d.outstanding || ' for flat ' || d.flat_no || ' was due on ' || to_char(d.due_date, 'DD Mon YYYY') || ' and is still unpaid.',
         jsonb_build_object('outstanding', d.outstanding, 'due_date', d.due_date, 'month', d.month), 'bill', d.bill_id, auth.uid()
    from public.biz_v_bill_dues d where d.apartment_id = p_apartment and d.due_status = 'overdue' on conflict do nothing;
  get diagnostics v_o = row_count;
  insert into public.biz_notifications (apartment_id, flat_id, audience, kind, title, body, data, ref_type, ref_id, created_by)
  select x.apartment_id, x.flat_id, 'flat', 'reimbursement', 'Reimbursement recorded', 'A reimbursement of ' || x.reimbursed || ' for "' || x.description || '" has been recorded.', jsonb_build_object('reimbursed', x.reimbursed, 'amount', x.amount), 'expense', x.expense_id, auth.uid()
    from public.biz_v_reimbursements x where x.apartment_id = p_apartment and x.flat_id is not null and x.reimbursed > 0 and x.status = 'recognised' on conflict do nothing;
  get diagnostics v_r = row_count;
  n := v_b + v_p + v_o + v_r;
  if n > 0 then perform public.fnd_audit(p_apartment, 'notifications_generated', 'apartment', p_apartment::text, jsonb_build_object('bills', v_b, 'payments', v_p, 'overdue', v_o, 'reimbursements', v_r)); end if;
  return jsonb_build_object('bills', v_b, 'payments', v_p, 'overdue', v_o, 'reimbursements', v_r);
end $$;

-- ═══ 9b. Broken COMMON-AREA and SOURCE meters ═══
-- A flat meter's fault (package 6o) bills the flat with an estimate and an escalation. A common or source meter belongs to nobody's flat: there is nothing to escalate, so what is tracked is the fault,
-- an AUTHORISED estimate of the units, its application as an ESTIMATED reading (never an invented exact one), and the replacement. The estimate is the meter's own last valid consumption, or an
-- explicit manager-authorised figure with a reason when there is none.
create table public.biz_utility_meter_faults (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  meter_id uuid not null,
  reported_on date not null,
  reported_by uuid not null,
  reason text not null check (length(reason) between 3 and 500),
  status text not null default 'reported' check (status in ('reported', 'confirmed', 'replaced', 'closed')),
  deadline_on date,
  confirmed_by uuid, confirmed_on date,
  est_units numeric(20, 3) check (est_units is null or est_units >= 0),
  est_kind text check (est_kind in ('last_valid_consumption', 'authorised_estimate')),
  est_basis_month date,
  est_note text check (est_note is null or length(est_note) <= 300),
  replaced_on date, replacement_meter_id uuid,
  closed_reason text check (closed_reason is null or length(closed_reason) <= 300),
  created_at timestamptz not null default now(),
  foreign key (meter_id, apartment_id) references public.biz_water_meters (id, apartment_id) on delete restrict,
  check (status <> 'confirmed' or (est_units is not null and confirmed_by is not null)),
  unique (id, apartment_id)
);
create unique index biz_utility_faults_open_uk on public.biz_utility_meter_faults (meter_id) where status in ('reported', 'confirmed');
create table public.biz_utility_fault_estimates (
  fault_id uuid not null references public.biz_utility_meter_faults (id) on delete restrict,
  month date not null,
  apartment_id uuid not null,
  units numeric(20, 3) not null,
  reading_id uuid not null,
  applied_by uuid not null,
  applied_at timestamptz not null default now(),
  primary key (fault_id, month)
);
create trigger biz_utility_estimates_no_change before update or delete on public.biz_utility_fault_estimates for each row execute function public.biz_i_forbid_change();

create function public.biz_utility_fault_report(p_meter uuid, p_reported_on date, p_reason text, p_deadline date default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare m public.biz_water_meters; v uuid;
begin
  select * into m from public.biz_water_meters where id = p_meter;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if m.scope = 'flat' then raise exception 'a flat meter is reported through the flat meter fault process' using errcode = '55000'; end if;
  if m.removed_on is not null then raise exception 'that meter is no longer in service' using errcode = '55000'; end if;
  if p_reported_on is null or p_reported_on > current_date or p_reported_on < m.installed_on then raise exception 'the report date must be after the meter was installed and not in the future' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'say what is wrong with the meter' using errcode = '22023'; end if;
  if p_deadline is not null and p_deadline < p_reported_on then raise exception 'the deadline cannot be before the report' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_utility_meter_faults where meter_id = m.id and status in ('reported', 'confirmed')) then raise exception 'this meter already has an open fault' using errcode = '23505'; end if;
  insert into public.biz_utility_meter_faults (apartment_id, meter_id, reported_on, reported_by, reason, deadline_on) values (m.apartment_id, m.id, p_reported_on, auth.uid(), trim(p_reason), p_deadline) returning id into v;
  perform public.fnd_audit(m.apartment_id, 'utility_meter_fault_reported', 'water_meter', m.id::text, jsonb_build_object('fault', v, 'scope', m.scope));
  return v;
end $$;

create function public.biz_utility_fault_confirm(p_fault uuid, p_units numeric default null, p_note text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare f public.biz_utility_meter_faults; v_units numeric; v_basis date; v_kind text;
begin
  select * into f from public.biz_utility_meter_faults where id = p_fault for update;
  if f.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(f.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if f.status <> 'reported' then raise exception 'only a reported fault can be confirmed' using errcode = '55000'; end if;
  -- the meter's own last valid (not estimated) consumption before the fault
  select r.closing - r.opening, r.month into v_units, v_basis from public.biz_water_readings r where r.meter_id = f.meter_id and not r.estimated and r.month < date_trunc('month', f.reported_on)::date and r.closing >= r.opening order by r.month desc limit 1;
  if p_units is not null then
    if p_units < 0 then raise exception 'the estimate cannot be negative' using errcode = '22023'; end if;
    if p_note is null or length(trim(p_note)) < 10 then raise exception 'an authorised estimate needs a reason of at least 10 characters' using errcode = '22023'; end if;
    v_units := p_units; v_kind := 'authorised_estimate'; v_basis := null;
  elsif v_units is not null then v_kind := 'last_valid_consumption';
  else raise exception 'this meter has no earlier valid reading: enter an authorised estimate and its reason' using errcode = '22023'; end if;
  update public.biz_utility_meter_faults set status = 'confirmed', confirmed_by = auth.uid(), confirmed_on = current_date, est_units = v_units, est_kind = v_kind, est_basis_month = v_basis, est_note = left(p_note, 300) where id = f.id;
  perform public.fnd_audit(f.apartment_id, 'utility_meter_fault_confirmed', 'water_meter', f.meter_id::text, jsonb_build_object('fault', f.id, 'units', v_units, 'kind', v_kind));
  return jsonb_build_object('units', v_units, 'kind', v_kind, 'basis_month', v_basis);
end $$;

-- enters the authorised estimate for one month as an ESTIMATED reading (the existing reading entry, so every protection and audit there applies); idempotent per fault and month
create function public.biz_utility_fault_apply_estimate(p_fault uuid, p_month date) returns uuid language plpgsql security definer set search_path = '' as $$
declare f public.biz_utility_meter_faults; v_month date := date_trunc('month', p_month)::date; v_prev numeric; v_id uuid; v_rd uuid; v_old uuid;
begin
  select * into f from public.biz_utility_meter_faults where id = p_fault for update;
  if f.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(f.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if f.status <> 'confirmed' then raise exception 'estimates apply only to a confirmed fault that has not been replaced' using errcode = '55000'; end if;
  if v_month < date_trunc('month', f.reported_on)::date or v_month > date_trunc('month', current_date)::date then raise exception 'that month is outside the fault period' using errcode = '22023'; end if;
  select reading_id into v_old from public.biz_utility_fault_estimates where fault_id = f.id and month = v_month;
  if v_old is not null then return v_old; end if;
  if exists (select 1 from public.biz_water_readings where meter_id = f.meter_id and month = v_month) then raise exception 'a reading already exists for that month' using errcode = '55000'; end if;
  select r.closing into v_prev from public.biz_water_readings r where r.meter_id = f.meter_id and r.month < v_month order by r.month desc limit 1;
  if v_prev is null then raise exception 'there is no earlier closing reading to count from' using errcode = '55000'; end if;
  v_id := public.biz_water_enter_reading(f.meter_id, v_month, v_prev + f.est_units, current_date, null, true, 'Authorised estimate for a broken meter (' || f.est_kind || ', ' || f.est_units || ' units)');
  select id into v_rd from public.biz_water_readings where meter_id = f.meter_id and month = v_month;
  insert into public.biz_utility_fault_estimates (fault_id, month, apartment_id, units, reading_id, applied_by) values (f.id, v_month, f.apartment_id, f.est_units, v_rd, auth.uid());
  perform public.fnd_audit(f.apartment_id, 'utility_fault_estimate_applied', 'water_meter', f.meter_id::text, jsonb_build_object('fault', f.id, 'month', v_month, 'units', f.est_units));
  return v_rd;
end $$;

create function public.biz_utility_fault_replace(p_fault uuid, p_new_serial text, p_on date, p_old_final numeric, p_new_opening numeric, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare f public.biz_utility_meter_faults; v_new uuid;
begin
  select * into f from public.biz_utility_meter_faults where id = p_fault for update;
  if f.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(f.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if f.status not in ('reported', 'confirmed') then raise exception 'this fault is already closed' using errcode = '55000'; end if;
  v_new := public.biz_water_replace_meter(f.meter_id, p_new_serial, p_on, p_old_final, p_new_opening, p_reason);
  update public.biz_utility_meter_faults set status = 'replaced', replaced_on = p_on, replacement_meter_id = v_new where id = f.id;
  perform public.fnd_audit(f.apartment_id, 'utility_meter_replaced', 'water_meter', f.meter_id::text, jsonb_build_object('fault', f.id, 'new_meter', v_new));
  return v_new;
end $$;

create function public.biz_utility_fault_close(p_fault uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare f public.biz_utility_meter_faults;
begin
  select * into f from public.biz_utility_meter_faults where id = p_fault for update;
  if f.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(f.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if f.status not in ('reported', 'confirmed') then raise exception 'this fault is already closed' using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  update public.biz_utility_meter_faults set status = 'closed', closed_reason = left(trim(p_reason), 300) where id = f.id;
  perform public.fnd_audit(f.apartment_id, 'utility_meter_fault_closed', 'water_meter', f.meter_id::text, jsonb_build_object('fault', f.id));
end $$;

create view public.biz_v_utility_meter_faults with (security_barrier = true) as
  select f.id as fault_id, f.apartment_id, f.meter_id, m.serial, m.scope, f.reported_on, f.reason, f.status, f.deadline_on, (f.status in ('reported', 'confirmed') and f.deadline_on is not null and f.deadline_on < current_date) as overdue,
         f.est_units, f.est_kind, f.est_basis_month, f.est_note, f.confirmed_on, f.replaced_on, f.replacement_meter_id, f.closed_reason,
         (select count(*) from public.biz_utility_fault_estimates e where e.fault_id = f.id) as estimates_applied,
         case when f.status = 'confirmed' then not exists (select 1 from public.biz_water_readings r where r.meter_id = f.meter_id and r.month = date_trunc('month', current_date)::date) else false end as estimate_due_this_month
    from public.biz_utility_meter_faults f join public.biz_water_meters m on m.id = f.meter_id where public.fnd_is_manager(f.apartment_id);

-- ═══ 10. Privileges and row security ═══
do $$
declare t text; v text; f record;
begin
  foreach t in array array['biz_billing_steps', 'biz_billing_calculations', 'biz_billing_publications', 'biz_notifications', 'biz_notification_acks', 'biz_utility_meter_faults', 'biz_utility_fault_estimates'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
  foreach v in array array['biz_v_billing_consolidated', 'biz_v_apartment_dashboard', 'biz_v_flat_ledger', 'biz_v_flat_position', 'biz_v_my_notifications', 'biz_v_utility_meter_faults'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
    ('biz_i_billing_inputs_hash', 'biz_billing_workspace', 'biz_billing_step_set', 'biz_billing_calculate', 'biz_publish_month', 'biz_notification_mark', 'biz_notifications_generate', 'biz_utility_fault_report', 'biz_utility_fault_confirm', 'biz_utility_fault_apply_estimate', 'biz_utility_fault_replace', 'biz_utility_fault_close') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname <> 'biz_i_billing_inputs_hash' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
