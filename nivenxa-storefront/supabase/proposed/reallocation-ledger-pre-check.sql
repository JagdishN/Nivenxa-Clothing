-- LIVING REALLOCATION POSTS TO THE LEDGER (package 6k, 20261226): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE 20261226100000_living_reallocation_ledger.sql (runner --pre-verify, expecting PASS). PASS means the payment allocation migration (20261213, package 4) is installed and the package is not installed yet. Nothing is changed.
with checks(seq, name, status, detail) as (
  select 10, 'the payment allocation migration (20261213, package 4) is installed', case when to_regprocedure('public.biz_reallocate_payment(uuid,text,jsonb,jsonb,text)') is not null and to_regclass('public.biz_allocation_events') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'this package is not installed yet (first run only)', case when (case when position('payment_reallocation' in pg_get_functiondef(to_regprocedure('public.biz_reallocate_payment(uuid,text,jsonb,jsonb,text)'))) > 0 then true end) is null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'row-level security is on every foundation and business table and clients cannot write', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'informational: financial data the package will sit beside (nothing here is changed)', 'INFO', 'expenses=' || (select count(*) from public.biz_expenses) || ' maintenance_periods=' || (select count(*) from public.biz_maint_periods) || ' water_snapshots=' || (select count(*) from public.biz_water_period_snapshots)
)
select 0 as seq, 'OVERALL: reallocation-ledger pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
