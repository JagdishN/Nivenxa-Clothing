-- NIVENXA LIVING: EXPENSE BILLING-CYCLE SELECTION (package 6c, v1). PROPOSED, NOT APPLIED to any database. A separate release, applied AFTER 20261217 (package 6b). It does not edit any earlier file.
-- WHY: package 6b offered the first open cycle on or after TODAY's calendar month. The agreed rule is that an expense incurred in period E must not be recovered from an earlier billing period, and the choice must consider the
--   expense date, the apartment's billing context and publication status together, including an apartment where billing has never been started.
-- RULES (see Stage1-Reports/Business-Module/Cycle-Selection-Proposal.md)
--   * billing context: the FIRST initiated maintenance cycle of the apartment is its billing start; when no cycle has ever been initiated, billing has not started and the current calendar month is the start.
--   * natural cycle = the later of the expense's own month and the billing start. A cycle earlier than the natural cycle is never offered and never accepted.
--   * default cycle = the first cycle on or after the natural cycle that is not published (published, collection and closed count as published). The next choice = the first unpublished cycle after the default.
--   * when the natural cycle itself is unpublished the screen offers "current" (the default) and "next"; when it is published only the information line is shown.
--   * publication is revalidated when the plan is saved (as in 6b); a published cycle is never changed.
-- ADDS: biz_expense_cycle_for(apartment, expense_date) (managers; returns the decision data for the screen) and the internal helper biz_i_expense_natural_month.
-- REPLACES (same signature and result): biz_plan_expense_recovery, which additionally refuses a first cycle earlier than the natural cycle (errcode 22023).
do $$
begin
  if to_regclass('public.biz_expense_recovery_plans') is null or to_regprocedure('public.biz_plan_expense_recovery(uuid,date,integer,boolean)') is null then raise exception 'the expense entry migration (20261217, package 6b) must be applied first'; end if;
  if to_regprocedure('public.biz_expense_cycle_for(uuid,date)') is not null then raise exception 'this migration has already been applied'; end if;
  if position('recovery must start in' in pg_get_functiondef('public.biz_plan_expense_recovery(uuid,date,integer,boolean)'::regprocedure)) = 0 then raise exception 'biz_plan_expense_recovery is not the expected package 6b implementation; refusing to overwrite it'; end if;
end $$;

create function public.biz_i_expense_natural_month(p_apartment uuid, p_date date) returns date language sql stable security definer set search_path = '' as $$
  select greatest(date_trunc('month', p_date)::date, coalesce((select min(month) from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'maintenance'), date_trunc('month', current_date)::date))
$$;

create function public.biz_expense_cycle_for(p_apartment uuid, p_expense_date date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_e date; v_nat date; v_pub boolean; v_def date; v_next date; v_started boolean; v_start date;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_expense_date is null then raise exception 'the expense date is required' using errcode = '22023'; end if;
  v_e := date_trunc('month', p_expense_date)::date;
  select min(month) into v_start from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'maintenance';
  v_started := v_start is not null;
  v_nat := public.biz_i_expense_natural_month(p_apartment, p_expense_date);
  v_pub := exists (select 1 from public.biz_maint_periods where apartment_id = p_apartment and period_kind = 'maintenance' and month = v_nat and seq = 1 and status in ('published', 'collection', 'closed'));
  v_def := public.biz_next_open_cycle(p_apartment, v_nat);
  v_next := public.biz_next_open_cycle(p_apartment, (v_def + interval '1 month')::date);
  return jsonb_build_object('expense_month', v_e, 'billing_started', v_started, 'billing_start', coalesce(v_start, date_trunc('month', current_date)::date), 'natural_month', v_nat, 'natural_published', v_pub,
    'default_month', v_def, 'next_month', v_next, 'choice', case when v_pub then 'next_only' else 'current_next' end, 'default_is_current_month', v_def = date_trunc('month', current_date)::date,
    'before_billing_start', v_e < coalesce(v_start, date_trunc('month', current_date)::date));
end $$;

create or replace function public.biz_plan_expense_recovery(p_expense uuid, p_first_cycle date, p_months int default 1, p_confirm_shift boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare e public.biz_expenses; v_first date; v_open date; v_shifted boolean := false; v_months int := coalesce(p_months, 1); v_nat date;
begin
  select * into e from public.biz_expenses where id = p_expense for update;
  if e.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_can_post(e.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status in ('rejected', 'voided') then raise exception 'the expense is %', e.status using errcode = '55000'; end if;
  if e.recovery_decision = 'none' then raise exception 'this expense is borne by the apartment; choose recovery from flats first' using errcode = '55000'; end if;
  if exists (select 1 from public.biz_recovery_schedules where expense_id = e.id and status in ('active', 'completed')) then raise exception 'a recovery schedule already exists for this expense' using errcode = '55000'; end if;
  if v_months < 1 or v_months > 24 then raise exception 'the number of months must be a whole number from 2 to 24 (or 1 for a single cycle)' using errcode = '22023'; end if;
  if p_first_cycle is null then raise exception 'the first billing cycle is required' using errcode = '22023'; end if;
  v_first := date_trunc('month', p_first_cycle)::date;
  v_nat := public.biz_i_expense_natural_month(e.apartment_id, e.expense_date);
  if v_first < v_nat then raise exception 'recovery cannot start in a billing cycle earlier than the expense period or the start of billing (%)', to_char(v_nat, 'YYYY-MM') using errcode = '22023'; end if;
  v_open := public.biz_next_open_cycle(e.apartment_id, v_first);
  if v_open <> v_first then
    if not coalesce(p_confirm_shift, false) then raise exception 'the billing cycle % has already been published; recovery must start in % or later', to_char(v_first, 'YYYY-MM'), to_char(v_open, 'YYYY-MM') using errcode = 'NXPUB'; end if;
    v_first := v_open; v_shifted := true;
  end if;
  insert into public.biz_expense_recovery_plans (expense_id, apartment_id, first_cycle, months, set_by) values (e.id, e.apartment_id, v_first, v_months, auth.uid())
  on conflict (expense_id) do update set first_cycle = excluded.first_cycle, months = excluded.months, set_by = excluded.set_by, set_at = now();
  perform public.fnd_audit(e.apartment_id, 'recovery_planned', 'expense', e.id::text, jsonb_build_object('first_cycle', v_first, 'months', v_months, 'shifted', v_shifted));
  return jsonb_build_object('first_cycle', v_first, 'months', v_months, 'shifted', v_shifted);
end $$;

revoke all on function public.biz_i_expense_natural_month(uuid, date) from public, anon, authenticated;
revoke all on function public.biz_expense_cycle_for(uuid, date) from public, anon; grant execute on function public.biz_expense_cycle_for(uuid, date) to authenticated;
revoke all on function public.biz_plan_expense_recovery(uuid, date, integer, boolean) from public, anon; grant execute on function public.biz_plan_expense_recovery(uuid, date, integer, boolean) to authenticated;
do $$
begin
  if has_function_privilege('anon', 'public.biz_expense_cycle_for(uuid,date)', 'EXECUTE') or has_function_privilege('authenticated', 'public.biz_i_expense_natural_month(uuid,date)', 'EXECUTE') then raise exception 'unexpected privileges'; end if;
  if (select count(*) from pg_proc where oid in ('public.biz_expense_cycle_for(uuid,date)'::regprocedure, 'public.biz_i_expense_natural_month(uuid,date)'::regprocedure, 'public.biz_plan_expense_recovery(uuid,date,integer,boolean)'::regprocedure) and (not prosecdef or proconfig is null)) <> 0 then raise exception 'a function lacks security definer or a fixed search_path'; end if;
end $$;
