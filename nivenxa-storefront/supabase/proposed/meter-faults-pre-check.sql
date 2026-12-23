-- LIVING BROKEN-METER LIFECYCLE (package 6o, 20261229): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE 20261229100000_living_meter_faults.sql (runner --pre-verify, expecting PASS). PASS means the reading evidence package (20261228, package 6n), the billing timing completion (20261224, package 6i) and the responsibility package (20261223, package 6h) are installed and the package is not installed yet. Nothing is changed.
with checks(seq, name, status, detail) as (
  select 10, 'the reading evidence package (20261228, package 6n), the billing timing completion (20261224, package 6i) and the responsibility package (20261223, package 6h) are installed', case when to_regclass('public.biz_reading_photos') is not null and to_regprocedure('public.biz_i_water_prepare_core(uuid,boolean)') is not null and to_regprocedure('public.biz_set_expense_responsibility(uuid,text,uuid[],uuid[],text)') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'this package is not installed yet (first run only)', case when to_regclass('public.biz_meter_faults') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'row-level security is on every foundation and business table and clients cannot write', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'informational: financial data the package will sit beside (nothing here is changed)', 'INFO', 'expenses=' || (select count(*) from public.biz_expenses) || ' maintenance_periods=' || (select count(*) from public.biz_maint_periods) || ' water_snapshots=' || (select count(*) from public.biz_water_period_snapshots)
)
select 0 as seq, 'OVERALL: meter-faults pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
