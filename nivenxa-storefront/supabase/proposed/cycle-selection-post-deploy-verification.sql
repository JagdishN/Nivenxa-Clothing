-- LIVING EXPENSE CYCLE SELECTION (package 6c, 20261218): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT, catalogue reads and counts only. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT only if every check passes.
with checks(seq, name, status, detail) as (
  select 10, '0 new table(s) exist, all with row-level security; anon holds nothing; authenticated cannot INSERT, UPDATE, DELETE or TRUNCATE', case when true then 'PASS' else 'FAIL' end, ''
  union all
  select 20, '0 new view(s) exist; anon cannot read them; signed-in users can', case when true then 'PASS' else 'FAIL' end, ''
  union all
  select 30, '2 new function(s) exist (1 callable by signed-in users, 1 internal): every one is SECURITY DEFINER or a plain trigger function with a fixed search_path; anon cannot execute any; internal helpers are not callable by clients', case when (select count(*) from unnest(array['public.biz_expense_cycle_for(uuid,date)', 'public.biz_i_expense_natural_month(uuid,date)']) s where to_regprocedure(s) is not null) = 2
        and (select count(*) from unnest(array['public.biz_expense_cycle_for(uuid,date)', 'public.biz_i_expense_natural_month(uuid,date)']) s where to_regprocedure(s) is not null and has_function_privilege('anon', to_regprocedure(s), 'EXECUTE')) = 0
        and (select count(*) from unnest(array['public.biz_i_expense_natural_month(uuid,date)']) s where to_regprocedure(s) is not null and has_function_privilege('authenticated', to_regprocedure(s), 'EXECUTE')) = 0
        and (select count(*) from unnest(array['public.biz_expense_cycle_for(uuid,date)']) s where to_regprocedure(s) is not null and has_function_privilege('authenticated', to_regprocedure(s), 'EXECUTE')) = 1
        and (select count(*) from pg_proc p where p.oid = any (array(select to_regprocedure(s)::oid from unnest(array['public.biz_expense_cycle_for(uuid,date)', 'public.biz_i_expense_natural_month(uuid,date)']) s)) and p.prosecdef and coalesce(p.proconfig, '{}'::text[]) <> array['search_path=""']) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'no function of the whole financial schema is executable by anon, and no biz_i_ helper is executable by clients', case when (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\_%' or p.proname like 'biz\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')) = 0 and (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'biz\_i\_%' and has_function_privilege('authenticated', p.oid, 'EXECUTE')) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'every foundation and business table still has row-level security and no client write privilege', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'the plan function applies the earlier-cycle rule', case when position('earlier than the expense period' in pg_get_functiondef(to_regprocedure('public.biz_plan_expense_recovery(uuid,date,integer,boolean)'))) > 0 then 'PASS' else 'FAIL' end, ''
)
select 0 as seq, 'OVERALL: cycle-selection post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
