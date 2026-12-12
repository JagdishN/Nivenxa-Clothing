-- LIVING INDEPENDENT OPENING-BALANCE REVIEWER (package 6z, 20261231910000): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE 20261231910000_living_opening_balance_reviewer.sql (runner --pre-verify, expecting PASS). Nothing is changed.
with checks(seq, name, status, detail) as (
  select 10, 'the package before it (6y) is installed', case when to_regclass('public.biz_governance_requests') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'this package is not installed yet (first run only)', case when to_regclass('public.biz_opening_reviewers') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'row-level security is on every foundation and business table and clients cannot write', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'the ledger is balanced', case when not exists (select 1 from public.fnd_ledger_entries group by txn_id having sum(case side when 'debit' then amount else -amount end) <> 0) then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'informational: size of the ledger, to compare afterwards', 'INFO', (select count(*) from public.fnd_ledger_entries)::text || ' ledger entries'
)
select 0 as seq, 'OVERALL: opening-reviewer pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
