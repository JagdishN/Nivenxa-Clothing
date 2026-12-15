-- LIVING REPORT FILTERS, SOURCE RECORDS AND BUDGET AGAINST ACTUAL (package 7j, 20261231997000): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE 20261231997000_living_report_filters_sources_budget.sql (runner --pre-verify, expecting OVERALL PASS).
with checks(seq, name, status, detail) as (
  select 10, 'the package before it (7i) is installed', case when to_regclass('public.biz_v_report_spending') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'the budget package (6l) is installed', case when to_regclass('public.biz_maintenance_budgets') is not null and to_regclass('public.biz_budget_lines') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'this package is not installed yet (first run only)', case when to_regprocedure('public.biz_report_entries(uuid,text,date,date,uuid,uuid,text,text,integer,integer)') is null and to_regprocedure('public.biz_report_source(uuid,uuid)') is null and to_regprocedure('public.biz_report_budget(uuid,date,date)') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'row-level security is on every foundation and business table and clients cannot write', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'the ledger is balanced', case when not exists (select 1 from public.fnd_ledger_entries group by txn_id having sum(case side when 'debit' then amount else -amount end) <> 0) then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'informational: size of the ledger, to compare afterwards', 'INFO', (select count(*) from public.fnd_ledger_entries)::text || ' ledger entries'
)
select 0 as seq, 'OVERALL: report-filters pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
