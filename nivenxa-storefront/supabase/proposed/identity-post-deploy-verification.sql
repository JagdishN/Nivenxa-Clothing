-- LIVING IDENTITY WORKFLOWS (20261211): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT, catalogue reads only. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT happens only on PASS.
with checks(seq, name, status, detail) as (
  select 10, 'identity tables exist with row-level security; anon holds nothing; authenticated cannot write',
         case when (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname in ('biz_flat_attributes', 'biz_join_requests') and relrowsecurity) = 2
                   and (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('biz_flat_attributes', 'biz_join_requests') and (has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE') or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'the two identity views are security-barrier views; anon cannot read them; signed-in users can',
         case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('biz_v_my_contexts', 'biz_v_flat_responsibility_history') and exists (select 1 from pg_options_to_table(c.reloptions) where option_name = 'security_barrier' and option_value = 'true') and not has_table_privilege('anon', c.oid, 'SELECT') and has_table_privilege('authenticated', c.oid, 'SELECT')) = 2 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'the 13 identity functions exist, are SECURITY DEFINER with an empty search_path, anon cannot execute them and signed-in users can',
         case when (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('biz_create_apartment', 'biz_add_block', 'biz_add_flat', 'biz_set_flat_attributes', 'biz_request_membership', 'biz_decide_join_request', 'biz_withdraw_join_request', 'biz_add_flat_relationship', 'biz_end_flat_relationship', 'biz_set_responsible', 'biz_transition_flat', 'biz_grant_role', 'biz_remove_role') and p.prosecdef and p.proconfig = array['search_path=""'] and not has_function_privilege('anon', p.oid, 'EXECUTE') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) = 13 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'the pending join request uniqueness index exists', case when to_regclass('public.biz_join_requests_pending_uk') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'no business-module object exists (the identity release alone is applied)', case when to_regclass('public.biz_expenses') is null then 'PASS' else 'FAIL' end, ''
)
select 0 as seq, 'OVERALL: identity post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
