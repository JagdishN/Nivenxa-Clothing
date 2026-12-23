-- PG-D3 POST-DEPLOY VERIFICATION (read only). One row per check: PASS or FAIL.
-- Row 0 is the overall verdict read by the migration runner: PASS only when every check below is PASS. The check rows are unchanged from the first version.
with c(seq, check_name, status) as (
select 1 seq, 'living_enforce_admin_cap() is the corrected body (schema-qualified, per-apartment lock)' check_name, case when md5((select prosrc from pg_proc where oid = 'public.living_enforce_admin_cap()'::regprocedure)) = '6b5945af34a688dcc08802bcd9b4479c' then 'PASS' else 'FAIL' end status
union all select 2, 'SECURITY DEFINER, empty search path, volatile, owner postgres', case when (select prosecdef and proconfig = array['search_path=""'] and provolatile = 'v' and pg_get_userbyid(proowner) = 'postgres' from pg_proc where oid = 'public.living_enforce_admin_cap()'::regprocedure) then 'PASS' else 'FAIL' end
union all select 3, 'privileges unchanged: EXECUTE for postgres, authenticated and service_role only (not anon, not PUBLIC)', case when (select coalesce(string_agg(case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end || ':' || a.privilege_type, ',' order by 1), '') from aclexplode((select proacl from pg_proc where oid = 'public.living_enforce_admin_cap()'::regprocedure)) a) = 'postgres:EXECUTE,authenticated:EXECUTE,service_role:EXECUTE' then 'PASS' else 'FAIL' end
union all select 4, 'trigger unchanged and enabled', case when coalesce((select t.tgenabled::text || '|' || t.tgtype::text || '|' || (t.tgfoid = 'public.living_enforce_admin_cap()'::regprocedure)::text from pg_trigger t where t.tgrelid = 'public.living_memberships'::regclass and t.tgname = 'living_memberships_admin_cap' and not t.tgisinternal), '') = 'O|23|true' then 'PASS' else 'FAIL' end
union all select 5, 'no apartment has more than 3 administrators', case when not exists (select 1 from public.living_memberships where role = 'admin' group by apartment_id having count(*) > 3) then 'PASS' else 'FAIL' end
union all select 6, 'living_record_consent() unchanged (empty search path, SECURITY DEFINER)', case when (select prosecdef and proconfig = array['search_path=""'] from pg_proc where oid = 'public.living_record_consent(text)'::regprocedure) then 'PASS' else 'FAIL' end
)
select 0 as seq, 'OVERALL: PG-D3 post-deploy verification' as check_name, case when bool_and(status = 'PASS') then 'PASS' else 'FAIL' end as status from c
union all select seq, check_name, status from c
order by 1;
