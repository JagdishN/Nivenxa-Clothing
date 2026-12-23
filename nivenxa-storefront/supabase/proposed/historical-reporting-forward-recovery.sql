-- LIVING HISTORICAL FINANCIAL REPORTING, ESTIMATE VISIBILITY AND NOTIFICATION RETRY (package 6s, 20261231): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231300000_living_historical_reporting.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 3 client function(s) and SELECT on its 0 table(s) and 3 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working.
-- To resume: historical-reporting-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regprocedure('public.biz_financial_report(uuid,text,date,date,boolean)') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_financial_report(uuid,text,date,date,boolean)', 'public.biz_financial_report_lines(uuid,text,date,date,integer,integer)', 'public.biz_notifications_retry(uuid)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_v_apartment_profile', 'public.biz_v_meter_reading_basis', 'public.biz_v_notification_gaps'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_financial_report(uuid,text,date,date,boolean)', 'public.biz_financial_report_lines(uuid,text,date,date,integer,integer)', 'public.biz_notifications_retry(uuid)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
