-- LIVING PAYMENT ALLOCATION AND WATER (20261213): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE migration 20261213 (runner --pre-verify, expecting PASS). Requires 20261210, 20261211 and 20261212.
-- PASS means: the business module is installed and intact, none of this migration's objects exists yet, no period of another kind exists, and the earlier uniqueness constraint it replaces is present.
with checks(seq, name, status, detail) as (
  select 10, 'the business module is installed', case when to_regclass('public.biz_expenses') is not null and to_regclass('public.biz_maint_periods') is not null and to_regprocedure('public.biz_publish_period(uuid,text)') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'row-level security is on every foundation and biz table and clients cannot write',
         case when (select count(*) from pg_class where relnamespace = 'public'::regnamespace and (relname like 'fnd\_%' or relname like 'biz\_%') and relkind = 'r' and not relrowsecurity) = 0
                   and (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'none of this migration''s objects exists yet (first run only)', case when to_regclass('public.biz_allocation_events') is null and to_regclass('public.biz_water_meters') is null and to_regprocedure('public.biz_record_resident_payment_v2(uuid,text,date,uuid,numeric,text,text,text,text,jsonb)') is null
         and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'biz_maint_periods' and column_name = 'period_kind') then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'the constraint that will be replaced exists', case when exists (select 1 from pg_constraint where conname = 'biz_maint_periods_apartment_id_month_seq_key') then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'informational: existing business data the migration will sit beside (none is changed)', 'INFO', 'periods=' || (select count(*) from public.biz_maint_periods) || ' payments=' || (select count(*) from public.biz_resident_payments)
)
select 0 as seq, 'OVERALL: payments and water pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
