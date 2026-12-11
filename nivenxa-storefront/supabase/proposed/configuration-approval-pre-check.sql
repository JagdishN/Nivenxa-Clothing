-- LIVING FLAT AND WATER CONFIGURATION APPROVAL (package 6t, 20261231): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE 20261231400000_living_flat_and_water_configuration_approval.sql (runner --pre-verify, expecting PASS). PASS means the historical reporting package (20261231300000, package 6s) is installed and this package is not. Nothing is changed. The INFO row lists configuration that has no approval history (it stays valid).
with checks(seq, name, status, detail) as (
  select 10, 'the historical reporting package (20261231300000, package 6s) is installed', case when to_regprocedure('public.biz_financial_report(uuid,text,date,date,boolean)') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'this package is not installed yet (first run only)', case when to_regprocedure('public.biz_propose_flat_config(uuid,date,numeric,boolean,text,text)') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'row-level security is on every foundation and business table and clients cannot write', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'informational: configuration already recorded directly (kept exactly as it is) and change requests still open', 'INFO', 'flat_configurations=' || (select count(*) from public.biz_flat_config) || ' water_rules=' || (select count(*) from public.biz_water_rules) || ' change_requests_not_finished=' || (select count(*) from public.biz_change_requests where status in ('proposed', 'approved'))
)
select 0 as seq, 'OVERALL: configuration-approval pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
