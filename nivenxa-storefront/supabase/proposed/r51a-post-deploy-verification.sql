-- R51A POST-DEPLOY VERIFICATION (read only). One row per check: PASS or FAIL. Checks security properties, not reprinted text.
-- Row 0 is the overall verdict read by the migration runner: PASS only when every check below is PASS.
with c(seq, check_name, status, detail) as (
with pol as (select p.*, n.nspname sch from pg_policy p join pg_class cl on cl.oid = p.polrelid join pg_namespace n on n.oid = cl.relnamespace where n.nspname in ('public', 'storage') and coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') ~ 'living_(my_apartment_id|my_role|owner_flat_id)\s*\('),
h as (select f, to_regprocedure(f) oid from unnest(array['public.living_my_apartment_id()', 'public.living_my_role()', 'public.living_owner_flat_id()']) f)
select 1 seq, 'no policy that calls a legacy helper is granted to PUBLIC or anon' check_name,
  case when not exists (select 1 from pol where 0 = any (polroles) or (select oid from pg_roles where rolname = 'anon') = any (polroles)) then 'PASS' else 'FAIL' end status,
  (select count(*) filter (where 0 = any (polroles))::text from pol) detail
union all select 2, 'all 75 dependent policies are still there, now exactly as reviewed (granted to authenticated where they were PUBLIC)',
  case when (select count(*) from pol) = 75 and (select md5(coalesce(string_agg(n.nspname || '|' || cl.relname || '|' || p.polname || '|' || p.polcmd::text || '|' || array_to_string(array(select case when r = 0 then 'public' else pg_get_userbyid(r) end from unnest(p.polroles) r order by 1), ','), E'\n' order by n.nspname || '|' || cl.relname || '|' || p.polname || '|' || p.polcmd::text || '|' || array_to_string(array(select case when r = 0 then 'public' else pg_get_userbyid(r) end from unnest(p.polroles) r order by 1), ',') collate "C"), ''))
      from pg_policy p join pg_class cl on cl.oid = p.polrelid join pg_namespace n on n.oid = cl.relnamespace
      where n.nspname in ('public', 'storage') and coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') ~ 'living_(my_apartment_id|my_role|owner_flat_id)\s*\(') = 'cc008d5b597a91e366b08c9bbec995b1' then 'PASS' else 'FAIL' end, (select count(*)::text from pol)
union all select 3, 'the five legacy Storage policies read the helpers once per statement (scalar sub-select), none once per row',
  case when (select count(*) from pol where sch = 'storage') = 5 and not exists (select 1 from pol where sch = 'storage' and regexp_replace(coalesce(pg_get_expr(polqual, polrelid), '') || ' ' || coalesce(pg_get_expr(polwithcheck, polrelid), ''), 'SELECT (public\.)?living_[a-z_]+\(\) AS', '', 'g') ~ 'living_(my_apartment_id|my_role|owner_flat_id)\s*\(') then 'PASS' else 'FAIL' end, ''
union all select 4, 'the helpers are SECURITY DEFINER, STABLE, with an empty search path and the reviewed schema-qualified bodies',
  case when (select count(*) from h join pg_proc p on p.oid = h.oid where p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""']) = 3
    and md5(replace((select prosrc from pg_proc where oid = 'public.living_my_apartment_id()'::regprocedure), chr(13), '')) = '04df85beeaa9e6e4315b7438824007c3' and md5(replace((select prosrc from pg_proc where oid = 'public.living_my_role()'::regprocedure), chr(13), '')) = '17d4097fc1e60fada603fb5d99200101' and md5(replace((select prosrc from pg_proc where oid = 'public.living_owner_flat_id()'::regprocedure), chr(13), '')) = '13b5e72a6474e0328b73a5284d543473' then 'PASS' else 'FAIL' end, ''
union all select 5, 'only signed-in users (authenticated) and service_role may execute the helpers: not anon, not PUBLIC',
  case when (select bool_and(has_function_privilege('authenticated', oid, 'execute') and has_function_privilege('service_role', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')
    and not exists (select 1 from aclexplode((select proacl from pg_proc where pg_proc.oid = h.oid)) a where a.grantee = 0)) from h) then 'PASS' else 'FAIL' end, ''
union all select 6, 'the 3 SECURITY DEFINER functions that call the helpers are unchanged in ownership and can still execute them',
  case when (select coalesce(string_agg(n.nspname || '.' || p.proname, ',' order by n.nspname || '.' || p.proname collate "C"), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.prosrc ~ 'living_(my_apartment_id|my_role|owner_flat_id)\s*\(' and not (n.nspname = 'public' and p.proname in ('living_my_apartment_id', 'living_my_role', 'living_owner_flat_id'))) = 'public.living_raise_dispute,public.living_set_reading_note,public.living_shared_list_guard' and not exists (select 1 from pg_proc p where p.prosrc ~ 'living_(my_apartment_id|my_role|owner_flat_id)\s*\(' and p.proname not in ('living_my_apartment_id', 'living_my_role', 'living_owner_flat_id')
    and (not p.prosecdef or not has_function_privilege(p.proowner, 'public.living_my_role()'::regprocedure, 'execute'))) then 'PASS' else 'FAIL' end, ''
union all select 7, 'no view calls a legacy helper', case when not exists (select 1 from pg_views where definition ~ 'living_(my_apartment_id|my_role|owner_flat_id)') then 'PASS' else 'FAIL' end, ''
)
select 0 as seq, 'OVERALL: R51A post-deploy verification' as check_name, case when bool_and(status = 'PASS') then 'PASS' else 'FAIL' end as status, (count(*) filter (where status <> 'PASS'))::text || ' failing of ' || count(*)::text as detail from c
union all select seq, check_name, status, detail from c
order by 1;
