-- NIVENXA LIVING: BILLING TIMING, DUE DATES AND DUPLICATE-BILLING PREVENTION (package 6g, v1). PROPOSED, NOT APPLIED to any database. A separate release, applied AFTER 20261219 (package 6d, maintenance policies) because it replaces
-- biz_calculate_period, whose current implementation is the package 6d one. It does not edit any earlier file. Owner decisions T1, T2, T4 and T5 (Dec 2026); T3 (budget reconciliation) and E4 (approval-gated configuration) are NOT in this package.
-- WHAT IT ADDS
--   1. SERVICE PERIODS kept independently of the billing period (T1): every bill item can record the month it is FOR (service_month): the maintenance month of a fixed charge, the expense month of an actual-expense pool, the consumption month of water.
--      A water period can state the month in which it is BILLED (billing_month) while keeping its consumption month. A fixed maintenance policy can be configured as billed in the month it covers ("current") or the month after ("arrears").
--      The ledger posting date stays what the publication posted (the first day of the period month, unchanged): this package neither changes it nor infers accounting recognition from a billing label. It is read from the ledger transaction and shown beside the dates.
--   2. EXPLICIT DATES (T1, T2): publication_date (the apartment's local calendar day, taken from the apartment's time zone at publication) and due_date on every period published from now on; payment dates remain on the payments. Due dates follow an
--      effective-dated apartment configuration (biz_billing_config): N days after publication, or a fixed day of the billing month (shorter months use their last day; a fixed day already past at publication is replaced by publication date plus a stated minimum
--      number of days, so a bill is NEVER due before it is published). An authorised user can EXTEND (never shorten) a due date with a reason; every setting and extension is kept in biz_due_date_history and the audit trail.
--   3. HISTORICAL BILLS ARE NOT TOUCHED (T4): nothing is backfilled. Items, periods and bills published before this package keep NULL service_month, publication_date and due_date, shown as "unspecified" (legacy). A bill with no due date is never overdue.
--      A new configuration applies only from an effective month AFTER every period already published (prospective only).
--   4. DUPLICATE-BILLING PREVENTION IN THE DATABASE (T5): biz_billed_service records, at publication, the (flat, stream, service month, charge) of every published item and enforces uniqueness: one regular maintenance charge per flat and service month,
--      one water consumption bill per flat and consumption month, one common-water component per flat and month, and one recovery instalment per flat. A SUPPLEMENTARY period (number above 1) is the authorised way to bill again and is exempt; adjustments are separate
--      records and never create regular charges. A second regular bill is refused at publication (23505) and the publication rolls back.
--   5. Views: biz_v_billing_config, biz_v_due_date_history, biz_v_billed_service, biz_v_bill_lines (billing month, service month, publication date, due date, ledger posting date per bill item), biz_v_bill_dues (current and previous outstanding with overdue status).
-- REPLACES: biz_calculate_period (same signature and result; items now record their service month).
do $$
begin
  if to_regprocedure('public.biz_i_charge_amounts(text,numeric,jsonb,text,uuid[],numeric[],text[],integer)') is null or to_regclass('public.biz_maintenance_policies') is null then raise exception 'the maintenance policies migration (20261219, package 6d) must be applied first'; end if;
  if position('biz_i_charge_amounts' in pg_get_functiondef('public.biz_calculate_period(uuid)'::regprocedure)) = 0 then raise exception 'biz_calculate_period is not the expected package 6d implementation; refusing to overwrite it'; end if;
  if to_regclass('public.biz_billing_config') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Tables and columns ═══
create table public.biz_billing_config (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  effective_from date not null check (effective_from = date_trunc('month', effective_from)::date),
  due_mode text not null check (due_mode in ('days_after_publication', 'fixed_day')),
  due_days int check (due_days is null or due_days between 0 and 120),
  due_day int check (due_day is null or due_day between 1 and 31),
  min_days_after_publication int not null default 0 check (min_days_after_publication between 0 and 60),
  maintenance_timing text not null default 'current' check (maintenance_timing in ('current', 'arrears')),
  water_fixed_timing text not null default 'current' check (water_fixed_timing in ('current', 'arrears')),
  note text check (note is null or length(note) <= 300),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (apartment_id, effective_from),
  check ((due_mode = 'days_after_publication') = (due_days is not null)),
  check ((due_mode = 'fixed_day') = (due_day is not null)),
  check (due_mode = 'fixed_day' or min_days_after_publication = 0)
);
create trigger biz_billing_config_immutable before update or delete on public.biz_billing_config for each row execute function public.biz_i_forbid_change();
alter table public.biz_maint_periods add column publication_date date, add column due_date date, add column billing_month date;
alter table public.biz_maint_periods add constraint biz_periods_due_not_before_publication check (due_date is null or publication_date is null or due_date >= publication_date);
alter table public.biz_maint_periods add constraint biz_periods_billing_month_check check (billing_month is null or (period_kind = 'water' and billing_month = date_trunc('month', billing_month)::date and billing_month >= month));
alter table public.biz_maint_bill_items add column service_month date check (service_month is null or service_month = date_trunc('month', service_month)::date);
create table public.biz_due_date_history (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  period_id uuid not null,
  kind text not null check (kind in ('set', 'extension')),
  old_due_date date,
  new_due_date date not null,
  reason text check (reason is null or length(trim(reason)) between 3 and 300),
  changed_by uuid not null,
  changed_at timestamptz not null default now(),
  foreign key (period_id, apartment_id) references public.biz_maint_periods (id, apartment_id) on delete restrict,
  check (kind = 'set' or (reason is not null and old_due_date is not null and new_due_date > old_due_date))
);
create trigger biz_due_history_immutable before update or delete on public.biz_due_date_history for each row execute function public.biz_i_forbid_change();
create table public.biz_billed_service (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  flat_id uuid not null,
  stream text not null check (stream in ('maintenance', 'water_consumption', 'common_water', 'recovery')),
  service_month date not null,
  charge_key text not null check (length(charge_key) between 1 and 200),
  period_id uuid not null,
  supplementary boolean not null,
  amount numeric(20, 3) not null check (amount > 0),
  created_at timestamptz not null default now(),
  foreign key (period_id, apartment_id) references public.biz_maint_periods (id, apartment_id) on delete restrict,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict
);
create unique index biz_billed_regular_uk on public.biz_billed_service (apartment_id, flat_id, stream, service_month, charge_key) where not supplementary and stream <> 'recovery';
create unique index biz_billed_recovery_uk on public.biz_billed_service (apartment_id, flat_id, charge_key) where stream = 'recovery';
create trigger biz_billed_service_immutable before update or delete on public.biz_billed_service for each row execute function public.biz_i_forbid_change();

-- ═══ 2. Helpers ═══
-- (callable by signed-in members: views read it) the apartment's local calendar day
create function public.biz_apartment_today(p_apartment uuid) returns date language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.fnd_is_member(p_apartment) then return null; end if;
  return public.biz_i_local_today(p_apartment);
end $$;
create function public.biz_i_local_today(p_apartment uuid) returns date language sql stable security definer set search_path = '' as $$
  select (now() at time zone coalesce((select s.timezone from public.fnd_apartment_settings s where s.apartment_id = p_apartment and s.effective_from <= current_date order by s.effective_from desc limit 1), 'UTC'))::date
$$;
-- the due date of a bill published on p_pub for billing month p_month under the configuration in force; null when the apartment has no configuration (unspecified)
create function public.biz_i_due_date(p_apartment uuid, p_month date, p_pub date) returns date language plpgsql stable security definer set search_path = '' as $$
declare c public.biz_billing_config; v_last int; v_fixed date;
begin
  select * into c from public.biz_billing_config where apartment_id = p_apartment and effective_from <= date_trunc('month', p_month)::date order by effective_from desc limit 1;
  if c.id is null then return null; end if;
  if c.due_mode = 'days_after_publication' then return p_pub + c.due_days; end if;
  v_last := extract(day from (date_trunc('month', p_month) + interval '1 month - 1 day'))::int;
  v_fixed := (date_trunc('month', p_month)::date + (least(c.due_day, v_last) - 1));
  return greatest(v_fixed, p_pub + c.min_days_after_publication);
end $$;
-- the month an item of a policy-driven charge is FOR
create function public.biz_i_item_service_month(p_apartment uuid, p_month date, p_policy uuid) returns date language plpgsql stable security definer set search_path = '' as $$
declare pol public.biz_maintenance_policies; c public.biz_billing_config;
begin
  if p_policy is null then return p_month; end if;
  select * into pol from public.biz_maintenance_policies where id = p_policy;
  if pol.id is null then return p_month; end if;
  if pol.method = 'actual_expenses' then return (date_trunc('month', p_month) - make_interval(months => pol.expense_lag_months))::date; end if;
  select * into c from public.biz_billing_config where apartment_id = p_apartment and effective_from <= date_trunc('month', p_month)::date order by effective_from desc limit 1;
  return case when c.maintenance_timing = 'arrears' then (date_trunc('month', p_month) - interval '1 month')::date else p_month end;
end $$;

-- ═══ 3. Publication effects: dates, due-date history and duplicate prevention (triggers on the period, so the publication function is not replaced) ═══
create function public.biz_i_period_publication_dates() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.status in ('published', 'collection', 'closed') and new.billing_month is distinct from old.billing_month then raise exception 'the billing month of a published period cannot change' using errcode = '55000'; end if;
  if tg_op = 'UPDATE' and new.status = 'published' and old.status is distinct from 'published' then
    new.publication_date := coalesce(new.publication_date, public.biz_i_local_today(new.apartment_id));
    new.due_date := coalesce(new.due_date, public.biz_i_due_date(new.apartment_id, coalesce(new.billing_month, new.month), new.publication_date));
  end if;
  return new;
end $$;
create trigger biz_timing_publication_dates before update on public.biz_maint_periods for each row execute function public.biz_i_period_publication_dates();
create function public.biz_i_period_published_effects() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.due_date is not null then
    insert into public.biz_due_date_history (apartment_id, period_id, kind, old_due_date, new_due_date, reason, changed_by) values (new.apartment_id, new.id, 'set', null, new.due_date, null, coalesce(new.published_by, auth.uid()));
  end if;
  begin
    insert into public.biz_billed_service (apartment_id, flat_id, stream, service_month, charge_key, period_id, supplementary, amount)
    select new.apartment_id, b.flat_id,
           case when new.period_kind = 'water' then 'water_consumption' when i.kind = 'recovery' then 'recovery' when i.inputs->>'method' = 'common_water' then 'common_water' else 'maintenance' end,
           coalesce(i.service_month, new.month),
           case when i.kind = 'recovery' then i.instalment_id::text when new.period_kind = 'water' then 'water' when i.inputs->>'method' = 'common_water' then 'common_water' else coalesce(i.inputs->'params'->>'policy_id', lower(i.description)) end,
           new.id, new.seq > 1, sum(i.amount)
      from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id
     where b.period_id = new.id
     group by b.flat_id, 3, 4, 5 having sum(i.amount) > 0;
  exception when unique_violation then
    raise exception 'duplicate billing: a regular charge, a water consumption month or a recovery instalment in this period has already been billed to a flat; use a supplementary period for an authorised extra bill' using errcode = '23505';
  end;
  return null;
end $$;
create trigger biz_timing_published_effects after update on public.biz_maint_periods for each row when (new.status = 'published' and old.status is distinct from 'published') execute function public.biz_i_period_published_effects();

-- ═══ 4. Configuration functions ═══
create function public.biz_set_billing_config(p_apartment uuid, p_effective_from date, p_due_mode text, p_due_days int default null, p_due_day int default null, p_min_days_after_publication int default 0,
  p_maintenance_timing text default 'current', p_water_fixed_timing text default 'current', p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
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
  perform public.fnd_audit(p_apartment, 'billing_config_set', 'billing_config', v::text, jsonb_build_object('effective_from', p_effective_from, 'due_mode', p_due_mode, 'due_days', p_due_days, 'due_day', p_due_day, 'maintenance_timing', p_maintenance_timing, 'water_fixed_timing', p_water_fixed_timing));
  return v;
end $$;
-- extend (never shorten) the due date of a published period, with a reason; kept in the history and the audit trail
create function public.biz_extend_due_date(p_period uuid, p_new_due_date date, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.status not in ('published', 'collection') then raise exception 'only a published period that is not closed has a due date to extend' using errcode = '55000'; end if;
  if per.publication_date is null then raise exception 'this period was published before due dates existed (legacy); its dates are unspecified and are not changed' using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if p_new_due_date is null or p_new_due_date < per.publication_date then raise exception 'a due date cannot be before the publication date' using errcode = '22023'; end if;
  if per.due_date is not null and p_new_due_date <= per.due_date then raise exception 'a due date can only be extended; the current due date is %', per.due_date using errcode = '22023'; end if;
  insert into public.biz_due_date_history (apartment_id, period_id, kind, old_due_date, new_due_date, reason, changed_by) values (per.apartment_id, per.id, case when per.due_date is null then 'set' else 'extension' end, per.due_date, p_new_due_date, trim(p_reason), auth.uid());
  update public.biz_maint_periods set due_date = p_new_due_date where id = per.id;
  perform public.fnd_audit(per.apartment_id, 'due_date_extended', 'maintenance_period', per.id::text, jsonb_build_object('from', per.due_date, 'to', p_new_due_date, 'reason', trim(p_reason)));
end $$;
-- state the month in which a water period is billed (its consumption month is unchanged); only before publication
create function public.biz_set_water_billing_month(p_period uuid, p_billing_month date) returns void language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.period_kind <> 'water' then raise exception 'only a water period has a billing month different from its month' using errcode = '55000'; end if;
  if per.status not in ('draft', 'calculated') then raise exception 'a published water period cannot change the month it is billed in' using errcode = '55000'; end if;
  if p_billing_month is null or p_billing_month <> date_trunc('month', p_billing_month)::date or p_billing_month < per.month or p_billing_month > (per.month + interval '3 months')::date then raise exception 'the billing month is the consumption month or one of the next three months (first day of a month)' using errcode = '22023'; end if;
  update public.biz_maint_periods set billing_month = p_billing_month where id = per.id;
  perform public.fnd_audit(per.apartment_id, 'water_billing_month_set', 'maintenance_period', per.id::text, jsonb_build_object('consumption_month', per.month, 'billing_month', p_billing_month));
end $$;

-- ═══ 5. biz_calculate_period: the package 6d function with the service month recorded on every item ═══
create or replace function public.biz_calculate_period(p_period uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; v_digits int; v_flats uuid[]; v_areas numeric[]; v_types text[]; n int; c public.biz_maint_charges; r record; w numeric[]; amts numeric[]; i int; j int; v_bill uuid; v_es numeric; p1 numeric[]; p2 numeric[]; v_amt numeric; v_units numeric; v_items int := 0; v_cw numeric; v_cwalloc text; v_cwest boolean; v_cwm date; v_svc date;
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
    v_svc := public.biz_i_item_service_month(per.apartment_id, per.month, nullif(c.params->>'policy_id', '')::uuid);
    for i in 1..n loop
      continue when amts[i] <= 0;
      insert into public.biz_maint_bills (apartment_id, period_id, flat_id) values (per.apartment_id, per.id, v_flats[i]) on conflict (period_id, flat_id) do update set total = 0 returning id into v_bill;
      insert into public.biz_maint_bill_items (apartment_id, bill_id, kind, description, amount, charge_id, service_month, inputs)
      values (per.apartment_id, v_bill, 'regular', c.description, amts[i], c.id, v_svc, jsonb_build_object('method', c.method, 'charge_total', c.total_amount, 'params', c.params, 'area', v_areas[i], 'flat_type', v_types[i], 'flat_count', n));
      v_items := v_items + 1;
    end loop;
  end loop;
  -- the system-defined, read-only COMMON WATER CONSUMPTION component of a regular maintenance period: filled from the water billing of the same month (common meters or the manual estimate); absent when common water is not to be recovered
  if per.period_kind = 'maintenance' and per.seq = 1 then
    select s.common_recovered, s.rule->>'common_allocation', s.common_estimated, s.month into v_cw, v_cwalloc, v_cwest, v_cwm from public.biz_water_period_snapshots s join public.biz_maint_periods wp on wp.id = s.period_id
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
  update public.biz_maint_bills b set total = (select coalesce(sum(i.amount), 0) from public.biz_maint_bill_items i where i.bill_id = b.id) where b.period_id = per.id;
  if v_items = 0 then raise exception 'nothing to bill: add a charge or schedule a recovery instalment for this month' using errcode = '22023'; end if;
  update public.biz_maint_periods set status = 'calculated', calc_hash = public.biz_i_hash_period(per.id), calculated_at = now() where id = per.id;
  return jsonb_build_object('items', v_items, 'bills', (select count(*) from public.biz_maint_bills where period_id = per.id), 'total', (select sum(total) from public.biz_maint_bills where period_id = per.id));
end $$;

-- ═══ 6. Views ═══
create view public.biz_v_billing_config with (security_barrier = true) as
  select c.*, lead(c.effective_from) over (partition by c.apartment_id order by c.effective_from) as superseded_from from public.biz_billing_config c where public.fnd_is_manager(c.apartment_id);
create view public.biz_v_due_date_history with (security_barrier = true) as
  select h.*, p.month, coalesce(p.billing_month, p.month) as billing_month from public.biz_due_date_history h join public.biz_maint_periods p on p.id = h.period_id where public.fnd_is_manager(h.apartment_id);
create view public.biz_v_billed_service with (security_barrier = true) as
  select s.*, p.month as period_month from public.biz_billed_service s join public.biz_maint_periods p on p.id = s.period_id where public.fnd_is_manager(s.apartment_id);
-- one row per published bill item: when it was billed, what it is for, when it was published, when it is due, and the date the ledger posted it (read from the ledger, not inferred)
create view public.biz_v_bill_lines with (security_barrier = true) as
  select i.id as item_id, b.id as bill_id, b.apartment_id, b.flat_id, f.flat_no, p.id as period_id, p.period_kind, p.seq as period_seq, p.month as period_month,
         coalesce(p.billing_month, p.month) as billing_month, p.billing_month is not null as billing_month_stated,
         coalesce(i.service_month, p.month) as service_month, i.service_month is not null as service_month_stated,
         i.kind as item_kind, i.description, i.amount, p.publication_date, p.due_date, (p.publication_date is null) as dates_unspecified,
         (select t.txn_date from public.biz_maint_publications pu join public.fnd_ledger_transactions t on t.id = case when i.kind = 'recovery' then pu.recovery_txn_id else pu.regular_txn_id end where pu.period_id = p.id) as ledger_posting_date
    from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id join public.biz_maint_periods p on p.id = b.period_id join public.living_flats f on f.id = b.flat_id
   where b.status = 'published' and (public.fnd_is_manager(b.apartment_id) or b.flat_id in (select public.fnd_my_flat_ids(b.apartment_id)));
-- current and previous outstanding with an explicit status: a bill is overdue only after publication and only after a stated due date
create view public.biz_v_bill_dues with (security_barrier = true) as
  select mb.bill_id, mb.apartment_id, mb.flat_id, mb.flat_no, mb.period_id, mb.month, mb.seq, coalesce(p.billing_month, p.month) as billing_month, mb.total, mb.paid, mb.outstanding, p.publication_date, p.due_date,
         case when mb.outstanding <= 0 then 'settled' when p.due_date is null then 'no_due_date' when public.biz_apartment_today(mb.apartment_id) > p.due_date then 'overdue' else 'not_yet_due' end as due_status,
         case when mb.outstanding > 0 and p.due_date is not null and public.biz_apartment_today(mb.apartment_id) > p.due_date then public.biz_apartment_today(mb.apartment_id) - p.due_date else 0 end as days_overdue,
         case when coalesce(p.billing_month, p.month) < date_trunc('month', public.biz_apartment_today(mb.apartment_id))::date then 'previous' else 'current' end as dues_bucket
    from public.biz_v_maintenance_bills mb join public.biz_maint_periods p on p.id = mb.period_id;

-- ═══ 7. Row-level security and privileges ═══
do $$
declare t text; v text; f text;
begin
  foreach t in array array['biz_billing_config', 'biz_due_date_history', 'biz_billed_service'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fnd_is_manager(apartment_id))', t || '_manager_read', t);
  end loop;
  foreach v in array array['biz_v_billing_config', 'biz_v_due_date_history', 'biz_v_billed_service', 'biz_v_bill_lines', 'biz_v_bill_dues'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
  foreach f in array array['biz_i_local_today(uuid)', 'biz_i_due_date(uuid,date,date)', 'biz_i_item_service_month(uuid,date,uuid)', 'biz_i_period_publication_dates()', 'biz_i_period_published_effects()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['biz_apartment_today(uuid)', 'biz_set_billing_config(uuid,date,text,integer,integer,integer,text,text,text)', 'biz_extend_due_date(uuid,date,text)', 'biz_set_water_billing_month(uuid,date)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  if not (select bool_and(relrowsecurity) from pg_class where oid in ('public.biz_billing_config'::regclass, 'public.biz_due_date_history'::regclass, 'public.biz_billed_service'::regclass)) then raise exception 'RLS is not enabled on a package table'; end if;
  if has_table_privilege('authenticated', 'public.biz_billed_service', 'INSERT, UPDATE, DELETE') or has_table_privilege('authenticated', 'public.biz_billing_config', 'INSERT, UPDATE, DELETE') or has_function_privilege('authenticated', 'public.biz_i_due_date(uuid,date,date)', 'EXECUTE') then raise exception 'unexpected privileges'; end if;
end $$;
