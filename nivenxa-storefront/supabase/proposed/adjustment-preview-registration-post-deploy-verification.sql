-- LIVING ADJUSTMENT PREVIEW AND REGISTRATION (package 7h, 20261231990000): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT only if every check passes.
with checks(seq, name, status, detail) as (
  select 10, 'no new table', case when to_regclass('public.biz_adjustment_plans') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, '3 functions for signed-in users and 1 internal, each with a fixed search_path', case when (select count(*) from unnest(array['public.biz_preview_bill_adjustments(uuid,date)', 'public.biz_publish_month_checked(uuid,date,text,text)', 'public.living_register_apartment(text,text,text,text,integer,text[])']::text[]) s where to_regprocedure(s) is not null and has_function_privilege('authenticated', to_regprocedure(s), 'EXECUTE') and not has_function_privilege('anon', to_regprocedure(s), 'EXECUTE') and (select coalesce(proconfig, '{}'::text[]) from pg_proc where oid = to_regprocedure(s)) = array['search_path=""']) = 3
       and to_regprocedure('public.biz_i_adjustment_plan(uuid,date)') is not null and not has_function_privilege('authenticated', to_regprocedure('public.biz_i_adjustment_plan(uuid,date)'), 'EXECUTE') then 'PASS' else 'FAIL' end, ''
  union all
  select 25, 'the credit breakdown view exists, filters by who is asking (security barrier), is readable by signed-in users and not by anonymous users', case when to_regclass('public.biz_v_credit_breakdown') is not null
       and (select coalesce('security_barrier=true' = any (c.reloptions), false) from pg_class c where c.oid = to_regclass('public.biz_v_credit_breakdown'))
       and has_table_privilege('authenticated', 'public.biz_v_credit_breakdown', 'SELECT') and not has_table_privilege('authenticated', 'public.biz_v_credit_breakdown', 'INSERT')
       and not has_table_privilege('anon', 'public.biz_v_credit_breakdown', 'SELECT') then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'no financial function is open to anonymous users and no internal helper is open to clients', case when (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')) = 0 and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_post\_%' or p.proname like 'biz\_i\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'every foundation and business table still has row-level security and no client write privilege', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'the preview and confirmed publication use the one plan; publication takes the posting lock and checks what was applied', case when pg_get_functiondef(to_regprocedure('public.biz_preview_bill_adjustments(uuid,date)')) like '%biz_i_adjustment_plan%' and pg_get_functiondef(to_regprocedure('public.biz_publish_month_checked(uuid,date,text,text)')) like '%biz_i_adjustment_plan%' and pg_get_functiondef(to_regprocedure('public.biz_publish_month_checked(uuid,date,text,text)')) like '%pg_advisory_xact_lock%' and pg_get_functiondef(to_regprocedure('public.biz_publish_month_checked(uuid,date,text,text)')) like '%biz_bill_adjustments%' then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'informational: size of the ledger (unchanged by this package)', 'INFO', (select count(*) from public.fnd_ledger_entries)::text || ' ledger entries'
)
select 0 as seq, 'OVERALL: adjustment-preview-registration post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
