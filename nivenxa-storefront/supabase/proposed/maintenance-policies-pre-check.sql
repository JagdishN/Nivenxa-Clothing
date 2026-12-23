-- LIVING MAINTENANCE POLICIES AND ACTUAL-EXPENSE MAINTENANCE (package 6d, 20261219): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE 20261219100000_living_maintenance_policies.sql (runner --pre-verify, expecting PASS). PASS means the water extensions migration (20261215, package 6) is installed and the package is not installed yet. Nothing is changed.
with checks(seq, name, status, detail) as (
  select 10, 'the water extensions migration (20261215, package 6) is installed', case when to_regclass('public.biz_water_tariffs') is not null and to_regprocedure('public.biz_water_prepare_period(uuid)') is not null and position('Common Water Consumption' in pg_get_functiondef(to_regprocedure('public.biz_calculate_period(uuid)'))) > 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'this package is not installed yet (first run only)', case when to_regclass('public.biz_maintenance_policies') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'row-level security is on every foundation and business table and clients cannot write', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'informational: financial data the package will sit beside (nothing here is changed)', 'INFO', 'expenses=' || (select count(*) from public.biz_expenses) || ' maintenance_periods=' || (select count(*) from public.biz_maint_periods) || ' water_snapshots=' || (select count(*) from public.biz_water_period_snapshots)
)
select 0 as seq, 'OVERALL: maintenance-policies pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
