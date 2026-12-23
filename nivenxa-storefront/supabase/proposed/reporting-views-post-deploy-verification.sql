-- LIVING REPORTING VIEWS (package 7i, 20261231995000): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT only if every check passes.
-- The view returns rows only to a signed-in manager, so its agreement with the financial statement is proved by the DB test (living-reporting-views), signed in as one.
with checks(seq, name, status, detail) as (
  select 10, 'no new table', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like '%report%') = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'the spending view exists, filters by who is asking (security barrier, managers only), is readable by signed-in users and not by anonymous users', case when to_regclass('public.biz_v_report_spending') is not null
       and (select coalesce('security_barrier=true' = any (c.reloptions), false) from pg_class c where c.oid = to_regclass('public.biz_v_report_spending'))
       and pg_get_viewdef(to_regclass('public.biz_v_report_spending')) like '%fnd_is_manager%'
       and has_table_privilege('authenticated', 'public.biz_v_report_spending', 'SELECT') and not has_table_privilege('authenticated', 'public.biz_v_report_spending', 'INSERT')
       and not has_table_privilege('anon', 'public.biz_v_report_spending', 'SELECT') then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the view reads the ledger accounts the statement reads for expenditure (expense-type accounts and FIXED_ASSET)', case when pg_get_viewdef(to_regclass('public.biz_v_report_spending')) like '%''expense''%' and pg_get_viewdef(to_regclass('public.biz_v_report_spending')) like '%FIXED_ASSET%' then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'the date index exists', case when to_regclass('public.fnd_txn_date_idx') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'every foundation and business table still has row-level security and no client write privilege', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'informational: size of the ledger (unchanged by this package)', 'INFO', (select count(*) from public.fnd_ledger_entries)::text || ' ledger entries'
)
select 0 as seq, 'OVERALL: reporting-views post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
