-- R55-C1 PRE-CHECK (read only). One row per check. Row 0 is the overall verdict read by the migration runner: PASS only when every check below is PASS.
with c(seq, check_name, status) as (
select 1 seq, 'package 7l is installed (its four tables exist)' check_name, case when to_regclass('public.biz_expense_events') is not null and to_regclass('public.biz_expense_duplicate_matches') is not null and to_regclass('public.biz_expense_duplicate_reviews') is not null and to_regclass('public.biz_expense_round_policies') is not null then 'PASS' else 'FAIL' end status
union all select 2, 'biz_i_claim_detect() is exactly the reviewed 7l body (the one with the DELETE without WHERE)', case when md5(replace((select prosrc from pg_proc where oid = to_regprocedure('public.biz_i_claim_detect(uuid)')), chr(13), '')) = 'e2b035615dafe6c239f034a011314417' then 'PASS' else 'FAIL' end
union all select 3, 'it is SECURITY DEFINER with an empty search path, owner postgres, closed to every client (no EXECUTE for PUBLIC, anon or authenticated)', case when (select prosecdef and proconfig = array['search_path=""'] and pg_get_userbyid(proowner) = 'postgres' and not exists (select 1 from aclexplode(coalesce(proacl, acldefault('f', proowner))) a where a.privilege_type = 'EXECUTE' and (a.grantee = 0 or pg_get_userbyid(a.grantee) in ('anon', 'authenticated'))) from pg_proc where oid = to_regprocedure('public.biz_i_claim_detect(uuid)')) then 'PASS' else 'FAIL' end
)
select 0 as seq, 'OVERALL: R55-C1 pre-check' as check_name, case when bool_and(status = 'PASS') then 'PASS' else 'FAIL' end as status from c
union all select seq, check_name, status from c
order by 1;
