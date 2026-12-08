-- D1.2 (per-account AI usage controls) POST-DEPLOYMENT VERIFICATION. READ-ONLY (one SELECT; catalogue reads and counts only; changes nothing).
-- FIRST row = overall verdict. A missing object produces FAIL, never a silent pass. Function bodies are checked by EXACT hash of the text without
-- carriage returns. Run with the session time zone on UTC. Expected BEFORE the migration: FAIL (objects absent). Expected AFTER: PASS.
-- Written for migration 20261203110000_chess_ai_usage_controls.sql REVISION 2 (SHA-256 d09086110bd56a5c182b60be7a86011eba8831e92501796cbb57c1e8d51dcbb1).
-- Both functions use an EMPTY search_path (set search_path = ''); this script verifies exactly that, and the exact body hashes of revision 2.
with o as (
  select to_regclass('public.chess_ai_requests') t,
         to_regprocedure('public.chess_ai_begin(uuid,text,text,integer,integer,integer,integer,integer,integer,integer)') b,
         to_regprocedure('public.chess_ai_finish(uuid,text,integer,integer)') f
),
fn(seq, name, oid, want) as (select 1, 'chess_ai_begin', b, 'd266c6de494a64499271fe6e1e72ccc0' from o union all select 2, 'chess_ai_finish', f, '69979b0581a6b5ef36efa46938b74fad' from o),
checks(seq, name, status, detail) as (
  select 10, 'chess_ai_requests, chess_ai_begin and chess_ai_finish exist', case when t is not null and b is not null and f is not null then 'PASS' else 'FAIL' end,
         'table=' || (t is not null) || ' begin=' || (b is not null) || ' finish=' || (f is not null) from o
  union all
  select 20, 'chess_ai_requests: RLS on, FORCE off, no policy', case when t is not null and (select relrowsecurity and not relforcerowsecurity from pg_class where oid = t) and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'chess_ai_requests') = 0 then 'PASS' else 'FAIL' end,
         coalesce((select 'rls=' || relrowsecurity || ' force=' || relforcerowsecurity from pg_class where oid = t), 'missing') || ' policies=' || (select count(*) from pg_policies where schemaname = 'public' and tablename = 'chess_ai_requests') from o
  union all
  select 30, 'anon and authenticated hold NO privilege on chess_ai_requests (any of SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER)',
         case when t is not null and not has_table_privilege('anon', t, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') and not has_table_privilege('authenticated', t, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then 'PASS' else 'FAIL' end, '' from o
  union all
  select 40, 'service_role holds each of SELECT, INSERT, UPDATE and DELETE on chess_ai_requests (checked separately)',
         case when t is not null and has_table_privilege('service_role', t, 'SELECT') and has_table_privilege('service_role', t, 'INSERT') and has_table_privilege('service_role', t, 'UPDATE') and has_table_privilege('service_role', t, 'DELETE') then 'PASS' else 'FAIL' end, '' from o
  union all
  select 50 + fn.seq, fn.name || ': NOT executable by anon, authenticated or PUBLIC; executable by service_role',
         case when fn.oid is not null and not has_function_privilege('anon', fn.oid, 'EXECUTE') and not has_function_privilege('authenticated', fn.oid, 'EXECUTE')
                   and not exists (select 1 from pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a2 where p2.oid = fn.oid and a2.grantee = 0 and a2.privilege_type = 'EXECUTE')
                   and has_function_privilege('service_role', fn.oid, 'EXECUTE') then 'PASS' else 'FAIL' end,
         case when fn.oid is null then 'function missing' else 'anon=' || has_function_privilege('anon', fn.oid, 'EXECUTE') || ' authenticated=' || has_function_privilege('authenticated', fn.oid, 'EXECUTE') || ' service_role=' || has_function_privilege('service_role', fn.oid, 'EXECUTE') end
  from fn
  union all
  select 60 + fn.seq, fn.name || ': SECURITY DEFINER, search_path exactly empty (revision 2), owner = table owner',
         case when fn.oid is not null and (select prosecdef and coalesce(proconfig, '{}'::text[]) = array['search_path=""'] and proowner = (select relowner from pg_class where oid = (select t from o)) from pg_proc where oid = fn.oid) then 'PASS' else 'FAIL' end,
         coalesce((select 'secdef=' || prosecdef || ' config=' || coalesce(proconfig::text, 'none') || ' owner=' || pg_get_userbyid(proowner) from pg_proc where oid = fn.oid), 'function missing')
  from fn
  union all
  select 70 + fn.seq, fn.name || ': body is EXACTLY the approved body (hash of the text without carriage returns)',
         case when fn.oid is not null and (select md5(replace(prosrc, chr(13), '')) = fn.want from pg_proc where oid = fn.oid) then 'PASS' else 'FAIL' end,
         'body hash ' || coalesce((select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = fn.oid), 'missing') || ' (expected ' || fn.want || ')'
  from fn
  union all
  select 80, 'INFO: SQL session time zone', case when current_setting('TimeZone') = 'UTC' then 'INFO' else 'FAIL' end, current_setting('TimeZone')
  union all
  select 81, 'INFO: chess_ai_requests rows (changes with normal use)', 'INFO', case when t is not null then (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.chess_ai_requests', false, true, '')))[1]::text else 'table missing' end from o
)
select 0 as seq, 'OVERALL D1.2 VERDICT' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status,
       (select count(*) from checks where status = 'PASS')::text || ' passed, ' || (select count(*) from checks where status = 'FAIL')::text || ' failed' as detail
union all select seq, name, status, detail from checks order by seq;
