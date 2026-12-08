-- NIVENXA LIVING: WATER EXTENSIONS (package 6): EFFECTIVE-DATED TARIFFS, SLABS, NON-METERED AND MIXED FLATS, EXCEPTIONAL METER MAPPINGS, COMMON WATER, RECOVERY-GAP HANDLING (v2). PROPOSED, NOT APPLIED to any database.
-- Depends on 20261210 to 20261214 (the payment allocation and water migration 20261213 in particular). Independent of 20261216 (6a, approval policy), 20261217 (6b, expense entry) and 20261218 (6c, cycle selection): none redefines
-- another's objects, so they may be applied in any order after 20261214 (6c additionally needs 6b). Fresh install order by number: 10, 11, 12, 13, 14, 15 (this), 16 (6a), 17 (6b), 18 (6c).
-- v2 CORRECTIONS (owner direction, Dec 2026): common-area water is calculated SEPARATELY and transferred to a system-defined read-only "Common Water Consumption" component of common maintenance (never added to a flat's meter);
--   non-metered billing methods are configurable and deemed consumption is only one of them; an exceptional mapping assigns a meter to ONE actual flat (percentage splitting is an optional advanced function); absorbing common water
--   and the remaining recovery gap are separate decisions; gap approval follows a configurable policy (single administrator, maker-checker, threshold); a missing tariff is a readiness issue, never a silent change of method.
-- WHAT IT ADDS
--   1. TARIFFS with an EFFECTIVE DATE (first of a month; the tariff in force for a month is the latest effective on or before it): cost recovery, a single rate, or SLABS (progressive or whole-volume; a slab covers (from, to]).
--      Tariffs and slabs are append-only. A tariff that would change a month whose water billing is published is refused; calculated months it affects go back to draft.
--   2. BILLING BASIS per apartment: 'tariff' or 'legacy_rule' (the earlier single rule), with an optional date before which the legacy rule still applies. With no configuration an apartment that has a legacy rule and no
--      tariff stays on the legacy rule; otherwise a tariff is required and a month without one is REFUSED with a readiness issue (biz_water_setup_issues), never billed by a different method.
--   3. FLAT WATER MODES (effective-dated): metered (default) or non-metered. Non-metered flats are billed by the tariff's configured method, with NO meter readings invented: a fixed charge per flat, an equal share, an area share or a
--      hybrid of equal and area of a stated monthly amount, or DEEMED consumption (fixed units, the metered average, or an area-based rate) which then goes through the tariff.
--   4. EXCEPTIONAL METER MAPPINGS (effective-dated, append-only). By default a meter belongs to its own flat. Exceptions only: a meter assigned to another actual flat, or an ADDITIONAL meter of a flat that already has one. Each meter
--      is charged separately (slabs apply per meter; a replacement meter continues its predecessor) and the charges are CONSOLIDATED against the actual flat on its bill. Percentage splitting is an optional advanced function.
--   5. COMMON-AREA WATER: calculated separately from the common meters (or a manual estimate by an authorised manager when no common meter exists and common water applies) and either RECOVERED through the read-only
--      "Common Water Consumption" component of the regular maintenance bills of the same month, ABSORBED by the association, or not applicable (no component). It never changes an individual meter charge and is recovered once.
--   6. RECONCILIATION per month: individual charges, common water value, common water recovered, association-funded amount, recovery gap and approved carry-forward are kept separately in the snapshot.
--   7. RECOVERY-GAP CARRY-FORWARD under a configurable approval policy with full audit; billed once as its own line of the water bills; locked after publication.
--   8. A read-only calculation PREVIEW of a water period, and the water setup issues for a month.
-- FUNCTIONS REPLACED: biz_calculate_period (the earlier body plus method 'custom' and the common-water component of a regular maintenance period); biz_water_prepare_period (renamed biz_i_water_prepare_legacy, still used for the
--   legacy basis; a new function of the same name uses tariffs). biz_i_water_prepare_legacy is internal. TABLE CHANGES: biz_maint_charges accepts method 'custom'; biz_water_period_snapshots gains columns with defaults;
--   biz_water_meters gains additional/exception_reason; the one-live-meter-per-flat unique index becomes a partial index that excludes additional meters.
-- v2.1 (owner direction): percentage splitting of a meter was REMOVED (several meters may belong to one flat; each is calculated separately and consolidated on the flat); common water valuation is configurable (residential tariff, separate flat rate,
--   separate common-area slabs; several common meters consolidated or independent); a gap-approval policy is established at apartment configuration, a sole operator defaults to single_admin, and weakening a stricter policy needs explicit confirmation.
-- ASSUMPTIONS FOR OWNER CONFIRMATION: (a) a slab covers (from, to]; (b) money-based non-metered amounts (fixed/equal/area/hybrid) are stated per month on the tariff.
do $$
begin
  if to_regclass('public.biz_water_meters') is null or to_regclass('public.biz_water_period_snapshots') is null then raise exception 'the payment allocation and water migration (20261213) must be applied first'; end if;
  if to_regclass('public.biz_water_tariffs') is not null then raise exception 'this migration has already been applied'; end if;
  if to_regprocedure('public.biz_calculate_period(uuid)') is null or to_regprocedure('public.biz_water_prepare_period(uuid)') is null then raise exception 'the earlier water functions are missing'; end if;
  if position('recovery instalments due this month' in pg_get_functiondef('public.biz_calculate_period(uuid)'::regprocedure)) = 0 or position('''custom''' in pg_get_functiondef('public.biz_calculate_period(uuid)'::regprocedure)) > 0 then
    raise exception 'biz_calculate_period is not the expected earlier implementation; refusing to overwrite it'; end if;
end $$;

-- ═══ 1. Tables ═══
create table public.biz_water_tariffs (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  effective_from date not null check (effective_from = date_trunc('month', effective_from)::date),
  method text not null check (method in ('cost_recovery', 'rate', 'slab')),
  rate_per_unit numeric(20, 6) check (rate_per_unit is null or rate_per_unit > 0),
  slab_mode text check (slab_mode in ('progressive', 'whole_volume')),
  common_treatment text not null check (common_treatment in ('not_applicable', 'recover', 'absorb')),
  common_allocation text not null default 'equal' check (common_allocation in ('equal', 'area')),   -- how the recovered common water is shared in common maintenance
  common_valuation text not null default 'tariff' check (common_valuation in ('tariff', 'flat_rate', 'slabs')),   -- how common-area units are valued: the residential tariff, a separate rate per unit, or separate common-area slabs
  common_rate numeric(20, 6) check (common_rate is null or common_rate > 0),
  common_slab_mode text check (common_slab_mode in ('progressive', 'whole_volume')),
  common_meter_mode text not null default 'consolidated' check (common_meter_mode in ('consolidated', 'independent')),   -- several common meters: one consolidated quantity, or each valued independently
  nonmetered_basis text check (nonmetered_basis in ('equal', 'area', 'hybrid', 'fixed', 'deemed')),
  nonmetered_amount numeric(20, 3) check (nonmetered_amount is null or nonmetered_amount >= 0),    -- fixed: per flat; equal, area, hybrid: the monthly total shared by the non-metered flats
  hybrid_equal_share numeric check (hybrid_equal_share is null or (hybrid_equal_share >= 0 and hybrid_equal_share <= 1)),
  deemed_source text check (deemed_source in ('fixed_units', 'metered_average', 'area_rate')),
  deemed_units numeric check (deemed_units is null or deemed_units >= 0),
  note text check (note is null or length(note) <= 300),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  check ((method = 'rate') = (rate_per_unit is not null)),
  check ((method = 'slab') = (slab_mode is not null)),
  check ((common_valuation = 'flat_rate') = (common_rate is not null)),
  check ((common_valuation = 'slabs') = (common_slab_mode is not null)),
  check (method <> 'cost_recovery' or common_valuation = 'tariff'),
  check (nonmetered_basis is null or nonmetered_basis = 'deemed' or nonmetered_amount is not null),
  check (nonmetered_basis is distinct from 'hybrid' or hybrid_equal_share is not null),
  check (nonmetered_basis is distinct from 'deemed' or deemed_source is not null),
  check (deemed_source is distinct from 'fixed_units' or deemed_units is not null),
  unique (apartment_id, effective_from),
  unique (id, apartment_id)
);
create table public.biz_water_tariff_slabs (
  tariff_id uuid not null,
  apartment_id uuid not null,
  scope text not null default 'individual' check (scope in ('individual', 'common')),
  slab_no int not null check (slab_no >= 1),
  from_units numeric not null check (from_units >= 0),
  to_units numeric check (to_units is null or to_units > from_units),
  rate numeric(20, 6) not null check (rate > 0),
  primary key (tariff_id, scope, slab_no),
  foreign key (tariff_id, apartment_id) references public.biz_water_tariffs (id, apartment_id) on delete restrict
);
create table public.biz_water_config (
  apartment_id uuid primary key references public.living_apartments (id) on delete restrict,
  billing_basis text not null check (billing_basis in ('tariff', 'legacy_rule')),
  legacy_until date check (legacy_until is null or legacy_until = date_trunc('month', legacy_until)::date),     -- months before this date use the legacy rule (basis 'tariff' only)
  set_by uuid not null,
  set_at timestamptz not null default now(),
  check (legacy_until is null or billing_basis = 'tariff')
);
create table public.biz_water_flat_modes (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  flat_id uuid not null,
  effective_from date not null check (effective_from = date_trunc('month', effective_from)::date),
  mode text not null check (mode in ('metered', 'non_metered')),
  reason text not null check (length(trim(reason)) >= 3),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  unique (flat_id, effective_from)
);
create table public.biz_water_meter_mappings (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  meter_id uuid not null,
  effective_from date not null check (effective_from = date_trunc('month', effective_from)::date),
  flat_id uuid,                                                   -- null = a revert-to-default marker (no exception from this month)
  share numeric not null default 1 check (share = 1),             -- a meter is assigned to one actual flat as a whole; there is no percentage splitting
  reason text not null check (length(trim(reason)) >= 3),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (meter_id, apartment_id) references public.biz_water_meters (id, apartment_id) on delete restrict,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict
);
create unique index biz_water_mapping_unique on public.biz_water_meter_mappings (meter_id, effective_from, flat_id) nulls not distinct;
create table public.biz_water_common_estimates (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  month date not null check (month = date_trunc('month', month)::date),
  amount numeric(20, 3) not null check (amount >= 0),
  reason text not null check (length(trim(reason)) >= 3),
  set_by uuid not null,
  set_at timestamptz not null default now(),
  unique (apartment_id, month)
);
create table public.biz_water_gap_policies (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  mode text not null check (mode in ('single_admin', 'maker_checker', 'threshold')),
  threshold numeric(20, 3) check (threshold is null or threshold > 0),
  reason text not null check (length(trim(reason)) >= 3),
  set_by uuid not null,
  set_at timestamptz not null default now(),
  check ((mode = 'threshold') = (threshold is not null)),
  weakened boolean not null default false,        -- recorded when a stricter policy was weakened in an apartment with more than one operator
  previous_mode text
);
create table public.biz_water_gap_carryforwards (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  source_month date not null check (source_month = date_trunc('month', source_month)::date),
  target_month date not null check (target_month = date_trunc('month', target_month)::date),
  amount numeric(20, 3) not null check (amount > 0),
  reason text not null check (length(trim(reason)) >= 3),
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'rejected', 'cancelled')),
  approval_rule text check (approval_rule in ('single_admin', 'maker_checker')),
  proposed_by uuid not null,
  proposed_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  applied_period_id uuid references public.biz_maint_periods (id) on delete restrict,
  check (target_month > source_month),
  check ((status in ('approved', 'rejected')) = (decided_by is not null) or status = 'cancelled')
);
create unique index biz_water_one_carry_per_month on public.biz_water_gap_carryforwards (apartment_id, source_month) where status in ('proposed', 'approved');
alter table public.biz_water_period_snapshots add column tariff_id uuid, add column carried_in numeric(20, 3) not null default 0, add column flat_detail jsonb,
  add column individual_charges numeric(20, 3) not null default 0, add column common_value numeric(20, 3) not null default 0, add column common_recovered numeric(20, 3) not null default 0,
  add column association_funded numeric(20, 3) not null default 0, add column common_estimated boolean not null default false;
alter table public.biz_maint_charges drop constraint biz_maint_charges_method_check;
alter table public.biz_maint_charges add constraint biz_maint_charges_method_check check (method in ('equal', 'fixed', 'area', 'flat_type', 'consumption', 'hybrid', 'custom'));
alter table public.biz_water_meters add column additional boolean not null default false, add column exception_reason text check (exception_reason is null or length(exception_reason) <= 300);
drop index public.biz_water_one_live_flat_meter;
create unique index biz_water_one_live_flat_meter on public.biz_water_meters (flat_id) where scope = 'flat' and removed_on is null and not additional;
create function public.biz_i_meter_inherit_additional() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.replaces_meter_id is not null then new.additional := coalesce((select additional from public.biz_water_meters where id = new.replaces_meter_id), false); end if;
  return new;
end $$;
create trigger biz_meter_inherit_additional before insert on public.biz_water_meters for each row execute function public.biz_i_meter_inherit_additional();
create trigger biz_tariffs_immutable before update or delete on public.biz_water_tariffs for each row execute function public.biz_i_forbid_change();
create trigger biz_tariff_slabs_immutable before update or delete on public.biz_water_tariff_slabs for each row execute function public.biz_i_forbid_change();
create trigger biz_flat_modes_immutable before update or delete on public.biz_water_flat_modes for each row execute function public.biz_i_forbid_change();
create trigger biz_meter_mappings_immutable before update or delete on public.biz_water_meter_mappings for each row execute function public.biz_i_forbid_change();
create trigger biz_gap_policies_immutable before update or delete on public.biz_water_gap_policies for each row execute function public.biz_i_forbid_change();
create trigger biz_gap_carry_no_delete before delete on public.biz_water_gap_carryforwards for each row execute function public.biz_i_forbid_change();

-- ═══ 2. biz_calculate_period with the 'custom' method and the read-only Common Water Consumption component ═══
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
    if c.method = 'equal' then amts := public.biz_i_apportion(c.total_amount, array_fill(1::numeric, array[n]), v_digits);
    elsif c.method = 'fixed' then
      v_amt := (c.params->>'amount_per_flat')::numeric;
      if v_amt is null or v_amt <= 0 or v_amt <> round(v_amt, v_digits) then raise exception 'charge "%": a valid amount_per_flat is required', c.description using errcode = '22023'; end if;
      amts := array_fill(v_amt, array[n]);
    elsif c.method = 'area' then
      for i in 1..n loop if v_areas[i] is null then raise exception 'charge "%": flat % has no area', c.description, v_flats[i] using errcode = '22023'; end if; end loop;
      amts := public.biz_i_apportion(c.total_amount, v_areas, v_digits);
    elsif c.method = 'flat_type' then
      for i in 1..n loop
        if v_types[i] is null then raise exception 'charge "%": flat % has no flat type', c.description, v_flats[i] using errcode = '22023'; end if;
        v_amt := (c.params->'rates'->>v_types[i])::numeric;
        if v_amt is null then raise exception 'charge "%": no rate for flat type %', c.description, v_types[i] using errcode = '22023'; end if;
        amts[i] := v_amt;
      end loop;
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
    elsif c.method = 'hybrid' then
      v_es := (c.params->>'equal_share')::numeric;
      if v_es is null or v_es < 0 or v_es > 1 then raise exception 'charge "%": equal_share must be between 0 and 1', c.description using errcode = '22023'; end if;
      for i in 1..n loop if v_areas[i] is null then raise exception 'charge "%": flat % has no area', c.description, v_flats[i] using errcode = '22023'; end if; end loop;
      v_amt := round(c.total_amount * v_es, v_digits);
      p1 := case when v_amt > 0 then public.biz_i_apportion(v_amt, array_fill(1::numeric, array[n]), v_digits) else array_fill(0::numeric, array[n]) end;
      p2 := case when c.total_amount - v_amt > 0 then public.biz_i_apportion(c.total_amount - v_amt, v_areas, v_digits) else array_fill(0::numeric, array[n]) end;
      for i in 1..n loop amts[i] := p1[i] + p2[i]; end loop;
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

-- ═══ 3. Helpers ═══
create function public.biz_water_tariff_in_force(p_apartment uuid, p_month date) returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.biz_water_tariffs where apartment_id = p_apartment and effective_from <= date_trunc('month', p_month)::date and public.fnd_is_member(p_apartment) order by effective_from desc limit 1
$$;
-- the billing basis of one month: an explicit configuration decides; without one an apartment that has only a legacy rule stays on it, every other apartment needs a tariff
create function public.biz_water_basis_for(p_apartment uuid, p_month date) returns text language plpgsql stable security definer set search_path = '' as $$
declare cfg public.biz_water_config;
begin
  if auth.uid() is null or not public.fnd_is_member(p_apartment) then return null; end if;   -- not an internal helper: views call it as the signed-in user, so it checks membership itself
  select * into cfg from public.biz_water_config where apartment_id = p_apartment;
  if cfg.apartment_id is not null then
    if cfg.billing_basis = 'legacy_rule' or (cfg.legacy_until is not null and date_trunc('month', p_month)::date < cfg.legacy_until) then return 'legacy_rule'; end if;
    return 'tariff';
  end if;
  if exists (select 1 from public.biz_water_rules where apartment_id = p_apartment) and not exists (select 1 from public.biz_water_tariffs where apartment_id = p_apartment) then return 'legacy_rule'; end if;
  return 'tariff';
end $$;
create function public.biz_i_water_meter_root(p_meter uuid) returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v uuid := p_meter; p uuid; n int := 0;
begin
  loop
    select replaces_meter_id into p from public.biz_water_meters where id = v;
    exit when p is null or n > 50;
    v := p; n := n + 1;
  end loop;
  return v;
end $$;
-- a change effective from p_from must not reach a published month; calculated months it reaches go back to draft (water and the regular maintenance period that carries the common-water component)
create function public.biz_i_water_month_guard(p_apartment uuid, p_from date) returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'water' and month >= p_from and status in ('published', 'collection', 'closed')) then
    raise exception 'a water billing from that month onwards is already published; a change effective then would alter published bills' using errcode = '55000'; end if;
  update public.biz_maint_periods set status = 'draft' where apartment_id = p_apartment and period_kind = 'water' and month >= p_from and status = 'calculated';
  update public.biz_maint_periods set status = 'draft' where apartment_id = p_apartment and period_kind = 'maintenance' and seq = 1 and month >= p_from and status = 'calculated';
end $$;
-- the water charge of ONE meter's units under a tariff (progressive: each slab's own rate on the units inside it; whole volume: all units at the rate of the slab the total falls in)
create function public.biz_i_water_slab_charge(p_tariff uuid, p_units numeric, p_digits int) returns numeric language plpgsql stable security definer set search_path = '' as $$
declare t public.biz_water_tariffs; s record; v numeric := 0; r numeric;
begin
  select * into t from public.biz_water_tariffs where id = p_tariff;
  if t.id is null or p_units <= 0 then return 0; end if;
  if t.method = 'rate' then return round(p_units * t.rate_per_unit, p_digits); end if;
  if t.method <> 'slab' then return null; end if;
  if t.slab_mode = 'progressive' then
    for s in select * from public.biz_water_tariff_slabs where tariff_id = t.id and scope = 'individual' order by slab_no loop
      if p_units > s.from_units then v := v + (least(p_units, coalesce(s.to_units, p_units)) - s.from_units) * s.rate; end if;
    end loop;
  else
    select rate into r from public.biz_water_tariff_slabs where tariff_id = t.id and scope = 'individual' and p_units > from_units and (to_units is null or p_units <= to_units);
    v := p_units * coalesce(r, 0);
  end if;
  return round(v, p_digits);
end $$;
create function public.biz_water_common_meter_in_service(p_apartment uuid, p_month date) returns boolean language sql stable security definer set search_path = '' as $$
  select public.fnd_is_member(p_apartment) and exists (select 1 from public.biz_water_meters mt where mt.apartment_id = p_apartment and mt.scope = 'common' and mt.installed_on <= (date_trunc('month', p_month) + interval '1 month - 1 day')::date and (mt.removed_on is null or mt.removed_on >= date_trunc('month', p_month)::date))
$$;

-- ═══ 4. Configuration functions ═══
create function public.biz_i_water_validate_slabs(p_slabs jsonb) returns void language plpgsql immutable set search_path = '' as $$
declare s jsonb; k int := 0; v_prev numeric := 0; v_n int := coalesce(jsonb_array_length(p_slabs), 0); v_from numeric; v_to numeric; v_rate numeric;
begin
  if v_n < 1 then raise exception 'at least one slab is required' using errcode = '22023'; end if;
  for s in select value from jsonb_array_elements(p_slabs) loop
    k := k + 1; v_from := (s->>'from')::numeric; v_to := (s->>'to')::numeric; v_rate := (s->>'rate')::numeric;
    if v_from is null or v_rate is null or v_rate <= 0 then raise exception 'slab %: from and a rate above zero are required', k using errcode = '22023'; end if;
    if v_from <> v_prev then raise exception 'slab %: it must start where the previous one ends (%) and the first must start at 0', k, v_prev using errcode = '22023'; end if;
    if k < v_n and (v_to is null or v_to <= v_from) then raise exception 'slab %: it needs an upper limit above its start', k using errcode = '22023'; end if;
    if k = v_n and v_to is not null then raise exception 'the last slab must be open-ended (no upper limit)' using errcode = '22023'; end if;
    v_prev := coalesce(v_to, v_from);
  end loop;
end $$;
-- the value of COMMON-AREA units under the tariff's common valuation: the residential tariff, a separate flat rate per unit, or separate common-area slabs
create function public.biz_i_water_common_charge(p_tariff uuid, p_units numeric, p_digits int) returns numeric language plpgsql stable security definer set search_path = '' as $$
declare t public.biz_water_tariffs; s record; v numeric := 0; r numeric;
begin
  select * into t from public.biz_water_tariffs where id = p_tariff;
  if t.id is null or p_units <= 0 then return 0; end if;
  if t.common_valuation = 'tariff' then return public.biz_i_water_slab_charge(t.id, p_units, p_digits); end if;
  if t.common_valuation = 'flat_rate' then return round(p_units * t.common_rate, p_digits); end if;
  if t.common_slab_mode = 'progressive' then
    for s in select * from public.biz_water_tariff_slabs where tariff_id = t.id and scope = 'common' order by slab_no loop
      if p_units > s.from_units then v := v + (least(p_units, coalesce(s.to_units, p_units)) - s.from_units) * s.rate; end if;
    end loop;
  else
    select rate into r from public.biz_water_tariff_slabs where tariff_id = t.id and scope = 'common' and p_units > from_units and (to_units is null or p_units <= to_units);
    v := p_units * coalesce(r, 0);
  end if;
  return round(v, p_digits);
end $$;
create function public.biz_water_set_tariff(p_apartment uuid, p_effective_from date, p_method text, p_common_treatment text, p_rate numeric default null, p_slab_mode text default null, p_slabs jsonb default null, p_common_allocation text default 'equal', p_nonmetered_basis text default null, p_nonmetered_amount numeric default null,
  p_hybrid_equal_share numeric default null, p_deemed_source text default null, p_deemed_units numeric default null, p_note text default null,
  p_common_valuation text default 'tariff', p_common_rate numeric default null, p_common_slab_mode text default null, p_common_slabs jsonb default null, p_common_meter_mode text default 'consolidated') returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid; s jsonb; k int := 0;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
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

-- the billing basis: 'tariff' (optionally with a month before which the legacy rule still applies) or 'legacy_rule'. Administrators only; audited.
create function public.biz_water_set_billing_basis(p_apartment uuid, p_basis text, p_legacy_until date, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(p_basis, '') not in ('tariff', 'legacy_rule') then raise exception 'the basis is tariff or legacy_rule' using errcode = '22023'; end if;
  if p_legacy_until is not null and (p_basis <> 'tariff' or p_legacy_until <> date_trunc('month', p_legacy_until)::date) then raise exception 'a legacy-until month goes with the tariff basis and is the first of a month' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  perform public.biz_i_water_month_guard(p_apartment, coalesce(p_legacy_until, date '2000-01-01'));
  insert into public.biz_water_config (apartment_id, billing_basis, legacy_until, set_by) values (p_apartment, p_basis, p_legacy_until, auth.uid())
  on conflict (apartment_id) do update set billing_basis = excluded.billing_basis, legacy_until = excluded.legacy_until, set_by = excluded.set_by, set_at = now();
  perform public.fnd_audit(p_apartment, 'water_billing_basis_set', 'apartment', p_apartment::text, jsonb_build_object('basis', p_basis, 'legacy_until', p_legacy_until, 'reason', p_reason));
end $$;

create function public.biz_water_set_flat_mode(p_apartment uuid, p_flat uuid, p_effective_from date, p_mode text, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_effective_from is null or p_effective_from <> date_trunc('month', p_effective_from)::date then raise exception 'a water mode takes effect on the first day of a month' using errcode = '22023'; end if;
  if coalesce(p_mode, '') not in ('metered', 'non_metered') then raise exception 'unknown water mode' using errcode = '22023'; end if;
  if not exists (select 1 from public.living_flats where id = p_flat and apartment_id = p_apartment) then raise exception 'that flat is not in this apartment' using errcode = '22023'; end if;
  perform public.biz_i_water_month_guard(p_apartment, p_effective_from);
  insert into public.biz_water_flat_modes (apartment_id, flat_id, effective_from, mode, reason, created_by) values (p_apartment, p_flat, p_effective_from, p_mode, p_reason, auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'water_flat_mode_set', 'flat', p_flat::text, jsonb_build_object('effective_from', p_effective_from, 'mode', p_mode, 'reason', p_reason));
  return v;
end $$;

-- an ADDITIONAL meter of a flat that already has one (for example meters 101 and 102 that both belong to flat 101): an exception, with a reason. No dummy flat is created.
create function public.biz_water_add_additional_meter(p_apartment uuid, p_flat uuid, p_serial text, p_installed_on date, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if not exists (select 1 from public.living_flats where id = p_flat and apartment_id = p_apartment) then raise exception 'that flat is not in this apartment' using errcode = '22023'; end if;
  insert into public.biz_water_meters (apartment_id, scope, flat_id, serial, installed_on, additional, exception_reason) values (p_apartment, 'flat', p_flat, p_serial, p_installed_on, true, p_reason) returning id into v;
  perform public.fnd_audit(p_apartment, 'water_additional_meter_added', 'water_meter', v::text, jsonb_build_object('flat', p_flat, 'serial', p_serial, 'reason', p_reason));
  return v;
end $$;

create function public.biz_i_water_map_write(p_meter uuid, p_from date, p_flat uuid, p_reason text) returns int language plpgsql security definer set search_path = '' as $$
declare m public.biz_water_meters;
begin
  select * into m from public.biz_water_meters where id = p_meter;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if m.scope <> 'flat' then raise exception 'only a flat meter can be assigned to another flat' using errcode = '22023'; end if;
  if p_from is null or p_from <> date_trunc('month', p_from)::date then raise exception 'a mapping takes effect on the first day of a month' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if p_flat is not null and not exists (select 1 from public.living_flats where id = p_flat and apartment_id = m.apartment_id) then raise exception 'the flat is not in this apartment' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:watercfg:' || m.apartment_id::text, 0));
  if exists (select 1 from public.biz_water_meter_mappings where meter_id = m.id and effective_from = p_from) then raise exception 'this meter already has a mapping effective that month; use a later month' using errcode = '23505'; end if;
  perform public.biz_i_water_month_guard(m.apartment_id, p_from);
  insert into public.biz_water_meter_mappings (apartment_id, meter_id, effective_from, flat_id, share, reason, created_by) values (m.apartment_id, m.id, p_from, p_flat, 1, p_reason, auth.uid());
  perform public.fnd_audit(m.apartment_id, 'water_meter_mapped', 'water_meter', m.id::text, jsonb_build_object('effective_from', p_from, 'flat', p_flat, 'reason', p_reason));
  return 1;
end $$;
-- the exception: this meter's consumption is billed to ONE other actual flat from the month (several meters may belong to one flat; each is calculated separately and consolidated on that flat)
create function public.biz_water_map_meter(p_meter uuid, p_effective_from date, p_flat uuid, p_reason text) returns int language plpgsql security definer set search_path = '' as $$
declare own uuid;
begin
  select flat_id into own from public.biz_water_meters where id = p_meter;
  if p_flat is null then raise exception 'a flat is required' using errcode = '22023'; end if;
  if p_flat = own then raise exception 'that is the meter''s own flat; use biz_water_unmap_meter to end an exception' using errcode = '22023'; end if;
  return public.biz_i_water_map_write(p_meter, p_effective_from, p_flat, p_reason);
end $$;
create function public.biz_water_unmap_meter(p_meter uuid, p_effective_from date, p_reason text) returns int language sql security definer set search_path = '' as $$
  select public.biz_i_water_map_write(p_meter, p_effective_from, null, p_reason)
$$;

create function public.biz_water_preview_charge(p_apartment uuid, p_month date, p_units numeric) returns numeric language plpgsql stable security definer set search_path = '' as $$
declare t uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_member(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  t := public.biz_water_tariff_in_force(p_apartment, p_month);
  if t is null or p_units is null or p_units < 0 then return null; end if;
  return public.biz_i_water_slab_charge(t, p_units, public.biz_i_digits(p_apartment, p_month));
end $$;

-- ═══ 5. Common-area water estimate (only when common water applies and no common meter exists) ═══
create function public.biz_water_set_common_estimate(p_apartment uuid, p_month date, p_amount numeric, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_month date := date_trunc('month', p_month)::date; t public.biz_water_tariffs; v_digits int;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into t from public.biz_water_tariffs where id = public.biz_water_tariff_in_force(p_apartment, v_month);
  if t.id is null or t.common_treatment = 'not_applicable' then raise exception 'common-area water does not apply to that month' using errcode = '55000'; end if;
  if public.biz_water_common_meter_in_service(p_apartment, v_month) then raise exception 'a common meter is in service; the amount is calculated from its readings' using errcode = '55000'; end if;
  if public.biz_i_water_locked(p_apartment, v_month) or exists (select 1 from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'maintenance' and seq = 1 and month = v_month and status in ('published', 'collection', 'closed')) then
    raise exception 'that month is already published' using errcode = '55000'; end if;
  v_digits := public.biz_i_digits(p_apartment, v_month);
  if p_amount is null or p_amount < 0 or p_amount <> round(p_amount, v_digits) then raise exception 'the estimate must be zero or more within the currency decimals' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  insert into public.biz_water_common_estimates (apartment_id, month, amount, reason, set_by) values (p_apartment, v_month, p_amount, p_reason, auth.uid())
  on conflict (apartment_id, month) do update set amount = excluded.amount, reason = excluded.reason, set_by = excluded.set_by, set_at = now() returning id into v;
  perform public.biz_i_water_month_guard(p_apartment, v_month);
  perform public.fnd_audit(p_apartment, 'water_common_estimate_set', 'apartment', p_apartment::text, jsonb_build_object('month', v_month, 'amount', p_amount, 'reason', p_reason));
  return v;
end $$;

-- ═══ 6. Recovery-gap carry-forward with a configurable approval policy ═══
-- people who can post (administrators and treasurers) in the apartment: a sole operator cannot satisfy maker-checker
create function public.biz_i_water_operator_count(p_apartment uuid) returns int language sql stable security definer set search_path = '' as $$
  select count(distinct m.user_id)::int from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id and m.apartment_id = r.apartment_id
   where m.apartment_id = p_apartment and m.status = 'active' and m.valid_during @> current_date and r.valid_during @> current_date and r.role in ('admin', 'treasurer')
$$;
-- the unilateral amount an administrator may approve alone: maker_checker 0; threshold = the threshold; single_admin unlimited. A policy is WEAKER when this grows.
create function public.biz_i_water_policy_limit(p_mode text, p_threshold numeric) returns numeric language sql immutable set search_path = '' as $$
  select case p_mode when 'maker_checker' then 0::numeric when 'threshold' then p_threshold else 1e18::numeric end
$$;
-- the policy in force: the latest recorded one; with none, a sole operator is single_admin (maker-checker cannot be satisfied by one person) and everyone else is maker_checker
create function public.biz_i_water_gap_policy_now(p_apartment uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare p public.biz_water_gap_policies;
begin
  select * into p from public.biz_water_gap_policies where apartment_id = p_apartment order by set_at desc, id desc limit 1;
  if p.id is null then return jsonb_build_object('mode', case when public.biz_i_water_operator_count(p_apartment) <= 1 then 'single_admin' else 'maker_checker' end, 'threshold', null, 'recorded', false); end if;
  return jsonb_build_object('mode', p.mode, 'threshold', p.threshold, 'recorded', true);
end $$;
-- the policy is established during apartment configuration. WEAKENING an existing or default stricter policy in an apartment with more than one operator needs explicit confirmation and a reason of at least 10 characters,
-- and is recorded as weakened; strengthening and a sole operator's choice need none. Nothing is weakened silently.
create function public.biz_water_set_gap_policy(p_apartment uuid, p_mode text, p_threshold numeric, p_reason text, p_confirm_weaken boolean default false) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; cur jsonb; v_weak boolean; v_ops int;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(p_mode, '') not in ('single_admin', 'maker_checker', 'threshold') then raise exception 'the policy is single_admin, maker_checker or threshold' using errcode = '22023'; end if;
  if (p_mode = 'threshold') <> (p_threshold is not null) or (p_threshold is not null and p_threshold <= 0) then raise exception 'a threshold above zero goes with the threshold policy only' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:watercfg:' || p_apartment::text, 0));
  cur := public.biz_i_water_gap_policy_now(p_apartment); v_ops := public.biz_i_water_operator_count(p_apartment);
  v_weak := public.biz_i_water_policy_limit(p_mode, p_threshold) > public.biz_i_water_policy_limit(cur->>'mode', (cur->>'threshold')::numeric);
  if v_weak and v_ops > 1 and not (coalesce(p_confirm_weaken, false) and length(trim(p_reason)) >= 10) then
    raise exception 'this weakens the approval policy (now %); confirm it and give a reason of at least 10 characters', cur->>'mode' using errcode = '55000'; end if;
  insert into public.biz_water_gap_policies (apartment_id, mode, threshold, reason, set_by, weakened, previous_mode) values (p_apartment, p_mode, p_threshold, p_reason, auth.uid(), v_weak and v_ops > 1, cur->>'mode') returning id into v;
  perform public.fnd_audit(p_apartment, 'water_gap_policy_set', 'apartment', p_apartment::text, jsonb_build_object('mode', p_mode, 'threshold', p_threshold, 'previous', cur, 'weakened', v_weak and v_ops > 1, 'reason', p_reason));
  return v;
end $$;
-- the rule that applies to ONE amount: single_admin (an administrator may approve, including their own proposal) or maker_checker (a different manager approves)
create function public.biz_i_water_gap_rule(p_apartment uuid, p_amount numeric) returns text language plpgsql stable security definer set search_path = '' as $$
declare cur jsonb := public.biz_i_water_gap_policy_now(p_apartment);
begin
  return case when cur->>'mode' = 'single_admin' then 'single_admin' when cur->>'mode' = 'maker_checker' then 'maker_checker' when p_amount <= (cur->>'threshold')::numeric then 'single_admin' else 'maker_checker' end;
end $$;
create function public.biz_water_propose_gap_carry(p_apartment uuid, p_source_month date, p_amount numeric, p_target_month date, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare sn public.biz_water_period_snapshots; per public.biz_maint_periods; v uuid; v_src date := date_trunc('month', p_source_month)::date; v_tgt date := date_trunc('month', p_target_month)::date; v_digits int; v_rule text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:watercfg:' || p_apartment::text, 0));
  select s.* into sn from public.biz_water_period_snapshots s join public.biz_maint_periods p on p.id = s.period_id where s.apartment_id = p_apartment and s.month = v_src and p.period_kind = 'water' order by p.seq desc limit 1;
  if sn.period_id is null then raise exception 'there is no prepared water billing for the source month' using errcode = 'PT404'; end if;
  select * into per from public.biz_maint_periods where id = sn.period_id;
  if per.status not in ('published', 'collection', 'closed') then raise exception 'the gap is final only once the source month is published' using errcode = '55000'; end if;
  if sn.gap <= 0 then raise exception 'the source month has no recovery gap (individual charges, common water and association-funded amounts already account for the cost)' using errcode = '55000'; end if;
  v_digits := public.biz_i_digits(p_apartment, v_src);
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, v_digits) then raise exception 'the amount must be above zero within the currency decimals' using errcode = '22023'; end if;
  if p_amount > sn.gap then raise exception 'the amount (%) exceeds the gap (%)', p_amount, sn.gap using errcode = '23514'; end if;
  if v_tgt <= v_src then raise exception 'the target month must be after the source month' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if public.biz_i_water_locked(p_apartment, v_tgt) then raise exception 'the target month is already published' using errcode = '55000'; end if;
  v_rule := public.biz_i_water_gap_rule(p_apartment, p_amount);
  insert into public.biz_water_gap_carryforwards (apartment_id, source_month, target_month, amount, reason, approval_rule, proposed_by) values (p_apartment, v_src, v_tgt, p_amount, p_reason, v_rule, auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'water_gap_carry_proposed', 'water_gap_carry', v::text, jsonb_build_object('source', v_src, 'target', v_tgt, 'amount', p_amount, 'gap', sn.gap, 'rule', v_rule));
  if v_rule = 'single_admin' and public.fnd_is_admin(p_apartment) then
    update public.biz_water_gap_carryforwards set status = 'approved', decided_by = auth.uid(), decided_at = now(), decision_note = 'approved under the single-administrator policy' where id = v;
    perform public.biz_i_water_invalidate(p_apartment, v_tgt);
    perform public.fnd_audit(p_apartment, 'water_gap_carry_approved', 'water_gap_carry', v::text, jsonb_build_object('amount', p_amount, 'rule', v_rule, 'automatic', true));
  end if;
  return v;
end $$;
create function public.biz_water_decide_gap_carry(p_id uuid, p_approve boolean, p_note text default null) returns void language plpgsql security definer set search_path = '' as $$
declare g public.biz_water_gap_carryforwards;
begin
  select * into g from public.biz_water_gap_carryforwards where id = p_id for update;
  if g.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(g.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if g.status <> 'proposed' then raise exception 'this carry-forward was already decided' using errcode = '55000'; end if;
  if g.approval_rule = 'single_admin' then
    if not public.fnd_is_admin(g.apartment_id) then raise exception 'under the single-administrator policy only an administrator can decide' using errcode = '42501'; end if;
  else
    if not public.fnd_can_post(g.apartment_id) and not public.fnd_is_admin(g.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
    if g.proposed_by = auth.uid() then raise exception 'under maker-checker the proposer cannot approve their own carry-forward' using errcode = '42501'; end if;
  end if;
  if p_approve and public.biz_i_water_locked(g.apartment_id, g.target_month) then raise exception 'the target month is already published' using errcode = '55000'; end if;
  update public.biz_water_gap_carryforwards set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), decision_note = p_note where id = g.id;
  if p_approve then perform public.biz_i_water_invalidate(g.apartment_id, g.target_month); end if;
  perform public.fnd_audit(g.apartment_id, case when p_approve then 'water_gap_carry_approved' else 'water_gap_carry_rejected' end, 'water_gap_carry', g.id::text, jsonb_build_object('amount', g.amount, 'rule', g.approval_rule, 'note', p_note));
end $$;
create function public.biz_water_cancel_gap_carry(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare g public.biz_water_gap_carryforwards; v_status text;
begin
  select * into g from public.biz_water_gap_carryforwards where id = p_id for update;
  if g.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(g.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if g.status not in ('proposed', 'approved') then raise exception 'only a proposed or approved carry-forward can be cancelled' using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if g.applied_period_id is not null then
    select status into v_status from public.biz_maint_periods where id = g.applied_period_id;
    if v_status in ('published', 'collection', 'closed') then raise exception 'the carried amount is on a published bill and cannot be cancelled' using errcode = '55000'; end if;
  end if;
  update public.biz_water_gap_carryforwards set status = 'cancelled', applied_period_id = null, decision_note = coalesce(decision_note || ' | ', '') || 'cancelled: ' || p_reason where id = g.id;
  perform public.biz_i_water_invalidate(g.apartment_id, g.target_month);
  perform public.fnd_audit(g.apartment_id, 'water_gap_carry_cancelled', 'water_gap_carry', g.id::text, jsonb_build_object('reason', p_reason));
end $$;

-- ═══ 7. Prepare and calculate with tariffs (core shared by the preview and the real preparation) ═══
-- Individual meter charges are calculated per meter and consolidated on the actual flat. Common-area water is valued SEPARATELY (common meters, or the manual estimate) and is recovered through the maintenance component, absorbed,
-- or not applicable; it never changes an individual charge. Nothing is invented: a metered flat or in-service meter without a reading is a refusal; non-metered flats are billed by the configured method.
create function public.biz_i_water_prepare_core(p_period uuid, p_commit boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; t public.biz_water_tariffs; v_t uuid; v_digits int;
  flats uuid[]; nos text[]; areas numeric[]; nm boolean[]; n int; i int; k int; q int;
  bu_flat uuid[] := '{}'; bu_root uuid[] := '{}'; bu_units numeric[] := '{}'; bu_amt numeric[]; nbu int := 0;
  m record; rd record; tg record; cr record; v_mf date; v_units numeric; v_root uuid; v_est int := 0; v_missing text := '';
  fu numeric[]; nmc numeric[]; fa numeric[]; v_cnt int := 0; v_summ numeric := 0; v_areasum numeric := 0; v_common numeric := 0; v_cmeter boolean; v_cost numeric; v_ind_units numeric;
  v_cvalue numeric := 0; v_crec numeric := 0; v_cfund numeric := 0; v_cest boolean := false; v_cest_amt numeric; v_ind numeric; v_pool numeric; v_nmmoney numeric := 0; v_gap numeric := 0; v_carry numeric := 0;
  nmidx int[] := '{}'; w numeric[]; part numeric[]; part2 numeric[]; v_eq numeric; v_deemed numeric; v_detail jsonb; v_slabs jsonb; v_cslabs jsonb; v_params jsonb; v_ca numeric[]; v_mpub boolean; v_mamt numeric; v_gapmonth text;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.period_kind <> 'water' then raise exception 'this is not a water period' using errcode = '22023'; end if;
  if per.status not in ('draft', 'calculated') then raise exception 'a published period cannot be prepared again' using errcode = '55000'; end if;
  v_t := public.biz_water_tariff_in_force(per.apartment_id, per.month);
  if v_t is null then raise exception 'no water tariff is in force for % (readiness issue: add an effective-dated tariff or set the billing basis)', to_char(per.month, 'Mon YYYY') using errcode = '22023'; end if;
  select * into t from public.biz_water_tariffs where id = v_t;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || per.apartment_id::text, 0));
  v_digits := public.biz_i_digits(per.apartment_id, per.month);
  select array_agg(f.id order by f.flat_no, f.id), array_agg(f.flat_no order by f.flat_no, f.id), array_agg(f.sq_ft order by f.flat_no, f.id) into flats, nos, areas
    from public.living_flats f where f.apartment_id = per.apartment_id and not f.excluded_from_billing and f.merged_into_flat_id is null;
  n := coalesce(array_length(flats, 1), 0);
  if n = 0 then raise exception 'the apartment has no billable flats' using errcode = '22023'; end if;
  nm := array_fill(false, array[n]);
  for i in 1..n loop nm[i] := coalesce((select mode from public.biz_water_flat_modes where flat_id = flats[i] and effective_from <= per.month order by effective_from desc limit 1), 'metered') = 'non_metered'; end loop;
  -- measured consumption per METER (billing unit = the meter and its replacements), attributed to the ACTUAL flat through any exceptional mapping
  for m in select * from public.biz_water_meters mt where mt.apartment_id = per.apartment_id and mt.scope = 'flat' and mt.installed_on <= (per.month + interval '1 month - 1 day')::date and (mt.removed_on is null or mt.removed_on >= per.month) order by mt.serial loop
    select * into rd from public.biz_water_readings where meter_id = m.id and month = per.month;
    if rd.id is null then raise exception 'meter % has no reading for this month', m.serial using errcode = '22023'; end if;
    v_units := rd.closing - rd.opening; if rd.estimated then v_est := v_est + 1; end if;
    v_root := public.biz_i_water_meter_root(m.id);
    select max(effective_from) into v_mf from public.biz_water_meter_mappings where meter_id = m.id and effective_from <= per.month;
    for tg in select coalesce(x.flat_id, m.flat_id) as flat_id, x.share from public.biz_water_meter_mappings x where x.meter_id = m.id and x.effective_from = v_mf
              union all select m.flat_id, 1::numeric where v_mf is null loop
      i := array_position(flats, tg.flat_id);
      if i is null then raise exception 'meter % is attributed to a flat that is not billable', m.serial using errcode = '22023'; end if;
      if nm[i] then raise exception 'flat % is non-metered but meter % has a reading attributed to it', nos[i], m.serial using errcode = '22023'; end if;
      q := 0; for k in 1..nbu loop if bu_flat[k] = tg.flat_id and bu_root[k] = v_root then q := k; exit; end if; end loop;
      if q = 0 then nbu := nbu + 1; bu_flat[nbu] := tg.flat_id; bu_root[nbu] := v_root; bu_units[nbu] := v_units * tg.share; else bu_units[q] := bu_units[q] + v_units * tg.share; end if;
    end loop;
  end loop;
  fu := array_fill(0::numeric, array[n]);
  for k in 1..nbu loop i := array_position(flats, bu_flat[k]); fu[i] := fu[i] + bu_units[k]; end loop;
  for i in 1..n loop
    if not nm[i] and not exists (select 1 from unnest(bu_flat) x where x = flats[i]) then v_missing := v_missing || nos[i] || ', '; end if;
    if not nm[i] then v_summ := v_summ + fu[i]; v_cnt := v_cnt + 1; if areas[i] is not null then v_areasum := v_areasum + areas[i]; end if; else nmidx := nmidx || i; end if;
  end loop;
  if v_missing <> '' then raise exception 'no meter reading is attributed to flat(s): %', rtrim(v_missing, ', ') using errcode = '22023'; end if;
  -- NON-METERED flats: no reading is ever invented. Money-based methods give an amount per flat; deemed consumption gives deemed UNITS that go through the tariff.
  nmc := array_fill(0::numeric, array[n]);
  if coalesce(array_length(nmidx, 1), 0) > 0 then
    if t.nonmetered_basis is null then raise exception 'flat % is non-metered but the tariff has no non-metered basis', nos[nmidx[1]] using errcode = '22023'; end if;
    if t.nonmetered_basis = 'fixed' then
      foreach i in array nmidx loop nmc[i] := t.nonmetered_amount; end loop;
    elsif t.nonmetered_basis in ('equal', 'area', 'hybrid') then
      w := '{}'; part := '{}'; part2 := '{}';
      foreach i in array nmidx loop
        if t.nonmetered_basis in ('area', 'hybrid') and areas[i] is null then raise exception 'the area share needs the area of flat %', nos[i] using errcode = '22023'; end if;
        w := w || coalesce(areas[i], 0);
      end loop;
      v_eq := case t.nonmetered_basis when 'equal' then t.nonmetered_amount when 'area' then 0 else round(t.nonmetered_amount * t.hybrid_equal_share, v_digits) end;
      part := case when v_eq > 0 then public.biz_i_apportion(v_eq, array_fill(1::numeric, array[array_length(nmidx, 1)]), v_digits) else array_fill(0::numeric, array[array_length(nmidx, 1)]) end;
      part2 := case when t.nonmetered_amount - v_eq > 0 then public.biz_i_apportion(t.nonmetered_amount - v_eq, w, v_digits) else array_fill(0::numeric, array[array_length(nmidx, 1)]) end;
      for k in 1..array_length(nmidx, 1) loop nmc[nmidx[k]] := part[k] + part2[k]; end loop;
    else   -- deemed consumption
      if t.deemed_source in ('metered_average', 'area_rate') and v_cnt = 0 then raise exception 'deemed consumption from the metered flats needs at least one metered flat' using errcode = '22023'; end if;
      if t.deemed_source = 'area_rate' and (v_areasum <= 0 or exists (select 1 from unnest(areas, nm) as u(a, z) where a is null)) then raise exception 'the area-based deemed consumption needs the area of every flat' using errcode = '22023'; end if;
      foreach i in array nmidx loop
        v_deemed := case t.deemed_source when 'fixed_units' then t.deemed_units when 'metered_average' then v_summ / v_cnt else v_summ / v_areasum * areas[i] end;
        nbu := nbu + 1; bu_flat[nbu] := flats[i]; bu_root[nbu] := flats[i]; bu_units[nbu] := v_deemed; fu[i] := v_deemed;
      end loop;
    end if;
    v_nmmoney := (select coalesce(sum(x), 0) from unnest(nmc) x);
  end if;
  v_ind_units := (select coalesce(sum(x), 0) from unnest(bu_units) x);
  if v_ind_units <= 0 and v_nmmoney <= 0 then raise exception 'no water consumption was recorded for the month' using errcode = '22023'; end if;
  select coalesce(sum(cost), 0) into v_cost from public.biz_water_supply_entries where apartment_id = per.apartment_id and month = per.month;
  -- COMMON-area water: valued separately; never added to an individual meter
  v_cmeter := public.biz_water_common_meter_in_service(per.apartment_id, per.month);
  if t.common_treatment <> 'not_applicable' then
    if v_cmeter then
      if exists (select 1 from public.biz_water_meters mt where mt.apartment_id = per.apartment_id and mt.scope = 'common' and mt.installed_on <= (per.month + interval '1 month - 1 day')::date and (mt.removed_on is null or mt.removed_on >= per.month)
                 and not exists (select 1 from public.biz_water_readings r where r.meter_id = mt.id and r.month = per.month)) then raise exception 'an in-service common-area meter has no reading for this month' using errcode = '22023'; end if;
      select coalesce(sum(r.closing - r.opening), 0) into v_common from public.biz_water_readings r join public.biz_water_meters mt on mt.id = r.meter_id where mt.apartment_id = per.apartment_id and mt.scope = 'common' and r.month = per.month;
      if t.method = 'cost_recovery' then
        if v_cost <= 0 then raise exception 'no water cost was recorded for the month' using errcode = '22023'; end if;
        v_cvalue := case when v_ind_units + v_common > 0 then round(v_cost * v_common / (v_ind_units + v_common), v_digits) else 0 end;
      elsif t.common_meter_mode = 'consolidated' then
        v_cvalue := public.biz_i_water_common_charge(t.id, v_common, v_digits);
      else   -- several common meters valued independently (a replacement continues its predecessor)
        for cr in select sum(r.closing - r.opening) as u from public.biz_water_readings r join public.biz_water_meters mt on mt.id = r.meter_id where mt.apartment_id = per.apartment_id and mt.scope = 'common' and r.month = per.month group by public.biz_i_water_meter_root(mt.id) loop
          v_cvalue := v_cvalue + public.biz_i_water_common_charge(t.id, cr.u, v_digits);
        end loop;
      end if;
    else
      select amount into v_cest_amt from public.biz_water_common_estimates where apartment_id = per.apartment_id and month = per.month;
      if v_cest_amt is null then raise exception 'common-area water applies but there is no common meter and no manual estimate for the month (readiness issue)' using errcode = '22023'; end if;
      v_cvalue := v_cest_amt; v_cest := true;
    end if;
    if t.common_treatment = 'recover' then v_crec := v_cvalue; else v_cfund := v_cvalue; end if;
  end if;
  -- INDIVIDUAL charges per billing unit, then consolidated on the actual flat
  bu_amt := array_fill(0::numeric, array[nbu]);
  if t.method = 'cost_recovery' then
    if v_cost <= 0 then raise exception 'no water cost was recorded for the month' using errcode = '22023'; end if;
    v_pool := v_cost - v_cvalue - v_nmmoney;
    if v_pool < 0 then raise exception 'the common water and the non-metered amounts (%) exceed the water cost of the month (%)', v_cvalue + v_nmmoney, v_cost using errcode = '22023'; end if;
    if v_ind_units > 0 then bu_amt := public.biz_i_apportion(v_pool, bu_units, v_digits); end if;
  else
    for k in 1..nbu loop bu_amt[k] := public.biz_i_water_slab_charge(t.id, bu_units[k], v_digits); end loop;
  end if;
  fa := nmc;
  for k in 1..nbu loop i := array_position(flats, bu_flat[k]); fa[i] := fa[i] + bu_amt[k]; end loop;
  v_ind := (select coalesce(sum(x), 0) from unnest(fa) x);
  if v_ind <= 0 then raise exception 'nothing to bill' using errcode = '22023'; end if;
  v_gap := case when v_cost > 0 then v_cost - v_ind - v_crec - v_cfund else 0 end;
  if exists (select 1 from public.biz_water_expense_links l join public.biz_recovery_schedules s on s.expense_id = l.expense_id and s.status in ('active', 'completed') where l.apartment_id = per.apartment_id and l.month = per.month) then
    raise exception 'an expense linked to water billing also has a maintenance recovery schedule' using errcode = '55000'; end if;
  -- the common component already billed in a PUBLISHED regular maintenance period cannot change
  select true, coalesce(sum(i.amount) filter (where i.inputs->>'method' = 'common_water'), 0) into v_mpub, v_mamt from public.biz_maint_periods mp left join public.biz_maint_bills b on b.period_id = mp.id left join public.biz_maint_bill_items i on i.bill_id = b.id
   where mp.apartment_id = per.apartment_id and mp.period_kind = 'maintenance' and mp.seq = 1 and mp.month = per.month and mp.status in ('published', 'collection', 'closed') group by mp.id;
  if coalesce(v_mpub, false) and v_mamt <> v_crec then raise exception 'the common water (%) differs from what the published maintenance bills of the month carry (%); it can no longer change', v_crec, v_mamt using errcode = '55000'; end if;
  select coalesce(sum(amount), 0) into v_carry from public.biz_water_gap_carryforwards where apartment_id = per.apartment_id and target_month = per.month and status = 'approved' and (applied_period_id is null or applied_period_id = per.id);
  select jsonb_agg(jsonb_build_object('flat', flats[x], 'flat_no', nos[x], 'non_metered', nm[x], 'base_units', fu[x], 'billed_units', fu[x], 'non_metered_charge', nmc[x], 'amount', fa[x],
           'meters', (select coalesce(jsonb_agg(jsonb_build_object('meter_chain', bu_root[y], 'units', bu_units[y], 'charge', bu_amt[y]) order by y), '[]'::jsonb) from generate_series(1, nbu) y where bu_flat[y] = flats[x])) order by x) into v_detail from generate_series(1, n) x;
  if not p_commit then
    return jsonb_build_object('preview', true, 'tariff', t.id, 'total_cost', v_cost, 'individual_charges', v_ind, 'common_value', v_cvalue, 'common_recovered', v_crec, 'association_funded', v_cfund, 'common_estimated', v_cest, 'common_units', v_common,
      'gap', v_gap, 'carried_in', v_carry, 'flat_units', v_ind_units, 'estimated_readings', v_est, 'flats', v_detail);
  end if;
  delete from public.biz_maint_bill_items where bill_id in (select id from public.biz_maint_bills where period_id = per.id);
  delete from public.biz_maint_bills where period_id = per.id;
  delete from public.biz_maint_charges where period_id = per.id;
  delete from public.biz_maint_consumption_inputs where period_id = per.id;
  update public.biz_water_gap_carryforwards set applied_period_id = null where applied_period_id = per.id and status = 'approved';
  select jsonb_object_agg(flats[x]::text, fa[x]) into v_params from generate_series(1, n) x;
  insert into public.biz_maint_charges (apartment_id, period_id, description, method, total_amount, params)
  values (per.apartment_id, per.id, 'Water charges ' || to_char(per.month, 'Mon YYYY'), 'custom', v_ind, jsonb_build_object('amounts', v_params, 'tariff', t.id, 'tariff_method', t.method));
  if v_carry > 0 then
    v_ca := public.biz_i_apportion(v_carry, fa, v_digits);
    select jsonb_object_agg(flats[x]::text, v_ca[x]) into v_params from generate_series(1, n) x;
    select string_agg(to_char(source_month, 'YYYY-MM'), ',' order by source_month) into v_gapmonth from public.biz_water_gap_carryforwards where apartment_id = per.apartment_id and target_month = per.month and status = 'approved' and applied_period_id is null;
    insert into public.biz_maint_charges (apartment_id, period_id, description, method, total_amount, params)
    values (per.apartment_id, per.id, 'Water recovery carried forward', 'custom', v_carry, jsonb_build_object('amounts', v_params, 'carried_from', v_gapmonth));
    update public.biz_water_gap_carryforwards set applied_period_id = per.id where apartment_id = per.apartment_id and target_month = per.month and status = 'approved' and applied_period_id is null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('from', from_units, 'to', to_units, 'rate', rate) order by slab_no), '[]'::jsonb) into v_slabs from public.biz_water_tariff_slabs where tariff_id = t.id and scope = 'individual';
  select coalesce(jsonb_agg(jsonb_build_object('from', from_units, 'to', to_units, 'rate', rate) order by slab_no), '[]'::jsonb) into v_cslabs from public.biz_water_tariff_slabs where tariff_id = t.id and scope = 'common';
  delete from public.biz_water_period_snapshots where period_id = per.id;
  insert into public.biz_water_period_snapshots (period_id, apartment_id, month, rule, total_cost, recoverable, gap, common_units, flat_units, estimated_readings, prepared_by, tariff_id, carried_in, flat_detail, individual_charges, common_value, common_recovered, association_funded, common_estimated)
  values (per.id, per.apartment_id, per.month, (to_jsonb(t) - 'created_by' - 'created_at') || jsonb_build_object('slabs', v_slabs, 'common_slabs', v_cslabs), v_cost, v_ind + v_crec, v_gap, v_common,
          (select jsonb_agg(jsonb_build_object('flat', flats[x], 'flat_no', nos[x], 'units', fu[x], 'weight', fu[x]) order by x) from generate_series(1, n) x), v_est, auth.uid(), t.id, v_carry, v_detail, v_ind, v_cvalue, v_crec, v_cfund, v_cest);
  update public.biz_maint_periods set status = 'draft' where id = per.id and status = 'calculated';
  update public.biz_maint_periods set status = 'draft' where apartment_id = per.apartment_id and period_kind = 'maintenance' and seq = 1 and month = per.month and status = 'calculated';   -- the common component may have changed
  perform public.biz_calculate_period(per.id);
  return jsonb_build_object('tariff', t.id, 'total_cost', v_cost, 'individual_charges', v_ind, 'common_value', v_cvalue, 'common_recovered', v_crec, 'association_funded', v_cfund, 'common_estimated', v_cest, 'common_units', v_common,
    'recoverable', v_ind + v_crec, 'gap', v_gap, 'carried_in', v_carry, 'flat_units', v_ind_units, 'estimated_readings', v_est);
end $$;

alter function public.biz_water_prepare_period(uuid) rename to biz_i_water_prepare_legacy;
revoke all on function public.biz_i_water_prepare_legacy(uuid) from public, anon, authenticated;
create function public.biz_water_prepare_period(p_period uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods;
begin
  select * into per from public.biz_maint_periods where id = p_period;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.period_kind = 'water' and public.biz_water_basis_for(per.apartment_id, per.month) = 'legacy_rule' then return public.biz_i_water_prepare_legacy(p_period); end if;
  return public.biz_i_water_prepare_core(p_period, true);
end $$;
-- a READ-ONLY calculation preview: the same calculation, nothing is stored and no bill is created
create function public.biz_water_preview_period(p_period uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods;
begin
  select * into per from public.biz_maint_periods where id = p_period;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.period_kind = 'water' and public.biz_water_basis_for(per.apartment_id, per.month) = 'legacy_rule' then raise exception 'a preview is available for tariff billing only' using errcode = '55000'; end if;
  return public.biz_i_water_prepare_core(p_period, false);
end $$;

-- setup issues of one month (for the screens): everything that would stop the preparation, with a stable code
create function public.biz_water_setup_issues(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; t public.biz_water_tariffs; r jsonb := '[]'::jsonb; s text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if public.biz_water_basis_for(p_apartment, v_month) = 'legacy_rule' then
    if not exists (select 1 from public.biz_water_rules where apartment_id = p_apartment) then r := r || jsonb_build_object('code', 'legacy_rule_missing', 'message', 'The legacy billing rule is not configured.'); end if;
    return r;
  end if;
  select * into t from public.biz_water_tariffs where id = public.biz_water_tariff_in_force(p_apartment, v_month);
  if t.id is null then return r || jsonb_build_object('code', 'no_tariff', 'message', 'No water tariff is in force for ' || to_char(v_month, 'Mon YYYY') || '.'); end if;
  if t.nonmetered_basis is null and exists (select 1 from public.biz_water_flat_modes x where x.apartment_id = p_apartment and x.effective_from <= v_month and x.mode = 'non_metered'
        and x.effective_from = (select max(y.effective_from) from public.biz_water_flat_modes y where y.flat_id = x.flat_id and y.effective_from <= v_month)) then
    r := r || jsonb_build_object('code', 'nonmetered_basis_missing', 'message', 'A flat is non-metered but the tariff has no non-metered billing method.'); end if;
  if t.common_treatment <> 'not_applicable' and not public.biz_water_common_meter_in_service(p_apartment, v_month) and not exists (select 1 from public.biz_water_common_estimates where apartment_id = p_apartment and month = v_month) then
    r := r || jsonb_build_object('code', 'common_estimate_needed', 'message', 'Common-area water applies but there is no common meter; an authorised manager must enter an estimate.'); end if;
  select string_agg(mt.serial, ', ' order by mt.serial) into s from public.biz_water_meters mt where mt.apartment_id = p_apartment and mt.scope in ('flat', 'common') and mt.installed_on <= (v_month + interval '1 month - 1 day')::date and (mt.removed_on is null or mt.removed_on >= v_month)
     and (mt.scope = 'flat' or t.common_treatment <> 'not_applicable') and not exists (select 1 from public.biz_water_readings rd where rd.meter_id = mt.id and rd.month = v_month);
  if s is not null then r := r || jsonb_build_object('code', 'reading_missing', 'message', 'No reading for meter(s): ' || s || '.'); end if;
  return r;
end $$;

-- publication of a regular maintenance period: when common-area water is to be recovered the component must be part of the bills (calculated and included), so it can never be missing or recovered twice
create function public.biz_i_guard_common_water_publication() returns trigger language plpgsql security invoker set search_path = '' as $$
declare t public.biz_water_tariffs; v_crec numeric; v_has boolean; v_amt numeric;
begin
  if new.status = 'published' and old.status is distinct from 'published' and new.period_kind = 'maintenance' and new.seq = 1 then
    select * into t from public.biz_water_tariffs where id = public.biz_water_tariff_in_force(new.apartment_id, new.month);
    if t.id is not null and t.common_treatment = 'recover' then
      select s.common_recovered, true into v_crec, v_has from public.biz_water_period_snapshots s join public.biz_maint_periods wp on wp.id = s.period_id
       where s.apartment_id = new.apartment_id and s.month = new.month and wp.period_kind = 'water' and wp.status in ('calculated', 'published', 'collection', 'closed') order by wp.seq desc limit 1;
      if not coalesce(v_has, false) then raise exception 'the common-area water of the month has not been calculated; prepare the water billing first' using errcode = '55000'; end if;
      select coalesce(sum(i.amount), 0) into v_amt from public.biz_maint_bills b join public.biz_maint_bill_items i on i.bill_id = b.id where b.period_id = new.id and i.inputs->>'method' = 'common_water';
      if v_amt <> v_crec then raise exception 'the common-area water (%) is not part of these bills (%); calculate them again', v_crec, v_amt using errcode = '55000'; end if;
    end if;
  end if;
  return new;
end $$;
create trigger biz_common_water_publication_guard before update on public.biz_maint_periods for each row execute function public.biz_i_guard_common_water_publication();

-- ═══ 8. Views ═══
create view public.biz_v_water_tariffs with (security_barrier = true) as
  select t.id as tariff_id, t.apartment_id, t.effective_from, t.method, t.rate_per_unit, t.slab_mode, t.common_treatment, t.common_allocation, t.common_valuation, t.common_rate, t.common_slab_mode, t.common_meter_mode, t.nonmetered_basis, t.nonmetered_amount, t.hybrid_equal_share, t.deemed_source, t.deemed_units, t.note,
         (select coalesce(jsonb_agg(jsonb_build_object('slab', s.slab_no, 'from', s.from_units, 'to', s.to_units, 'rate', s.rate) order by s.slab_no), '[]'::jsonb) from public.biz_water_tariff_slabs s where s.tariff_id = t.id and s.scope = 'individual') as slabs,
         (select coalesce(jsonb_agg(jsonb_build_object('slab', s.slab_no, 'from', s.from_units, 'to', s.to_units, 'rate', s.rate) order by s.slab_no), '[]'::jsonb) from public.biz_water_tariff_slabs s where s.tariff_id = t.id and s.scope = 'common') as common_slabs,
         (t.id = public.biz_water_tariff_in_force(t.apartment_id, current_date)) as in_force
    from public.biz_water_tariffs t where public.fnd_is_member(t.apartment_id);
create view public.biz_v_water_config with (security_barrier = true) as
  select a.id as apartment_id, public.biz_water_basis_for(a.id, current_date) as basis_now, c.billing_basis as configured_basis, c.legacy_until
    from public.living_apartments a left join public.biz_water_config c on c.apartment_id = a.id where public.fnd_is_manager(a.id);
create view public.biz_v_water_flat_modes with (security_barrier = true) as
  select x.apartment_id, x.flat_id, f.flat_no, x.effective_from, x.mode, x.reason from public.biz_water_flat_modes x join public.living_flats f on f.id = x.flat_id where public.fnd_is_manager(x.apartment_id);
-- ONLY EXCEPTIONS: a meter assigned to another actual flat (or split), and additional meters. A flat with one ordinary meter never appears here.
create view public.biz_v_water_meter_mappings with (security_barrier = true) as
  select x.apartment_id, x.meter_id, m.serial, 'assigned'::text as exception_kind, own.flat_no as default_flat_no, x.effective_from, x.flat_id as billed_flat_id, af.flat_no as billed_flat_no, x.share, x.reason,
         (x.effective_from = (select max(y.effective_from) from public.biz_water_meter_mappings y where y.meter_id = x.meter_id and y.effective_from <= current_date)) as in_force
    from public.biz_water_meter_mappings x join public.biz_water_meters m on m.id = x.meter_id left join public.living_flats own on own.id = m.flat_id join public.living_flats af on af.id = x.flat_id
   where x.flat_id is not null and public.fnd_is_manager(x.apartment_id)
  union all
  select m.apartment_id, m.id, m.serial, 'additional'::text, f.flat_no, m.installed_on, m.flat_id, f.flat_no, 1::numeric, m.exception_reason, m.removed_on is null
    from public.biz_water_meters m join public.living_flats f on f.id = m.flat_id where m.additional and m.scope = 'flat' and public.fnd_is_manager(m.apartment_id);
create view public.biz_v_water_gap_policy with (security_barrier = true) as
  select distinct on (p.apartment_id) p.apartment_id, p.mode, p.threshold, p.reason, p.set_by, p.set_at from public.biz_water_gap_policies p where public.fnd_is_manager(p.apartment_id) order by p.apartment_id, p.set_at desc, p.id desc;
create view public.biz_v_water_gap_carryforwards with (security_barrier = true) as
  select g.id as carry_id, g.apartment_id, g.source_month, g.target_month, g.amount, g.reason, g.status, g.approval_rule, g.proposed_by, g.decided_by, g.decision_note, g.applied_period_id from public.biz_water_gap_carryforwards g where public.fnd_is_manager(g.apartment_id);
create view public.biz_v_water_common_estimates with (security_barrier = true) as
  select e.apartment_id, e.month, e.amount, e.reason, e.set_by, e.set_at from public.biz_water_common_estimates e where public.fnd_is_manager(e.apartment_id);
-- the monthly reconciliation: individual charges, common water (value, recovered, association-funded), recovery gap and approved carry-forward, each kept separately
create view public.biz_v_water_billing_detail with (security_barrier = true) as
  select s.apartment_id, s.month, p.status as period_status, s.tariff_id, s.rule, s.total_cost, s.individual_charges, s.common_value, s.common_recovered, s.association_funded, s.common_estimated, s.gap, s.carried_in, s.common_units, s.estimated_readings, s.flat_detail
    from public.biz_water_period_snapshots s join public.biz_maint_periods p on p.id = s.period_id
   where public.fnd_is_manager(s.apartment_id) or (public.fnd_is_member(s.apartment_id) and p.status <> 'draft');
-- the Common Water Consumption component of a regular maintenance month: not_applicable (hidden), calculated (read-only), estimate_needed (manual estimate), awaiting_water (water billing not yet calculated)
create view public.biz_v_common_water_component with (security_barrier = true) as
  select p.apartment_id, p.month, p.id as maintenance_period_id,
         case when t.id is null or t.common_treatment <> 'recover' then 'not_applicable'
              when not exists (select 1 from public.biz_water_period_snapshots s join public.biz_maint_periods wp on wp.id = s.period_id where s.apartment_id = p.apartment_id and s.month = p.month and wp.status in ('calculated', 'published', 'collection', 'closed')) then
                case when not public.biz_water_common_meter_in_service(p.apartment_id, p.month) and not exists (select 1 from public.biz_water_common_estimates e where e.apartment_id = p.apartment_id and e.month = p.month) then 'estimate_needed' else 'awaiting_water' end
              else 'calculated' end as state,
         (select s.common_recovered from public.biz_water_period_snapshots s join public.biz_maint_periods wp on wp.id = s.period_id where s.apartment_id = p.apartment_id and s.month = p.month and wp.status in ('calculated', 'published', 'collection', 'closed') order by wp.seq desc limit 1) as amount,
         public.biz_water_common_meter_in_service(p.apartment_id, p.month) as from_common_meter, t.common_allocation
    from public.biz_maint_periods p left join public.biz_water_tariffs t on t.id = public.biz_water_tariff_in_force(p.apartment_id, p.month)
   where p.period_kind = 'maintenance' and p.seq = 1 and public.fnd_is_manager(p.apartment_id);

-- ═══ 9. Row-level security and privileges ═══
do $$
declare t text; v text; f record;
begin
  foreach t in array array['biz_water_tariffs', 'biz_water_tariff_slabs', 'biz_water_config', 'biz_water_flat_modes', 'biz_water_meter_mappings', 'biz_water_common_estimates', 'biz_water_gap_policies', 'biz_water_gap_carryforwards'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fnd_is_manager(apartment_id))', t || '_manager_read', t);
  end loop;
  foreach v in array array['biz_v_water_tariffs', 'biz_v_water_config', 'biz_v_water_flat_modes', 'biz_v_water_meter_mappings', 'biz_v_water_gap_policy', 'biz_v_water_gap_carryforwards', 'biz_v_water_common_estimates', 'biz_v_water_billing_detail', 'biz_v_common_water_component'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'biz\_%' loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.proname like 'biz\_i\_%' then execute format('revoke all on function %s from authenticated', f.sig); else execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;

-- ═══ 10. Assertions ═══
do $$
declare t text;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'biz\_%' loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'RLS is not enabled on %', t; end if;
    if has_table_privilege('anon', ('public.' || t)::regclass, 'SELECT, INSERT, UPDATE, DELETE') or has_table_privilege('authenticated', ('public.' || t)::regclass, 'INSERT, UPDATE, DELETE, TRUNCATE') then raise exception 'unexpected privileges on %', t; end if;
  end loop;
  if has_function_privilege('authenticated', 'public.biz_i_water_prepare_legacy(uuid)', 'EXECUTE') or has_function_privilege('authenticated', 'public.biz_i_water_prepare_core(uuid,boolean)', 'EXECUTE') or has_function_privilege('authenticated', 'public.biz_i_water_slab_charge(uuid,numeric,integer)', 'EXECUTE') then raise exception 'internal helpers must not be callable by clients'; end if;
  if not has_function_privilege('authenticated', 'public.biz_water_prepare_period(uuid)', 'EXECUTE') then raise exception 'the prepare function must stay callable by authenticated users'; end if;
end $$;
