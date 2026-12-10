-- NIVENXA Living, package 6q (LOCAL / UNAPPLIED): effective-dated flat configuration (chargeable area, eligibility, classification), occupancy kept apart from liability, apartment onboarding by bulk import
-- with review before confirmation, expected residents, the flat directory and the setup checklist. Requires 6p (and every earlier package).
-- Earlier packages are NOT edited. Every function that read a flat's current area, type or billable flag when it calculated for a past or future month is re-issued below (create or replace, same name and signature)
-- so that it reads the configuration IN FORCE FOR THAT MONTH. A flat with no configuration history behaves exactly as before. Nothing here infers a historical value from the current area or from the flat's creation date.

do $$
begin
  if to_regprocedure('public.biz_billing_workspace(uuid,date)') is null then raise exception 'package 6p must be applied first'; end if;
  if to_regclass('public.biz_flat_config') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Effective-dated flat configuration (append-only) ═══
-- A row says: from the first day of a month, this flat has this chargeable area, is or is not eligible for billing, and has this classification (flat type). A correction is a new version of the same effective month.
create table public.biz_flat_config (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  flat_id uuid not null,
  effective_from date not null check (effective_from = date_trunc('month', effective_from)::date),
  version int not null default 1 check (version >= 1),
  chargeable_area numeric(12, 3) check (chargeable_area is null or chargeable_area > 0),
  eligible boolean not null,
  flat_type text check (flat_type is null or length(flat_type) between 1 and 40),
  reason text not null check (length(reason) between 3 and 300),
  source text not null check (source in ('manual', 'import', 'legacy_baseline')),
  batch_id uuid,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  unique (flat_id, effective_from, version)
);
create index biz_flat_config_flat_idx on public.biz_flat_config (flat_id, effective_from desc, version desc);
create trigger biz_flat_config_no_change before update or delete on public.biz_flat_config for each row execute function public.biz_i_forbid_change();
create trigger biz_flat_config_no_truncate before truncate on public.biz_flat_config for each statement execute function public.biz_i_forbid_change();

-- Occupancy is a description of who lives where. It has no money in it and no bill, charge or ledger function reads it: financial responsibility stays in fnd_flat_responsibility.
create table public.biz_flat_occupancy (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  flat_id uuid not null,
  status text not null check (status in ('occupied', 'vacant')),
  occupant text check (occupant in ('owner', 'tenant', 'other')),
  valid_during daterange not null,
  note text check (note is null or length(note) <= 200),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  exclude using gist (flat_id with =, valid_during with &&),
  check ((status = 'vacant') = (occupant is null))
);

-- ═══ 2. Bulk import: staged, validated row by row, reviewed, then confirmed in one transaction ═══
create table public.biz_import_batches (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  kind text not null check (kind in ('flats', 'residents')),
  status text not null default 'staged' check (status in ('staged', 'confirmed', 'discarded')),
  source_name text not null check (length(source_name) between 1 and 200),
  checksum text not null,
  effective_from date check (effective_from is null or effective_from = date_trunc('month', effective_from)::date),
  row_count int not null,
  valid_count int not null,
  warning_count int not null,
  error_count int not null,
  confirm_key text,
  result jsonb,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  confirmed_by uuid,
  confirmed_at timestamptz,
  unique (id, apartment_id),
  check ((status = 'confirmed') = (confirmed_at is not null))
);
create table public.biz_import_rows (
  batch_id uuid not null references public.biz_import_batches (id) on delete restrict,
  row_no int not null,
  raw jsonb not null,
  normalized jsonb,
  status text not null check (status in ('valid', 'warning', 'error')),
  messages jsonb not null default '[]',
  primary key (batch_id, row_no)
);
create table public.biz_expected_residents (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  flat_id uuid not null,
  email text not null check (email = lower(email) and position('@' in email) > 1 and length(email) <= 200),
  full_name text check (full_name is null or length(full_name) <= 120),
  relationship text not null check (relationship in ('owner', 'co_owner', 'tenant', 'family')),
  responsible boolean not null default false,
  status text not null default 'expected' check (status in ('expected', 'linked', 'cancelled')),
  batch_id uuid,
  membership_id uuid,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict
);
create unique index biz_expected_residents_uk on public.biz_expected_residents (flat_id, email) where status = 'expected';

-- ═══ 3. The month-aware flat basis ═══
-- Returns the same columns the calculation functions already read from living_flats, resolved for ONE MONTH. A flat with no history: its current values, exactly as before. A flat with history: the row in force on the first day of that
-- month; if none is in force yet, the flat is not billable in that month (it is never assumed from today's values or from when the flat record was created).
create function public.biz_i_flat_basis(p_apartment uuid, p_month date) returns table (id uuid, apartment_id uuid, flat_no text, sq_ft numeric, excluded_from_billing boolean, merged_into_flat_id uuid, created_at timestamptz, flat_type text)
language sql stable security definer set search_path = '' as $$
  select f.id, f.apartment_id, f.flat_no,
         case when c.id is not null then c.chargeable_area when h.has then null else f.sq_ft end,
         case when c.id is not null then not c.eligible when h.has then true else f.excluded_from_billing end,
         f.merged_into_flat_id,
         case when h.has then timestamptz 'epoch' else f.created_at end,
         case when c.id is not null then c.flat_type when h.has then null else a.flat_type end
    from public.living_flats f
    left join public.biz_flat_attributes a on a.flat_id = f.id
    left join lateral (select exists (select 1 from public.biz_flat_config x where x.flat_id = f.id) as has) h on true
    left join lateral (select x.* from public.biz_flat_config x where x.flat_id = f.id and x.effective_from <= date_trunc('month', p_month)::date order by x.effective_from desc, x.version desc limit 1) c on true
   where f.apartment_id = p_apartment
$$;

-- ═══ 4. Re-issued calculation functions (generated): they now read the basis for the month they calculate ═══
-- biz_calculate_period (from 20261231100000_living_flat_configuration_onboarding.sql)
create or replace function public.biz_calculate_period(p_period uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; v_digits int; v_flats uuid[]; v_areas numeric[]; v_types text[]; n int; c public.biz_maint_charges; r record; w numeric[]; amts numeric[]; i int; j int; v_bill uuid; v_es numeric; p1 numeric[]; p2 numeric[]; v_amt numeric; v_units numeric; v_items int := 0; v_cw numeric; v_cwalloc text; v_cwest boolean; v_cwm date; v_svc date; v_stream text; v_key text; v_skip text; v_nskip int := 0; v_cfg public.biz_billing_config; v_bm date;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.status not in ('draft', 'calculated') then raise exception 'a published period cannot be recalculated' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || per.apartment_id::text, 0));
  v_digits := public.biz_i_digits(per.apartment_id, per.month);
  v_bm := coalesce(per.billing_month, per.month);
  select * into v_cfg from public.biz_billing_config where apartment_id = per.apartment_id and effective_from <= date_trunc('month', v_bm)::date order by effective_from desc limit 1;
  select array_agg(f.id order by f.flat_no, f.id), array_agg(f.sq_ft order by f.flat_no, f.id), array_agg(f.flat_type order by f.flat_no, f.id) into v_flats, v_areas, v_types
    from public.biz_i_flat_basis(per.apartment_id, per.month) f where f.apartment_id = per.apartment_id and not f.excluded_from_billing and f.merged_into_flat_id is null;
  n := coalesce(array_length(v_flats, 1), 0);
  if n = 0 then raise exception 'the apartment has no billable flats' using errcode = '22023'; end if;
  delete from public.biz_maint_bill_items where bill_id in (select id from public.biz_maint_bills where period_id = per.id);
  delete from public.biz_maint_bills where period_id = per.id;
  delete from public.biz_period_skipped_service where period_id = per.id;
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
    if per.period_kind = 'water' then
      -- consumption-based water is always billed in arrears for its consumption month; a FIXED component follows the configured water_fixed_timing (current: the billing month; arrears: the month before it)
      if c.params->>'component' = 'fixed' then v_svc := coalesce(nullif(c.params->>'service_month', '')::date, case when v_cfg.water_fixed_timing = 'arrears' then (v_bm - interval '1 month')::date else v_bm end); v_stream := 'water_fixed'; v_key := 'water_fixed';
      else v_svc := per.month; v_stream := 'water_consumption'; v_key := 'water'; end if;
    else
      v_svc := public.biz_i_item_service_month(per.apartment_id, per.month, nullif(c.params->>'policy_id', '')::uuid); v_stream := 'maintenance'; v_key := coalesce(c.params->>'policy_id', lower(c.description));
    end if;
    for i in 1..n loop
      continue when amts[i] <= 0;
      if per.seq = 1 then
        v_skip := public.biz_i_service_billed(per.apartment_id, v_flats[i], v_stream, v_svc, v_key, per.id);
        if v_skip is not null then
          insert into public.biz_period_skipped_service (apartment_id, period_id, flat_id, stream, service_month, charge_key, amount, reason) values (per.apartment_id, per.id, v_flats[i], v_stream, v_svc, v_key, amts[i], v_skip);
          v_nskip := v_nskip + 1; continue;
        end if;
      end if;
      insert into public.biz_maint_bills (apartment_id, period_id, flat_id) values (per.apartment_id, per.id, v_flats[i]) on conflict (period_id, flat_id) do update set total = 0 returning id into v_bill;
      insert into public.biz_maint_bill_items (apartment_id, bill_id, kind, description, amount, charge_id, service_month, inputs)
      values (per.apartment_id, v_bill, 'regular', c.description, amts[i], c.id, v_svc, jsonb_build_object('method', c.method, 'charge_total', c.total_amount, 'params', c.params, 'area', v_areas[i], 'flat_type', v_types[i], 'flat_count', n));
      v_items := v_items + 1;
    end loop;
  end loop;
  -- the system-defined, read-only COMMON WATER CONSUMPTION component of a regular maintenance period: filled from the water billing of the same month (common meters or the manual estimate); absent when common water is not to be recovered
  if per.period_kind = 'maintenance' and per.seq = 1 then
    if (select count(*) from public.biz_maint_periods wp where wp.apartment_id = per.apartment_id and wp.period_kind = 'water' and coalesce(wp.billing_month, wp.month) = per.month and wp.status in ('calculated', 'published', 'collection', 'closed')) > 1 then raise exception 'more than one water period is billed in this month; state a different billing month for one of them' using errcode = '22023'; end if;
    select s.common_recovered, s.rule->>'common_allocation', s.common_estimated, s.month into v_cw, v_cwalloc, v_cwest, v_cwm from public.biz_water_period_snapshots s join public.biz_maint_periods wp on wp.id = s.period_id
     where s.apartment_id = per.apartment_id and coalesce(wp.billing_month, wp.month) = per.month and wp.period_kind = 'water' and wp.status in ('calculated', 'published', 'collection', 'closed') order by wp.seq desc limit 1;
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
      if per.seq = 1 then
        v_skip := public.biz_i_service_billed(per.apartment_id, v_flats[i], 'common_water', v_cwm, 'common_water', per.id);
        if v_skip is not null then
          insert into public.biz_period_skipped_service (apartment_id, period_id, flat_id, stream, service_month, charge_key, amount, reason) values (per.apartment_id, per.id, v_flats[i], 'common_water', v_cwm, 'common_water', amts[i], v_skip);
          v_nskip := v_nskip + 1; continue;
        end if;
      end if;
        insert into public.biz_maint_bills (apartment_id, period_id, flat_id) values (per.apartment_id, per.id, v_flats[i]) on conflict (period_id, flat_id) do update set total = 0 returning id into v_bill;
        insert into public.biz_maint_bill_items (apartment_id, bill_id, kind, description, amount, service_month, inputs)
        values (per.apartment_id, v_bill, 'regular', 'Common Water Consumption', amts[i], v_cwm, jsonb_build_object('method', 'common_water', 'read_only', true, 'amount_total', v_cw, 'allocation', coalesce(v_cwalloc, 'equal'), 'estimated', coalesce(v_cwest, false), 'flat_count', n, 'area', v_areas[i]));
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
      insert into public.biz_maint_bill_items (apartment_id, bill_id, kind, description, amount, instalment_id, service_month, inputs)
      values (per.apartment_id, v_bill, 'recovery', 'Recovery: ' || left(r.expense_description, 120) || ' (instalment ' || r.seq || ')', amts[j], r.id, r.cycle_month,
              jsonb_build_object('schedule', r.schedule_id, 'expense', r.expense_id, 'allocation', r.allocation_method, 'weight', w[j], 'instalment_amount', r.amount, 'instalment_seq', r.seq, 'instalments_in_schedule', r.inst_count));
      v_items := v_items + 1;
    end loop;
  end loop;
  -- decided service-period transition instalments scheduled for this billing month (only explicit decisions create them)
  if per.seq = 1 then
    for r in select s.*, g.service_month as gap_month from public.biz_service_gap_schedule s join public.biz_service_gaps g on g.id = s.gap_id
              where s.apartment_id = per.apartment_id and s.applied_period_id is null and not s.via_adjustment and s.target_month = v_bm and g.stream = case when per.period_kind = 'water' then 'water_fixed' else 'maintenance' end order by s.flat_id, s.charge_key, s.instalment_no loop
      if not exists (select 1 from public.biz_i_flat_basis(per.apartment_id, per.month) f where f.id = r.flat_id and not f.excluded_from_billing and f.merged_into_flat_id is null) then raise exception 'a scheduled service-period instalment belongs to a flat that is no longer billable (flat %); review the decision', r.flat_id using errcode = '22023'; end if;
      insert into public.biz_maint_bills (apartment_id, period_id, flat_id) values (per.apartment_id, per.id, r.flat_id) on conflict (period_id, flat_id) do update set total = 0 returning id into v_bill;
      insert into public.biz_maint_bill_items (apartment_id, bill_id, kind, description, amount, service_month, inputs)
      values (per.apartment_id, v_bill, 'regular', 'Service-period catch-up: ' || left(r.description, 100) || ' (' || to_char(r.gap_month, 'Mon YYYY') || ', instalment ' || r.instalment_no || ')', r.amount, r.gap_month,
              jsonb_build_object('method', 'transition', 'stream', case when per.period_kind = 'water' then 'water_fixed' else 'maintenance' end, 'charge_key', r.charge_key, 'instalment', r.instalment_no, 'schedule', r.id, 'gap', r.gap_id));
      v_items := v_items + 1;
    end loop;
  end if;
  update public.biz_maint_bills b set total = (select coalesce(sum(i.amount), 0) from public.biz_maint_bill_items i where i.bill_id = b.id) where b.period_id = per.id;
  if v_items = 0 then raise exception '%', case when v_nskip > 0 then 'nothing to bill: everything in this period is already billed for its service month (' || v_nskip || ' item(s) skipped, listed in the skipped-service register of this period)' else 'nothing to bill: add a charge or schedule a recovery instalment for this month' end using errcode = '22023'; end if;
  update public.biz_maint_periods set status = 'calculated', calc_hash = public.biz_i_hash_period(per.id), calculated_at = now() where id = per.id;
  return jsonb_build_object('skipped_already_billed', v_nskip, 'items', v_items, 'bills', (select count(*) from public.biz_maint_bills where period_id = per.id), 'total', (select sum(total) from public.biz_maint_bills where period_id = per.id));
end $$;

-- biz_i_policy_obligation (from 20261231100000_living_flat_configuration_onboarding.sql)
create or replace function public.biz_i_policy_obligation(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare pol public.biz_maintenance_policies; spec jsonb; v_flats uuid[]; v_nos text[]; v_areas numeric[]; v_types text[]; amts numeric[]; i int; n int; lines jsonb := '[]'; v_digits int;
begin
  select * into pol from public.biz_maintenance_policies where id = public.biz_i_policy_for(p_apartment, p_month);
  if pol.id is null then return jsonb_build_object('kind', 'ambiguous', 'note', 'no maintenance policy was in force for this service month', 'lines', '[]'::jsonb); end if;
  if pol.method in ('actual_expenses') then return jsonb_build_object('kind', 'ambiguous', 'note', 'the policy in force for this service month (' || pol.method || ') depends on that month''s expense pool, which cannot be established after the fact', 'lines', '[]'::jsonb); end if;
  select array_agg(f.id order by f.flat_no, f.id), array_agg(f.flat_no order by f.flat_no, f.id), array_agg(f.sq_ft order by f.flat_no, f.id), array_agg(f.flat_type order by f.flat_no, f.id) into v_flats, v_nos, v_areas, v_types
    from public.biz_i_flat_basis(p_apartment, p_month) f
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

-- biz_maintenance_preview (from 20261231100000_living_flat_configuration_onboarding.sql)
create or replace function public.biz_maintenance_preview(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; pol public.biz_maintenance_policies; spec jsonb; v_digits int; v_flats uuid[]; v_nos text[]; v_areas numeric[]; v_types text[]; amts numeric[]; i int; n int; v_total numeric; v_basis jsonb := '[]'::jsonb; v_per uuid; v_warn jsonb := '[]'::jsonb; v_cw numeric; out_flats jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_manager(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into pol from public.biz_maintenance_policies where id = public.biz_i_policy_for(p_apartment, v_month);
  if pol.id is null then return jsonb_build_object('month', v_month, 'policy', null, 'message', 'no maintenance policy is in force for this month'); end if;
  select id into v_per from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'maintenance' and month = v_month and seq = 1;
  v_digits := public.biz_i_digits(p_apartment, v_month);
  select array_agg(f.id order by f.flat_no, f.id), array_agg(f.flat_no order by f.flat_no, f.id), array_agg(f.sq_ft order by f.flat_no, f.id), array_agg(f.flat_type order by f.flat_no, f.id) into v_flats, v_nos, v_areas, v_types
    from public.biz_i_flat_basis(p_apartment, v_month) f where f.apartment_id = p_apartment and not f.excluded_from_billing and f.merged_into_flat_id is null;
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

-- biz_i_water_prepare_core (from 20261231100000_living_flat_configuration_onboarding.sql)
create or replace function public.biz_i_water_prepare_core(p_period uuid, p_commit boolean) returns jsonb language plpgsql security definer set search_path = '' as $$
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
    from public.biz_i_flat_basis(per.apartment_id, per.month) f where f.apartment_id = per.apartment_id and not f.excluded_from_billing and f.merged_into_flat_id is null;
  n := coalesce(array_length(flats, 1), 0);
  if n = 0 then raise exception 'the apartment has no billable flats' using errcode = '22023'; end if;
  nm := array_fill(false, array[n]);
  for i in 1..n loop nm[i] := coalesce((select mode from public.biz_water_flat_modes where flat_id = flats[i] and effective_from <= per.month order by effective_from desc limit 1), 'metered') = 'non_metered'; end loop;
  -- measured consumption per METER (billing unit = the meter and its replacements), attributed to the ACTUAL flat through any exceptional mapping
  for m in select * from public.biz_water_meters mt where mt.apartment_id = per.apartment_id and mt.scope = 'flat' and mt.installed_on <= (per.month + interval '1 month - 1 day')::date and (mt.removed_on is null or mt.removed_on >= per.month) order by mt.serial loop
    select * into rd from public.biz_water_readings where meter_id = m.id and month = per.month;
    if rd.id is null then
      if public.biz_i_meter_fault_excused(m.id, per.month) then continue; end if;       -- a CONFIRMED meter fault: the estimate is a charge (never a reading) and the apartment's billing is not blocked
      raise exception 'meter % has no reading for this month', m.serial using errcode = '22023'; end if;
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
    if not nm[i] and not exists (select 1 from unnest(bu_flat) x where x = flats[i]) and not public.biz_i_flat_fault_excused(flats[i], per.month) then v_missing := v_missing || nos[i] || ', '; end if;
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
   where mp.apartment_id = per.apartment_id and mp.period_kind = 'maintenance' and mp.seq = 1 and mp.month = coalesce(per.billing_month, per.month) and mp.status in ('published', 'collection', 'closed') group by mp.id;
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
  update public.biz_maint_periods set status = 'draft' where apartment_id = per.apartment_id and period_kind = 'maintenance' and seq = 1 and month = coalesce(per.billing_month, per.month) and status = 'calculated';   -- the common component may have changed
  perform public.biz_calculate_period(per.id);
  return jsonb_build_object('tariff', t.id, 'total_cost', v_cost, 'individual_charges', v_ind, 'common_value', v_cvalue, 'common_recovered', v_crec, 'association_funded', v_cfund, 'common_estimated', v_cest, 'common_units', v_common,
    'recoverable', v_ind + v_crec, 'gap', v_gap, 'carried_in', v_carry, 'flat_units', v_ind_units, 'estimated_readings', v_est);
end $$;

-- biz_water_readiness (from 20261231100000_living_flat_configuration_onboarding.sql)
create or replace function public.biz_water_readiness(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_month date; per public.biz_maint_periods; rl public.biz_water_rules; items jsonb := '[]'::jsonb; r record; v_cost numeric; v_units numeric; v_est int; v_n int;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_month is null then raise exception 'a month is required' using errcode = '22023'; end if;
  v_month := date_trunc('month', p_month)::date;
  select * into per from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'water' and month = v_month order by seq desc limit 1;
  if per.id is null then items := items || jsonb_build_object('code', 'period_missing', 'severity', 'blocker', 'message', 'The water period for this month has not been opened.');
  elsif per.status not in ('draft', 'calculated') then items := items || jsonb_build_object('code', 'period_closed', 'severity', 'info', 'message', 'This water period is already ' || per.status || '; it can no longer be prepared.'); end if;
  select * into rl from public.biz_water_rules where apartment_id = p_apartment;
  if rl.apartment_id is null then items := items || jsonb_build_object('code', 'rule_missing', 'severity', 'blocker', 'message', 'The water billing rule is not configured.'); end if;
  select count(*) into v_n from public.biz_i_flat_basis(p_apartment, v_month) f where f.apartment_id = p_apartment and not f.excluded_from_billing and f.merged_into_flat_id is null;
  if v_n = 0 then items := items || jsonb_build_object('code', 'no_billable_flats', 'severity', 'blocker', 'message', 'The apartment has no billable flats.'); end if;
  for r in select f.id, f.flat_no from public.biz_i_flat_basis(p_apartment, v_month) f where f.apartment_id = p_apartment and not f.excluded_from_billing and f.merged_into_flat_id is null
             and not exists (select 1 from public.biz_water_readings rd join public.biz_water_meters m on m.id = rd.meter_id where m.flat_id = f.id and rd.month = v_month) and not public.biz_i_flat_fault_excused(f.id, v_month) order by f.flat_no, f.id loop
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
  if not exists (select 1 from jsonb_array_elements(items) i where i->>'code' = 'reading_missing') and v_units <= 0 then items := items || jsonb_build_object('code', 'no_consumption', 'severity', 'blocker', 'message', 'No water consumption was recorded for the month.'); end if;
  select coalesce(sum(cost), 0) into v_cost from public.biz_water_supply_entries where apartment_id = p_apartment and month = v_month;
  if rl.apartment_id is not null and rl.method = 'cost_recovery' and v_cost <= 0 then items := items || jsonb_build_object('code', 'cost_missing', 'severity', 'blocker', 'message', 'No water supply cost was recorded for the month.'); end if;
  if exists (select 1 from public.biz_water_expense_links l join public.biz_recovery_schedules s on s.expense_id = l.expense_id and s.status in ('active', 'completed') where l.apartment_id = p_apartment and l.month = v_month) then
    items := items || jsonb_build_object('code', 'double_recovery', 'severity', 'blocker', 'message', 'An expense linked to water billing also has a maintenance recovery schedule.'); end if;
  if v_est > 0 then items := items || jsonb_build_object('code', 'estimated_readings', 'severity', 'warning', 'count', v_est, 'message', v_est || ' reading(s) are estimates.'); end if;
  return jsonb_build_object('ready', not exists (select 1 from jsonb_array_elements(items) i where i->>'severity' = 'blocker'), 'period_id', per.id, 'period_status', per.status, 'items', items);
end $$;

-- biz_i_water_fixed_obligation (from 20261231100000_living_flat_configuration_onboarding.sql)
create or replace function public.biz_i_water_fixed_obligation(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare tf public.biz_water_tariffs; v_flats uuid[]; v_nos text[]; v_nm boolean[]; amts numeric[]; i int; lines jsonb := '[]';
begin
  select * into tf from public.biz_water_tariffs where id = public.biz_water_tariff_in_force(p_apartment, p_month);
  select array_agg(f.id order by f.flat_no, f.id), array_agg(f.flat_no order by f.flat_no, f.id),
         array_agg(coalesce((select m.mode from public.biz_water_flat_modes m where m.flat_id = f.id and m.effective_from <= date_trunc('month', p_month)::date order by m.effective_from desc limit 1), 'metered') = 'non_metered' order by f.flat_no, f.id)
    into v_flats, v_nos, v_nm from public.biz_i_flat_basis(p_apartment, p_month) f where f.apartment_id = p_apartment and not f.excluded_from_billing and f.merged_into_flat_id is null and f.created_at < (date_trunc('month', p_month) + interval '1 month');
  if not exists (select 1 from unnest(coalesce(v_nm, '{}'::boolean[])) z where z) then return jsonb_build_object('kind', 'none', 'note', 'no flat was non-metered in this month', 'lines', '[]'::jsonb); end if;
  if tf.id is null or tf.nonmetered_basis is null or tf.nonmetered_basis = 'deemed' then return jsonb_build_object('kind', 'ambiguous', 'note', 'no money-based non-metered basis was in force for this service month', 'lines', '[]'::jsonb); end if;
  amts := public.biz_i_water_fixed_for(p_apartment, tf.id, p_month, v_flats, v_nm, v_nos);
  for i in 1..coalesce(array_length(v_flats, 1), 0) loop
    if amts[i] > 0 then lines := lines || jsonb_build_array(jsonb_build_object('flat', v_flats[i], 'key', 'water_fixed', 'description', 'Water fixed charge', 'amount', amts[i], 'policy', null)); end if;
  end loop;
  return jsonb_build_object('kind', 'gap', 'note', 'computed from the water tariff in force for the service month (effective ' || tf.effective_from || ') and the flats non-metered then', 'lines', lines);
end $$;

-- biz_i_water_fixed_for (from 20261231100000_living_flat_configuration_onboarding.sql)
create or replace function public.biz_i_water_fixed_for(p_apartment uuid, p_tariff uuid, p_month date, p_flats uuid[], p_nm boolean[], p_nos text[]) returns numeric[] language plpgsql stable security definer set search_path = '' as $$
declare tf public.biz_water_tariffs; n int := coalesce(array_length(p_flats, 1), 0); i int; k int; idx int[] := '{}'; w numeric[] := '{}'; nf numeric[]; part numeric[]; part2 numeric[]; v_eq numeric; a numeric; v_digits int;
begin
  select * into tf from public.biz_water_tariffs where id = p_tariff;
  nf := array_fill(0::numeric, array[n]);
  if n = 0 or tf.nonmetered_basis is null or tf.nonmetered_basis = 'deemed' then return nf; end if;
  v_digits := public.biz_i_digits(p_apartment, p_month);
  for i in 1..n loop
    if p_nm[i] then
      select f.sq_ft into a from public.biz_i_flat_basis(p_apartment, p_month) f where f.id = p_flats[i];
      if tf.nonmetered_basis in ('area', 'hybrid') and a is null then raise exception 'the area share needs the area of flat %', p_nos[i] using errcode = '22023'; end if;
      idx := idx || i; w := w || coalesce(a, 0);
    end if;
  end loop;
  if coalesce(array_length(idx, 1), 0) = 0 then return nf; end if;
  if tf.nonmetered_basis = 'fixed' then
    foreach i in array idx loop nf[i] := tf.nonmetered_amount; end loop;
  else
    v_eq := case tf.nonmetered_basis when 'equal' then tf.nonmetered_amount when 'area' then 0 else round(tf.nonmetered_amount * tf.hybrid_equal_share, v_digits) end;
    part := case when v_eq > 0 then public.biz_i_apportion(v_eq, array_fill(1::numeric, array[array_length(idx, 1)]), v_digits) else array_fill(0::numeric, array[array_length(idx, 1)]) end;
    part2 := case when tf.nonmetered_amount - v_eq > 0 then public.biz_i_apportion(tf.nonmetered_amount - v_eq, w, v_digits) else array_fill(0::numeric, array[array_length(idx, 1)]) end;
    for k in 1..array_length(idx, 1) loop nf[idx[k]] := part[k] + part2[k]; end loop;
  end if;
  return nf;
end $$;

-- biz_i_budget_split (from 20261231100000_living_flat_configuration_onboarding.sql)
create or replace function public.biz_i_budget_split(p_budget uuid, p_total numeric) returns table (flat_id uuid, amount numeric) language plpgsql stable security definer set search_path = '' as $$
declare b public.biz_maintenance_budgets; v_flats uuid[]; v_areas numeric[]; v_types text[]; amts numeric[]; v_digits int;
begin
  select * into b from public.biz_maintenance_budgets where id = p_budget;
  v_digits := public.biz_i_digits(b.apartment_id, current_date);
  select array_agg(f.id order by f.flat_no, f.id), array_agg(f.sq_ft order by f.flat_no, f.id), array_agg(f.flat_type order by f.flat_no, f.id) into v_flats, v_areas, v_types
    from public.biz_i_flat_basis(b.apartment_id, current_date) f where f.apartment_id = b.apartment_id and not f.excluded_from_billing and f.merged_into_flat_id is null;
  if v_flats is null then raise exception 'the apartment has no billable flats' using errcode = '22023'; end if;
  amts := public.biz_i_charge_amounts(b.allocation, p_total, case when b.allocation = 'hybrid' then jsonb_build_object('equal_share', b.equal_share) else '{}'::jsonb end, 'budget', v_flats, v_areas, v_types, v_digits);
  return query select x.f, amts[x.i] from unnest(v_flats) with ordinality as x(f, i);
end $$;

-- biz_i_billing_inputs_hash (from 20261231100000_living_flat_configuration_onboarding.sql)
create or replace function public.biz_i_billing_inputs_hash(p_apartment uuid, p_month date, p_part text) returns text language plpgsql stable security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; j jsonb;
begin
  if p_part = 'maintenance' then
    j := jsonb_build_object(
      'charges', (select coalesce(jsonb_agg(to_jsonb(c) - 'created_at' order by c.id), '[]') from public.biz_maint_charges c join public.biz_maint_periods p on p.id = c.period_id where p.apartment_id = p_apartment and p.month = v_month and p.period_kind = 'maintenance' and p.seq = 1),
      'consumption', (select coalesce(jsonb_agg(to_jsonb(c) order by c.flat_id), '[]') from public.biz_maint_consumption_inputs c join public.biz_maint_periods p on p.id = c.period_id where p.apartment_id = p_apartment and p.month = v_month and p.period_kind = 'maintenance' and p.seq = 1),
      'instalments', (select coalesce(jsonb_agg(jsonb_build_array(i.id, i.amount, i.status) order by i.id), '[]') from public.biz_recovery_instalments i where i.apartment_id = p_apartment and i.cycle_month = v_month and i.status in ('scheduled', 'published')),
      'flats', (select coalesce(jsonb_agg(jsonb_build_array(f.id, f.flat_no, f.sq_ft, f.excluded_from_billing, f.merged_into_flat_id) order by f.id), '[]') from public.living_flats f where f.apartment_id = p_apartment),
      'flat_config', (select coalesce(jsonb_agg(to_jsonb(c) - 'created_at' order by c.id), '[]') from public.biz_flat_config c where c.apartment_id = p_apartment),
      'flat_config', (select coalesce(jsonb_agg(to_jsonb(c) - 'created_at' order by c.id), '[]') from public.biz_flat_config c where c.apartment_id = p_apartment),
      'flat_config', (select coalesce(jsonb_agg(to_jsonb(c) - 'created_at' order by c.id), '[]') from public.biz_flat_config c where c.apartment_id = p_apartment),
      'flat_config', (select coalesce(jsonb_agg(to_jsonb(c) - 'created_at' order by c.id), '[]') from public.biz_flat_config c where c.apartment_id = p_apartment),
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

-- ═══ 5. Writing configuration ═══
create function public.biz_i_parse_bool(p text) returns boolean language sql immutable set search_path = '' as $$
  select case lower(trim(coalesce(p, ''))) when 'true' then true when 'yes' then true when 'y' then true when '1' then true when 'false' then false when 'no' then false when 'n' then false when '0' then false else null end
$$;

create function public.biz_i_flat_config_write(p_flat uuid, p_from date, p_area numeric, p_eligible boolean, p_flat_type text, p_reason text, p_source text, p_batch uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_apt uuid; v_ver int; v_id uuid; v_base boolean := false; fl public.living_flats; c public.biz_flat_config; v_pub jsonb;
begin
  select * into fl from public.living_flats where id = p_flat for update;
  if fl.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  v_apt := fl.apartment_id;
  if p_from is null or p_from <> date_trunc('month', p_from)::date then raise exception 'a configuration takes effect on the first day of a month' using errcode = '22023'; end if;
  if p_eligible is null then raise exception 'eligible or not eligible is required' using errcode = '22023'; end if;
  if p_area is not null and p_area <= 0 then raise exception 'the chargeable area must be positive' using errcode = '22023'; end if;
  if p_flat_type is not null and (length(trim(p_flat_type)) < 1 or length(p_flat_type) > 40) then raise exception 'the classification must be 1 to 40 characters' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  -- the first row for a flat that has ALREADY been billed records the values every earlier calculation used (a fact, not an inference), from the start of time, so no past month changes meaning
  if not exists (select 1 from public.biz_flat_config where flat_id = p_flat) and exists (select 1 from public.biz_maint_bills where flat_id = p_flat) then
    insert into public.biz_flat_config (apartment_id, flat_id, effective_from, version, chargeable_area, eligible, flat_type, reason, source, created_by)
    values (v_apt, p_flat, date '2000-01-01', 1, fl.sq_ft, not fl.excluded_from_billing, (select flat_type from public.biz_flat_attributes where flat_id = p_flat),
            'The values used by every calculation before configuration history was recorded for this flat', 'legacy_baseline', auth.uid());
    v_base := true;
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.biz_flat_config where flat_id = p_flat and effective_from = p_from;
  insert into public.biz_flat_config (apartment_id, flat_id, effective_from, version, chargeable_area, eligible, flat_type, reason, source, batch_id, created_by)
  values (v_apt, p_flat, p_from, v_ver, p_area, p_eligible, nullif(trim(p_flat_type), ''), trim(p_reason), p_source, p_batch, auth.uid()) returning id into v_id;
  -- the legacy columns keep showing the configuration in force this month (display only; the calculations read the basis)
  select * into c from public.biz_flat_config x where x.flat_id = p_flat and x.effective_from <= date_trunc('month', current_date)::date order by x.effective_from desc, x.version desc limit 1;
  if c.id is not null then
    update public.living_flats set sq_ft = c.chargeable_area, excluded_from_billing = not c.eligible where id = p_flat;
    insert into public.biz_flat_attributes (flat_id, apartment_id, flat_type, updated_by) values (p_flat, v_apt, c.flat_type, auth.uid())
      on conflict (flat_id) do update set flat_type = excluded.flat_type, updated_by = excluded.updated_by, updated_at = now();
  end if;
  select coalesce(jsonb_agg(distinct to_char(p.month, 'YYYY-MM') order by to_char(p.month, 'YYYY-MM')), '[]') into v_pub from public.biz_maint_periods p
   where p.apartment_id = v_apt and p.month >= p_from and p.status in ('published', 'collection', 'closed');
  perform public.fnd_audit(v_apt, 'flat_config_set', 'flat', p_flat::text, jsonb_build_object('from', p_from, 'version', v_ver, 'area', p_area, 'eligible', p_eligible, 'type', p_flat_type, 'source', p_source, 'baseline_recorded', v_base));
  return jsonb_build_object('config_id', v_id, 'version', v_ver, 'baseline_recorded', v_base, 'published_months_not_recalculated', v_pub);
end $$;

create function public.biz_flat_config_set(p_flat uuid, p_from date, p_area numeric, p_eligible boolean, p_flat_type text, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_apt uuid;
begin
  select apartment_id into v_apt from public.living_flats where id = p_flat;
  if v_apt is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(v_apt) then raise exception 'not allowed' using errcode = '42501'; end if;
  return public.biz_i_flat_config_write(p_flat, p_from, p_area, p_eligible, p_flat_type, p_reason, 'manual', null);
end $$;

-- who lives where; never read by any billing function
create function public.biz_flat_occupancy_set(p_flat uuid, p_from date, p_status text, p_occupant text, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_apt uuid; v_id uuid; o public.biz_flat_occupancy;
begin
  select apartment_id into v_apt from public.living_flats where id = p_flat;
  if v_apt is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(v_apt) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_from is null then raise exception 'a start date is required' using errcode = '22023'; end if;
  perform 1 from public.living_flats where id = p_flat for update;
  select * into o from public.biz_flat_occupancy where flat_id = p_flat and upper_inf(valid_during);
  if o.id is not null then
    if lower(o.valid_during) >= p_from then raise exception 'the current occupancy started on or after that date; choose a later date' using errcode = '55000'; end if;
    update public.biz_flat_occupancy set valid_during = daterange(lower(valid_during), p_from) where id = o.id;
  end if;
  insert into public.biz_flat_occupancy (apartment_id, flat_id, status, occupant, valid_during, note, created_by)
  values (v_apt, p_flat, p_status, case when p_status = 'vacant' then null else coalesce(p_occupant, 'other') end, daterange(p_from, null), left(p_note, 200), auth.uid()) returning id into v_id;
  perform public.fnd_audit(v_apt, 'flat_occupancy_set', 'flat', p_flat::text, jsonb_build_object('from', p_from, 'status', p_status, 'occupant', p_occupant));
  return v_id;
end $$;

-- ═══ 6. Bulk import ═══
create function public.biz_import_stage(p_apartment uuid, p_kind text, p_rows jsonb, p_source text, p_effective_from date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; x jsonb; n int := 0; v_msgs jsonb; v_st text; v_norm jsonb; v_no text; v_block text; v_area numeric; v_elig boolean; v_type text; v_email text; v_rel text; v_resp boolean; v_flat uuid;
        v_seen text[] := '{}'; v_key text; v_valid int := 0; v_warn int := 0; v_err int := 0; v_sum text; v_dup uuid; v_respflats text[] := '{}';
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_kind not in ('flats', 'residents') then raise exception 'the import kind must be flats or residents' using errcode = '22023'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'the file has no rows' using errcode = '22023'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'at most 2000 rows can be imported at once' using errcode = '22023'; end if;
  if p_source is null or length(trim(p_source)) = 0 then raise exception 'a file name is required' using errcode = '22023'; end if;
  if p_kind = 'flats' and (p_effective_from is null or p_effective_from <> date_trunc('month', p_effective_from)::date) then raise exception 'the configuration of the flats takes effect on the first day of a month' using errcode = '22023'; end if;
  v_sum := encode(sha256(convert_to(p_kind || ':' || p_rows::text, 'UTF8')), 'hex');
  insert into public.biz_import_batches (apartment_id, kind, source_name, checksum, effective_from, row_count, valid_count, warning_count, error_count, created_by)
  values (p_apartment, p_kind, left(trim(p_source), 200), v_sum, p_effective_from, jsonb_array_length(p_rows), 0, 0, 0, auth.uid()) returning id into v_id;
  select id into v_dup from public.biz_import_batches where apartment_id = p_apartment and kind = p_kind and checksum = v_sum and status = 'confirmed' limit 1;
  for x in select value from jsonb_array_elements(p_rows) loop
    n := n + 1; v_msgs := '[]'; v_st := 'valid'; v_norm := null;
    if jsonb_typeof(x) <> 'object' then
      v_msgs := v_msgs || to_jsonb('the row is not a set of columns'::text); v_st := 'error';
    elsif p_kind = 'flats' then
      v_no := nullif(trim(coalesce(x->>'flat_no', '')), '');
      v_block := nullif(trim(coalesce(x->>'block', '')), '');
      v_type := nullif(trim(coalesce(x->>'flat_type', '')), '');
      if v_no is null then v_msgs := v_msgs || to_jsonb('the flat number is missing'::text); v_st := 'error';
      elsif length(v_no) > 40 then v_msgs := v_msgs || to_jsonb('the flat number is longer than 40 characters'::text); v_st := 'error';
      else
        v_key := lower(v_no);
        if v_key = any (v_seen) then v_msgs := v_msgs || to_jsonb('this flat number appears more than once in the file'::text); v_st := 'error'; end if;
        v_seen := v_seen || v_key;
      end if;
      v_area := null;
      if nullif(trim(coalesce(x->>'chargeable_area', '')), '') is not null then
        begin v_area := (x->>'chargeable_area')::numeric; exception when others then v_msgs := v_msgs || to_jsonb('the chargeable area is not a number'::text); v_st := 'error'; end;
        if v_area is not null and (v_area <= 0 or v_area > 100000) then v_msgs := v_msgs || to_jsonb('the chargeable area must be more than 0 and not more than 100000'::text); v_st := 'error'; v_area := null; end if;
      end if;
      v_elig := true;
      if nullif(trim(coalesce(x->>'eligible', '')), '') is not null then
        v_elig := public.biz_i_parse_bool(x->>'eligible');
        if v_elig is null then v_msgs := v_msgs || to_jsonb('eligible must be yes or no'::text); v_st := 'error'; end if;
      end if;
      if v_type is not null and length(v_type) > 40 then v_msgs := v_msgs || to_jsonb('the classification is longer than 40 characters'::text); v_st := 'error'; end if;
      if v_st <> 'error' then
        select id into v_flat from public.living_flats where apartment_id = p_apartment and lower(flat_no) = lower(v_no);
        if v_flat is not null then v_msgs := v_msgs || to_jsonb('this flat already exists: a new configuration version is added from the effective month; the flat itself is not changed'::text); v_st := 'warning'; end if;
        if v_area is null and coalesce(v_elig, true) then v_msgs := v_msgs || to_jsonb('no chargeable area: area-based charges will stop with a clear message until one is entered'::text); v_st := 'warning'; end if;
        if v_block is not null and not exists (select 1 from public.fnd_blocks where apartment_id = p_apartment and lower(code) = lower(v_block)) then v_msgs := v_msgs || to_jsonb('the block will be created'::text); v_st := 'warning'; end if;
        v_norm := jsonb_build_object('flat_no', v_no, 'block', v_block, 'chargeable_area', v_area, 'eligible', v_elig, 'flat_type', v_type, 'existing_flat', v_flat is not null);
      end if;
    else
      v_no := nullif(trim(coalesce(x->>'flat_no', '')), '');
      v_email := lower(nullif(trim(coalesce(x->>'email', '')), ''));
      v_rel := lower(nullif(trim(coalesce(x->>'relationship', '')), ''));
      v_resp := false;
      if nullif(trim(coalesce(x->>'responsible', '')), '') is not null then
        v_resp := public.biz_i_parse_bool(x->>'responsible');
        if v_resp is null then v_msgs := v_msgs || to_jsonb('responsible must be yes or no'::text); v_st := 'error'; v_resp := false; end if;
      end if;
      select id into v_flat from public.living_flats where apartment_id = p_apartment and v_no is not null and lower(flat_no) = lower(v_no);
      if v_no is null then v_msgs := v_msgs || to_jsonb('the flat number is missing'::text); v_st := 'error';
      elsif v_flat is null then v_msgs := v_msgs || to_jsonb('no such flat in this apartment (import the flats first)'::text); v_st := 'error'; end if;
      if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 200 then v_msgs := v_msgs || to_jsonb('the e-mail address is missing or not valid'::text); v_st := 'error'; end if;
      if v_rel is null or v_rel not in ('owner', 'co_owner', 'tenant', 'family') then v_msgs := v_msgs || to_jsonb('the relationship must be owner, co_owner, tenant or family'::text); v_st := 'error'; end if;
      if v_st <> 'error' then
        v_key := lower(v_no) || '|' || v_email;
        if v_key = any (v_seen) then v_msgs := v_msgs || to_jsonb('this person appears more than once for the flat'::text); v_st := 'error'; end if;
        v_seen := v_seen || v_key;
        if v_resp then
          if lower(v_no) = any (v_respflats) then v_msgs := v_msgs || to_jsonb('more than one person is marked financially responsible for this flat'::text); v_st := 'error'; end if;
          v_respflats := v_respflats || lower(v_no);
        end if;
      end if;
      if v_st <> 'error' then
        if exists (select 1 from public.biz_expected_residents where flat_id = v_flat and email = v_email and status = 'expected') then v_msgs := v_msgs || to_jsonb('this person is already expected for the flat; nothing is added'::text); v_st := 'warning'; end if;
        v_norm := jsonb_build_object('flat_no', v_no, 'email', v_email, 'full_name', left(nullif(trim(coalesce(x->>'name', '')), ''), 120), 'relationship', v_rel, 'responsible', v_resp);
      end if;
    end if;
    insert into public.biz_import_rows (batch_id, row_no, raw, normalized, status, messages) values (v_id, n, case when jsonb_typeof(x) = 'object' then x else jsonb_build_object('value', x) end, v_norm, v_st, v_msgs);
    if v_st = 'valid' then v_valid := v_valid + 1; elsif v_st = 'warning' then v_warn := v_warn + 1; else v_err := v_err + 1; end if;
  end loop;
  update public.biz_import_batches set valid_count = v_valid, warning_count = v_warn, error_count = v_err where id = v_id;
  perform public.fnd_audit(p_apartment, 'import_staged', 'import_batch', v_id::text, jsonb_build_object('kind', p_kind, 'rows', n, 'errors', v_err));
  return jsonb_build_object('batch_id', v_id, 'rows', n, 'valid', v_valid, 'warnings', v_warn, 'errors', v_err, 'already_imported', v_dup is not null);
end $$;

create function public.biz_import_confirm(p_batch uuid, p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare b public.biz_import_batches; r record; v_flat uuid; v_block uuid; v_new int := 0; v_cfg int := 0; v_blocks int := 0; v_res int := 0; v_out jsonb; v_cur int; v_dup uuid;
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
      end if;
      perform public.biz_i_flat_config_write(v_flat, b.effective_from, nullif(r.n->>'chargeable_area', '')::numeric, (r.n->>'eligible')::boolean, r.n->>'flat_type', 'Imported from ' || b.source_name, 'import', b.id);
      v_cfg := v_cfg + 1;
    end loop;
  else
    for r in select row_no, normalized as n from public.biz_import_rows where batch_id = b.id order by row_no loop
      select id into v_flat from public.living_flats where apartment_id = b.apartment_id and lower(flat_no) = lower(r.n->>'flat_no');
      insert into public.biz_expected_residents (apartment_id, flat_id, email, full_name, relationship, responsible, batch_id, created_by)
      values (b.apartment_id, v_flat, r.n->>'email', r.n->>'full_name', r.n->>'relationship', (r.n->>'responsible')::boolean, b.id, auth.uid()) on conflict do nothing;
      get diagnostics v_cur = row_count; v_res := v_res + v_cur;
    end loop;
  end if;
  v_out := jsonb_build_object('flats_created', v_new, 'blocks_created', v_blocks, 'configurations_added', v_cfg, 'residents_expected', v_res, 'replayed', false);
  update public.biz_import_batches set status = 'confirmed', confirm_key = p_key, result = v_out, confirmed_by = auth.uid(), confirmed_at = now() where id = b.id;
  perform public.fnd_audit(b.apartment_id, 'import_confirmed', 'import_batch', b.id::text, v_out || jsonb_build_object('kind', b.kind));
  return v_out;
end $$;

create function public.biz_import_discard(p_batch uuid) returns void language plpgsql security definer set search_path = '' as $$
declare b public.biz_import_batches;
begin
  select * into b from public.biz_import_batches where id = p_batch for update;
  if b.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(b.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if b.status <> 'staged' then raise exception 'only a staged import can be discarded' using errcode = '55000'; end if;
  update public.biz_import_batches set status = 'discarded' where id = b.id;
  perform public.fnd_audit(b.apartment_id, 'import_discarded', 'import_batch', b.id::text, '{}');
end $$;

-- An administrator links an expected resident to the membership that joined (join code and approval already exist): the relationship, and if marked, the financial responsibility, are recorded through the existing functions.
create function public.biz_expected_resident_link(p_expected uuid, p_membership uuid, p_from date default current_date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e public.biz_expected_residents; v_rel uuid; v_resp uuid;
begin
  p_from := coalesce(p_from, current_date);
  select * into e from public.biz_expected_residents where id = p_expected for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status <> 'expected' then raise exception 'this resident is already %', e.status using errcode = '55000'; end if;
  v_rel := public.biz_add_flat_relationship(e.apartment_id, e.flat_id, p_membership, e.relationship, true, p_from);
  if e.responsible then v_resp := public.biz_set_responsible(e.flat_id, p_membership, case when e.relationship in ('owner', 'co_owner') then 'owner' when e.relationship = 'tenant' then 'tenant' else 'other' end, p_from); end if;
  update public.biz_expected_residents set status = 'linked', membership_id = p_membership where id = e.id;
  perform public.fnd_audit(e.apartment_id, 'expected_resident_linked', 'flat', e.flat_id::text, jsonb_build_object('membership', p_membership, 'responsible', e.responsible));
  return jsonb_build_object('relationship_id', v_rel, 'responsibility_id', v_resp);
end $$;

create function public.biz_expected_resident_cancel(p_expected uuid) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expected_residents;
begin
  select * into e from public.biz_expected_residents where id = p_expected for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status <> 'expected' then raise exception 'this resident is already %', e.status using errcode = '55000'; end if;
  update public.biz_expected_residents set status = 'cancelled' where id = e.id;
  perform public.fnd_audit(e.apartment_id, 'expected_resident_cancelled', 'flat', e.flat_id::text, '{}');
end $$;

-- ═══ 7. Views (managers only) ═══
create view public.biz_v_flat_config with (security_barrier = true) as
  select c.id as config_id, c.apartment_id, c.flat_id, f.flat_no, c.effective_from, c.version, c.chargeable_area, c.eligible, c.flat_type, c.reason, c.source, c.batch_id, c.created_by, c.created_at,
         (c.id = (select x.id from public.biz_flat_config x where x.flat_id = c.flat_id and x.effective_from <= date_trunc('month', current_date)::date order by x.effective_from desc, x.version desc limit 1)) as in_force_now,
         not exists (select 1 from public.biz_flat_config y where y.flat_id = c.flat_id and y.effective_from = c.effective_from and y.version > c.version) as latest_version
    from public.biz_flat_config c join public.living_flats f on f.id = c.flat_id where public.fnd_is_manager(c.apartment_id);

create view public.biz_v_flat_directory with (security_barrier = true) as
  select f.apartment_id, f.id as flat_id, f.flat_no, d.block_id, bl.code as block_code,
         case when c.id is not null then c.chargeable_area when h.has then null else f.sq_ft end as chargeable_area_now,
         case when c.id is not null then c.eligible when h.has then false else not f.excluded_from_billing end as eligible_now,
         case when c.id is not null then c.flat_type when h.has then null else a.flat_type end as classification_now,
         exists (select 1 from public.biz_flat_config c where c.flat_id = f.id) as has_configuration_history,
         (select o.status from public.biz_flat_occupancy o where o.flat_id = f.id and o.valid_during @> current_date) as occupancy_now,
         (select o.occupant from public.biz_flat_occupancy o where o.flat_id = f.id and o.valid_during @> current_date) as occupant_now,
         (select r.membership_id from public.fnd_flat_responsibility r where r.flat_id = f.id and r.valid_during @> current_date) as responsible_membership_id,
         (select count(*) from public.fnd_flat_relationships r where r.flat_id = f.id and r.valid_during @> current_date) as residents_linked,
         (select count(*) from public.biz_expected_residents e where e.flat_id = f.id and e.status = 'expected') as residents_expected
    from public.living_flats f
    left join public.biz_flat_attributes a on a.flat_id = f.id
    left join lateral (select exists (select 1 from public.biz_flat_config x where x.flat_id = f.id) as has) h on true
    left join lateral (select x.* from public.biz_flat_config x where x.flat_id = f.id and x.effective_from <= date_trunc('month', current_date)::date order by x.effective_from desc, x.version desc limit 1) c on true
    left join public.fnd_flat_details d on d.flat_id = f.id left join public.fnd_blocks bl on bl.id = d.block_id
   where f.merged_into_flat_id is null and public.fnd_is_manager(f.apartment_id);

create view public.biz_v_apartment_setup with (security_barrier = true) as
  select a.id as apartment_id, a.name,
         (select count(*) from public.fnd_blocks b where b.apartment_id = a.id) as blocks,
         (select count(*) from public.living_flats f where f.apartment_id = a.id and f.merged_into_flat_id is null) as flats,
         (select count(*) from public.living_flats f where f.apartment_id = a.id and f.merged_into_flat_id is null and not exists (select 1 from public.biz_flat_config c where c.flat_id = f.id) and f.sq_ft is null) as flats_without_area,
         (select count(*) from public.living_flats f where f.apartment_id = a.id and f.merged_into_flat_id is null and not exists (select 1 from public.fnd_flat_responsibility r where r.flat_id = f.id and r.valid_during @> current_date)) as flats_without_responsible,
         (select count(*) from public.fnd_management_roles m where m.apartment_id = a.id and m.role = 'admin' and m.valid_during @> current_date) as administrators,
         (select count(*) from public.fnd_management_roles m where m.apartment_id = a.id and m.role = 'treasurer' and m.valid_during @> current_date) as treasurers,
         (select count(*) from public.biz_facilities x where x.apartment_id = a.id and x.enabled) as facilities_enabled,
         (select count(*) from public.fnd_money_accounts m where m.apartment_id = a.id and m.kind = 'bank') as bank_accounts,
         exists (select 1 from public.fnd_apartment_settings s where s.apartment_id = a.id) as regional_settings,
         (select count(*) from public.biz_expected_residents e where e.apartment_id = a.id and e.status = 'expected') as residents_expected
    from public.living_apartments a where public.fnd_is_manager(a.id);

create view public.biz_v_import_batches with (security_barrier = true) as
  select b.id as batch_id, b.apartment_id, b.kind, b.status, b.source_name, b.effective_from, b.row_count, b.valid_count, b.warning_count, b.error_count, b.result, b.created_by, b.created_at, b.confirmed_at
    from public.biz_import_batches b where public.fnd_is_admin(b.apartment_id);
create view public.biz_v_import_rows with (security_barrier = true) as
  select r.batch_id, b.apartment_id, r.row_no, r.raw, r.normalized, r.status, r.messages from public.biz_import_rows r join public.biz_import_batches b on b.id = r.batch_id where public.fnd_is_admin(b.apartment_id);
create view public.biz_v_expected_residents with (security_barrier = true) as
  select e.id as expected_id, e.apartment_id, e.flat_id, f.flat_no, e.email, e.full_name, e.relationship, e.responsible, e.status, e.membership_id, e.created_at
    from public.biz_expected_residents e join public.living_flats f on f.id = e.flat_id where public.fnd_is_admin(e.apartment_id);
create view public.biz_v_flat_occupancy with (security_barrier = true) as
  select o.id as occupancy_id, o.apartment_id, o.flat_id, f.flat_no, o.status, o.occupant, lower(o.valid_during) as from_date, upper(o.valid_during) as to_date, o.note
    from public.biz_flat_occupancy o join public.living_flats f on f.id = o.flat_id where public.fnd_is_manager(o.apartment_id);

create view public.biz_v_members with (security_barrier = true) as
  select m.id as membership_id, m.apartment_id, u.email, m.status,
         coalesce((select jsonb_agg(r.role order by r.role) from public.fnd_management_roles r where r.membership_id = m.id and r.valid_during @> current_date), '[]') as roles,
         coalesce((select jsonb_agg(jsonb_build_object('flat_no', f.flat_no, 'relationship', fr.relationship) order by f.flat_no) from public.fnd_flat_relationships fr join public.living_flats f on f.id = fr.flat_id where fr.membership_id = m.id and fr.valid_during @> current_date), '[]') as flats
    from public.fnd_memberships m join auth.users u on u.id = m.user_id where public.fnd_is_admin(m.apartment_id);

-- ═══ 8. Privileges and row security ═══
do $$
declare t text; v text; f record;
begin
  foreach t in array array['biz_flat_config', 'biz_flat_occupancy', 'biz_import_batches', 'biz_import_rows', 'biz_expected_residents'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
  foreach v in array array['biz_v_flat_config', 'biz_v_flat_directory', 'biz_v_apartment_setup', 'biz_v_import_batches', 'biz_v_import_rows', 'biz_v_expected_residents', 'biz_v_flat_occupancy', 'biz_v_members'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
    ('biz_i_flat_basis', 'biz_i_parse_bool', 'biz_i_flat_config_write', 'biz_flat_config_set', 'biz_flat_occupancy_set', 'biz_import_stage', 'biz_import_confirm', 'biz_import_discard', 'biz_expected_resident_link', 'biz_expected_resident_cancel') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not in ('biz_i_flat_basis', 'biz_i_parse_bool', 'biz_i_flat_config_write') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
