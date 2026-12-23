-- NXP-020..023 POST-DEPLOYMENT VERIFICATION: READ-ONLY (one SELECT; catalogue reads only; changes nothing, reads no row of any table).
-- Run in the Supabase SQL editor or through the runner as the pre-check (expected FAIL before the hardening) and post-check (expected PASS after).
-- FIRST row = overall verdict. A missing function produces FAIL, never a silent pass. Function bodies are accepted only by EXACT hash of the text with carriage
-- returns removed. A SQL error is a FAILED verification, not a pass. Live behaviour for anonymous callers is checked separately through the public API.
with f(seq, name, fn, want) as (values
  (1, 'living_approve_claim',  to_regprocedure('public.living_approve_claim(uuid)'),             '022106268c9848d3c67de25e0bfc15ac'),
  (2, 'living_reject_claim',   to_regprocedure('public.living_reject_claim(uuid)'),              '0612dd76aec8fe775a259f6c5ecc31ef'),
  (3, 'living_resolve_dispute', to_regprocedure('public.living_resolve_dispute(uuid,text,text)'), '0d7af045178273f064e3427af1bb1a38'),
  (4, 'living_record_consent', to_regprocedure('public.living_record_consent(text)'),            '2fab3016b0be4fd676d61b7d9225abb7')
),
checks(seq, name, status, detail) as (
  select 10 + f.seq, f.name || ': exists and is SECURITY DEFINER',
         case when f.fn is not null and (select prosecdef from pg_proc where oid = f.fn) then 'PASS' else 'FAIL' end,
         case when f.fn is null then 'function missing' else 'present' end from f
  union all
  select 20 + f.seq, f.name || ': NOT executable by anon or PUBLIC; executable by authenticated and service_role',
         case when f.fn is not null and not has_function_privilege('anon', f.fn, 'EXECUTE')
                   and not exists (select 1 from pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a2 where p2.oid = f.fn and a2.grantee = 0 and a2.privilege_type = 'EXECUTE')
                   and has_function_privilege('authenticated', f.fn, 'EXECUTE') and has_function_privilege('service_role', f.fn, 'EXECUTE') then 'PASS' else 'FAIL' end,
         case when f.fn is null then 'function missing' else 'anon=' || has_function_privilege('anon', f.fn, 'EXECUTE') || ' authenticated=' || has_function_privilege('authenticated', f.fn, 'EXECUTE') || ' service_role=' || has_function_privilege('service_role', f.fn, 'EXECUTE') end from f
  union all
  select 30 + f.seq, f.name || ': exactly an empty search_path, owned by the owner of living_memberships',
         case when f.fn is not null and (select coalesce(proconfig, '{}'::text[]) = array['search_path=""'] and proowner = (select relowner from pg_class where oid = to_regclass('public.living_memberships')) from pg_proc where oid = f.fn) then 'PASS' else 'FAIL' end,
         coalesce((select 'config=' || coalesce(proconfig::text, 'none') || ' owner=' || pg_get_userbyid(proowner) from pg_proc where oid = f.fn), 'function missing') from f
  union all
  select 40 + f.seq, f.name || ': body is EXACTLY the approved corrected body (hash of the text without carriage returns)',
         case when f.fn is not null and (select md5(replace(prosrc, chr(13), '')) = f.want from pg_proc where oid = f.fn) then 'PASS' else 'FAIL' end,
         'body hash ' || coalesce((select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = f.fn), 'missing') || ' (expected ' || f.want || ')' from f
  union all
  select 50, 'tables are untouched in structure: living_memberships / living_flat_claims / living_water_readings exist, FORCE RLS off',
         case when to_regclass('public.living_memberships') is not null and to_regclass('public.living_flat_claims') is not null and to_regclass('public.living_water_readings') is not null
                   and not (select bool_or(relforcerowsecurity) from pg_class where oid in (to_regclass('public.living_memberships'), to_regclass('public.living_flat_claims'), to_regclass('public.living_water_readings'))) then 'PASS' else 'FAIL' end,
         'catalogue check'
)
select 0 as seq, 'OVERALL NXP-020..023 VERDICT' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status,
       (select count(*) from checks where status = 'PASS')::text || ' passed, ' || (select count(*) from checks where status = 'FAIL')::text || ' failed' as detail
union all select seq, name, status, detail from checks order by seq;
