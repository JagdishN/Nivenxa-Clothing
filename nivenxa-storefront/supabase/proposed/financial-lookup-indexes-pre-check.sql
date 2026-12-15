-- LIVING FINANCIAL LOOKUP INDEXES (R44, 20261231999000): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE the package (runner --pre-verify, expecting OVERALL PASS).
with names(n) as (values ('biz_payment_allocations_bill'), ('biz_payment_allocations_payment'), ('biz_maint_bills_flat'), ('biz_resident_payments_flat'), ('fnd_ledger_entries_fund')),
checks(seq, name, status, detail) as (
  select 10, 'the package before it (7j) is installed', case when to_regprocedure('public.biz_report_source(uuid,uuid)') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'the four tables exist', case when to_regclass('public.biz_payment_allocations') is not null and to_regclass('public.biz_maint_bills') is not null and to_regclass('public.biz_resident_payments') is not null and to_regclass('public.fnd_ledger_entries') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'this package is not installed yet (no index of these names)', case when not exists (select 1 from pg_class c join names on names.n = c.relname where c.relnamespace = 'public'::regnamespace) then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'no invalid index exists in the public schema (a failed earlier build would need attention first)', case when not exists (select 1 from pg_index i join pg_class c on c.oid = i.indexrelid where c.relnamespace = 'public'::regnamespace and not i.indisvalid) then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'row-level security is on every foundation and business table and clients cannot write', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'the ledger is balanced', case when not exists (select 1 from public.fnd_ledger_entries group by txn_id having sum(case side when 'debit' then amount else -amount end) <> 0) then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'informational: rows in the four tables (build time grows with these)', 'INFO',
    (select count(*) from public.biz_payment_allocations)::text || ' allocations, ' || (select count(*) from public.biz_maint_bills)::text || ' bills, ' || (select count(*) from public.biz_resident_payments)::text || ' payments, ' || (select count(*) from public.fnd_ledger_entries)::text || ' ledger entries'
)
select 0 as seq, 'OVERALL: financial lookup indexes pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
