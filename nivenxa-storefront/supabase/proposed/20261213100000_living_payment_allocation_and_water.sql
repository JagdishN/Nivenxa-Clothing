-- NIVENXA LIVING: PAYMENT ALLOCATION (explicit, reallocation, history) AND WATER MANAGEMENT CORE (v1). PROPOSED, NOT APPLIED to any database.
-- Depends on 20261210 (foundation), 20261211 (identity workflows) and 20261212 (business module); apply after them. A separate release: it does not change the three earlier files.
-- WHAT IT ADDS
--   1. Payment allocation: oldest-bill-first stays the default. A payment may instead be allocated to EXPLICITLY selected bills (maintenance or water), partly, with the rest left unallocated; an authorised manager may later
--      release and reallocate with a reason. The original payment and every allocation, release and reallocation are kept as an append-only history; an explicit allocation is never silently changed by the automatic method.
--   2. Water management: persistent sources (municipal, public/private tanker, borewell, other), meters (flat, common area, source) with carry-forward readings, replacement and estimated readings, actual period supply and cost
--      entries, a configurable billing rule, a unified prepare-and-calculate step that REFUSES to proceed when any required input is missing, a stored billing snapshot, a recovery-gap view, and a guard that an expense recovered through
--      water billing can never also be recovered through a general maintenance recovery schedule (and the reverse).
--   Water bills are ordinary maintenance bills in a period of kind 'water' (same immutability, publication, payment and allocation rules). Water income is posted to the existing maintenance income account and is separable by period kind.
-- FUNCTIONS REPLACED (create or replace; the bodies below are the earlier bodies plus the stated change): biz_i_guard_period (period kind is immutable), biz_i_allocate and biz_set_period_status (paid amounts include allocation events),
--   biz_create_period and biz_calculate_period (maintenance periods only: recovery instalments are never pulled into a water period), biz_create_recovery_schedule (refuses an expense linked to water billing), view biz_v_maintenance_bills (paid includes events; period_kind added last).

do $$
begin
  if to_regclass('public.biz_expenses') is null or to_regclass('public.biz_maint_periods') is null then raise exception 'the business module migration must be applied first'; end if;
  if to_regclass('public.biz_allocation_events') is not null or to_regclass('public.biz_water_meters') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Period kind ═══
alter table public.biz_maint_periods add column period_kind text not null default 'maintenance' check (period_kind in ('maintenance', 'water'));
alter table public.biz_maint_periods drop constraint biz_maint_periods_apartment_id_month_seq_key;
alter table public.biz_maint_periods add constraint biz_maint_periods_kind_month_seq_key unique (apartment_id, period_kind, month, seq);

-- ═══ 2. Allocation events ═══
create table public.biz_allocation_events (
  id bigint generated always as identity primary key,
  apartment_id uuid not null,
  payment_id uuid not null,
  bill_id uuid not null,
  kind text not null check (kind in ('allocate', 'release')),
  mode text not null check (mode in ('explicit', 'reallocation', 'release')),
  amount numeric(20, 3) not null check (amount > 0),
  reason text,
  batch_key text not null check (length(batch_key) between 1 and 200),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (payment_id, apartment_id) references public.biz_resident_payments (id, apartment_id) on delete restrict,
  foreign key (bill_id, apartment_id) references public.biz_maint_bills (id, apartment_id) on delete restrict,
  unique (apartment_id, batch_key, payment_id, bill_id, kind)
);
create trigger biz_allocation_events_immutable before update or delete on public.biz_allocation_events for each row execute function public.biz_i_forbid_change();
create trigger biz_allocation_events_no_truncate before truncate on public.biz_allocation_events for each statement execute function public.biz_i_forbid_change();

create function public.biz_i_pair_allocated(p_payment uuid, p_bill uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(amount) from public.biz_payment_allocations where payment_id = p_payment and bill_id = p_bill), 0)
       + coalesce((select sum(case kind when 'allocate' then amount else -amount end) from public.biz_allocation_events where payment_id = p_payment and bill_id = p_bill), 0)
$$;
create function public.biz_i_payment_allocated(p_payment uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(amount) from public.biz_payment_allocations where payment_id = p_payment), 0)
       + coalesce((select sum(case kind when 'allocate' then amount else -amount end) from public.biz_allocation_events where payment_id = p_payment), 0)
$$;
-- what a bill has received: allocations and events of payments that are still posted (a reversed payment gives everything back)
create function public.biz_i_bill_paid(p_bill uuid) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(a.amount) from public.biz_payment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.bill_id = p_bill and rp.status = 'posted'), 0)
       + coalesce((select sum(case e.kind when 'allocate' then e.amount else -e.amount end) from public.biz_allocation_events e join public.biz_resident_payments rp on rp.id = e.payment_id where e.bill_id = p_bill and rp.status = 'posted'), 0)
$$;

create or replace function public.biz_i_guard_period() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'maintenance periods are never deleted' using errcode = '55000'; end if;
  if new.apartment_id is distinct from old.apartment_id or new.month is distinct from old.month or new.seq is distinct from old.seq or new.period_kind is distinct from old.period_kind then raise exception 'a period''s apartment, month and number cannot change' using errcode = '55000'; end if;
  if new.status is distinct from old.status and not ((old.status, new.status) in (('draft', 'calculated'), ('calculated', 'draft'), ('calculated', 'published'), ('published', 'collection'), ('collection', 'closed'), ('published', 'closed'))) then
    raise exception 'a maintenance period cannot move from % to %', old.status, new.status using errcode = '55000'; end if;
  if old.status in ('published', 'collection', 'closed') and (new.calc_hash is distinct from old.calc_hash or new.published_at is distinct from old.published_at) then raise exception 'a published period is immutable' using errcode = '55000'; end if;
  return new;
end $$;
create or replace function public.biz_i_allocate(p_apartment uuid, p_payment uuid, p_flat uuid, p_amount numeric) returns numeric language plpgsql security definer set search_path = '' as $$
declare b record; v_left numeric := p_amount; v_take numeric;
begin
  for b in select bl.id, bl.total - public.biz_i_bill_paid(bl.id) as outstanding
             from public.biz_maint_bills bl join public.biz_maint_periods pr on pr.id = bl.period_id
            where bl.apartment_id = p_apartment and bl.flat_id = p_flat and bl.status = 'published' order by pr.month, pr.seq, bl.id loop
    exit when v_left <= 0;
    continue when b.outstanding <= 0;
    v_take := least(v_left, b.outstanding);
    insert into public.biz_payment_allocations (apartment_id, payment_id, bill_id, amount) values (p_apartment, p_payment, b.id, v_take);
    v_left := v_left - v_take;
  end loop;
  return v_left;
end $$;
create or replace function public.biz_set_period_status(p_period uuid, p_status text) returns void language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; v_out numeric;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_status = 'closed' then
    select coalesce(sum(b.total - public.biz_i_bill_paid(b.id)), 0) into v_out from public.biz_maint_bills b where b.period_id = per.id;
    if v_out > 0 then raise exception 'the period still has % outstanding', v_out using errcode = '55000'; end if;
  end if;
  update public.biz_maint_periods set status = p_status where id = per.id;
  perform public.fnd_audit(per.apartment_id, 'period_status', 'maintenance_period', per.id::text, jsonb_build_object('status', p_status));
end $$;
create or replace function public.biz_create_period(p_apartment uuid, p_month date, p_supplementary boolean default false) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_month date := date_trunc('month', p_month)::date; v_seq int;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:period:' || p_apartment::text, 0));
  select coalesce(max(seq), 0) into v_seq from public.biz_maint_periods where apartment_id = p_apartment and month = v_month and period_kind = 'maintenance';
  if not p_supplementary and v_seq > 0 then raise exception 'the regular period for that month already exists' using errcode = '23505'; end if;
  if p_supplementary and v_seq = 0 then raise exception 'a supplementary period needs the regular period to exist first' using errcode = '55000'; end if;
  insert into public.biz_maint_periods (apartment_id, month, seq, created_by) values (p_apartment, v_month, v_seq + 1, auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'period_created', 'maintenance_period', v::text, jsonb_build_object('month', v_month, 'seq', v_seq + 1));
  return v;
end $$;
create or replace function public.biz_calculate_period(p_period uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; v_digits int; v_flats uuid[]; v_areas numeric[]; v_types text[]; n int; c public.biz_maint_charges; r record; w numeric[]; amts numeric[]; i int; j int; v_bill uuid; v_es numeric; p1 numeric[]; p2 numeric[]; v_amt numeric; v_units numeric; v_items int := 0;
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

create or replace function public.biz_create_recovery_schedule(p_expense uuid, p_instalments jsonb default null, p_months int default null, p_first_cycle date default null, p_allocation text default 'equal', p_exempt_flats uuid[] default '{}', p_total numeric default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v_sched uuid; v_digits int; v_total numeric; v_amts numeric[]; i int := 0; it jsonb; f record; v_first date;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status <> 'recognised' then raise exception 'recovery can be scheduled only for a recognised expense' using errcode = '55000'; end if;
  if e.recovery_decision <> 'recover' then raise exception 'the recovery decision for this expense is %', e.recovery_decision using errcode = '55000'; end if;
  if exists (select 1 from public.biz_recovery_schedules where expense_id = e.id and status in ('active', 'completed')) then raise exception 'this expense already has a recovery schedule' using errcode = '23505'; end if;
  if exists (select 1 from public.biz_water_expense_links where expense_id = e.id) then raise exception 'this expense is recovered through water billing and cannot also have a maintenance recovery schedule' using errcode = '55000'; end if;
  if p_allocation not in ('equal', 'area') then raise exception 'allocation must be equal or area' using errcode = '22023'; end if;
  v_digits := public.biz_i_digits(e.apartment_id, e.recognition_date);
  if p_instalments is not null then
    if jsonb_typeof(p_instalments) <> 'array' or jsonb_array_length(p_instalments) = 0 then raise exception 'instalments must be a non-empty array' using errcode = '22023'; end if;
    select sum((x->>'amount')::numeric) into v_total from jsonb_array_elements(p_instalments) x;
  else
    if p_months is null or p_months < 1 or p_months > 120 or p_first_cycle is null then raise exception 'months (1-120) and the first cycle are required' using errcode = '22023'; end if;
    v_total := coalesce(p_total, e.amount);
  end if;
  if v_total <= 0 or v_total > e.amount then raise exception 'the recovery total must be greater than zero and not more than the expense' using errcode = '23514'; end if;
  insert into public.biz_recovery_schedules (apartment_id, expense_id, total_amount, allocation_method, created_by) values (e.apartment_id, e.id, v_total, p_allocation, auth.uid()) returning id into v_sched;
  for f in select * from public.biz_i_billable_flats(e.apartment_id, p_exempt_flats) loop
    if p_allocation = 'area' and f.area is null then raise exception 'flat % has no area; area-based recovery needs every flat''s area', f.flat_id using errcode = '22023'; end if;
    insert into public.biz_recovery_flat_weights (schedule_id, apartment_id, flat_id, weight) values (v_sched, e.apartment_id, f.flat_id, case p_allocation when 'area' then f.area else 1 end);
  end loop;
  if not exists (select 1 from public.biz_recovery_flat_weights where schedule_id = v_sched) then raise exception 'no billable flats' using errcode = '22023'; end if;
  if p_instalments is not null then
    for it in select value from jsonb_array_elements(p_instalments) loop
      i := i + 1;
      if (it->>'amount')::numeric <> round((it->>'amount')::numeric, v_digits) then raise exception 'instalment % has more decimals than the currency allows', i using errcode = '22023'; end if;
      insert into public.biz_recovery_instalments (apartment_id, schedule_id, seq, cycle_month, amount, kind) values (e.apartment_id, v_sched, i, date_trunc('month', (it->>'cycle_month')::date)::date, (it->>'amount')::numeric, coalesce(it->>'kind', 'scheduled'));
    end loop;
  else
    v_amts := public.biz_i_apportion(v_total, array_fill(1::numeric, array[p_months]), v_digits);
    v_first := date_trunc('month', p_first_cycle)::date;
    for i in 1..p_months loop
      insert into public.biz_recovery_instalments (apartment_id, schedule_id, seq, cycle_month, amount) values (e.apartment_id, v_sched, i, (v_first + make_interval(months => i - 1))::date, v_amts[i]);
    end loop;
  end if;
  perform public.fnd_audit(e.apartment_id, 'recovery_scheduled', 'recovery_schedule', v_sched::text, jsonb_build_object('expense', e.id, 'total', v_total));
  return v_sched;
end $$;

create or replace view public.biz_v_maintenance_bills with (security_barrier = true) as
  select b.id as bill_id, b.apartment_id, b.flat_id, f.flat_no, p.id as period_id, p.month, p.seq, p.status as period_status, b.status as bill_status, b.total,
         (coalesce((select sum(a.amount) from public.biz_payment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.bill_id = b.id and rp.status = 'posted'), 0) + coalesce((select sum(case e.kind when 'allocate' then e.amount else -e.amount end) from public.biz_allocation_events e join public.biz_resident_payments rp on rp.id = e.payment_id where e.bill_id = b.id and rp.status = 'posted'), 0)) as paid,
         b.total - (coalesce((select sum(a.amount) from public.biz_payment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id where a.bill_id = b.id and rp.status = 'posted'), 0) + coalesce((select sum(case e.kind when 'allocate' then e.amount else -e.amount end) from public.biz_allocation_events e join public.biz_resident_payments rp on rp.id = e.payment_id where e.bill_id = b.id and rp.status = 'posted'), 0)) as outstanding, p.period_kind
    from public.biz_maint_bills b join public.biz_maint_periods p on p.id = b.period_id join public.living_flats f on f.id = b.flat_id
   where b.status = 'published' and (public.fnd_is_manager(b.apartment_id) or b.flat_id in (select public.fnd_my_flat_ids(b.apartment_id)));

-- ═══ 3. Explicit allocation functions ═══
create function public.biz_i_validate_selection(p_apartment uuid, p_flat uuid, p_selection jsonb, p_digits int) returns numeric language plpgsql stable security definer set search_path = '' as $$
declare x jsonb; v_sum numeric := 0; v_amt numeric; v_bill uuid; b public.biz_maint_bills; seen uuid[] := '{}';
begin
  if jsonb_typeof(p_selection) <> 'array' then raise exception 'allocations must be an array' using errcode = '22023'; end if;
  for x in select value from jsonb_array_elements(p_selection) loop
    v_bill := (x->>'bill')::uuid; v_amt := (x->>'amount')::numeric
    ; if v_bill is null or v_amt is null or v_amt <= 0 or v_amt <> round(v_amt, p_digits) then raise exception 'each allocation needs a bill and a positive amount within the currency decimals' using errcode = '22023'; end if;
    if v_bill = any (seen) then raise exception 'a bill may appear once per request' using errcode = '22023'; end if; seen := seen || v_bill;
    select * into b from public.biz_maint_bills where id = v_bill and apartment_id = p_apartment;
    if b.id is null or b.flat_id <> p_flat then raise exception 'a selected bill does not belong to this flat' using errcode = '22023'; end if;
    if b.status <> 'published' then raise exception 'only a published bill can receive a payment' using errcode = '55000'; end if;
    if v_amt > b.total - public.biz_i_bill_paid(b.id) then raise exception 'an allocation exceeds what the bill still owes' using errcode = '23514'; end if;
    v_sum := v_sum + v_amt;
  end loop;
  return v_sum;
end $$;

-- Record a resident payment. Without p_allocations: identical to biz_record_resident_payment (oldest bill first). With p_allocations [{"bill": uuid, "amount": n}, ...]: allocated EXACTLY as selected (maintenance or water bills); whatever is
-- not selected stays unallocated on the payment until a manager reallocates it. The automatic method never touches an explicit selection.
create function public.biz_record_resident_payment_v2(p_apartment uuid, p_key text, p_date date, p_flat uuid, p_amount numeric, p_into text, p_method text, p_confirmation text, p_reference text default null, p_allocations jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_old public.biz_resident_payments; r jsonb; v_id uuid; v_sum numeric; v_digits int; x jsonb; v_ledger_due numeric;
begin
  if p_allocations is null then return public.biz_record_resident_payment(p_apartment, p_key, p_date, p_flat, p_amount, p_into, p_method, p_confirmation, p_reference); end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_method not in ('bank_transfer', 'cash', 'cheque', 'upi', 'other') then raise exception 'unsupported payment method' using errcode = '22023'; end if;
  if p_confirmation not in ('manager_confirmed_bank_statement', 'manager_confirmed_cash_receipt', 'manager_confirmed_cheque_cleared') then raise exception 'a payment is recorded only after a manager has confirmed it against a bank statement, a cash receipt or a cleared cheque' using errcode = '22023'; end if;
  select * into v_old from public.biz_resident_payments where apartment_id = p_apartment and idem_key = p_key;
  if v_old.id is not null then
    if v_old.flat_id = p_flat and v_old.amount = p_amount and v_old.paid_date = p_date
       and (select coalesce(jsonb_agg(jsonb_build_object('b', e.bill_id, 'a', e.amount) order by e.bill_id), '[]'::jsonb) from public.biz_allocation_events e where e.payment_id = v_old.id and e.batch_key = 'pay:' || p_key and e.mode = 'explicit')
         = (select coalesce(jsonb_agg(jsonb_build_object('b', (q.value->>'bill')::uuid, 'a', (q.value->>'amount')::numeric) order by (q.value->>'bill')::uuid), '[]'::jsonb) from jsonb_array_elements(p_allocations) q) then return jsonb_build_object('payment_id', v_old.id, 'txn_id', v_old.txn_id, 'replayed', true); end if;
    raise exception 'idempotency key % was already used with a different request', p_key using errcode = '23505';
  end if;
  if not exists (select 1 from public.living_flats where id = p_flat and apartment_id = p_apartment) then raise exception 'that flat is not in this apartment' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p_apartment::text, 0));
  v_digits := public.biz_i_digits(p_apartment, p_date);
  v_sum := public.biz_i_validate_selection(p_apartment, p_flat, p_allocations, v_digits);
  if v_sum > p_amount then raise exception 'the selected allocations (%) exceed the payment (%)', v_sum, p_amount using errcode = '23514'; end if;
  r := public.fnd_post_resident_payment(p_apartment, 'biz:pay:' || p_key, p_date, p_flat, p_amount, p_into);
  insert into public.biz_resident_payments (apartment_id, flat_id, amount, paid_date, method, confirmation, reference, txn_id, idem_key, unallocated, recorded_by)
  values (p_apartment, p_flat, p_amount, p_date, p_method, p_confirmation, p_reference, (r->>'txn_id')::uuid, p_key, p_amount - v_sum, auth.uid()) returning id into v_id;
  for x in select value from jsonb_array_elements(p_allocations) loop
    insert into public.biz_allocation_events (apartment_id, payment_id, bill_id, kind, mode, amount, batch_key, created_by) values (p_apartment, v_id, (x->>'bill')::uuid, 'allocate', 'explicit', (x->>'amount')::numeric, 'pay:' || p_key, auth.uid());
  end loop;
  perform public.fnd_audit(p_apartment, 'resident_payment_recorded', 'resident_payment', v_id::text, jsonb_build_object('flat', p_flat, 'amount', p_amount, 'mode', 'explicit', 'allocated', v_sum));
  return jsonb_build_object('payment_id', v_id, 'txn_id', r->>'txn_id', 'allocated', v_sum, 'unallocated', p_amount - v_sum, 'replayed', false);
end $$;

-- Release and/or reallocate part of a payment's allocation, with a reason. The payment itself is never edited; both the release and the new allocation are appended to the history.
create function public.biz_reallocate_payment(p_payment uuid, p_key text, p_release jsonb, p_allocate jsonb, p_reason text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.biz_resident_payments; x jsonb; v_digits int; v_rel numeric := 0; v_all numeric := 0; v_amt numeric; v_bill uuid; v_free numeric;
begin
  select * into p from public.biz_resident_payments where id = p_payment for update;
  if p.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if p_key is null or length(trim(p_key)) = 0 then raise exception 'an idempotency key is required' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_allocation_events where apartment_id = p.apartment_id and batch_key = p_key and payment_id = p.id) then return jsonb_build_object('payment_id', p.id, 'replayed', true); end if;
  if p.status <> 'posted' then raise exception 'a reversed payment cannot be reallocated' using errcode = '55000'; end if;
  if coalesce(jsonb_array_length(p_release), 0) + coalesce(jsonb_array_length(p_allocate), 0) = 0 then raise exception 'nothing to release or allocate' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || p.apartment_id::text, 0));
  v_digits := public.biz_i_digits(p.apartment_id, p.paid_date);
  for x in select value from jsonb_array_elements(coalesce(p_release, '[]'::jsonb)) loop
    v_bill := (x->>'bill')::uuid; v_amt := (x->>'amount')::numeric
    ; if v_bill is null or v_amt is null or v_amt <= 0 or v_amt <> round(v_amt, v_digits) then raise exception 'each release needs a bill and a positive amount' using errcode = '22023'; end if;
    if v_amt > public.biz_i_pair_allocated(p.id, v_bill) then raise exception 'a release exceeds what this payment allocated to that bill' using errcode = '23514'; end if;
    insert into public.biz_allocation_events (apartment_id, payment_id, bill_id, kind, mode, amount, reason, batch_key, created_by) values (p.apartment_id, p.id, v_bill, 'release', 'release', v_amt, p_reason, p_key, auth.uid());
    v_rel := v_rel + v_amt;
  end loop;
  if coalesce(jsonb_array_length(p_allocate), 0) > 0 then
    v_all := public.biz_i_validate_selection(p.apartment_id, p.flat_id, p_allocate, v_digits);
    v_free := p.amount - public.biz_i_payment_allocated(p.id);
    if v_all > v_free then raise exception 'the new allocations (%) exceed what the payment has left (%)', v_all, v_free using errcode = '23514'; end if;
    for x in select value from jsonb_array_elements(p_allocate) loop
      insert into public.biz_allocation_events (apartment_id, payment_id, bill_id, kind, mode, amount, reason, batch_key, created_by) values (p.apartment_id, p.id, (x->>'bill')::uuid, 'allocate', 'reallocation', (x->>'amount')::numeric, p_reason, p_key, auth.uid());
    end loop;
  end if;
  perform public.fnd_audit(p.apartment_id, 'payment_reallocated', 'resident_payment', p.id::text, jsonb_build_object('released', v_rel, 'allocated', v_all, 'reason', p_reason));
  return jsonb_build_object('payment_id', p.id, 'released', v_rel, 'allocated', v_all, 'unallocated', p.amount - public.biz_i_payment_allocated(p.id), 'replayed', false);
end $$;

-- ═══ 4. Water: persistent configuration ═══
create table public.biz_water_sources (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  kind text not null check (kind in ('municipal', 'public_tanker', 'private_tanker', 'borewell', 'other')),
  name text not null check (length(name) between 1 and 120),
  capacity_units numeric check (capacity_units is null or capacity_units > 0),            -- tanker capacity, in the apartment's water unit
  supplier_party_id uuid,
  connection_ref text check (connection_ref is null or length(connection_ref) <= 40),     -- connection or consumer number (masked by the user if sensitive)
  active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (supplier_party_id, apartment_id) references public.fnd_parties (id, apartment_id) on delete restrict,
  unique (apartment_id, name),
  unique (id, apartment_id)
);
create table public.biz_water_rules (
  apartment_id uuid primary key references public.living_apartments (id) on delete restrict,
  method text not null check (method in ('cost_recovery', 'rate')),
  rate_per_unit numeric(20, 6) check (rate_per_unit is null or rate_per_unit > 0),
  common_policy text not null check (common_policy in ('pro_rata', 'absorb', 'equal_share')),
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  check (method <> 'rate' or rate_per_unit is not null)
);
create table public.biz_water_meters (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  scope text not null check (scope in ('flat', 'common', 'source')),
  flat_id uuid,
  source_id uuid,
  serial text not null check (length(serial) between 1 and 60),
  installed_on date not null,
  removed_on date,
  replaces_meter_id uuid references public.biz_water_meters (id) on delete restrict,
  created_at timestamptz not null default now(),
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  foreign key (source_id, apartment_id) references public.biz_water_sources (id, apartment_id) on delete restrict,
  check ((scope = 'flat') = (flat_id is not null)),
  check ((scope = 'source') = (source_id is not null)),
  check (removed_on is null or removed_on >= installed_on),
  unique (apartment_id, serial),
  unique (id, apartment_id)
);
create unique index biz_water_one_live_flat_meter on public.biz_water_meters (flat_id) where scope = 'flat' and removed_on is null;

-- ═══ 5. Water: period data ═══
create table public.biz_water_readings (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  meter_id uuid not null,
  month date not null check (month = date_trunc('month', month)::date),
  opening numeric not null check (opening >= 0),
  closing numeric not null check (closing >= 0),
  reading_date date not null,
  estimated boolean not null default false,                    -- a broken or unreadable meter: the manager records an estimate and says why
  note text,
  entered_by uuid not null,
  entered_at timestamptz not null default now(),
  foreign key (meter_id, apartment_id) references public.biz_water_meters (id, apartment_id) on delete restrict,
  check (closing >= opening),
  check (not estimated or (note is not null and length(trim(note)) >= 3)),
  unique (meter_id, month)
);
create table public.biz_water_supply_entries (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  month date not null check (month = date_trunc('month', month)::date),
  source_id uuid not null,
  quantity numeric not null check (quantity >= 0),
  cost numeric(20, 3) not null check (cost >= 0),
  expense_id uuid,
  note text,
  entered_by uuid not null,
  entered_at timestamptz not null default now(),
  foreign key (source_id, apartment_id) references public.biz_water_sources (id, apartment_id) on delete restrict,
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict
);
create index biz_water_supply_month_idx on public.biz_water_supply_entries (apartment_id, month);
-- an expense recovered through water billing: it can then never also be recovered through a maintenance recovery schedule
create table public.biz_water_expense_links (
  expense_id uuid primary key,
  apartment_id uuid not null,
  month date not null,
  linked_by uuid not null,
  linked_at timestamptz not null default now(),
  foreign key (expense_id, apartment_id) references public.biz_expenses (id, apartment_id) on delete restrict
);
create table public.biz_water_period_snapshots (
  period_id uuid primary key,
  apartment_id uuid not null,
  month date not null,
  rule jsonb not null,
  total_cost numeric(20, 3) not null,
  recoverable numeric(20, 3) not null,
  gap numeric(20, 3) not null,
  common_units numeric not null,
  flat_units jsonb not null,
  estimated_readings int not null,
  prepared_by uuid not null,
  prepared_at timestamptz not null default now(),
  foreign key (period_id, apartment_id) references public.biz_maint_periods (id, apartment_id) on delete restrict
);
create function public.biz_i_guard_water_snapshot() returns trigger language plpgsql security invoker set search_path = '' as $$
declare v_status text;
begin
  select status into v_status from public.biz_maint_periods where id = old.period_id;
  if v_status in ('published', 'collection', 'closed') then raise exception 'a published water billing snapshot is immutable' using errcode = '55000'; end if;
  return coalesce(new, old);
end $$;
create trigger biz_water_snapshot_guard before update or delete on public.biz_water_period_snapshots for each row execute function public.biz_i_guard_water_snapshot();

-- a published water billing snapshot (and the readings it was built from) can no longer change
create function public.biz_i_guard_water_publication() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.status = 'published' and old.status is distinct from 'published' and new.period_kind = 'water' and not exists (select 1 from public.biz_water_period_snapshots where period_id = new.id) then
    raise exception 'a water period can be published only after its water billing was prepared' using errcode = '55000'; end if;
  return new;
end $$;
create trigger biz_water_publication_guard before update on public.biz_maint_periods for each row execute function public.biz_i_guard_water_publication();

-- ═══ 6. Water functions ═══
create function public.biz_i_water_locked(p_apartment uuid, p_month date) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'water' and month = p_month and status in ('published', 'collection', 'closed'))
$$;
create function public.biz_i_water_invalidate(p_apartment uuid, p_month date) returns void language sql security definer set search_path = '' as $$
  update public.biz_maint_periods set status = 'draft' where apartment_id = p_apartment and period_kind = 'water' and month = p_month and status = 'calculated'
$$;

create function public.biz_water_add_source(p_apartment uuid, p_kind text, p_name text, p_capacity numeric default null, p_party uuid default null, p_ref text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.biz_water_sources (apartment_id, kind, name, capacity_units, supplier_party_id, connection_ref) values (p_apartment, p_kind, p_name, p_capacity, p_party, p_ref) returning id into v;
  perform public.fnd_audit(p_apartment, 'water_source_added', 'water_source', v::text, jsonb_build_object('kind', p_kind, 'name', p_name));
  return v;
end $$;
create function public.biz_water_set_rule(p_apartment uuid, p_method text, p_rate numeric, p_common_policy text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.biz_water_rules (apartment_id, method, rate_per_unit, common_policy, updated_by) values (p_apartment, p_method, p_rate, p_common_policy, auth.uid())
  on conflict (apartment_id) do update set method = excluded.method, rate_per_unit = excluded.rate_per_unit, common_policy = excluded.common_policy, updated_by = excluded.updated_by, updated_at = now();
  perform public.fnd_audit(p_apartment, 'water_rule_set', 'apartment', p_apartment::text, jsonb_build_object('method', p_method, 'rate', p_rate, 'common_policy', p_common_policy));
end $$;
create function public.biz_water_add_meter(p_apartment uuid, p_scope text, p_flat uuid, p_source uuid, p_serial text, p_installed_on date) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.biz_water_meters (apartment_id, scope, flat_id, source_id, serial, installed_on) values (p_apartment, p_scope, p_flat, p_source, p_serial, p_installed_on) returning id into v;
  perform public.fnd_audit(p_apartment, 'water_meter_added', 'water_meter', v::text, jsonb_build_object('scope', p_scope, 'serial', p_serial));
  return v;
end $$;

-- Reading with CARRY-FORWARD: the opening is the previous closing of the same meter (the first reading of a meter states its opening). Estimated readings (broken meter) need a note. A published water period locks its month.
create function public.biz_water_enter_reading(p_meter uuid, p_month date, p_closing numeric, p_date date, p_opening numeric default null, p_estimated boolean default false, p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare m public.biz_water_meters; v_month date := date_trunc('month', p_month)::date; prev public.biz_water_readings; cur public.biz_water_readings; v_open numeric; v uuid;
begin
  select * into m from public.biz_water_meters where id = p_meter;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_closing is null or p_closing < 0 then raise exception 'a closing reading is required' using errcode = '22023'; end if;
  if public.biz_i_water_locked(m.apartment_id, v_month) then raise exception 'the water billing for that month is published; readings are locked' using errcode = '55000'; end if;
  if v_month < date_trunc('month', m.installed_on)::date or (m.removed_on is not null and v_month > date_trunc('month', m.removed_on)::date) then raise exception 'the meter was not in service in that month' using errcode = '22023'; end if;
  select * into cur from public.biz_water_readings where meter_id = m.id and month = v_month;
  if exists (select 1 from public.biz_water_readings where meter_id = m.id and month > v_month) then raise exception 'a later reading exists for this meter; readings are entered in order' using errcode = '55000'; end if;
  if cur.id is not null then
    if p_opening is not null and p_opening <> cur.opening then raise exception 'the opening reading is carried forward and cannot be changed here' using errcode = '22023'; end if;
    update public.biz_water_readings set closing = p_closing, reading_date = p_date, estimated = p_estimated, note = p_note, entered_by = auth.uid(), entered_at = now() where id = cur.id returning id into v;
  else
    select * into prev from public.biz_water_readings where meter_id = m.id and month < v_month order by month desc limit 1;
    if prev.id is not null then
      if p_opening is not null and p_opening <> prev.closing then raise exception 'the opening reading must equal the previous closing reading (%)', prev.closing using errcode = '22023'; end if;
      v_open := prev.closing;
    else
      if p_opening is null then raise exception 'the first reading of a meter must state its opening reading' using errcode = '22023'; end if;
      v_open := p_opening;
    end if;
    insert into public.biz_water_readings (apartment_id, meter_id, month, opening, closing, reading_date, estimated, note, entered_by) values (m.apartment_id, m.id, v_month, v_open, p_closing, p_date, p_estimated, p_note, auth.uid()) returning id into v;
  end if;
  perform public.biz_i_water_invalidate(m.apartment_id, v_month);
  return v;
end $$;

-- Replace a broken or old meter: the old meter gets its final reading and is retired on that date; a new meter takes over from its own opening reading. The month's consumption is the sum over both meters.
create function public.biz_water_replace_meter(p_meter uuid, p_new_serial text, p_on date, p_old_final numeric, p_new_opening numeric, p_reason text, p_old_opening numeric default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare m public.biz_water_meters; v uuid; v_month date := date_trunc('month', p_on)::date;
begin
  select * into m from public.biz_water_meters where id = p_meter for update;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if m.removed_on is not null then raise exception 'that meter was already retired' using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if p_on < m.installed_on then raise exception 'the replacement date is before the meter was installed' using errcode = '22023'; end if;
  perform public.biz_water_enter_reading(m.id, v_month, p_old_final, p_on, p_old_opening, false, null);
  update public.biz_water_meters set removed_on = p_on where id = m.id;
  insert into public.biz_water_meters (apartment_id, scope, flat_id, source_id, serial, installed_on, replaces_meter_id) values (m.apartment_id, m.scope, m.flat_id, m.source_id, p_new_serial, p_on, m.id) returning id into v;
  perform public.biz_water_enter_reading(v, v_month, p_new_opening, p_on, p_new_opening, false, null);
  perform public.fnd_audit(m.apartment_id, 'water_meter_replaced', 'water_meter', m.id::text, jsonb_build_object('new_meter', v, 'reason', p_reason, 'old_final', p_old_final, 'new_opening', p_new_opening));
  return v;
end $$;

create function public.biz_water_link_expense(p_expense uuid, p_month date) returns void language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v_month date := date_trunc('month', p_month)::date; l public.biz_water_expense_links;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status <> 'recognised' or e.category_code <> 'WATER_SUPPLY' then raise exception 'only a recognised WATER_SUPPLY expense can be recovered through water billing' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_recovery_schedules where expense_id = e.id and status in ('active', 'completed')) then raise exception 'this expense already has a maintenance recovery schedule; it cannot also be recovered through water billing' using errcode = '55000'; end if;
  select * into l from public.biz_water_expense_links where expense_id = e.id;
  if l.expense_id is not null then if l.month = v_month then return; end if; raise exception 'this expense is already linked to another month' using errcode = '23505'; end if;
  insert into public.biz_water_expense_links (expense_id, apartment_id, month, linked_by) values (e.id, e.apartment_id, v_month, auth.uid());
  perform public.fnd_audit(e.apartment_id, 'water_expense_linked', 'expense', e.id::text, jsonb_build_object('month', v_month));
end $$;

create function public.biz_water_add_supply(p_apartment uuid, p_month date, p_source uuid, p_quantity numeric, p_cost numeric, p_expense uuid default null, p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_month date := date_trunc('month', p_month)::date; v_digits int;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if public.biz_i_water_locked(p_apartment, v_month) then raise exception 'the water billing for that month is published; supply entries are locked' using errcode = '55000'; end if;
  v_digits := public.biz_i_digits(p_apartment, v_month);
  if p_cost is null or p_cost < 0 or p_cost <> round(p_cost, v_digits) then raise exception 'the cost must be zero or more within the currency decimals' using errcode = '22023'; end if;
  if p_expense is not null then
    if not exists (select 1 from public.biz_expenses where id = p_expense and apartment_id = p_apartment) then raise exception 'that expense is not in this apartment' using errcode = '22023'; end if;
    perform public.biz_water_link_expense(p_expense, v_month);
  end if;
  insert into public.biz_water_supply_entries (apartment_id, month, source_id, quantity, cost, expense_id, note, entered_by) values (p_apartment, v_month, p_source, p_quantity, p_cost, p_expense, p_note, auth.uid()) returning id into v;
  perform public.biz_i_water_invalidate(p_apartment, v_month);
  return v;
end $$;

create function public.biz_create_water_period(p_apartment uuid, p_month date) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_month date := date_trunc('month', p_month)::date;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:period:' || p_apartment::text, 0));
  if exists (select 1 from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'water' and month = v_month) then raise exception 'the water period for that month already exists' using errcode = '23505'; end if;
  insert into public.biz_maint_periods (apartment_id, month, seq, period_kind, created_by) values (p_apartment, v_month, 1, 'water', auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'water_period_created', 'maintenance_period', v::text, jsonb_build_object('month', v_month));
  return v;
end $$;

-- PREPARE AND CALCULATE the water bills of one month in a single step. It REFUSES (22023) when anything required is missing: the billing rule, any flat's reading, any in-service common-area meter's reading, the month's cost (cost-recovery rule),
-- or any consumption at all. On success it stores the snapshot (rule, costs, per-flat units) and builds the draft bills through the normal maintenance calculation. It consumes nothing and posts nothing.
create function public.biz_water_prepare_period(p_period uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; rl public.biz_water_rules; v_digits int; flats uuid[]; nos text[]; n int; i int; units numeric[]; w numeric[]; v_missing text := ''; v_common numeric; v_cost numeric; v_sum numeric; v_sumw numeric; v_rec numeric; v_est int := 0; v_u numeric; v_c int; v_e int;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.period_kind <> 'water' then raise exception 'this is not a water period' using errcode = '22023'; end if;
  if per.status not in ('draft', 'calculated') then raise exception 'a published period cannot be prepared again' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fnd:' || per.apartment_id::text, 0));
  select * into rl from public.biz_water_rules where apartment_id = per.apartment_id;
  if rl.apartment_id is null then raise exception 'the water billing rule is not configured' using errcode = '22023'; end if;
  v_digits := public.biz_i_digits(per.apartment_id, per.month);
  select array_agg(f.id order by f.flat_no, f.id), array_agg(f.flat_no order by f.flat_no, f.id) into flats, nos from public.living_flats f where f.apartment_id = per.apartment_id and not f.excluded_from_billing and f.merged_into_flat_id is null;
  n := coalesce(array_length(flats, 1), 0);
  if n = 0 then raise exception 'the apartment has no billable flats' using errcode = '22023'; end if;
  units := array_fill(0::numeric, array[n]);
  for i in 1..n loop
    select coalesce(sum(r.closing - r.opening), 0), count(*), count(*) filter (where r.estimated) into v_u, v_c, v_e from public.biz_water_readings r join public.biz_water_meters m on m.id = r.meter_id where m.flat_id = flats[i] and r.month = per.month;
    if v_c = 0 then v_missing := v_missing || nos[i] || ', '; else units[i] := v_u; v_est := v_est + v_e; end if;
  end loop;
  if v_missing <> '' then raise exception 'water readings are missing for flat(s): %', rtrim(v_missing, ', ') using errcode = '22023'; end if;
  if exists (select 1 from public.biz_water_meters m where m.apartment_id = per.apartment_id and m.scope in ('flat', 'common') and m.installed_on <= (per.month + interval '1 month - 1 day')::date and (m.removed_on is null or m.removed_on >= per.month)
             and not exists (select 1 from public.biz_water_readings r where r.meter_id = m.id and r.month = per.month)) then
    raise exception 'an in-service meter has no reading for this month' using errcode = '22023'; end if;
  select coalesce(sum(r.closing - r.opening), 0) into v_common from public.biz_water_readings r join public.biz_water_meters m on m.id = r.meter_id where m.apartment_id = per.apartment_id and m.scope = 'common' and r.month = per.month;
  select coalesce(sum(cost), 0) into v_cost from public.biz_water_supply_entries where apartment_id = per.apartment_id and month = per.month;
  v_sum := (select sum(u) from unnest(units) u);
  if v_sum <= 0 then raise exception 'no water consumption was recorded for the month' using errcode = '22023'; end if;
  w := units;
  if rl.common_policy = 'equal_share' then for i in 1..n loop w[i] := units[i] + v_common / n; end loop; end if;
  v_sumw := (select sum(x) from unnest(w) x);
  if rl.method = 'cost_recovery' then
    if v_cost <= 0 then raise exception 'no water cost was recorded for the month' using errcode = '22023'; end if;
    v_rec := case rl.common_policy when 'absorb' then round(v_cost * v_sum / (v_sum + v_common), v_digits) else v_cost end;
  else
    v_rec := round(v_sumw * rl.rate_per_unit, v_digits);
  end if;
  if v_rec <= 0 then raise exception 'nothing to bill' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_water_expense_links l join public.biz_recovery_schedules s on s.expense_id = l.expense_id and s.status in ('active', 'completed') where l.apartment_id = per.apartment_id and l.month = per.month) then
    raise exception 'an expense linked to water billing also has a maintenance recovery schedule' using errcode = '55000'; end if;
  delete from public.biz_maint_bill_items where bill_id in (select id from public.biz_maint_bills where period_id = per.id);
  delete from public.biz_maint_bills where period_id = per.id;
  delete from public.biz_maint_charges where period_id = per.id;
  delete from public.biz_maint_consumption_inputs where period_id = per.id;
  insert into public.biz_maint_charges (apartment_id, period_id, description, method, total_amount, params) values (per.apartment_id, per.id, 'Water charges ' || to_char(per.month, 'Mon YYYY'), 'consumption', v_rec, jsonb_build_object('water_rule', to_jsonb(rl) - 'updated_by'));
  for i in 1..n loop insert into public.biz_maint_consumption_inputs (period_id, apartment_id, flat_id, units) values (per.id, per.apartment_id, flats[i], w[i]); end loop;
  delete from public.biz_water_period_snapshots where period_id = per.id;
  insert into public.biz_water_period_snapshots (period_id, apartment_id, month, rule, total_cost, recoverable, gap, common_units, flat_units, estimated_readings, prepared_by)
  values (per.id, per.apartment_id, per.month, to_jsonb(rl) - 'updated_by', v_cost, v_rec, v_cost - v_rec, v_common, (select jsonb_agg(jsonb_build_object('flat', flats[k], 'flat_no', nos[k], 'units', units[k], 'weight', w[k]) order by k) from generate_series(1, n) k), v_est, auth.uid());
  update public.biz_maint_periods set status = 'draft' where id = per.id and status = 'calculated';
  perform public.biz_calculate_period(per.id);
  return jsonb_build_object('total_cost', v_cost, 'recoverable', v_rec, 'gap', v_cost - v_rec, 'common_units', v_common, 'flat_units', v_sum, 'estimated_readings', v_est);
end $$;

-- ═══ 7. Views ═══
create view public.biz_v_payment_allocation_history with (security_barrier = true) as
  select a.apartment_id, a.payment_id, rp.flat_id, a.bill_id, 'allocate'::text as kind, 'automatic_or_initial'::text as mode, a.amount, null::text as reason, rp.recorded_at as at
    from public.biz_payment_allocations a join public.biz_resident_payments rp on rp.id = a.payment_id
   where public.fnd_is_manager(a.apartment_id) or rp.flat_id in (select public.fnd_my_flat_ids(a.apartment_id))
  union all
  select e.apartment_id, e.payment_id, rp.flat_id, e.bill_id, e.kind, e.mode, e.amount, e.reason, e.created_at
    from public.biz_allocation_events e join public.biz_resident_payments rp on rp.id = e.payment_id
   where public.fnd_is_manager(e.apartment_id) or rp.flat_id in (select public.fnd_my_flat_ids(e.apartment_id));
create view public.biz_v_resident_payments with (security_barrier = true) as
  select rp.id as payment_id, rp.apartment_id, rp.flat_id, f.flat_no, rp.amount, rp.paid_date, rp.method, rp.confirmation, rp.reference, rp.status,
         (coalesce((select sum(x.amount) from public.biz_payment_allocations x where x.payment_id = rp.id), 0) + coalesce((select sum(case y.kind when 'allocate' then y.amount else -y.amount end) from public.biz_allocation_events y where y.payment_id = rp.id), 0)) as allocated, rp.amount - (coalesce((select sum(x.amount) from public.biz_payment_allocations x where x.payment_id = rp.id), 0) + coalesce((select sum(case y.kind when 'allocate' then y.amount else -y.amount end) from public.biz_allocation_events y where y.payment_id = rp.id), 0)) as unallocated
    from public.biz_resident_payments rp join public.living_flats f on f.id = rp.flat_id
   where public.fnd_is_manager(rp.apartment_id) or rp.flat_id in (select public.fnd_my_flat_ids(rp.apartment_id));
create view public.biz_v_water_readings with (security_barrier = true) as
  select r.id as reading_id, r.apartment_id, m.scope, m.flat_id, f.flat_no, m.serial, r.month, r.opening, r.closing, r.closing - r.opening as consumption, r.estimated, r.note, r.reading_date
    from public.biz_water_readings r join public.biz_water_meters m on m.id = r.meter_id left join public.living_flats f on f.id = m.flat_id
   where public.fnd_is_manager(r.apartment_id) or (m.flat_id is not null and m.flat_id in (select public.fnd_my_flat_ids(r.apartment_id)));
create view public.biz_v_water_consumption_recovery with (security_barrier = true) as
  select s.apartment_id, s.month, p.status as period_status, s.total_cost, s.recoverable, s.gap as recovery_gap, s.common_units,
         (select coalesce(sum((x->>'units')::numeric), 0) from jsonb_array_elements(s.flat_units) x) as flat_units, jsonb_array_length(s.flat_units) as flats, s.estimated_readings
    from public.biz_water_period_snapshots s join public.biz_maint_periods p on p.id = s.period_id
   where public.fnd_is_member(s.apartment_id) and (p.status <> 'draft' or public.fnd_is_manager(s.apartment_id));
create view public.biz_v_water_sources with (security_barrier = true) as
  select w.id as source_id, w.apartment_id, w.kind, w.name, w.capacity_units, w.active from public.biz_water_sources w where public.fnd_is_member(w.apartment_id);

-- ═══ 8. Row-level security and privileges ═══
do $$
declare t text; v text; f record;
begin
  foreach t in array array['biz_allocation_events', 'biz_water_sources', 'biz_water_rules', 'biz_water_meters', 'biz_water_readings', 'biz_water_supply_entries', 'biz_water_expense_links', 'biz_water_period_snapshots'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fnd_is_manager(apartment_id))', t || '_manager_read', t);
  end loop;
  foreach v in array array['biz_v_payment_allocation_history', 'biz_v_resident_payments', 'biz_v_water_readings', 'biz_v_water_consumption_recovery', 'biz_v_water_sources'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'biz\_%' loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.proname like 'biz\_i\_%' then execute format('revoke all on function %s from authenticated', f.sig); else execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;

-- ═══ 9. Assertions ═══
do $$
declare t text;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'biz\_%' loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'RLS is not enabled on %', t; end if;
    if has_table_privilege('anon', ('public.' || t)::regclass, 'SELECT, INSERT, UPDATE, DELETE') or has_table_privilege('authenticated', ('public.' || t)::regclass, 'INSERT, UPDATE, DELETE, TRUNCATE') then raise exception 'unexpected privileges on %', t; end if;
  end loop;
  if (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname like 'biz\_water\_%' and relkind = 'r') <> 7 then raise exception 'water tables are not all present'; end if;
  if has_function_privilege('authenticated', 'public.biz_i_bill_paid(uuid)', 'EXECUTE') then raise exception 'internal helpers must not be callable by clients'; end if;
  if (select count(*) from public.biz_maint_periods where period_kind <> 'maintenance') <> 0 then raise exception 'unexpected water periods exist before the migration finished'; end if;
end $$;
