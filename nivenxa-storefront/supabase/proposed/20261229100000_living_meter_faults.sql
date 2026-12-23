-- NIVENXA LIVING: BROKEN-METER LIFECYCLE (package 6o, v1). PROPOSED, NOT APPLIED to any database. A separate release, applied AFTER 20261228 (package 6n), 20261224 (6i) and 20261223 (6h). It edits no earlier file; it RE-EMITS (create or replace, same signature) biz_i_water_prepare_core, biz_water_readiness and biz_water_setup_issues with ONE added exception each: a meter with a CONFIRMED fault is not a missing reading.
-- THE LIFECYCLE (owner instructions, requirement sections 14 and 15, Dec 2026)
--   report (a manager or a resident of the flat) -> confirm (a manager, with the estimation baseline) -> in-app notice to the flat with the deadline and the policy -> reminders, deadline and overdue notices (idempotent run) -> estimated charge each affected billing cycle -> escalation only under a recorded policy, after the notice and the deadline -> replacement recorded (owner- or association-funded; old and new meter, dates, final and initial readings where available, costs, evidence) -> VERIFIED replacement stops estimation and escalation after the replacement month.
--   BASELINE: the last valid water charge OF THE AFFECTED METER (never the whole flat's bill when only one of several meters is broken); none: an authorised estimate with its reason. No fictitious readings are ever created.
--   ESCALATION multiplies the ORIGINAL baseline (1x, 2x, 3x ... up to the maximum), never the previous amount. ESTIMATED charges and ESCALATION charges are separate records and separate ledger adjustments. They exist only under an administrator-recorded policy (biz_meter_fault_policies); without one there is estimation but no escalation and no association replacement right.
--   A working meter on the same flat continues to bill normally. Only flat meters are reported here: a broken common or source meter uses the manager's existing estimate.
--   ASSOCIATION-FUNDED replacement is possible only under a policy giving that right, after the deadline and the notice period; recovery from the flat is a separate administrator authorisation and runs through the flat-specific responsibility of the expense (never common maintenance).
--   Notices are in-app records (visible to the flat's residents and managers); no e-mail or SMS is sent by this package.
do $$
begin
  if to_regclass('public.biz_reading_photos') is null then raise exception 'the reading evidence package (20261228100000, package 6n) must be applied first'; end if;
  if to_regprocedure('public.biz_i_water_prepare_core(uuid,boolean)') is null then raise exception 'the billing timing completion package (20261224, package 6i) must be applied first'; end if;
  if to_regprocedure('public.biz_set_expense_responsibility(uuid,text,uuid[],uuid[],text)') is null then raise exception 'the responsibility and funding package (20261223, package 6h) must be applied first'; end if;
  if to_regclass('public.biz_meter_faults') is not null then raise exception 'this migration has already been applied'; end if;
end $$;
-- ═══ 1. Tables ═══
-- the apartment's broken-meter policy (effective-dated, immutable; a new version replaces the old one from its date). Recording it is the administrator's approval: escalation and association replacement rights exist ONLY under a recorded policy.
create table public.biz_meter_fault_policies (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  effective_from date not null,
  grace_days int not null check (grace_days between 0 and 365),
  deadline_days int not null check (deadline_days between 1 and 365),
  reminder_days int not null check (reminder_days between 1 and 90),
  escalation jsonb not null check (jsonb_typeof(escalation) = 'array'),      -- [{cycle, multiplier}] cycle 1.., multiplier of the ORIGINAL baseline (never compounded)
  max_multiplier numeric(6, 2) not null check (max_multiplier >= 1),
  escalation_enabled boolean not null,
  association_may_replace boolean not null,
  association_notice_days int not null check (association_notice_days between 0 and 90),
  note text check (note is null or length(note) <= 300),
  approved_by uuid not null,
  created_at timestamptz not null default now(),
  unique (apartment_id, effective_from)
);
create table public.biz_meter_faults (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null references public.living_apartments (id) on delete restrict,
  meter_id uuid not null references public.biz_water_meters (id) on delete restrict,
  flat_id uuid not null,
  reported_on date not null,
  reported_by uuid not null,
  reason text not null check (length(trim(reason)) between 3 and 500),
  status text not null default 'reported' check (status in ('reported', 'confirmed', 'replaced', 'closed')),
  confirmed_on date,
  confirmed_by uuid,
  policy_id uuid references public.biz_meter_fault_policies (id) on delete restrict,   -- the policy in force when the fault was confirmed (none: no escalation and no association rights)
  baseline_amount numeric(20, 3) check (baseline_amount is null or baseline_amount >= 0),
  baseline_kind text check (baseline_kind in ('last_valid_charge', 'authorised_estimate')),
  baseline_month date,
  baseline_note text check (baseline_note is null or length(baseline_note) <= 300),
  deadline_on date,
  notice_sent_on date,
  closed_on date,
  closed_reason text,
  replaced_on date,
  created_at timestamptz not null default now(),
  check (status = 'reported' or confirmed_on is not null),
  check (status = 'reported' or baseline_amount is not null)
);
create unique index biz_meter_one_open_fault on public.biz_meter_faults (meter_id) where status in ('reported', 'confirmed');
create table public.biz_meter_fault_events (
  id bigint generated always as identity primary key,
  apartment_id uuid not null,
  fault_id uuid not null,
  event text not null check (event in ('reported', 'confirmed', 'notice', 'reminder', 'deadline', 'association_notice', 'estimate_charged', 'escalation_charged', 'replacement_recorded', 'replacement_verified', 'recovery_authorised', 'expense_linked', 'closed', 'escalation_stopped', 'evidence_added')),
  detail jsonb not null default '{}'::jsonb,
  actor uuid,
  at timestamptz not null default now()
);
create table public.biz_meter_fault_notices (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  fault_id uuid not null references public.biz_meter_faults (id) on delete restrict,
  flat_id uuid not null,
  kind text not null check (kind in ('initial', 'reminder', 'deadline', 'overdue', 'association_notice', 'replaced')),
  due_on date not null,
  message text not null check (length(message) between 3 and 1000),
  created_at timestamptz not null default now(),
  acknowledged_by uuid,
  acknowledged_at timestamptz,
  unique (fault_id, kind, due_on)
);
create table public.biz_meter_fault_charges (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  fault_id uuid not null references public.biz_meter_faults (id) on delete restrict,
  flat_id uuid not null,
  period_id uuid not null references public.biz_maint_periods (id) on delete restrict,
  month date not null,
  cycle_no int not null check (cycle_no >= 1),
  kind text not null check (kind in ('estimate', 'escalation')),
  baseline numeric(20, 3) not null,
  multiplier numeric(6, 2) not null,
  amount numeric(20, 3) not null check (amount > 0),
  adjustment_id uuid,
  posted_by uuid not null,
  posted_at timestamptz not null default now(),
  unique (fault_id, month, kind)
);
create table public.biz_meter_replacements (
  id uuid primary key default gen_random_uuid(),
  apartment_id uuid not null,
  fault_id uuid not null unique references public.biz_meter_faults (id) on delete restrict,
  flat_id uuid not null,
  old_meter_id uuid not null references public.biz_water_meters (id) on delete restrict,
  new_meter_id uuid not null references public.biz_water_meters (id) on delete restrict,
  replaced_on date not null,
  old_final numeric,
  new_initial numeric not null check (new_initial >= 0),
  funding text not null check (funding in ('owner', 'association')),
  purchase_cost numeric(20, 3) not null default 0 check (purchase_cost >= 0),
  installation_cost numeric(20, 3) not null default 0 check (installation_cost >= 0),
  note text check (note is null or length(note) <= 300),
  status text not null default 'recorded' check (status in ('recorded', 'verified')),
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  verified_by uuid,
  verified_on date,
  verification_note text,
  recovery_authorised_by uuid,
  recovery_authorised_at timestamptz,
  recovery_note text,
  expense_id uuid,
  check (funding = 'association' or (recovery_authorised_by is null and expense_id is null))
);
create trigger biz_meter_policies_immutable before update or delete on public.biz_meter_fault_policies for each row execute function public.biz_i_forbid_change();
create trigger biz_meter_events_immutable before update or delete on public.biz_meter_fault_events for each row execute function public.biz_i_forbid_change();
create trigger biz_meter_charges_immutable before update or delete on public.biz_meter_fault_charges for each row execute function public.biz_i_forbid_change();
create trigger biz_meter_faults_no_delete before delete on public.biz_meter_faults for each row execute function public.biz_i_forbid_change();
create trigger biz_meter_notices_no_delete before delete on public.biz_meter_fault_notices for each row execute function public.biz_i_forbid_change();
create trigger biz_meter_replacements_no_delete before delete on public.biz_meter_replacements for each row execute function public.biz_i_forbid_change();
create index biz_meter_faults_apartment on public.biz_meter_faults (apartment_id, status);

create function public.biz_i_fault_event(p_fault uuid, p_event text, p_detail jsonb default '{}'::jsonb) returns void language sql security definer set search_path = '' as $$
  insert into public.biz_meter_fault_events (apartment_id, fault_id, event, detail, actor) select f.apartment_id, f.id, p_event, p_detail, auth.uid() from public.biz_meter_faults f where f.id = p_fault
$$;

-- ═══ 2. Policy ═══
create function public.biz_meter_fault_set_policy(p_apartment uuid, p_effective_from date, p_grace_days int, p_deadline_days int, p_reminder_days int, p_escalation jsonb, p_max_multiplier numeric, p_escalation_enabled boolean, p_association_may_replace boolean, p_association_notice_days int, p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; s jsonb; v_prev_c int := 0; v_prev_m numeric := 1;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(p_apartment) then raise exception 'only an administrator can record the broken-meter policy' using errcode = '42501'; end if;
  if p_escalation is null or jsonb_typeof(p_escalation) <> 'array' or jsonb_array_length(p_escalation) > 24 then raise exception 'the escalation schedule is a list of up to 24 steps' using errcode = '22023'; end if;
  for s in select value from jsonb_array_elements(p_escalation) loop
    if jsonb_typeof(s) <> 'object' or coalesce(s->>'cycle', '') !~ '^[0-9]{1,3}$' or coalesce(s->>'multiplier', '') !~ '^[0-9]+(\.[0-9]+)?$' then raise exception 'each escalation step needs a cycle number and a multiplier' using errcode = '22023'; end if;
    if (s->>'cycle')::int <= v_prev_c then raise exception 'escalation cycles must increase' using errcode = '22023'; end if;
    if (s->>'multiplier')::numeric < v_prev_m or (s->>'multiplier')::numeric < 1 then raise exception 'multipliers cannot fall and are at least 1 (the multiplier applies to the ORIGINAL baseline, never to the previous amount)' using errcode = '22023'; end if;
    if (s->>'multiplier')::numeric > p_max_multiplier then raise exception 'a multiplier exceeds the maximum multiplier' using errcode = '22023'; end if;
    v_prev_c := (s->>'cycle')::int; v_prev_m := (s->>'multiplier')::numeric;
  end loop;
  if p_escalation_enabled and jsonb_array_length(p_escalation) = 0 then raise exception 'escalation is enabled but the schedule is empty' using errcode = '22023'; end if;
  if p_effective_from < current_date - 31 then raise exception 'a policy cannot start more than a month in the past' using errcode = '22023'; end if;
  insert into public.biz_meter_fault_policies (apartment_id, effective_from, grace_days, deadline_days, reminder_days, escalation, max_multiplier, escalation_enabled, association_may_replace, association_notice_days, note, approved_by)
  values (p_apartment, p_effective_from, p_grace_days, p_deadline_days, p_reminder_days, p_escalation, p_max_multiplier, p_escalation_enabled, p_association_may_replace, p_association_notice_days, p_note, auth.uid()) returning id into v;
  perform public.fnd_audit(p_apartment, 'meter_fault_policy_recorded', 'water_meter', v::text, jsonb_build_object('effective_from', p_effective_from, 'escalation_enabled', p_escalation_enabled, 'association_may_replace', p_association_may_replace));
  return v;
end $$;
create function public.biz_i_fault_policy(p_apartment uuid, p_on date) returns public.biz_meter_fault_policies language sql stable security definer set search_path = '' as $$
  select p from public.biz_meter_fault_policies p where p.apartment_id = p_apartment and p.effective_from <= p_on order by p.effective_from desc limit 1
$$;

-- ═══ 3. Fault: report, confirm, close ═══
-- anyone responsible for the flat or any manager can report; reporting changes no billing. The missing reading of a meter stays a readiness issue until a manager CONFIRMS the fault with an estimation basis.
create function public.biz_meter_fault_report(p_meter uuid, p_reported_on date, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare m public.biz_water_meters; v uuid; v_flat uuid;
begin
  select * into m from public.biz_water_meters where id = p_meter;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if m.scope <> 'flat' then raise exception 'only a flat meter is reported here; a broken common or source meter uses the manager''s estimate' using errcode = '55000'; end if;
  if m.removed_on is not null then raise exception 'that meter is no longer in service' using errcode = '55000'; end if;
  if not (public.fnd_is_manager(m.apartment_id) or m.flat_id in (select public.fnd_my_flat_ids(m.apartment_id))) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_reported_on is null or p_reported_on > current_date or p_reported_on < m.installed_on then raise exception 'the report date must be after the meter was installed and not in the future' using errcode = '22023'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'say what is wrong with the meter' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_meter_faults where meter_id = m.id and status in ('reported', 'confirmed')) then raise exception 'this meter already has an open fault' using errcode = '23505'; end if;
  insert into public.biz_meter_faults (apartment_id, meter_id, flat_id, reported_on, reported_by, reason) values (m.apartment_id, m.id, m.flat_id, p_reported_on, auth.uid(), trim(p_reason)) returning id into v;
  perform public.biz_i_fault_event(v, 'reported', jsonb_build_object('meter', m.serial, 'reason', trim(p_reason)));
  perform public.fnd_audit(m.apartment_id, 'meter_fault_reported', 'water_meter', m.id::text, jsonb_build_object('fault', v));
  return v;
end $$;

-- the last valid water charge OF THIS METER (never the flat's whole bill when only one of several meters is broken): the flat's water charge of the latest published or prepared billing in which this meter had a valid (not estimated) reading, shared by the meters' consumption when the flat has several
create function public.biz_i_fault_baseline(p_meter uuid, p_before date) returns table (amount numeric, month date) language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare m public.biz_water_meters; sn record; d jsonb; v_u numeric; v_all numeric; rd public.biz_water_readings;
begin
  select * into m from public.biz_water_meters where id = p_meter;
  for sn in select s.month, s.flat_detail from public.biz_water_period_snapshots s join public.biz_maint_periods p on p.id = s.period_id where s.apartment_id = m.apartment_id and s.month < date_trunc('month', p_before)::date and s.flat_detail is not null and p.status in ('calculated', 'published', 'collection', 'closed') order by s.month desc loop
    select * into rd from public.biz_water_readings where meter_id = m.id and month = sn.month and not estimated;
    if rd.id is null or rd.closing - rd.opening <= 0 then continue; end if;
    select e into d from jsonb_array_elements(sn.flat_detail) e where (e->>'flat')::uuid = m.flat_id limit 1;
    if d is null or nullif(d->>'amount', '') is null or coalesce(d->>'non_metered', 'false') in ('true', 't') then continue; end if;
    v_u := rd.closing - rd.opening;
    select coalesce(sum(x.closing - x.opening), 0) into v_all from public.biz_water_readings x join public.biz_water_meters y on y.id = x.meter_id where y.flat_id = m.flat_id and x.month = sn.month;
    return query select round((d->>'amount')::numeric * case when v_all > 0 then v_u / v_all else 1 end, 3), sn.month; return;
  end loop;
end $$;

create function public.biz_meter_fault_confirm(p_fault uuid, p_authorised_estimate numeric default null, p_estimate_reason text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare f public.biz_meter_faults; pol public.biz_meter_fault_policies; b record; v_amt numeric; v_kind text; v_note text; v_deadline date; v_msg text; v_on date := current_date;
begin
  select * into f from public.biz_meter_faults where id = p_fault for update;
  if f.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(f.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if f.status <> 'reported' then raise exception 'this fault is already %', f.status using errcode = '55000'; end if;
  select * into b from public.biz_i_fault_baseline(f.meter_id, f.reported_on);
  if b.amount is not null and p_authorised_estimate is null then v_amt := b.amount; v_kind := 'last_valid_charge'; v_note := 'last valid charge of this meter, billing of ' || to_char(b.month, 'Mon YYYY');
  elsif p_authorised_estimate is not null then
    if p_authorised_estimate < 0 then raise exception 'the estimate cannot be negative' using errcode = '22023'; end if;
    if p_estimate_reason is null or length(trim(p_estimate_reason)) < 3 then raise exception 'an authorised estimate needs its reason' using errcode = '22023'; end if;
    v_amt := p_authorised_estimate; v_kind := 'authorised_estimate'; v_note := left(trim(p_estimate_reason), 300);
  else raise exception 'no valid earlier water charge exists for this meter: an authorised estimate and its reason are required' using errcode = '22023'; end if;
  pol := public.biz_i_fault_policy(f.apartment_id, v_on);
  v_deadline := case when pol.id is not null then v_on + pol.deadline_days end;
  update public.biz_meter_faults set status = 'confirmed', confirmed_on = v_on, confirmed_by = auth.uid(), policy_id = pol.id, baseline_amount = v_amt, baseline_kind = v_kind, baseline_month = b.month, baseline_note = v_note, deadline_on = v_deadline, notice_sent_on = v_on where id = f.id;
  v_msg := 'The water meter of your flat has been recorded as faulty (' || f.reason || '). Until it is replaced your water charge is estimated at ' || v_amt || ' per billing cycle (' || v_note || ').'
        || case when pol.id is null then ' No replacement deadline or escalation policy has been recorded for this apartment.'
           else ' Please replace the meter by ' || to_char(v_deadline, 'DD Mon YYYY') || '.' || case when pol.escalation_enabled then ' If it is not replaced by then the estimated charge increases under the apartment''s approved policy (a multiple of the same baseline, never compounded, up to ' || pol.max_multiplier || ' times).' else '' end
             || case when pol.association_may_replace then ' After ' || pol.association_notice_days || ' further days of notice the association may arrange the replacement and recover its actual cost from your flat.' else '' end end;
  insert into public.biz_meter_fault_notices (apartment_id, fault_id, flat_id, kind, due_on, message) values (f.apartment_id, f.id, f.flat_id, 'initial', v_on, left(v_msg, 1000));
  perform public.biz_i_fault_event(f.id, 'confirmed', jsonb_build_object('baseline', v_amt, 'kind', v_kind, 'policy', pol.id, 'deadline', v_deadline));
  perform public.biz_i_fault_event(f.id, 'notice', jsonb_build_object('kind', 'initial', 'channel', 'in_app'));
  perform public.fnd_audit(f.apartment_id, 'meter_fault_confirmed', 'water_meter', f.meter_id::text, jsonb_build_object('fault', f.id, 'baseline', v_amt, 'kind', v_kind));
  return jsonb_build_object('fault_id', f.id, 'baseline', v_amt, 'baseline_kind', v_kind, 'deadline', v_deadline, 'policy', pol.id);
end $$;

create function public.biz_meter_fault_close(p_fault uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare f public.biz_meter_faults;
begin
  select * into f from public.biz_meter_faults where id = p_fault for update;
  if f.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(f.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if f.status not in ('reported', 'confirmed') then raise exception 'this fault is already %', f.status using errcode = '55000'; end if;
  if p_reason is null or length(trim(p_reason)) < 3 then raise exception 'a reason is required (for example: the meter was repaired and reads correctly)' using errcode = '22023'; end if;
  update public.biz_meter_faults set status = 'closed', closed_on = current_date, closed_reason = trim(p_reason) where id = f.id;
  perform public.biz_i_fault_event(f.id, 'closed', jsonb_build_object('reason', trim(p_reason)));
  if f.status = 'confirmed' then perform public.biz_i_fault_event(f.id, 'escalation_stopped', jsonb_build_object('why', 'fault closed')); end if;
end $$;

-- ═══ 4. Readiness: a CONFIRMED fault excuses the meter's missing reading (nothing is invented: the estimate is a charge, not a reading) ═══
create function public.biz_i_meter_fault_excused(p_meter uuid, p_month date) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.biz_meter_faults f where f.meter_id = p_meter and f.status in ('confirmed', 'replaced') and date_trunc('month', f.reported_on)::date <= date_trunc('month', p_month)::date
                   and (f.status = 'confirmed' or date_trunc('month', f.replaced_on)::date >= date_trunc('month', p_month)::date))
$$;
create function public.biz_i_flat_fault_excused(p_flat uuid, p_month date) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.biz_water_meters m where m.flat_id = p_flat and m.scope = 'flat' and public.biz_i_meter_fault_excused(m.id, p_month)
                   and not exists (select 1 from public.biz_water_readings rd where rd.meter_id = m.id and rd.month = date_trunc('month', p_month)::date))
$$;

-- ═══ 5. Reminders, deadline, overdue and association notices (idempotent; run by a manager now, and by a scheduler later) ═══
create function public.biz_meter_fault_run(p_apartment uuid, p_on date default current_date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare f public.biz_meter_faults; pol public.biz_meter_fault_policies; v_last date; v_n int := 0; v_d date;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_on > current_date + 1 then raise exception 'reminders cannot be created for a future date' using errcode = '22023'; end if;
  for f in select * from public.biz_meter_faults where apartment_id = p_apartment and status = 'confirmed' and policy_id is not null for update loop
    select * into pol from public.biz_meter_fault_policies where id = f.policy_id;
    select max(due_on) into v_last from public.biz_meter_fault_notices where fault_id = f.id;
    if p_on <= f.deadline_on and p_on >= v_last + pol.reminder_days then
      insert into public.biz_meter_fault_notices (apartment_id, fault_id, flat_id, kind, due_on, message) values (f.apartment_id, f.id, f.flat_id, 'reminder', p_on, 'Reminder: the faulty water meter of your flat must be replaced by ' || to_char(f.deadline_on, 'DD Mon YYYY') || '. Until then the estimated charge applies.') on conflict do nothing;
      if found then v_n := v_n + 1; perform public.biz_i_fault_event(f.id, 'reminder', jsonb_build_object('on', p_on, 'channel', 'in_app')); end if;
    end if;
    if p_on >= f.deadline_on then
      insert into public.biz_meter_fault_notices (apartment_id, fault_id, flat_id, kind, due_on, message) values (f.apartment_id, f.id, f.flat_id, 'deadline', f.deadline_on, 'The replacement deadline for the faulty water meter of your flat (' || to_char(f.deadline_on, 'DD Mon YYYY') || ') has been reached.' || case when pol.escalation_enabled then ' The escalation schedule of the apartment''s policy now applies to the estimated charge until a replacement is verified.' else '' end) on conflict do nothing;
      if found then v_n := v_n + 1; perform public.biz_i_fault_event(f.id, 'deadline', jsonb_build_object('on', f.deadline_on)); end if;
      select max(due_on) into v_last from public.biz_meter_fault_notices where fault_id = f.id;
      if p_on > f.deadline_on and p_on >= v_last + pol.reminder_days then
        insert into public.biz_meter_fault_notices (apartment_id, fault_id, flat_id, kind, due_on, message) values (f.apartment_id, f.id, f.flat_id, 'overdue', p_on, 'The faulty water meter of your flat is overdue for replacement.' || case when pol.escalation_enabled then ' The escalated estimate applies until a replacement is verified.' else '' end) on conflict do nothing;
        if found then v_n := v_n + 1; perform public.biz_i_fault_event(f.id, 'reminder', jsonb_build_object('on', p_on, 'overdue', true)); end if;
      end if;
    end if;
    if pol.association_may_replace and p_on > f.deadline_on + pol.association_notice_days then
      v_d := f.deadline_on + pol.association_notice_days;
      insert into public.biz_meter_fault_notices (apartment_id, fault_id, flat_id, kind, due_on, message) values (f.apartment_id, f.id, f.flat_id, 'association_notice', v_d, 'The notice period has passed. The association may now arrange the replacement of the faulty water meter of your flat and recover its actual cost from your flat.') on conflict do nothing;
      if found then v_n := v_n + 1; perform public.biz_i_fault_event(f.id, 'association_notice', jsonb_build_object('on', v_d)); end if;
    end if;
  end loop;
  return jsonb_build_object('notices_created', v_n, 'on', p_on);
end $$;

-- ═══ 6. Estimated charges and escalation charges, SEPARATELY, for a published water period ═══
-- one cycle = one affected water month (from the month the grace period ends). Estimate = 1 x the ORIGINAL baseline. Escalation = (multiplier - 1) x the ORIGINAL baseline, only under a recorded policy with escalation enabled, a notice already given and the deadline passed; never compounded.
create function public.biz_i_fault_cycles(p_period uuid) returns table (fault_id uuid, flat_id uuid, month date, cycle_no int, baseline numeric, multiplier numeric, escalate boolean) language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare per public.biz_maint_periods; f public.biz_meter_faults; pol public.biz_meter_fault_policies; v_start date; v_first date; v_cycle int; v_mult numeric; s jsonb; v_end date;
begin
  select * into per from public.biz_maint_periods where id = p_period;
  if per.id is null or per.period_kind <> 'water' then return; end if;
  v_end := (per.month + interval '1 month - 1 day')::date;
  for f in select * from public.biz_meter_faults x where x.apartment_id = per.apartment_id and x.status in ('confirmed', 'replaced') loop
    select * into pol from public.biz_meter_fault_policies where id = f.policy_id;
    v_start := f.reported_on + coalesce(pol.grace_days, 0);
    v_first := date_trunc('month', v_start)::date;
    if per.month < v_first then continue; end if;
    if f.status = 'replaced' and per.month > date_trunc('month', f.replaced_on)::date then continue; end if;            -- escalation and estimation stop after a VERIFIED replacement
    if exists (select 1 from public.biz_water_readings rd where rd.meter_id = f.meter_id and rd.month = per.month and not rd.estimated) then continue; end if;
    v_cycle := (select count(*) from public.biz_meter_fault_charges c where c.fault_id = f.id and c.kind = 'estimate' and c.month < per.month)::int + 1;
    v_mult := 1;
    if pol.id is not null and pol.escalation_enabled and f.notice_sent_on is not null and v_end > f.deadline_on then
      for s in select value from jsonb_array_elements(pol.escalation) loop if (s->>'cycle')::int <= v_cycle then v_mult := (s->>'multiplier')::numeric; end if; end loop;
      v_mult := least(v_mult, pol.max_multiplier);
    end if;
    return query select f.id, f.flat_id, per.month, v_cycle, f.baseline_amount, v_mult, v_mult > 1;
  end loop;
end $$;
create function public.biz_meter_fault_charge_preview(p_period uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare per public.biz_maint_periods;
begin
  select * into per from public.biz_maint_periods where id = p_period;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('fault_id', c.fault_id, 'flat_id', c.flat_id, 'flat_no', (select flat_no from public.living_flats where id = c.flat_id), 'cycle', c.cycle_no, 'baseline', c.baseline, 'multiplier', c.multiplier, 'estimate', c.baseline, 'escalation', round(c.baseline * (c.multiplier - 1), 3),
      'already_charged', exists (select 1 from public.biz_meter_fault_charges x where x.fault_id = c.fault_id and x.month = c.month and x.kind = 'estimate')) order by c.flat_id) from public.biz_i_fault_cycles(p_period) c), '[]'::jsonb);
end $$;
create function public.biz_meter_fault_apply_charges(p_period uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare per public.biz_maint_periods; c record; v_adj jsonb; v_n int := 0; v_esc numeric; v_total numeric := 0;
begin
  select * into per from public.biz_maint_periods where id = p_period for update;
  if per.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(per.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if per.period_kind <> 'water' then raise exception 'estimated meter charges belong to a water period' using errcode = '22023'; end if;
  if per.status not in ('published', 'collection') then raise exception 'estimated charges are applied after the water period is published' using errcode = '55000'; end if;
  for c in select * from public.biz_i_fault_cycles(p_period) loop
    if exists (select 1 from public.biz_meter_fault_charges x where x.fault_id = c.fault_id and x.month = c.month and x.kind = 'estimate') then continue; end if;
    if c.baseline > 0 then
      v_adj := public.biz_post_adjustment(per.id, c.flat_id, 'charge', c.baseline, 'Estimated water charge, faulty meter (cycle ' || c.cycle_no || '): the last valid charge of the meter', 'fault:' || c.fault_id || ':' || to_char(c.month, 'YYYYMM') || ':estimate');
      insert into public.biz_meter_fault_charges (apartment_id, fault_id, flat_id, period_id, month, cycle_no, kind, baseline, multiplier, amount, adjustment_id, posted_by) values (per.apartment_id, c.fault_id, c.flat_id, per.id, c.month, c.cycle_no, 'estimate', c.baseline, 1, c.baseline, (v_adj->>'adjustment_id')::uuid, auth.uid());
      perform public.biz_i_fault_event(c.fault_id, 'estimate_charged', jsonb_build_object('month', c.month, 'cycle', c.cycle_no, 'amount', c.baseline)); v_n := v_n + 1; v_total := v_total + c.baseline;
    end if;
    v_esc := round(c.baseline * (c.multiplier - 1), 3);
    if c.escalate and v_esc > 0 then
      v_adj := public.biz_post_adjustment(per.id, c.flat_id, 'charge', v_esc, 'Escalation charge, faulty meter not replaced (cycle ' || c.cycle_no || ', ' || c.multiplier || ' x the original baseline)', 'fault:' || c.fault_id || ':' || to_char(c.month, 'YYYYMM') || ':escalation');
      insert into public.biz_meter_fault_charges (apartment_id, fault_id, flat_id, period_id, month, cycle_no, kind, baseline, multiplier, amount, adjustment_id, posted_by) values (per.apartment_id, c.fault_id, c.flat_id, per.id, c.month, c.cycle_no, 'escalation', c.baseline, c.multiplier, v_esc, (v_adj->>'adjustment_id')::uuid, auth.uid());
      perform public.biz_i_fault_event(c.fault_id, 'escalation_charged', jsonb_build_object('month', c.month, 'cycle', c.cycle_no, 'multiplier', c.multiplier, 'amount', v_esc)); v_n := v_n + 1; v_total := v_total + v_esc;
    end if;
  end loop;
  return jsonb_build_object('charges_posted', v_n, 'total', v_total);
end $$;

-- ═══ 7. Replacement ═══
create function public.biz_meter_replacement_record(p_fault uuid, p_new_serial text, p_replaced_on date, p_new_initial numeric, p_funding text, p_old_final numeric default null, p_purchase_cost numeric default 0, p_installation_cost numeric default 0, p_note text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare f public.biz_meter_faults; m public.biz_water_meters; v_new uuid; v uuid; v_month date; pol public.biz_meter_fault_policies;
begin
  select * into f from public.biz_meter_faults where id = p_fault for update;
  if f.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(f.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if f.status <> 'confirmed' then raise exception 'a replacement is recorded against a confirmed fault (this one is %)', f.status using errcode = '55000'; end if;
  if p_funding not in ('owner', 'association') then raise exception 'funding is owner or association' using errcode = '22023'; end if;
  select * into m from public.biz_water_meters where id = f.meter_id for update;
  if p_replaced_on is null or p_replaced_on > current_date or p_replaced_on < m.installed_on then raise exception 'the replacement date must be after the old meter was installed and not in the future' using errcode = '22023'; end if;
  if p_new_serial is null or length(trim(p_new_serial)) not between 1 and 60 then raise exception 'the new meter''s serial number is required' using errcode = '22023'; end if;
  if p_new_initial is null or p_new_initial < 0 then raise exception 'the new meter''s initial reading is required' using errcode = '22023'; end if;
  if p_funding = 'association' then
    pol := public.biz_i_fault_policy(f.apartment_id, f.confirmed_on);
    if f.policy_id is null or not coalesce((select association_may_replace from public.biz_meter_fault_policies where id = f.policy_id), false) then raise exception 'the association may arrange a replacement only under a recorded policy that gives it that right' using errcode = '55000'; end if;
    if p_replaced_on <= f.deadline_on + (select association_notice_days from public.biz_meter_fault_policies where id = f.policy_id) then raise exception 'the association may arrange the replacement only after the replacement deadline and the notice period (%) have passed', to_char(f.deadline_on + (select association_notice_days from public.biz_meter_fault_policies where id = f.policy_id), 'DD Mon YYYY') using errcode = '55000'; end if;
  end if;
  v_month := date_trunc('month', p_replaced_on)::date;
  if public.biz_i_water_locked(f.apartment_id, v_month) then raise exception 'the water billing for the replacement month is published; the replacement date must be in an open month' using errcode = '55000'; end if;
  if p_old_final is not null then
    perform public.biz_water_enter_reading(m.id, v_month, p_old_final, p_replaced_on, null, false, null);
  end if;
  update public.biz_water_meters set removed_on = p_replaced_on where id = m.id;
  insert into public.biz_water_meters (apartment_id, scope, flat_id, serial, installed_on, replaces_meter_id) values (f.apartment_id, 'flat', f.flat_id, trim(p_new_serial), p_replaced_on, m.id) returning id into v_new;
  perform public.biz_water_enter_reading(v_new, v_month, p_new_initial, p_replaced_on, p_new_initial, false, null);
  insert into public.biz_meter_replacements (apartment_id, fault_id, flat_id, old_meter_id, new_meter_id, replaced_on, old_final, new_initial, funding, purchase_cost, installation_cost, note, recorded_by)
  values (f.apartment_id, f.id, f.flat_id, m.id, v_new, p_replaced_on, p_old_final, p_new_initial, p_funding, coalesce(p_purchase_cost, 0), coalesce(p_installation_cost, 0), left(p_note, 300), auth.uid()) returning id into v;
  perform public.biz_i_fault_event(f.id, 'replacement_recorded', jsonb_build_object('replacement', v, 'new_meter', v_new, 'funding', p_funding, 'old_final', p_old_final, 'new_initial', p_new_initial));
  perform public.fnd_audit(f.apartment_id, 'meter_replacement_recorded', 'water_meter', m.id::text, jsonb_build_object('fault', f.id, 'new_meter', v_new, 'funding', p_funding));
  return v;
end $$;

-- verification stops estimation and escalation (an unverified replacement does not)
create function public.biz_meter_replacement_verify(p_replacement uuid, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare r public.biz_meter_replacements; f public.biz_meter_faults;
begin
  select * into r from public.biz_meter_replacements where id = p_replacement for update;
  if r.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(r.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if r.status = 'verified' then raise exception 'this replacement is already verified' using errcode = '55000'; end if;
  if p_note is null or length(trim(p_note)) < 3 then raise exception 'say how the replacement was verified (for example: the new meter was inspected and its initial reading checked)' using errcode = '22023'; end if;
  update public.biz_meter_replacements set status = 'verified', verified_by = auth.uid(), verified_on = current_date, verification_note = trim(p_note) where id = r.id;
  select * into f from public.biz_meter_faults where id = r.fault_id for update;
  update public.biz_meter_faults set status = 'replaced', replaced_on = r.replaced_on where id = f.id;
  insert into public.biz_meter_fault_notices (apartment_id, fault_id, flat_id, kind, due_on, message) values (f.apartment_id, f.id, f.flat_id, 'replaced', current_date, 'The replacement of the water meter of your flat has been verified. The estimated charge and any escalation stop after the month of the replacement.') on conflict do nothing;
  perform public.biz_i_fault_event(f.id, 'replacement_verified', jsonb_build_object('replacement', r.id, 'note', trim(p_note)));
  perform public.biz_i_fault_event(f.id, 'escalation_stopped', jsonb_build_object('why', 'replacement verified', 'last_month', date_trunc('month', r.replaced_on)::date));
end $$;

-- an association-funded replacement is a flat-specific recoverable expense, authorised by an administrator and never common maintenance
create function public.biz_meter_replacement_authorise_recovery(p_replacement uuid, p_note text) returns void language plpgsql security definer set search_path = '' as $$
declare r public.biz_meter_replacements;
begin
  select * into r from public.biz_meter_replacements where id = p_replacement for update;
  if r.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(r.apartment_id) then raise exception 'only an administrator can authorise recovering the cost from the flat' using errcode = '42501'; end if;
  if r.funding <> 'association' then raise exception 'only an association-funded replacement has a cost to recover from the flat' using errcode = '55000'; end if;
  if r.recovery_authorised_by is not null then raise exception 'recovery is already authorised' using errcode = '55000'; end if;
  if r.status <> 'verified' then raise exception 'the replacement must be verified before its cost is recovered' using errcode = '55000'; end if;
  if p_note is null or length(trim(p_note)) < 3 then raise exception 'a note is required' using errcode = '22023'; end if;
  update public.biz_meter_replacements set recovery_authorised_by = auth.uid(), recovery_authorised_at = now(), recovery_note = trim(p_note) where id = r.id;
  perform public.biz_i_fault_event(r.fault_id, 'recovery_authorised', jsonb_build_object('replacement', r.id, 'amount', r.purchase_cost + r.installation_cost));
  perform public.fnd_audit(r.apartment_id, 'meter_replacement_recovery_authorised', 'water_meter', r.new_meter_id::text, jsonb_build_object('replacement', r.id));
end $$;
-- the association's expense for the meter (entered through the normal expense screens, with its invoices) is made flat-specific: its responsibility is this one flat, so recovery runs through the existing responsible-recovery schedule and never through common maintenance
create function public.biz_meter_replacement_link_expense(p_replacement uuid, p_expense uuid) returns void language plpgsql security definer set search_path = '' as $$
declare r public.biz_meter_replacements; e public.biz_expenses;
begin
  select * into r from public.biz_meter_replacements where id = p_replacement for update;
  if r.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(r.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if r.recovery_authorised_by is null then raise exception 'recovery from the flat has not been authorised' using errcode = '55000'; end if;
  if r.expense_id is not null then raise exception 'an expense is already linked to this replacement' using errcode = '23505'; end if;
  select * into e from public.biz_expenses where id = p_expense and apartment_id = r.apartment_id;
  if e.id is null then raise exception 'that expense is not in this apartment' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_meter_replacements x where x.expense_id = e.id) then raise exception 'that expense is already linked to another replacement' using errcode = '23505'; end if;
  if e.amount <> r.purchase_cost + r.installation_cost then raise exception 'the expense amount (%) must equal the recorded purchase and installation cost (%)', e.amount, r.purchase_cost + r.installation_cost using errcode = '22023'; end if;
  perform public.biz_set_expense_responsibility(e.id, 'flats', null, array[r.flat_id], 'Association-funded meter replacement, recoverable from this flat');
  update public.biz_meter_replacements set expense_id = e.id where id = r.id;
  perform public.biz_i_fault_event(r.fault_id, 'expense_linked', jsonb_build_object('replacement', r.id, 'expense', e.id));
end $$;

-- evidence (photographs, invoices) for a fault or a replacement: registered like reading photographs (private storage, hash, type, size); duplicates on the same subject are refused
create function public.biz_meter_evidence_register(p_kind text, p_subject uuid, p_path text, p_sha256 text, p_mime text, p_bytes bigint, p_name text default null) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_ap uuid; v uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_kind = 'fault' then select apartment_id into v_ap from public.biz_meter_faults where id = p_subject;
  elsif p_kind = 'replacement' then select apartment_id into v_ap from public.biz_meter_replacements where id = p_subject;
  else raise exception 'evidence belongs to a fault or a replacement' using errcode = '22023'; end if;
  if v_ap is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if not public.fnd_can_post(v_ap) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_mime not in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') then raise exception 'only JPEG, PNG, WebP or PDF files are accepted' using errcode = '22023'; end if;
  if p_bytes is null or p_bytes < 1 or p_bytes > 10485760 then raise exception 'a file must be between 1 byte and 10 MB' using errcode = '22023'; end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then raise exception 'the file hash is not valid' using errcode = '22023'; end if;
  if p_path is null or p_path !~ ('^' || v_ap::text || '/[0-9]{6}/[0-9a-f-]{36}-[A-Za-z0-9._-]{1,100}$') then raise exception 'the storage path is not valid for this apartment' using errcode = '22023'; end if;
  if exists (select 1 from public.biz_reading_photos where subject_id = p_subject and purpose = p_kind and sha256 = p_sha256) then raise exception 'that file is already attached' using errcode = '23505'; end if;
  if (select count(*) from public.biz_reading_photos where subject_id = p_subject and purpose = p_kind) >= 20 then raise exception 'at most 20 files per fault or replacement' using errcode = '23514'; end if;
  insert into public.biz_reading_photos (apartment_id, month, storage_path, sha256, mime_type, bytes, original_name, uploaded_by, purpose, subject_id, status)
  values (v_ap, date_trunc('month', current_date)::date, p_path, p_sha256, p_mime, p_bytes, left(p_name, 120), auth.uid(), p_kind, p_subject, 'uploaded') returning id into v;
  perform public.biz_i_fault_event(case p_kind when 'fault' then p_subject else (select fault_id from public.biz_meter_replacements where id = p_subject) end, 'evidence_added', jsonb_build_object('kind', p_kind, 'file', v, 'sha256', p_sha256));
  return v;
end $$;

-- ═══ 8. Views (managers see everything; a flat's residents see the faults, notices and charges of their own flat) ═══
create view public.biz_v_meter_faults with (security_barrier = true) as
  select f.id as fault_id, f.apartment_id, f.meter_id, m.serial, f.flat_id, fl.flat_no, f.reported_on, f.reason, f.status, f.confirmed_on, f.baseline_amount, f.baseline_kind, f.baseline_month, f.baseline_note, f.deadline_on, f.replaced_on, f.closed_on, f.closed_reason, f.policy_id,
         (f.status = 'confirmed' and f.deadline_on is not null and current_date > f.deadline_on) as overdue,
         case when f.deadline_on is not null then f.deadline_on - current_date end as days_to_deadline,
         (select coalesce(sum(c.amount), 0) from public.biz_meter_fault_charges c where c.fault_id = f.id and c.kind = 'estimate') as estimated_charged,
         (select coalesce(sum(c.amount), 0) from public.biz_meter_fault_charges c where c.fault_id = f.id and c.kind = 'escalation') as escalation_charged,
         (select p.escalation_enabled from public.biz_meter_fault_policies p where p.id = f.policy_id) as escalation_enabled,
         (select p.association_may_replace from public.biz_meter_fault_policies p where p.id = f.policy_id) as association_may_replace,
         (select p.association_notice_days from public.biz_meter_fault_policies p where p.id = f.policy_id) as association_notice_days
    from public.biz_meter_faults f join public.biz_water_meters m on m.id = f.meter_id join public.living_flats fl on fl.id = f.flat_id
   where public.fnd_is_manager(f.apartment_id) or f.flat_id in (select public.fnd_my_flat_ids(f.apartment_id));
create view public.biz_v_meter_fault_notices with (security_barrier = true) as
  select n.id as notice_id, n.apartment_id, n.fault_id, n.flat_id, n.kind, n.due_on, n.message, n.created_at, n.acknowledged_by, n.acknowledged_at
    from public.biz_meter_fault_notices n where public.fnd_is_manager(n.apartment_id) or n.flat_id in (select public.fnd_my_flat_ids(n.apartment_id));
create view public.biz_v_meter_fault_charges with (security_barrier = true) as
  select c.id as charge_id, c.apartment_id, c.fault_id, c.flat_id, c.period_id, c.month, c.cycle_no, c.kind, c.baseline, c.multiplier, c.amount, c.posted_at
    from public.biz_meter_fault_charges c where public.fnd_is_manager(c.apartment_id) or c.flat_id in (select public.fnd_my_flat_ids(c.apartment_id));
create view public.biz_v_meter_replacements with (security_barrier = true) as
  select r.id as replacement_id, r.apartment_id, r.fault_id, r.flat_id, o.serial as old_serial, n.serial as new_serial, r.old_meter_id, r.new_meter_id, r.replaced_on, r.old_final, r.new_initial, r.funding, r.purchase_cost, r.installation_cost, r.note, r.status, r.verified_on, r.verification_note,
         (r.recovery_authorised_by is not null) as recovery_authorised, r.expense_id,
         (select count(*) from public.biz_reading_photos p where p.purpose = 'replacement' and p.subject_id = r.id) as evidence_files
    from public.biz_meter_replacements r join public.biz_water_meters o on o.id = r.old_meter_id join public.biz_water_meters n on n.id = r.new_meter_id
   where public.fnd_is_manager(r.apartment_id) or r.flat_id in (select public.fnd_my_flat_ids(r.apartment_id));
create view public.biz_v_meter_fault_events with (security_barrier = true) as
  select e.id as event_id, e.apartment_id, e.fault_id, e.event, e.detail, e.actor, e.at from public.biz_meter_fault_events e where public.fnd_is_manager(e.apartment_id);
create view public.biz_v_meter_fault_policy with (security_barrier = true) as
  select p.id as policy_id, p.apartment_id, p.effective_from, p.grace_days, p.deadline_days, p.reminder_days, p.escalation, p.max_multiplier, p.escalation_enabled, p.association_may_replace, p.association_notice_days, p.note, p.created_at
    from public.biz_meter_fault_policies p where public.fnd_is_manager(p.apartment_id);
create view public.biz_v_meter_evidence with (security_barrier = true) as
  select p.id as file_id, p.apartment_id, p.purpose, p.subject_id, p.storage_path, p.mime_type, p.bytes, p.original_name, p.uploaded_at, p.sha256 from public.biz_reading_photos p where p.purpose in ('fault', 'replacement') and public.fnd_can_post(p.apartment_id);
-- a compact Meter Health summary for a dashboard or workspace (counts only)
create view public.biz_v_meter_health with (security_barrier = true) as
  select a.id as apartment_id,
         (select count(*) from public.biz_water_meters m where m.apartment_id = a.id and m.scope = 'flat' and m.removed_on is null) as meters_in_service,
         (select count(*) from public.biz_meter_faults f where f.apartment_id = a.id and f.status = 'reported') as faults_reported,
         (select count(*) from public.biz_meter_faults f where f.apartment_id = a.id and f.status = 'confirmed') as faults_confirmed,
         (select count(*) from public.biz_meter_faults f where f.apartment_id = a.id and f.status = 'confirmed' and f.deadline_on < current_date) as faults_overdue,
         (select count(*) from public.biz_meter_replacements r where r.apartment_id = a.id and r.status = 'recorded') as replacements_awaiting_verification
    from public.living_apartments a where public.fnd_is_manager(a.id);
create function public.biz_meter_fault_acknowledge(p_notice uuid) returns void language plpgsql security definer set search_path = '' as $$
declare n public.biz_meter_fault_notices;
begin
  select * into n from public.biz_meter_fault_notices where id = p_notice for update;
  if n.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not (public.fnd_is_manager(n.apartment_id) or n.flat_id in (select public.fnd_my_flat_ids(n.apartment_id))) then raise exception 'not allowed' using errcode = '42501'; end if;
  if n.acknowledged_at is null then update public.biz_meter_fault_notices set acknowledged_by = auth.uid(), acknowledged_at = now() where id = n.id; end if;
end $$;
-- the old photograph-evidence access check must also cover fault and replacement files (they are registered rows of the same table, so it already does); the ONLY reader of those files is a manager

-- ═══ 9. Privileges, row security ═══
do $$
declare t text; f record;
begin
  foreach t in array array['biz_meter_fault_policies', 'biz_meter_faults', 'biz_meter_fault_events', 'biz_meter_fault_notices', 'biz_meter_fault_charges', 'biz_meter_replacements'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.fnd_is_manager(apartment_id))', t || '_manager_read', t);
    if has_table_privilege('authenticated', ('public.' || t)::regclass, 'INSERT, UPDATE, DELETE, TRUNCATE') then raise exception 'unexpected privileges on %', t; end if;
  end loop;
  foreach t in array array['biz_v_meter_faults', 'biz_v_meter_fault_notices', 'biz_v_meter_fault_charges', 'biz_v_meter_replacements', 'biz_v_meter_fault_events', 'biz_v_meter_fault_policy', 'biz_v_meter_health', 'biz_v_meter_evidence'] loop
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'biz\_meter\_fault\_%' or p.proname like 'biz\_meter\_replacement\_%' or p.proname in ('biz_meter_evidence_register', 'biz_i_fault_event', 'biz_i_fault_policy', 'biz_i_fault_baseline', 'biz_i_fault_cycles', 'biz_i_meter_fault_excused', 'biz_i_flat_fault_excused')) loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.proname like 'biz\_i\_%' then execute format('revoke all on function %s from authenticated', f.sig); else execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
  if has_function_privilege('anon', 'public.biz_meter_fault_run(uuid,date)', 'EXECUTE') or has_function_privilege('authenticated', 'public.biz_i_fault_baseline(uuid,date)', 'EXECUTE') then raise exception 'unexpected function privileges'; end if;
end $$;

-- ═══ 10. Re-emitted functions: a CONFIRMED fault is not a missing reading ═══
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
  select count(*) into v_n from public.living_flats f where f.apartment_id = p_apartment and not f.excluded_from_billing and f.merged_into_flat_id is null;
  if v_n = 0 then items := items || jsonb_build_object('code', 'no_billable_flats', 'severity', 'blocker', 'message', 'The apartment has no billable flats.'); end if;
  for r in select f.id, f.flat_no from public.living_flats f where f.apartment_id = p_apartment and not f.excluded_from_billing and f.merged_into_flat_id is null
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
create or replace function public.biz_water_setup_issues(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
     and (mt.scope = 'flat' or t.common_treatment <> 'not_applicable') and not exists (select 1 from public.biz_water_readings rd where rd.meter_id = mt.id and rd.month = v_month) and not public.biz_i_meter_fault_excused(mt.id, v_month);
  if s is not null then r := r || jsonb_build_object('code', 'reading_missing', 'message', 'No reading for meter(s): ' || s || '.'); end if;
  return r;
end $$;
