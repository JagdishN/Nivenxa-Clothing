-- LIVING IDENTITY WORKFLOWS (20261211): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE migration 20261211 (runner --pre-verify, expecting PASS).
-- PASS means: the foundation is installed and intact, no identity-workflow object exists yet, and the legacy columns the workflows read exist. Nothing is changed.
with checks(seq, name, status, detail) as (
  select 10, 'the foundation migration is installed (ledger functions, tables, the legacy additive constraint)',
         case when to_regprocedure('public.fnd_post_transaction(uuid,text,date,text,text,text,uuid,jsonb,uuid,text)') is not null and to_regclass('public.fnd_ledger_transactions') is not null and exists (select 1 from pg_constraint where conname = 'living_flats_id_apartment_uk') then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'the foundation is intact (row-level security on every foundation table; clients cannot write)',
         case when (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname like 'fnd\_%' and relkind = 'r' and not relrowsecurity) = 0
                   and (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname like 'fnd\_%' and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'no biz_ object exists yet (first run only)', case when (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname like 'biz\_%') = 0 and (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'biz\_%') = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'legacy columns the workflows write or read exist (living_apartments.join_code, flat_count; living_flats.sq_ft)',
         case when (select count(*) from information_schema.columns where table_schema = 'public' and ((table_name = 'living_apartments' and column_name in ('join_code', 'flat_count')) or (table_name = 'living_flats' and column_name = 'sq_ft'))) = 3 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'informational: apartments and flats the workflows will sit beside (nothing is migrated or changed)', 'INFO', 'apartments=' || (select count(*) from public.living_apartments) || ' flats=' || (select count(*) from public.living_flats)
)
select 0 as seq, 'OVERALL: identity pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
