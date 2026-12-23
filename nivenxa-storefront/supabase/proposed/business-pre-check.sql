-- LIVING BUSINESS MODULE (20261212): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE migration 20261212 (runner --pre-verify, expecting PASS). Requires 20261210 and 20261211 to be applied.
-- PASS means: the foundation and the identity workflows are installed and intact, and no business-module object exists yet. Nothing is changed.
with checks(seq, name, status, detail) as (
  select 10, 'the foundation migration is installed', case when to_regprocedure('public.fnd_post_transaction(uuid,text,date,text,text,text,uuid,jsonb,uuid,text)') is not null and to_regclass('public.fnd_ledger_transactions') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'the identity-workflow migration is installed', case when to_regclass('public.biz_flat_attributes') is not null and to_regclass('public.biz_join_requests') is not null and to_regprocedure('public.biz_create_apartment(text,text,text,text,date)') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'row-level security is on every foundation and identity table and clients cannot write',
         case when (select count(*) from pg_class where relnamespace = 'public'::regnamespace and (relname like 'fnd\_%' or relname like 'biz\_%') and relkind = 'r' and not relrowsecurity) = 0
                   and (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'no business-module object exists yet (first run only)', case when to_regclass('public.biz_expenses') is null and to_regclass('public.biz_maint_periods') is null and to_regclass('public.biz_expense_categories') is null and to_regprocedure('public.biz_publish_period(uuid,text)') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'legacy columns the business module reads exist (living_flats.sq_ft, excluded_from_billing, merged_into_flat_id)',
         case when (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'living_flats' and column_name in ('sq_ft', 'excluded_from_billing', 'merged_into_flat_id')) = 3 then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'informational: existing activity the new module will sit beside (nothing here is migrated or changed)', 'INFO',
         'apartments=' || (select count(*) from public.living_apartments) || ' maintenance_months=' || (select count(*) from public.living_maintenance_months) || ' expenses=' || (select count(*) from public.living_expenses)
)
select 0 as seq, 'OVERALL: business pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
