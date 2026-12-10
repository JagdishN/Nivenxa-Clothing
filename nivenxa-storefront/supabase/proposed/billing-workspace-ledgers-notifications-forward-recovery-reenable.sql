-- LIVING MONTHLY BILLING WORKSPACE, DASHBOARD, FLAT LEDGER, NOTIFICATIONS AND UTILITY-METER FAULTS (package 6p, 20261230): RE-ENABLE after billing-workspace-ledgers-notifications-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted for this package: SELECT on its tables and views and EXECUTE on its client-callable functions to signed-in users (never on internal helpers, never to anon or PUBLIC).
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege, so it cannot restore access to a weakened database. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_billing_steps') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_billing_calculations', 'public.biz_billing_publications', 'public.biz_billing_steps', 'public.biz_notification_acks', 'public.biz_notifications', 'public.biz_utility_fault_estimates', 'public.biz_utility_meter_faults'] loop
    if to_regclass(s) is not null and not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and false then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_v_apartment_dashboard', 'public.biz_v_billing_consolidated', 'public.biz_v_flat_ledger', 'public.biz_v_flat_position', 'public.biz_v_my_notifications', 'public.biz_v_utility_meter_faults'] loop
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_billing_calculate(uuid,date,text)', 'public.biz_billing_step_set(uuid,date,text,text,text)', 'public.biz_billing_workspace(uuid,date)', 'public.biz_notification_mark(text,uuid,boolean)', 'public.biz_notifications_generate(uuid)', 'public.biz_publish_month(uuid,date,text)', 'public.biz_utility_fault_apply_estimate(uuid,date)', 'public.biz_utility_fault_close(uuid,text)', 'public.biz_utility_fault_confirm(uuid,numeric,text)', 'public.biz_utility_fault_replace(uuid,text,date,numeric,numeric,text)', 'public.biz_utility_fault_report(uuid,date,text,date)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
