-- NIVENXA LIVING: READINESS CHECKS for the water and maintenance workspaces (v1). PROPOSED, NOT APPLIED to any database. A separate release (package 5).
-- Depends on 20261210 to 20261213; apply after them. ADDITIVE ONLY: two new read-only functions; it replaces and alters nothing from the earlier packages.
-- Why: the workspaces must show administrators every missing input before they try to calculate, with a code the screen turns into a direct link. The checks must never drift from the real
-- calculation, so the maintenance check RUNS the real calculation inside a sub-transaction that is always rolled back (nothing is stored, no instalment is consumed, nothing is audited), and the
-- water check lists each missing item explicitly and is tested against the real prepare step (ready if and only if prepare succeeds).
-- It also adds one manager-only view, biz_v_period_bill_preview (draft and published bills with their line items and the inputs each amount was calculated from) so the bill preview can show WHY each amount is charged.
-- Callable only by people who can post for the apartment. Both return jsonb: { ready, period_id, period_status, items: [ { code, severity, message, ... } ] }; severity is 'blocker' or 'warning' or 'info'.
do $$
begin
  if to_regclass('public.biz_water_meters') is null then raise exception 'the payment allocation and water migration must be applied first'; end if;
  if to_regprocedure('public.biz_water_readiness(uuid,date)') is not null then raise exception 'this migration has already been applied'; end if;
end $$;

create function public.biz_water_readiness(p_apartment uuid, p_month date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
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
             and not exists (select 1 from public.biz_water_readings rd join public.biz_water_meters m on m.id = rd.meter_id where m.flat_id = f.id and rd.month = v_month) order by f.flat_no, f.id loop
    items := items || jsonb_build_object('code', 'reading_missing', 'severity', 'blocker', 'flat_id', r.id, 'flat_no', r.flat_no,
      'has_meter', exists (select 1 from public.biz_water_meters m where m.flat_id = r.id and m.installed_on <= (v_month + interval '1 month - 1 day')::date and (m.removed_on is null or m.removed_on >= v_month)),
      'message', 'No water reading for flat ' || r.flat_no || '.');
  end loop;
  for r in select m.id, m.serial, m.scope from public.biz_water_meters m where m.apartment_id = p_apartment and m.scope in ('flat', 'common') and m.installed_on <= (v_month + interval '1 month - 1 day')::date and (m.removed_on is null or m.removed_on >= v_month)
             and not exists (select 1 from public.biz_water_readings rd where rd.meter_id = m.id and rd.month = v_month) and (m.scope = 'common' or m.flat_id is null or exists (select 1 from public.biz_water_readings x join public.biz_water_meters y on y.id = x.meter_id where y.flat_id = m.flat_id and x.month = v_month)) order by m.serial loop
    items := items || jsonb_build_object('code', 'meter_reading_missing', 'severity', 'blocker', 'meter_id', r.id, 'serial', r.serial, 'scope', r.scope, 'message', 'The in-service ' || r.scope || ' meter ' || r.serial || ' has no reading for this month.');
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

create function public.biz_maintenance_readiness(p_apartment uuid, p_month date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_month date; per public.biz_maint_periods; items jsonb := '[]'::jsonb; v_n int; v_charges int; v_due int; v_due_amt numeric; v_unsched int; v_wp text; v_err text; v_state text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_month is null then raise exception 'a month is required' using errcode = '22023'; end if;
  v_month := date_trunc('month', p_month)::date;
  if public.fnd_settings_on(p_apartment, v_month) is null then items := items || jsonb_build_object('code', 'settings_missing', 'severity', 'blocker', 'message', 'The apartment has no regional and financial configuration for this month.'); end if;
  select count(*) into v_n from public.living_flats f where f.apartment_id = p_apartment and not f.excluded_from_billing and f.merged_into_flat_id is null;
  if v_n = 0 then items := items || jsonb_build_object('code', 'no_billable_flats', 'severity', 'blocker', 'message', 'The apartment has no billable flats.'); end if;
  select * into per from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'maintenance' and month = v_month order by seq desc limit 1;
  if per.id is null then items := items || jsonb_build_object('code', 'period_missing', 'severity', 'blocker', 'message', 'The billing period for this month has not been opened.');
  else
    select count(*) into v_charges from public.biz_maint_charges where period_id = per.id;
    if per.status in ('draft', 'calculated') then
      if v_charges = 0 then items := items || jsonb_build_object('code', 'no_charges', 'severity', 'blocker', 'message', 'The period has no charges yet.');
      else
        -- the REAL calculation, rolled back: any refusal it raises is reported as the blocker; success proves the period can be calculated
        begin
          perform public.biz_calculate_period(per.id);
          raise exception 'readiness dry run complete' using errcode = 'NXRDY';
        exception
          when sqlstate 'NXRDY' then null;
          when others then v_err := sqlerrm; items := items || jsonb_build_object('code', 'calculation_blocked', 'severity', 'blocker', 'message', v_err);
        end;
      end if;
    else items := items || jsonb_build_object('code', 'period_' || per.status, 'severity', 'info', 'message', 'This period is already ' || per.status || '.'); end if;
  end if;
  select count(*), coalesce(sum(i.amount), 0) into v_due, v_due_amt from public.biz_recovery_instalments i where i.apartment_id = p_apartment and i.cycle_month = v_month and i.status = 'scheduled';
  if v_due > 0 then items := items || jsonb_build_object('code', 'recovery_due', 'severity', 'info', 'count', v_due, 'amount', v_due_amt, 'message', v_due || ' recovery instalment(s) fall due this month.'); end if;
  select count(*) into v_unsched from public.biz_expenses e where e.apartment_id = p_apartment and e.status = 'recognised' and e.recovery_decision = 'recover' and not exists (select 1 from public.biz_recovery_schedules s where s.expense_id = e.id and s.status in ('active', 'completed'));
  if v_unsched > 0 then items := items || jsonb_build_object('code', 'recovery_schedule_missing', 'severity', 'warning', 'count', v_unsched, 'message', v_unsched || ' expense(s) marked for recovery have no schedule.'); end if;
  select p.status into v_wp from public.biz_maint_periods p where p.apartment_id = p_apartment and p.period_kind = 'water' and p.month = v_month order by seq desc limit 1;
  items := items || jsonb_build_object('code', 'water_status', 'severity', case when v_wp is null or v_wp <> 'published' then 'warning' else 'info' end, 'water_period_status', coalesce(v_wp, 'none'),
    'message', case when v_wp is null then 'No water billing has been opened for this month.' else 'Water billing for this month is ' || v_wp || '.' end);
  return jsonb_build_object('ready', not exists (select 1 from jsonb_array_elements(items) i where i->>'severity' = 'blocker'), 'period_id', per.id, 'period_status', per.status, 'items', items);
end $$;

create view public.biz_v_period_bill_preview with (security_barrier = true) as
  select b.period_id, b.apartment_id, b.flat_id, f.flat_no, p.period_kind, p.status as period_status, b.status as bill_status, b.total as bill_total, i.kind as item_kind, i.description, i.amount, i.inputs
    from public.biz_maint_bills b join public.biz_maint_periods p on p.id = b.period_id join public.living_flats f on f.id = b.flat_id left join public.biz_maint_bill_items i on i.bill_id = b.id
   where public.fnd_is_manager(b.apartment_id);

do $$
declare f record;
begin
  execute 'revoke all on public.biz_v_period_bill_preview from public, anon, authenticated'; execute 'grant select on public.biz_v_period_bill_preview to authenticated';
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('biz_water_readiness', 'biz_maintenance_readiness') loop
    execute format('revoke all on function %s from public, anon', f.sig); execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
  if has_function_privilege('anon', 'public.biz_water_readiness(uuid,date)', 'EXECUTE') then raise exception 'anon must not call readiness'; end if;
end $$;
