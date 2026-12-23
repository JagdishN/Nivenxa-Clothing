-- LIVING ADJUSTMENT PREVIEW AND REGISTRATION (package 7h, 20261231990000): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE 20261231990000_living_adjustment_preview_registration.sql (runner --pre-verify, expecting PASS). Nothing is changed.
with checks(seq, name, status, detail) as (
  select 10, 'the package before it (7g) is installed', case when to_regclass('public.biz_adjustment_allocations') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'this package is not installed yet (first run only)', case when to_regprocedure('public.biz_publish_month_checked(uuid,date,text,text)') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'row-level security is on every foundation and business table and clients cannot write', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'the ledger is balanced', case when not exists (select 1 from public.fnd_ledger_entries group by txn_id having sum(case side when 'debit' then amount else -amount end) <> 0) then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'informational: apartments whose money records were never opened (Getting started offers to finish them)', 'INFO', (select count(*) from public.living_apartments a where not exists (select 1 from public.fnd_apartment_settings s where s.apartment_id = a.id))::text || ' apartment(s)'
  union all
  select 60, 'informational: size of the ledger, to compare afterwards', 'INFO', (select count(*) from public.fnd_ledger_entries)::text || ' ledger entries'
)
select 0 as seq, 'OVERALL: adjustment-preview-registration pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
