-- LIVING MONTHLY BILLING WORKSPACE, DASHBOARD, FLAT LEDGER, NOTIFICATIONS AND UTILITY-METER FAULTS (package 6p, 20261230): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261230100000_living_billing_workspace_ledgers_notifications.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 11 client function(s) and SELECT on its 7 table(s) and 6 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working.
-- To resume: billing-workspace-ledgers-notifications-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regclass('public.biz_billing_steps') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_billing_calculate(uuid,date,text)', 'public.biz_billing_step_set(uuid,date,text,text,text)', 'public.biz_billing_workspace(uuid,date)', 'public.biz_notification_mark(text,uuid,boolean)', 'public.biz_notifications_generate(uuid)', 'public.biz_publish_month(uuid,date,text)', 'public.biz_utility_fault_apply_estimate(uuid,date)', 'public.biz_utility_fault_close(uuid,text)', 'public.biz_utility_fault_confirm(uuid,numeric,text)', 'public.biz_utility_fault_replace(uuid,text,date,numeric,numeric,text)', 'public.biz_utility_fault_report(uuid,date,text,date)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_billing_calculations', 'public.biz_billing_publications', 'public.biz_billing_steps', 'public.biz_notification_acks', 'public.biz_notifications', 'public.biz_utility_fault_estimates', 'public.biz_utility_meter_faults', 'public.biz_v_apartment_dashboard', 'public.biz_v_billing_consolidated', 'public.biz_v_flat_ledger', 'public.biz_v_flat_position', 'public.biz_v_my_notifications', 'public.biz_v_utility_meter_faults'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_billing_calculate(uuid,date,text)', 'public.biz_billing_step_set(uuid,date,text,text,text)', 'public.biz_billing_workspace(uuid,date)', 'public.biz_notification_mark(text,uuid,boolean)', 'public.biz_notifications_generate(uuid)', 'public.biz_publish_month(uuid,date,text)', 'public.biz_utility_fault_apply_estimate(uuid,date)', 'public.biz_utility_fault_close(uuid,text)', 'public.biz_utility_fault_confirm(uuid,numeric,text)', 'public.biz_utility_fault_replace(uuid,text,date,numeric,numeric,text)', 'public.biz_utility_fault_report(uuid,date,text,date)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
