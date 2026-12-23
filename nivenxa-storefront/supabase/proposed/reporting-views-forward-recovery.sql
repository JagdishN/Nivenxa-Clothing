-- LIVING REPORTING VIEWS (package 7i, 20261231995000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231995000_living_reporting_views.sql.
-- It REVOKES SELECT on the spending view from signed-in users. It deletes nothing; the index stays (it changes no result). The reports page then shows spending without the by-heading chart.
-- To resume: reporting-views-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named object.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
begin
  if to_regclass('public.biz_v_report_spending') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  revoke all on public.biz_v_report_spending from public, anon, authenticated;
end $$;
commit;
