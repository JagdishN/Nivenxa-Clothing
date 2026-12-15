-- LIVING REPORT FILTERS, SOURCE RECORDS AND BUDGET AGAINST ACTUAL (package 7j, 20261231997000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231997000_living_report_filters_sources_budget.sql.
-- It REVOKES EXECUTE on the three report functions from signed-in users. It deletes nothing and changes no record. The reports page then shows the figures without filters, source records or the budget comparison (it falls back to the earlier report lines).
-- To resume: report-filters-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named functions.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regprocedure('public.biz_report_entries(uuid,text,date,date,uuid,uuid,text,text,integer,integer)') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_report_entries(uuid,text,date,date,uuid,uuid,text,text,integer,integer)', 'public.biz_report_source(uuid,uuid)', 'public.biz_report_budget(uuid,date,date)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', s);
  end loop;
end $$;
commit;
