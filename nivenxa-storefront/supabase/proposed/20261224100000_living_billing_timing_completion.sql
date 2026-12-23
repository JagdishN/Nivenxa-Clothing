-- NIVENXA LIVING: BILLING TIMING COMPLETION (package 6i, v1). PROPOSED, NOT APPLIED to any database. A separate release, applied AFTER 20261222 (package 6g) and 20261215 (package 6, water): it replaces functions of both
-- (biz_calculate_period, biz_i_water_prepare_core, biz_water_prepare_period, biz_water_set_common_estimate, biz_i_guard_common_water_publication, biz_i_period_published_effects, biz_create_period, biz_set_water_billing_month)
-- and the view biz_v_bill_dues. It edits no earlier file. Owner corrections of Dec 2026 (common-water timing, fixed-water timing, individual due-date extensions, duplicate-billing safeguards, legacy transition).
-- WHAT IT ADDS
--   1. COMMON WATER BY BILLING MONTH: the common-water component of a maintenance period comes from the water period BILLED in that month (coalesce(billing_month, month)), keeping its own consumption month on the item (December consumption recovered in
--      January maintenance). At most one calculated or published water period per billing month (refused otherwise). The "already billed", invalidation, estimate and publication guards follow the billing month. A policy that already covers common water still refuses a separate recovery.
--   2. WATER FIXED TIMING APPLIED: a fixed non-metered water amount (fixed, equal, area, hybrid) becomes its own charge ("Water fixed charges") so its timing is independent of the consumption component: service month = the billing month (current) or the month
--      before it (arrears) from the billing configuration in force; consumption-based charges stay in arrears for the consumption month. Totals are unchanged.
--   3. INDIVIDUAL DUE-DATE EXTENSIONS: biz_extend_flat_due_date (authorised, reason, explicit confirmation, audit, append-only history that keeps the original deadline). The effective due date of a bill is the later of the period due date and its flat extensions, so a
--      period extension can never shorten an individual one. biz_v_bill_dues shows the effective due date and the period due date.
--   4. SUPPLEMENTARY CHARGES HAVE AN IDENTITY: no blanket exemption. A supplementary period is created only by biz_create_supplementary_period (administrator, unique reference, reason, explicit confirmation, recorded authoriser); biz_create_period can no longer create one.
--      At publication a supplementary item that repeats an already-billed (flat, stream, service month, charge) is refused (23505), including a second identical supplementary. Corrections and reversals stay in the linked adjustment records (period, flat, reason, ledger entry, idempotency key).
--   5. LEGACY TRANSITION SAFEGUARD: before a regular period is calculated each item is checked against what was already billed for its service month, in the register (published since 6g) or in legacy published periods (read-only match on flat, month and charge; no date is
--      invented). An already-billed item is NOT billed again: it is skipped and recorded in biz_period_skipped_service, visible in biz_v_skipped_service and returned by the calculation. The first arrears period after a current-timing history therefore does not bill the previous month twice.
-- REPLACES (same signatures): the functions above. NOT DONE HERE (needs owner decisions): gap detection when switching arrears to current; approval-gated configuration and budget reconciliation (package 6j).
do $$
begin
  if to_regclass('public.biz_billed_service') is null or to_regclass('public.biz_billing_config') is null then raise exception 'the billing timing migration (20261222, package 6g) must be applied first'; end if;
  if to_regprocedure('public.biz_i_water_prepare_core(uuid,boolean)') is null then raise exception 'the water extensions migration (20261215, package 6) must be applied first'; end if;
  if position('biz_i_item_service_month' in pg_get_functiondef('public.biz_calculate_period(uuid)'::regprocedure)) = 0 then raise exception 'biz_calculate_period is not the expected package 6g implementation; refusing to overwrite it'; end if;
  if to_regclass('public.biz_flat_due_extensions') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

-- ═══ 1. Tables, columns, indexes ═══
alter table public.biz_billed_service drop constraint biz_billed_service_stream_check;
alter table public.biz_billed_service add constraint biz_billed_service_stream_check check (stream in ('maintenance', 'water_consumption', 'water_fixed', 'common_water', 'recovery'));
create function public.biz_i_water_billing_month_guard() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.period_kind = 'water' and new.status = 'published' and old.status is distinct from 'published' and exists (select 1 from public.biz_maint_periods o where o.apartment_id = new.apartment_id and o.period_kind = 'water' and o.id <> new.id
       and coalesce(o.billing_month, o.month) = coalesce(new.billing_month, new.month) and o.status in ('published', 'collection', 'closed')) then
    raise exception 'another water period is already billed in that month; state a different billing month for this one' using errcode = '55000'; end if;
  return new;
end $$;
create trigger biz_water_billing_month_guard before update on public.biz_maint_periods for each row execute function public.biz_i_water_billing_month_guard();
alter table public.biz_maint_periods add column supplementary_reference text check (supplementary_reference is null or length(trim(supplementary_reference)) between 3 and 60),
  add column supplementary_reason text check (supplementary_reason is null or length(trim(supplementary_reason)) between 10 and 300),
  add column supplementary_authorised_by uuid, add column supplementary_authorised_at timestamptz;
create unique index biz_supplementary_reference_uk on public.biz_maint_periods (apartment_id, month, lower(trim(supplementary_reference))) where supplementary_reference is not null;
create function public.biz_i_supplementary_identity() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.period_kind = 'maintenance' and new.seq > 1 and (new.supplementary_reference is null or new.supplementary_reason is null or new.supplementary_authorised_by is null) then
    raise exception 'a supplementary period needs a reference, a reason and an authoriser (use biz_create_supplementary_period)' using errcode = '23514'; end if;
  return new;
end $$;
create trigger biz_supplementary_identity before insert on public.biz_maint_periods for each row execute function public.biz_i_supplementary_identity();
create table public.biz_flat_due_extensions (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  bill_id uuid not null,
  period_id uuid not null,
  flat_id uuid not null,
  original_due_date date not null,
  previous_effective_due_date date not null,
  new_due_date date not null,
  reason text not null check (length(trim(reason)) between 3 and 300),
  changed_by uuid not null,
  changed_at timestamptz not null default now(),
  foreign key (bill_id, apartment_id) references public.biz_maint_bills (id, apartment_id) on delete restrict,
  foreign key (period_id, apartment_id) references public.biz_maint_periods (id, apartment_id) on delete restrict,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  check (new_due_date > previous_effective_due_date)
);
create index biz_flat_due_extensions_bill on public.biz_flat_due_extensions (bill_id);
create trigger biz_flat_due_extensions_immutable before update or delete on public.biz_flat_due_extensions for each row execute function public.biz_i_forbid_change();
create table public.biz_period_skipped_service (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  period_id uuid not null,
  flat_id uuid not null,
  stream text not null,
  service_month date not null,
  charge_key text not null,
  amount numeric(20, 3) not null,
  reason text not null check (reason in ('registered', 'legacy')),
  created_at timestamptz not null default now(),
  foreign key (period_id, apartment_id) references public.biz_maint_periods (id, apartment_id) on delete cascade,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict
);

-- ═══ 2. Helpers ═══
-- what was already billed for (flat, stream, service month, charge): 'registered' (the register, since package 6g), 'legacy' (a legacy published period; matched read-only, nothing is written), or null
create function public.biz_i_service_billed(p_apartment uuid, p_flat uuid, p_stream text, p_service date, p_key text, p_exclude uuid) returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if exists (select 1 from public.biz_billed_service s where s.apartment_id = p_apartment and s.flat_id = p_flat and s.stream = p_stream and s.service_month = p_service and s.charge_key = p_key and s.period_id is distinct from p_exclude) then return 'registered'; end if;
  if p_stream = 'maintenance' and exists (select 1 from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id join public.biz_maint_periods p on p.id = b.period_id
      where b.apartment_id = p_apartment and b.flat_id = p_flat and p.publication_date is null and p.status in ('published', 'collection', 'closed') and p.period_kind = 'maintenance' and p.id is distinct from p_exclude and p.month = p_service
        and i.kind = 'regular' and i.inputs->>'method' is distinct from 'common_water' and coalesce(i.inputs->'params'->>'policy_id', lower(i.description)) = p_key) then return 'legacy'; end if;
  if p_stream = 'common_water' and exists (select 1 from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id join public.biz_maint_periods p on p.id = b.period_id
      where b.apartment_id = p_apartment and b.flat_id = p_flat and p.publication_date is null and p.status in ('published', 'collection', 'closed') and p.period_kind = 'maintenance' and p.id is distinct from p_exclude and p.month = p_service and i.inputs->>'method' = 'common_water') then return 'legacy'; end if;
  if p_stream in ('water_consumption', 'water_fixed') and exists (select 1 from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id join public.biz_maint_periods p on p.id = b.period_id
      where b.apartment_id = p_apartment and b.flat_id = p_flat and p.publication_date is null and p.status in ('published', 'collection', 'closed') and p.period_kind = 'water' and p.id is distinct from p_exclude and p.month = p_service) then return 'legacy'; end if;
  return null;
end $$;

-- ═══ 3. Publication effects: the register with the water-fixed stream and the supplementary duplicate check ═══
create or replace function public.biz_i_period_published_effects() returns trigger language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if new.due_date is not null then
    insert into public.biz_due_date_history (apartment_id, period_id, kind, old_due_date, new_due_date, reason, changed_by) values (new.apartment_id, new.id, 'set', null, new.due_date, null, coalesce(new.published_by, auth.uid()));
  end if;
  for r in
    select x.flat_id, x.stream, x.sm, x.k, sum(x.amount) as amt from (
      select b.flat_id,
             case when i.inputs->>'method' = 'transition' then i.inputs->>'stream' when new.period_kind = 'water' and i.kind <> 'recovery' and i.inputs->'params'->>'component' = 'fixed' then 'water_fixed' when new.period_kind = 'water' then 'water_consumption' when i.kind = 'recovery' then 'recovery' when i.inputs->>'method' = 'common_water' then 'common_water' else 'maintenance' end as stream,
             coalesce(i.service_month, new.month) as sm,
             case when i.inputs->>'method' = 'transition' then (i.inputs->>'charge_key') || '#t' || (i.inputs->>'instalment') when i.kind = 'recovery' then i.instalment_id::text when new.period_kind = 'water' and i.inputs->'params'->>'component' = 'fixed' then 'water_fixed' when new.period_kind = 'water' then 'water' when i.inputs->>'method' = 'common_water' then 'common_water' else coalesce(i.inputs->'params'->>'policy_id', lower(i.description)) end as k,
             i.amount
        from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = new.id) x
     group by x.flat_id, x.stream, x.sm, x.k having sum(x.amount) > 0 loop
    if new.seq > 1 and new.period_kind = 'maintenance' and r.stream <> 'recovery' and public.biz_i_service_billed(new.apartment_id, r.flat_id, r.stream, r.sm, r.k, new.id) is not null then
      raise exception 'duplicate billing: this supplementary period repeats a charge already billed to a flat for the same service month; corrections go through an adjustment' using errcode = '23505';
    end if;
    begin
      insert into public.biz_billed_service (apartment_id, flat_id, stream, service_month, charge_key, period_id, supplementary, amount) values (new.apartment_id, r.flat_id, r.stream, r.sm, r.k, new.id, new.seq > 1, r.amt);
    exception when unique_violation then
      raise exception 'duplicate billing: a regular charge, a water consumption month or a recovery instalment in this period has already been billed to a flat; an authorised supplementary period is for additional charges only' using errcode = '23505';
    end;
  end loop;
  update public.biz_service_gap_schedule s set applied_period_id = new.id, applied_at = now() where s.applied_period_id is null and s.id in (select (i.inputs->>'schedule')::uuid from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = new.id and i.inputs->>'method' = 'transition');
  return null;
end $$;
-- supplementary rows are unique too (a second identical supplementary submission is refused by the database)
create unique index biz_billed_supplementary_uk on public.biz_billed_service (apartment_id, flat_id, stream, service_month, charge_key) where supplementary and stream <> 'recovery';

-- ═══ 4. Supplementary periods, water billing month, individual due-date extensions ═══
create or replace function public.biz_create_period(p_apartment uuid, p_month date, p_supplementary boolean default false) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_month date := date_trunc('month', p_month)::date; v_seq int;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_supplementary then raise exception 'a supplementary period needs a reference, a reason and an authoriser: use biz_create_supplementary_period' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('biz:period:' || p_apartment::text, 0));
  select coalesce(max(seq), 0) into v_seq from public.biz_maint_periods where apartment_id = p_apartment and month = v_month and period_kind = 'maintenance';
  if v_seq > 0 then raise exception 'the regular period for that month already exists' using errcode = '23505'; end if;
  insert into public.biz_maint_periods (apartment_id, month, seq, created_by) values (p_apartment, v_month, v_seq + 1, auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'period_created', 'maintenance_period', v::text, jsonb_build_object('month', v_month, 'seq', v_seq + 1));
  return v;
end $$;
create function public.biz_create_supplementary_period(p_apartment uuid, p_month date, p_reference text, p_reason text, p_confirm boolean) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_month date := date_trunc('month', p_month)::date; v_seq int;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'a supplementary period is authorised by an administrator' using errcode = '42501'; end if;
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
create or replace function public.biz_set_water_billing_month(p_period uuid, p_billing_month date) returns void language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; v_old date;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.period_kind <> 'water' then raise exception 'only a water period has a billing month different from its month' using errcode = '55000'; end if;
  if per.status not in ('draft', 'calculated') then raise exception 'a published water period cannot change the month it is billed in' using errcode = '55000'; end if;
  if p_billing_month is null or p_billing_month <> date_trunc('month', p_billing_month)::date or p_billing_month < per.month or p_billing_month > (per.month + interval '3 months')::date then raise exception 'the billing month is the consumption month or one of the next three months (first day of a month)' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_maint_periods o where o.apartment_id = per.apartment_id and o.period_kind = 'water' and o.id <> per.id and o.status <> 'draft' and coalesce(o.billing_month, o.month) = p_billing_month) then raise exception 'another water period is already billed in that month' using errcode = '23505'; end if;
  v_old := coalesce(per.billing_month, per.month);
  -- the maintenance periods that read this month's common water (the old and the new billing month) must be calculated again
  update public.biz_maint_periods set status = 'draft' where apartment_id = per.apartment_id and period_kind = 'maintenance' and seq = 1 and month in (v_old, p_billing_month) and status = 'calculated';
  update public.biz_maint_periods set billing_month = p_billing_month, status = case when status = 'calculated' then 'draft' else status end where id = per.id;
  perform public.fnd_audit(per.apartment_id, 'water_billing_month_set', 'maintenance_period', per.id::text, jsonb_build_object('consumption_month', per.month, 'billing_month', p_billing_month));
end $$;
create function public.biz_extend_flat_due_date(p_bill uuid, p_new_due_date date, p_reason text, p_confirm boolean) returns void language plpgsql security definer set search_path = '' as $$
declare b public.biz_maint_bills; per public.biz_maint_periods; v_eff date;
begin
  select * into b from public.biz_maint_bills where id = p_bill for update;
  if b.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(b.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into per from public.biz_maint_periods where id = b.period_id;
  if b.status <> 'published' or per.status not in ('published', 'collection') then raise exception 'only a published bill of a period that is not closed has a due date to extend' using errcode = '55000'; end if;
  if per.publication_date is null or per.due_date is null then raise exception 'this bill was published before due dates existed (legacy); its dates are unspecified and are not changed' using errcode = '55000'; end if;
  if p_confirm is distinct from true then raise exception 'confirm the extension explicitly' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  select greatest(per.due_date, coalesce(max(e.new_due_date), per.due_date)) into v_eff from public.biz_flat_due_extensions e where e.bill_id = b.id;
  if p_new_due_date is null or p_new_due_date <= v_eff then raise exception 'a due date can only be extended; the current due date of this bill is %', v_eff using errcode = '22023'; end if;
  insert into public.biz_flat_due_extensions (apartment_id, bill_id, period_id, flat_id, original_due_date, previous_effective_due_date, new_due_date, reason, changed_by)
  values (b.apartment_id, b.id, per.id, b.flat_id, coalesce((select h.new_due_date from public.biz_due_date_history h where h.period_id = per.id and h.kind = 'set' order by h.changed_at, h.id limit 1), per.due_date), v_eff, p_new_due_date, trim(p_reason), auth.uid());
  perform public.fnd_audit(b.apartment_id, 'flat_due_date_extended', 'maintenance_bill', b.id::text, jsonb_build_object('flat', b.flat_id, 'period', per.id, 'original_due_date', (select h.new_due_date from public.biz_due_date_history h where h.period_id = per.id and h.kind = 'set' order by h.changed_at, h.id limit 1), 'from', v_eff, 'to', p_new_due_date, 'reason', trim(p_reason)));
end $$;

-- ═══ 4b. Billing timing TRANSITIONS: missing and duplicate service periods are found when a timing change is activated; every missing one needs an authorised decision ═══
-- Switching to arrears bills the previous month again (a DUPLICATE of an already billed service month: the calculation skips it and it is recorded as covered). Switching back to current leaves a month nobody billed (a GAP). A gap is created
-- OPEN with the amounts of the last billed period of the same charges (the flats and components that period billed), blocks publication of the stream's periods from the change onward, and is closed only by an explicit decision:
-- recover (one instalment), defer (one instalment later), spread (2 to 24 instalments) or waive; coverage that cannot be established (no billed reference, or a different policy version) is AMBIGUOUS and can only be waived or confirmed as covered.
-- Nothing is charged automatically: a decision creates scheduled instalments that enter ONE later period of the stream, each registered like any other charge.
create table public.biz_service_gaps (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  config_id uuid not null references public.biz_billing_config (id) on delete restrict,
  stream text not null check (stream in ('maintenance', 'water_fixed')),
  service_month date not null check (service_month = date_trunc('month', service_month)::date),
  kind text not null check (kind in ('gap', 'duplicate', 'ambiguous')),
  status text not null check (status in ('open', 'decided', 'covered')),
  note text,
  created_at timestamptz not null default now(),
  unique (config_id, stream, service_month),
  unique (id, apartment_id),
  check ((kind = 'duplicate') = (status = 'covered'))
);
create table public.biz_service_gap_lines (
  gap_id uuid not null references public.biz_service_gaps (id) on delete restrict,
  apartment_id uuid not null,
  flat_id uuid not null,
  charge_key text not null check (length(charge_key) between 1 and 200),
  description text not null,
  amount numeric(20, 3) not null check (amount > 0),
  policy_id uuid,
  primary key (gap_id, flat_id, charge_key),
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict
);
create table public.biz_service_gap_decisions (
  id uuid primary key default gen_random_uuid(),
  gap_id uuid not null unique references public.biz_service_gaps (id) on delete restrict,
  apartment_id uuid not null,
  decision text not null check (decision in ('recover', 'recover_adjustment', 'defer', 'spread', 'waive', 'confirm_covered')),
  reason text not null check (length(trim(reason)) between 10 and 300),
  target_month date check (target_month is null or target_month = date_trunc('month', target_month)::date),
  instalments int check (instalments is null or instalments between 1 and 24),
  decided_by uuid not null,
  decided_at timestamptz not null default now()
);
create table public.biz_service_gap_schedule (
  id uuid primary key default gen_random_uuid(),
  gap_id uuid not null references public.biz_service_gaps (id) on delete restrict,
  decision_id uuid not null references public.biz_service_gap_decisions (id) on delete restrict,
  apartment_id uuid not null,
  flat_id uuid not null,
  charge_key text not null,
  description text not null,
  instalment_no int not null check (instalment_no >= 1),
  target_month date not null check (target_month = date_trunc('month', target_month)::date),
  amount numeric(20, 3) not null check (amount > 0),
  via_adjustment boolean not null default false,
  applied_period_id uuid,
  applied_at timestamptz,
  foreign key (flat_id, apartment_id) references public.living_flats (id, apartment_id) on delete restrict,
  unique (gap_id, flat_id, charge_key, instalment_no)
);
create trigger biz_service_gap_decisions_immutable before update or delete on public.biz_service_gap_decisions for each row execute function public.biz_i_forbid_change();
create trigger biz_service_gap_lines_immutable before update or delete on public.biz_service_gap_lines for each row execute function public.biz_i_forbid_change();
create function public.biz_i_gap_rows_guard() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'service-period transition records are never deleted' using errcode = '55000'; end if;
  if tg_table_name = 'biz_service_gaps' and (to_jsonb(new) - 'status') is distinct from (to_jsonb(old) - 'status') then raise exception 'only the status of a service gap can change' using errcode = '55000'; end if;
  if tg_table_name = 'biz_service_gap_schedule' and (to_jsonb(new) - 'applied_period_id' - 'applied_at') is distinct from (to_jsonb(old) - 'applied_period_id' - 'applied_at') then raise exception 'only the application of a scheduled instalment can change' using errcode = '55000'; end if;
  return new;
end $$;
create trigger biz_service_gaps_guard before update or delete on public.biz_service_gaps for each row execute function public.biz_i_gap_rows_guard();
create trigger biz_service_gap_schedule_guard before update or delete on public.biz_service_gap_schedule for each row execute function public.biz_i_gap_rows_guard();

-- the obligation of the MAINTENANCE POLICY in force for a service month, computed from the policy, the flats that existed and are billable, and their recorded attributes (never copied from another bill):
-- {kind: 'gap' | 'ambiguous', note, lines}. Exceptional charges, recovery instalments and earlier catch-up items are never part of it. Methods that depend on a month's expense pool cannot be established after the fact and are ambiguous.
create function public.biz_i_policy_obligation(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
  spec := public.biz_i_policy_spec(pol.id, null);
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
-- the same for the FIXED WATER component: the tariff in force for the service month and the flats that were non-metered then
create function public.biz_i_water_fixed_obligation(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare tf public.biz_water_tariffs; v_flats uuid[]; v_nos text[]; v_nm boolean[]; amts numeric[]; i int; lines jsonb := '[]';
begin
  select * into tf from public.biz_water_tariffs where id = public.biz_water_tariff_in_force(p_apartment, p_month);
  select array_agg(f.id order by f.flat_no, f.id), array_agg(f.flat_no order by f.flat_no, f.id),
         array_agg(coalesce((select m.mode from public.biz_water_flat_modes m where m.flat_id = f.id and m.effective_from <= date_trunc('month', p_month)::date order by m.effective_from desc limit 1), 'metered') = 'non_metered' order by f.flat_no, f.id)
    into v_flats, v_nos, v_nm from public.living_flats f where f.apartment_id = p_apartment and not f.excluded_from_billing and f.merged_into_flat_id is null and f.created_at < (date_trunc('month', p_month) + interval '1 month');
  if not exists (select 1 from unnest(coalesce(v_nm, '{}'::boolean[])) z where z) then return jsonb_build_object('kind', 'none', 'note', 'no flat was non-metered in this month', 'lines', '[]'::jsonb); end if;
  if tf.id is null or tf.nonmetered_basis is null or tf.nonmetered_basis = 'deemed' then return jsonb_build_object('kind', 'ambiguous', 'note', 'no money-based non-metered basis was in force for this service month', 'lines', '[]'::jsonb); end if;
  amts := public.biz_i_water_fixed_for(p_apartment, tf.id, p_month, v_flats, v_nm, v_nos);
  for i in 1..coalesce(array_length(v_flats, 1), 0) loop
    if amts[i] > 0 then lines := lines || jsonb_build_array(jsonb_build_object('flat', v_flats[i], 'key', 'water_fixed', 'description', 'Water fixed charge', 'amount', amts[i], 'policy', null)); end if;
  end loop;
  return jsonb_build_object('kind', 'gap', 'note', 'computed from the water tariff in force for the service month (effective ' || tf.effective_from || ') and the flats non-metered then', 'lines', lines);
end $$;
-- what a timing change to (p_maint, p_water) effective on p_effective would find, as a list of {stream, service_month, kind, note, lines}; read only. A missing month is a GAP only when the obligation can be established from
-- evidence (the policy or tariff in force for that month and the flats billable then); the last bill is used only to prove that billing existed, never as the amount.
create function public.biz_i_transition_scan(p_apartment uuid, p_effective date, p_maint text, p_water text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare prev public.biz_billing_config; res jsonb := '[]'; s text; d0 int; d1 int; j int; n int; gm date; ref uuid; ob jsonb; e date := date_trunc('month', p_effective)::date; v_any boolean; v_refflats int; v_oblflats int;
begin
  select * into prev from public.biz_billing_config where apartment_id = p_apartment and effective_from < e order by effective_from desc limit 1;
  foreach s in array array['maintenance', 'water_fixed'] loop
    d0 := coalesce(case when s = 'maintenance' then (prev.maintenance_timing = 'arrears')::int else (prev.water_fixed_timing = 'arrears')::int end, 0);
    d1 := case when s = 'maintenance' then (p_maint = 'arrears')::int else (p_water = 'arrears')::int end;
    continue when d0 = d1;
    n := abs(d1 - d0);
    select exists (select 1 from public.biz_maint_periods p where p.apartment_id = p_apartment and p.period_kind = case when s = 'maintenance' then 'maintenance' else 'water' end and p.status in ('published', 'collection', 'closed')) into v_any;
    continue when not v_any;
    select p.id into ref from public.biz_maint_periods p where p.apartment_id = p_apartment and p.seq = 1 and p.period_kind = case when s = 'maintenance' then 'maintenance' else 'water' end
       and coalesce(p.billing_month, p.month) = (e - interval '1 month')::date and p.status in ('published', 'collection', 'closed') limit 1;
    for j in 0..n - 1 loop
      gm := case when d1 > d0 then (e - make_interval(months => d1) + make_interval(months => j))::date else (e - make_interval(months => d0) + make_interval(months => j))::date end;
      if d1 > d0 then
        -- a duplicate: the first new bill covers a month already billed; it is skipped by the calculation. Recorded when the previous timing billed charges whose service month the timing moves.
        continue when ref is null or not exists (select 1 from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = ref and i.kind = 'regular' and ((s = 'maintenance' and i.inputs->'params'->>'policy_id' is not null) or (s = 'water_fixed' and i.inputs->'params'->>'component' = 'fixed')));
        res := res || jsonb_build_array(jsonb_build_object('stream', s, 'service_month', gm, 'kind', 'duplicate', 'note', 'already billed under the previous timing; the calculation skips it and records that it did', 'lines', '[]'::jsonb)); continue;
      end if;
      if ref is null then
        res := res || jsonb_build_array(jsonb_build_object('stream', s, 'service_month', gm, 'kind', 'ambiguous', 'note', 'no published bill exists for the month before the change, so it cannot be shown that this service month was billed or not', 'lines', '[]'::jsonb)); continue; end if;
      ob := case when s = 'maintenance' then public.biz_i_policy_obligation(p_apartment, gm) else public.biz_i_water_fixed_obligation(p_apartment, gm) end;
      continue when ob->>'kind' = 'none';
      -- the reference bill only has to show that policy-driven (or fixed water) charges were being billed at all
      if not exists (select 1 from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = ref and i.kind = 'regular' and ((s = 'maintenance' and i.inputs->'params'->>'policy_id' is not null) or (s = 'water_fixed' and i.inputs->'params'->>'component' = 'fixed'))) then continue; end if;
      select count(distinct b.flat_id)::int into v_refflats from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = ref and i.kind = 'regular' and ((s = 'maintenance' and i.inputs->'params'->>'policy_id' is not null) or (s = 'water_fixed' and i.inputs->'params'->>'component' = 'fixed'));
      v_oblflats := jsonb_array_length(ob->'lines');
      res := res || jsonb_build_array(jsonb_build_object('stream', s, 'service_month', gm, 'kind', ob->>'kind',
        'note', (ob->>'note') || case when v_refflats <> v_oblflats and ob->>'kind' = 'gap' then '; note: the last bill covered ' || v_refflats || ' flat(s) and the computed obligation covers ' || v_oblflats else '' end, 'lines', ob->'lines'));
    end loop;
  end loop;
  return res;
end $$;
-- the preview an administrator or treasurer sees BEFORE activating a timing change
create function public.biz_transition_preview(p_apartment uuid, p_effective_from date, p_maintenance_timing text, p_water_fixed_timing text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(p_maintenance_timing, '') not in ('current', 'arrears') or coalesce(p_water_fixed_timing, '') not in ('current', 'arrears') then raise exception 'timing is current or arrears' using errcode = '22023'; end if;
  return public.biz_i_transition_scan(p_apartment, p_effective_from, p_maintenance_timing, p_water_fixed_timing);
end $$;
create function public.biz_i_detect_transition(p_config uuid) returns int language plpgsql security definer set search_path = '' as $$
declare c public.biz_billing_config; e jsonb; l jsonb; v_gap uuid; n int := 0;
begin
  select * into c from public.biz_billing_config where id = p_config;
  for e in select * from jsonb_array_elements(public.biz_i_transition_scan(c.apartment_id, c.effective_from, c.maintenance_timing, c.water_fixed_timing)) loop
    insert into public.biz_service_gaps (apartment_id, config_id, stream, service_month, kind, status, note)
    values (c.apartment_id, c.id, e->>'stream', (e->>'service_month')::date, e->>'kind', case when e->>'kind' = 'duplicate' then 'covered' else 'open' end, e->>'note') returning id into v_gap;
    for l in select * from jsonb_array_elements(e->'lines') loop
      insert into public.biz_service_gap_lines (gap_id, apartment_id, flat_id, charge_key, description, amount, policy_id)
      values (v_gap, c.apartment_id, (l->>'flat')::uuid, l->>'key', l->>'description', (l->>'amount')::numeric, case when l->>'policy' ~ '^[0-9a-f-]{36}$' then (l->>'policy')::uuid end);
    end loop;
    n := n + 1;
  end loop;
  return n;
end $$;
-- the authorised decision on one open service gap
create function public.biz_decide_service_gap(p_gap uuid, p_decision text, p_reason text, p_target_month date, p_instalments int, p_confirm boolean) returns uuid language plpgsql security definer set search_path = '' as $$
declare g public.biz_service_gaps; cfg public.biz_billing_config; v uuid; v_start date; v_n int; j int; r record; v_digits int; amts numeric[];
begin
  select * into g from public.biz_service_gaps where id = p_gap for update;
  if g.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(g.apartment_id) then raise exception 'a service-period decision is taken by an administrator' using errcode = '42501'; end if;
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
-- recovery through the EXISTING controlled adjustment mechanism: posts one linked adjustment per flat (idempotent key per scheduled row) against a published period of the stream
create function public.biz_apply_service_gap_adjustment(p_gap uuid, p_period uuid, p_confirm boolean) returns int language plpgsql security definer set search_path = '' as $$
declare g public.biz_service_gaps; d public.biz_service_gap_decisions; per public.biz_maint_periods; r record; n int := 0; v_kind text;
begin
  select * into g from public.biz_service_gaps where id = p_gap for update;
  if g.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  v_kind := case when g.stream = 'maintenance' then 'maintenance' else 'water' end;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(g.apartment_id) then raise exception 'a service-period recovery is applied by an administrator' using errcode = '42501'; end if;
  if p_confirm is distinct from true then raise exception 'confirm the recovery explicitly' using errcode = '22023'; end if;
  select * into d from public.biz_service_gap_decisions where gap_id = g.id;
  if d.id is null or d.decision <> 'recover_adjustment' then raise exception 'this gap was not decided as a recovery through adjustments' using errcode = '55000'; end if;
  select * into per from public.biz_maint_periods where id = p_period;
  if per.id is null or per.apartment_id <> g.apartment_id or per.period_kind <> v_kind or per.status not in ('published', 'collection') then raise exception 'the adjustment is posted against a published period of the same stream in this apartment' using errcode = '55000'; end if;
  for r in select * from public.biz_service_gap_schedule where gap_id = g.id and applied_period_id is null and via_adjustment order by flat_id, charge_key loop
    perform public.biz_post_adjustment(per.id, r.flat_id, 'charge', r.amount, 'Service-period catch-up: ' || left(r.description, 100) || ' (' || to_char(g.service_month, 'Mon YYYY') || ')', 'svcgap:' || r.id::text);
    update public.biz_service_gap_schedule set applied_period_id = per.id, applied_at = now() where id = r.id;
    n := n + 1;
  end loop;
  perform public.fnd_audit(g.apartment_id, 'service_gap_adjustment_applied', 'service_gap', g.id::text, jsonb_build_object('period', per.id, 'adjustments', n));
  return n;
end $$;
-- publication of a stream's period from the change onwards waits for every open service gap of that stream
create function public.biz_i_open_gap_guard() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.status = 'published' and old.status is distinct from 'published' and new.seq = 1 and exists (
       select 1 from public.biz_service_gaps g join public.biz_billing_config c on c.id = g.config_id
        where g.apartment_id = new.apartment_id and g.status = 'open' and g.stream = case when new.period_kind = 'water' then 'water_fixed' else 'maintenance' end and c.effective_from <= coalesce(new.billing_month, new.month)) then
    raise exception 'an open service-period transition decision (a missing or ambiguous service month after a billing timing change) must be decided before this period is published' using errcode = '55000'; end if;
  return new;
end $$;
create trigger biz_open_gap_guard before update on public.biz_maint_periods for each row execute function public.biz_i_open_gap_guard();

-- the billing configuration function of package 6g, now detecting transitions when a configuration is activated
create or replace function public.biz_set_billing_config(p_apartment uuid, p_effective_from date, p_due_mode text, p_due_days int default null, p_due_day int default null, p_min_days_after_publication int default 0,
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
  perform public.biz_i_detect_transition(v);
  perform public.fnd_audit(p_apartment, 'billing_config_set', 'billing_config', v::text, jsonb_build_object('effective_from', p_effective_from, 'due_mode', p_due_mode, 'due_days', p_due_days, 'due_day', p_due_day, 'maintenance_timing', p_maintenance_timing, 'water_fixed_timing', p_water_fixed_timing));
  return v;
end $$;

-- ═══ 5. Water: the consumption and the fixed component are resolved independently, each by the tariff of its OWN service period; the PREVIEW and the actual calculation use the same resolution ═══
-- consumption: the tariff in force for the consumption month (taken by the preparation). fixed (non-metered money basis): the tariff in force for the month the fixed charge is FOR (the billing month, or the month before it in arrears).
-- The service month, the tariff version and the calculation basis of each component are stored on its charge (and so on its bill items) and on the snapshot. An apartment with no non-metered flat has no fixed component and is never blocked by it.
alter table public.biz_water_period_snapshots add column fixed_tariff_id uuid, add column fixed_service_month date, add column fixed_basis text;
-- the money amount each NON-METERED flat owes under the tariff p_tariff (index aligned with p_flats; zero for metered flats and for the deemed basis)
create function public.biz_i_water_fixed_for(p_apartment uuid, p_tariff uuid, p_month date, p_flats uuid[], p_nm boolean[], p_nos text[]) returns numeric[] language plpgsql stable security definer set search_path = '' as $$
declare tf public.biz_water_tariffs; n int := coalesce(array_length(p_flats, 1), 0); i int; k int; idx int[] := '{}'; w numeric[] := '{}'; nf numeric[]; part numeric[]; part2 numeric[]; v_eq numeric; a numeric; v_digits int;
begin
  select * into tf from public.biz_water_tariffs where id = p_tariff;
  nf := array_fill(0::numeric, array[n]);
  if n = 0 or tf.nonmetered_basis is null or tf.nonmetered_basis = 'deemed' then return nf; end if;
  v_digits := public.biz_i_digits(p_apartment, p_month);
  for i in 1..n loop
    if p_nm[i] then
      select f.sq_ft into a from public.living_flats f where f.id = p_flats[i];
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
-- the resolution of the fixed component for a period given the consumption tariff and the per-flat detail the preparation produced (a snapshot or a preview); read only
create function public.biz_i_water_resolve_fixed(p_period uuid, p_tariff uuid, p_detail jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare per public.biz_maint_periods; tc public.biz_water_tariffs; tf public.biz_water_tariffs; cfg public.biz_billing_config; v_bm date; v_fsvc date; n int; i int; flats uuid[]; nos text[]; nm boolean[]; oldf numeric[]; oldamt numeric[]; nf numeric[]; v_any boolean; detail jsonb; v_delta numeric;
begin
  select * into per from public.biz_maint_periods where id = p_period;
  select * into tc from public.biz_water_tariffs where id = p_tariff;
  v_bm := coalesce(per.billing_month, per.month);
  select * into cfg from public.biz_billing_config where apartment_id = per.apartment_id and effective_from <= date_trunc('month', v_bm)::date order by effective_from desc limit 1;
  v_fsvc := case when cfg.water_fixed_timing = 'arrears' then (v_bm - interval '1 month')::date else v_bm end;
  select array_agg((e.v->>'flat')::uuid order by e.o), array_agg(e.v->>'flat_no' order by e.o), array_agg((e.v->>'non_metered')::boolean order by e.o), array_agg(coalesce((e.v->>'non_metered_charge')::numeric, 0) order by e.o), array_agg((e.v->>'amount')::numeric order by e.o)
    into flats, nos, nm, oldf, oldamt from jsonb_array_elements(p_detail) with ordinality e(v, o);
  n := coalesce(array_length(flats, 1), 0);
  v_any := exists (select 1 from unnest(coalesce(nm, '{}'::boolean[])) z where z);
  nf := coalesce(oldf, '{}'::numeric[]);
  tf := tc;
  if v_any then
    select * into tf from public.biz_water_tariffs where id = public.biz_water_tariff_in_force(per.apartment_id, v_fsvc);
    if tf.id is null then raise exception 'no water tariff is in force for %, the month the fixed water charge is for', to_char(v_fsvc, 'Mon YYYY') using errcode = '22023'; end if;
    if tf.id <> tc.id then
      if (tc.nonmetered_basis = 'deemed') <> (tf.nonmetered_basis = 'deemed') or tf.nonmetered_basis is null then
        raise exception 'the tariff for the consumption month (%) and the tariff for the fixed-charge month (%) treat non-metered flats differently (deemed consumption against a money basis, or no basis); state a billing month for which one treatment applies to both, or review the tariff change', to_char(per.month, 'Mon YYYY'), to_char(v_fsvc, 'Mon YYYY') using errcode = '22023'; end if;
      if tf.nonmetered_basis <> 'deemed' then nf := public.biz_i_water_fixed_for(per.apartment_id, tf.id, per.month, flats, nm, nos); end if;
    end if;
  end if;
  v_delta := coalesce((select sum(x) from unnest(nf) x), 0) - coalesce((select sum(x) from unnest(coalesce(oldf, '{}'::numeric[])) x), 0);
  select coalesce(jsonb_agg(jsonb_set(jsonb_set(e.v, '{non_metered_charge}', to_jsonb(nf[e.o::int])), '{amount}', to_jsonb(oldamt[e.o::int] - oldf[e.o::int] + nf[e.o::int])) order by e.o), '[]'::jsonb) into detail from jsonb_array_elements(p_detail) with ordinality e(v, o);
  return jsonb_build_object('detail', detail, 'delta', v_delta, 'fixed_tariff', tf.id, 'fixed_service_month', v_fsvc, 'fixed_basis', tf.nonmetered_basis, 'fixed_tariff_effective_from', tf.effective_from, 'consumption_tariff', tc.id, 'consumption_basis', tc.method, 'has_fixed', coalesce((select sum(x) from unnest(nf) x), 0) > 0);
end $$;
create function public.biz_i_water_split_fixed(p_period uuid) returns void language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; sn public.biz_water_period_snapshots; c public.biz_maint_charges; r jsonb; n int; i int; flats uuid[]; oldf numeric[]; oldamt numeric[]; newf numeric[]; cons jsonb := '{}'; fx jsonb := '{}'; v_new numeric; v_ctot numeric; v_delta numeric;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null or per.period_kind <> 'water' then return; end if;
  select * into sn from public.biz_water_period_snapshots where period_id = per.id;
  if sn.period_id is null then return; end if;
  select * into c from public.biz_maint_charges where period_id = per.id and description like 'Water charges %' and method = 'custom' and params ? 'amounts' order by created_at, id limit 1;
  if c.id is null then return; end if;
  r := public.biz_i_water_resolve_fixed(per.id, sn.tariff_id, sn.flat_detail);
  select array_agg((e.v->>'flat')::uuid order by e.o), array_agg(coalesce((e.v->>'non_metered_charge')::numeric, 0) order by e.o), array_agg((e.v->>'amount')::numeric order by e.o) into flats, oldf, oldamt from jsonb_array_elements(sn.flat_detail) with ordinality e(v, o);
  select array_agg((e.v->>'non_metered_charge')::numeric order by e.o) into newf from jsonb_array_elements(r->'detail') with ordinality e(v, o);
  n := coalesce(array_length(flats, 1), 0); v_delta := (r->>'delta')::numeric;
  for i in 1..n loop
    if oldamt[i] - oldf[i] > 0 then cons := cons || jsonb_build_object(flats[i]::text, oldamt[i] - oldf[i]); end if;
    if newf[i] > 0 then fx := fx || jsonb_build_object(flats[i]::text, newf[i]); end if;
  end loop;
  select coalesce(sum((e.value)::numeric), 0) into v_ctot from jsonb_each_text(cons) e; select coalesce(sum(x), 0) into v_new from unnest(newf) x;
  update public.biz_maint_periods set status = 'draft' where id = per.id and status = 'calculated';
  if v_ctot > 0 then
    update public.biz_maint_charges set total_amount = v_ctot, params = c.params || jsonb_build_object('amounts', cons, 'component', 'consumption', 'tariff', r->>'consumption_tariff', 'service_month', per.month, 'basis', r->>'consumption_basis') where id = c.id;
    if v_new > 0 then
      insert into public.biz_maint_charges (apartment_id, period_id, description, method, total_amount, params)
      values (per.apartment_id, per.id, 'Water fixed charges ' || to_char(per.month, 'Mon YYYY'), 'custom', v_new, jsonb_build_object('amounts', fx, 'component', 'fixed', 'tariff', r->>'fixed_tariff', 'service_month', r->>'fixed_service_month', 'basis', r->>'fixed_basis', 'tariff_effective_from', r->>'fixed_tariff_effective_from'));
    end if;
  elsif v_new > 0 then
    update public.biz_maint_charges set description = 'Water fixed charges ' || to_char(per.month, 'Mon YYYY'), total_amount = v_new, params = c.params || jsonb_build_object('amounts', fx, 'component', 'fixed', 'tariff', r->>'fixed_tariff', 'service_month', r->>'fixed_service_month', 'basis', r->>'fixed_basis', 'tariff_effective_from', r->>'fixed_tariff_effective_from') where id = c.id;
  else
    raise exception 'nothing to bill' using errcode = '22023';
  end if;
  update public.biz_water_period_snapshots set flat_detail = r->'detail', individual_charges = individual_charges + v_delta, recoverable = recoverable + v_delta, gap = gap - v_delta,
         fixed_tariff_id = (r->>'fixed_tariff')::uuid, fixed_service_month = (r->>'fixed_service_month')::date, fixed_basis = r->>'fixed_basis' where period_id = per.id;
  perform public.biz_calculate_period(per.id);
end $$;
-- the preparation and its read-only preview return the SAME corrected figures (the preview is the same resolution applied to the same preparation result)
create or replace function public.biz_water_prepare_period(p_period uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; v jsonb; sn public.biz_water_period_snapshots;
begin
  select * into per from public.biz_maint_periods where id = p_period;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.period_kind = 'water' and public.biz_water_basis_for(per.apartment_id, per.month) = 'legacy_rule' then return public.biz_i_water_prepare_legacy(p_period); end if;
  v := public.biz_i_water_prepare_core(p_period, true);
  perform public.biz_i_water_split_fixed(p_period);
  select * into sn from public.biz_water_period_snapshots where period_id = per.id;
  return v || jsonb_build_object('flats', sn.flat_detail, 'individual_charges', sn.individual_charges, 'recoverable', sn.recoverable, 'gap', sn.gap, 'fixed_tariff', sn.fixed_tariff_id, 'fixed_service_month', sn.fixed_service_month, 'fixed_basis', sn.fixed_basis);
end $$;
create or replace function public.biz_water_preview_period(p_period uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; v jsonb; r jsonb;
begin
  select * into per from public.biz_maint_periods where id = p_period;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.period_kind = 'water' and public.biz_water_basis_for(per.apartment_id, per.month) = 'legacy_rule' then raise exception 'a preview is available for tariff billing only' using errcode = '55000'; end if;
  v := public.biz_i_water_prepare_core(p_period, false);
  r := public.biz_i_water_resolve_fixed(per.id, (v->>'tariff')::uuid, v->'flats');
  return v || jsonb_build_object('flats', r->'detail', 'individual_charges', (v->>'individual_charges')::numeric + (r->>'delta')::numeric, 'recoverable', (v->>'individual_charges')::numeric + (r->>'delta')::numeric + (v->>'common_recovered')::numeric, 'gap', (v->>'gap')::numeric - (r->>'delta')::numeric,
    'fixed_tariff', r->>'fixed_tariff', 'fixed_service_month', r->>'fixed_service_month', 'fixed_basis', r->>'fixed_basis');
end $$;
-- ═══ 6. Functions replaced from packages 6 and 6g (edits: billing-month link and the legacy transition) ═══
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
create or replace function public.biz_water_set_common_estimate(p_apartment uuid, p_month date, p_amount numeric, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_month date := date_trunc('month', p_month)::date; t public.biz_water_tariffs; v_digits int;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into t from public.biz_water_tariffs where id = public.biz_water_tariff_in_force(p_apartment, v_month);
  if t.id is null or t.common_treatment = 'not_applicable' then raise exception 'common-area water does not apply to that month' using errcode = '55000'; end if;
  if public.biz_water_common_meter_in_service(p_apartment, v_month) then raise exception 'a common meter is in service; the amount is calculated from its readings' using errcode = '55000'; end if;
  if public.biz_i_water_locked(p_apartment, v_month) or exists (select 1 from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'maintenance' and seq = 1 and month = coalesce((select coalesce(w.billing_month, w.month) from public.biz_maint_periods w where w.apartment_id = p_apartment and w.period_kind = 'water' and w.month = v_month), v_month) and status in ('published', 'collection', 'closed')) then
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
create or replace function public.biz_i_guard_common_water_publication() returns trigger language plpgsql security invoker set search_path = '' as $$
declare t public.biz_water_tariffs; v_crec numeric; v_has boolean; v_amt numeric;
begin
  if new.status = 'published' and old.status is distinct from 'published' and new.period_kind = 'maintenance' and new.seq = 1 then
    select * into t from public.biz_water_tariffs where id = public.biz_water_tariff_in_force(new.apartment_id, new.month);
    if t.id is not null and t.common_treatment = 'recover' then
      select s.common_recovered, true into v_crec, v_has from public.biz_water_period_snapshots s join public.biz_maint_periods wp on wp.id = s.period_id
       where s.apartment_id = new.apartment_id and coalesce(wp.billing_month, wp.month) = new.month and wp.period_kind = 'water' and wp.status in ('calculated', 'published', 'collection', 'closed') order by wp.seq desc limit 1;
      if not coalesce(v_has, false) then raise exception 'the common-area water of the month has not been calculated; prepare the water billing first' using errcode = '55000'; end if;
      select coalesce(sum(i.amount), 0) into v_amt from public.biz_maint_bills b join public.biz_maint_bill_items i on i.bill_id = b.id where b.period_id = new.id and i.inputs->>'method' = 'common_water';
      if v_amt <> v_crec then raise exception 'the common-area water (%) is not part of these bills (%); calculate them again', v_crec, v_amt using errcode = '55000'; end if;
    end if;
  end if;
  return new;
end $$;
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
  select array_agg(f.id order by f.flat_no, f.id), array_agg(f.sq_ft order by f.flat_no, f.id), array_agg(a.flat_type order by f.flat_no, f.id) into v_flats, v_areas, v_types
    from public.living_flats f left join public.biz_flat_attributes a on a.flat_id = f.id where f.apartment_id = per.apartment_id and not f.excluded_from_billing and f.merged_into_flat_id is null;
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
      if not exists (select 1 from public.living_flats f where f.id = r.flat_id and not f.excluded_from_billing and f.merged_into_flat_id is null) then raise exception 'a scheduled service-period instalment belongs to a flat that is no longer billable (flat %); review the decision', r.flat_id using errcode = '22023'; end if;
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

-- ═══ 7. Views ═══
create or replace view public.biz_v_bill_dues with (security_barrier = true) as
  select mb.bill_id, mb.apartment_id, mb.flat_id, mb.flat_no, mb.period_id, mb.month, mb.seq, coalesce(p.billing_month, p.month) as billing_month, mb.total, mb.paid, mb.outstanding, p.publication_date, ed.eff as due_date,
         case when mb.outstanding <= 0 then 'settled' when ed.eff is null then 'no_due_date' when public.biz_apartment_today(mb.apartment_id) > ed.eff then 'overdue' else 'not_yet_due' end as due_status,
         case when mb.outstanding > 0 and ed.eff is not null and public.biz_apartment_today(mb.apartment_id) > ed.eff then public.biz_apartment_today(mb.apartment_id) - ed.eff else 0 end as days_overdue,
         case when coalesce(p.billing_month, p.month) < date_trunc('month', public.biz_apartment_today(mb.apartment_id))::date then 'previous' else 'current' end as dues_bucket,
         p.due_date as period_due_date, (ed.eff is distinct from p.due_date) as flat_extended
    from public.biz_v_maintenance_bills mb join public.biz_maint_periods p on p.id = mb.period_id
    cross join lateral (select case when p.due_date is null then null else greatest(p.due_date, coalesce((select max(e.new_due_date) from public.biz_flat_due_extensions e where e.bill_id = mb.bill_id), p.due_date)) end as eff) ed;
create view public.biz_v_flat_due_extensions with (security_barrier = true) as
  select e.*, f.flat_no from public.biz_flat_due_extensions e join public.living_flats f on f.id = e.flat_id where public.fnd_is_manager(e.apartment_id) or e.flat_id in (select public.fnd_my_flat_ids(e.apartment_id));
create view public.biz_v_skipped_service with (security_barrier = true) as
  select s.*, f.flat_no, p.month as period_month from public.biz_period_skipped_service s join public.living_flats f on f.id = s.flat_id join public.biz_maint_periods p on p.id = s.period_id where public.fnd_is_manager(s.apartment_id);
create view public.biz_v_supplementary_periods with (security_barrier = true) as
  select p.id as period_id, p.apartment_id, p.month, p.seq, p.status, p.supplementary_reference, p.supplementary_reason, p.supplementary_authorised_by, p.supplementary_authorised_at, p.published_at
    from public.biz_maint_periods p where p.seq > 1 and p.period_kind = 'maintenance' and public.fnd_is_manager(p.apartment_id);

-- ═══ 8. Row-level security and privileges ═══
do $$
declare t text; v text; f text;
begin
  foreach t in array array['biz_flat_due_extensions', 'biz_period_skipped_service'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
  end loop;
  create policy biz_flat_due_extensions_read on public.biz_flat_due_extensions for select to authenticated using (public.fnd_is_manager(apartment_id) or flat_id in (select public.fnd_my_flat_ids(apartment_id)));
  create policy biz_period_skipped_service_manager_read on public.biz_period_skipped_service for select to authenticated using (public.fnd_is_manager(apartment_id));
  foreach v in array array['biz_v_flat_due_extensions', 'biz_v_skipped_service', 'biz_v_supplementary_periods', 'biz_v_bill_dues'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
  foreach f in array array['biz_i_service_billed(uuid,uuid,text,date,text,uuid)', 'biz_i_water_split_fixed(uuid)', 'biz_i_supplementary_identity()', 'biz_i_water_billing_month_guard()', 'biz_i_water_fixed_for(uuid,uuid,date,uuid[],boolean[],text[])', 'biz_i_water_resolve_fixed(uuid,uuid,jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['biz_create_supplementary_period(uuid,date,text,text,boolean)', 'biz_extend_flat_due_date(uuid,date,text,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  if has_table_privilege('authenticated', 'public.biz_flat_due_extensions', 'INSERT, UPDATE, DELETE') or has_table_privilege('authenticated', 'public.biz_period_skipped_service', 'INSERT, UPDATE, DELETE') or has_function_privilege('authenticated', 'public.biz_i_service_billed(uuid,uuid,text,date,text,uuid)', 'EXECUTE') then raise exception 'unexpected privileges'; end if;
end $$;

-- ═══ 9. Transition views, row-level security and privileges ═══
create view public.biz_v_service_gaps with (security_barrier = true) as
  select g.id as gap_id, g.apartment_id, g.config_id, c.effective_from as change_effective_from, g.stream, g.service_month, g.kind, g.status, g.note, g.created_at,
         (select count(*) from public.biz_service_gap_lines l where l.gap_id = g.id)::int as flat_lines, (select coalesce(sum(l.amount), 0) from public.biz_service_gap_lines l where l.gap_id = g.id) as reference_total,
         d.decision, d.reason as decision_reason, d.target_month, d.instalments, d.decided_by, d.decided_at
    from public.biz_service_gaps g join public.biz_billing_config c on c.id = g.config_id left join public.biz_service_gap_decisions d on d.gap_id = g.id where public.fnd_is_manager(g.apartment_id);
create view public.biz_v_service_gap_schedule with (security_barrier = true) as
  select s.*, f.flat_no, g.stream, g.service_month from public.biz_service_gap_schedule s join public.biz_service_gaps g on g.id = s.gap_id join public.living_flats f on f.id = s.flat_id where public.fnd_is_manager(s.apartment_id);
do $$
declare t text; v text; f text;
begin
  foreach t in array array['biz_service_gaps', 'biz_service_gap_lines', 'biz_service_gap_decisions', 'biz_service_gap_schedule'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fnd_is_manager(apartment_id))', t || '_manager_read', t);
  end loop;
  foreach v in array array['biz_v_service_gaps', 'biz_v_service_gap_schedule'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', v); execute format('grant select on public.%I to authenticated', v);
  end loop;
  foreach f in array array['biz_i_gap_rows_guard()', 'biz_i_transition_scan(uuid,date,text,text)', 'biz_i_detect_transition(uuid)', 'biz_i_open_gap_guard()', 'biz_i_policy_obligation(uuid,date)', 'biz_i_water_fixed_obligation(uuid,date)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['biz_transition_preview(uuid,date,text,text)', 'biz_decide_service_gap(uuid,text,text,date,integer,boolean)', 'biz_apply_service_gap_adjustment(uuid,uuid,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  if has_table_privilege('authenticated', 'public.biz_service_gaps', 'INSERT, UPDATE, DELETE') or has_table_privilege('authenticated', 'public.biz_service_gap_schedule', 'INSERT, UPDATE, DELETE') or has_function_privilege('authenticated', 'public.biz_i_detect_transition(uuid)', 'EXECUTE') then raise exception 'unexpected privileges'; end if;
end $$;
