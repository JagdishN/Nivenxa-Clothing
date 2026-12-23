-- D1.1A POST-DEPLOYMENT VERIFICATION — READ-ONLY (one SELECT; reads the catalogue and counts rows; changes nothing).
-- Run in the Supabase SQL editor after the D1.1A containment migration. It returns one result set; read it top to bottom.
--   * The FIRST row is the overall verdict: PASS only if every check passed. Any FAIL means stop and run the forward recovery or call for help.
--   * A missing table, function or policy produces FAIL, never a silent pass.
--   * Rows marked INFO are for comparison, not pass/fail. D1.1A does NOT include the classification audit table, triggers or correction
--     function (that is D1.1B) and D1.2 objects (chess_ai_requests, chess_ai_begin/finish): their absence is expected here.
-- Live behaviour (what an anonymous visitor can actually do through the public API) is checked separately by post-deploy-probes.cjs.
with o as (
  select to_regclass('public.chess_profiles') cp, to_regclass('public.chess_ai_rate_limits') rl, to_regclass('public.puzzles') pz,
         to_regprocedure('public.chess_ai_rate_limit_increment(uuid,int,int)') fn
),
checks(seq, name, status, detail) as (
  -- 10 existence
  select 10, 'required tables and function exist', case when cp is not null and rl is not null and pz is not null and fn is not null then 'PASS' else 'FAIL' end,
         'chess_profiles=' || (cp is not null) || ' chess_ai_rate_limits=' || (rl is not null) || ' puzzles=' || (pz is not null) || ' rate_limit_function=' || (fn is not null) from o
  union all
  -- 20 RLS
  select 20, 'row level security is ON for chess_profiles, chess_ai_rate_limits and puzzles',
         case when coalesce((select relrowsecurity from pg_class where oid = cp), false) and coalesce((select relrowsecurity from pg_class where oid = rl), false) and coalesce((select relrowsecurity from pg_class where oid = pz), false) then 'PASS' else 'FAIL' end,
         'profiles=' || coalesce((select relrowsecurity from pg_class where oid = cp)::text, 'missing') || ' rate_limits=' || coalesce((select relrowsecurity from pg_class where oid = rl)::text, 'missing') || ' puzzles=' || coalesce((select relrowsecurity from pg_class where oid = pz)::text, 'missing') from o
  union all
  -- 30 exact policy definitions
  select 30, 'chess_profiles has exactly one policy: chess_profiles_select_own (SELECT, authenticated, own row only)',
         case when (select count(*) from pg_policies where schemaname = 'public' and tablename = 'chess_profiles') = 1
                   and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'chess_profiles' and policyname = 'chess_profiles_select_own' and cmd = 'SELECT' and roles = '{authenticated}'::name[] and qual ~ 'auth\.uid\(\)' and qual ~ 'user_id' and with_check is null)
              then 'PASS' else 'FAIL' end,
         coalesce((select string_agg(policyname || ' ' || cmd || ' ' || roles::text || ' ' || coalesce(qual, ''), ' | ') from pg_policies where schemaname = 'public' and tablename = 'chess_profiles'), 'no policy')
  union all
  select 31, 'chess_ai_rate_limits has no policy',
         case when (select count(*) from pg_policies where schemaname = 'public' and tablename = 'chess_ai_rate_limits') = 0 then 'PASS' else 'FAIL' end,
         (select count(*) from pg_policies where schemaname = 'public' and tablename = 'chess_ai_rate_limits')::text || ' policies'
  union all
  select 32, 'puzzles has exactly one policy: puzzles_public_read (SELECT, anon + authenticated, true)',
         case when (select count(*) from pg_policies where schemaname = 'public' and tablename = 'puzzles') = 1
                   and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'puzzles' and policyname = 'puzzles_public_read' and cmd = 'SELECT' and roles @> '{anon,authenticated}'::name[] and cardinality(roles) = 2 and qual = 'true' and with_check is null)
              then 'PASS' else 'FAIL' end,
         coalesce((select string_agg(policyname || ' ' || cmd || ' ' || roles::text || ' ' || coalesce(qual, ''), ' | ') from pg_policies where schemaname = 'public' and tablename = 'puzzles'), 'no policy')
  union all
  -- 40 effective privileges: no unauthorised client access (a list means ANY of them, which is what a prohibition needs)
  select 40, 'anon holds NO privilege on chess_profiles or chess_ai_rate_limits',
         case when coalesce(not has_table_privilege('anon', cp, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') and not has_table_privilege('anon', rl, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'), false) then 'PASS' else 'FAIL' end, '' from o
  union all
  select 41, 'authenticated: chess_profiles SELECT only (no write, no truncate, no references, no trigger); chess_ai_rate_limits nothing',
         case when coalesce(has_table_privilege('authenticated', cp, 'SELECT') and not has_table_privilege('authenticated', cp, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') and not has_table_privilege('authenticated', rl, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'), false) then 'PASS' else 'FAIL' end, '' from o
  union all
  select 42, 'puzzles: guests (anon) and signed-in users can SELECT; neither can write, truncate, reference or add triggers',
         case when coalesce(has_table_privilege('anon', pz, 'SELECT') and has_table_privilege('authenticated', pz, 'SELECT') and not has_table_privilege('anon', pz, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') and not has_table_privilege('authenticated', pz, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'), false) then 'PASS' else 'FAIL' end, '' from o
  union all
  -- 50 server-side access: EACH of SELECT, INSERT, UPDATE, DELETE checked independently
  select 50 + x.n, 'service_role holds each of SELECT, INSERT, UPDATE and DELETE on ' || x.label,
         case when coalesce(has_table_privilege('service_role', x.oid, 'SELECT') and has_table_privilege('service_role', x.oid, 'INSERT') and has_table_privilege('service_role', x.oid, 'UPDATE') and has_table_privilege('service_role', x.oid, 'DELETE'), false) then 'PASS' else 'FAIL' end,
         'S=' || coalesce(has_table_privilege('service_role', x.oid, 'SELECT')::text, '?') || ' I=' || coalesce(has_table_privilege('service_role', x.oid, 'INSERT')::text, '?') || ' U=' || coalesce(has_table_privilege('service_role', x.oid, 'UPDATE')::text, '?') || ' D=' || coalesce(has_table_privilege('service_role', x.oid, 'DELETE')::text, '?')
  from (select 1 n, 'chess_profiles' label, cp oid from o union all select 2, 'chess_ai_rate_limits', rl from o union all select 3, 'puzzles', pz from o) x
  union all
  -- 60 the rate-limit function
  select 60, 'rate-limit function: NOT executable by anon, authenticated or PUBLIC; executable by service_role',
         case when fn is not null and not has_function_privilege('anon', fn, 'EXECUTE') and not has_function_privilege('authenticated', fn, 'EXECUTE')
                   and not exists (select 1 from pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a where p2.oid = fn and a.grantee = 0 and a.privilege_type = 'EXECUTE')
                   and has_function_privilege('service_role', fn, 'EXECUTE') then 'PASS' else 'FAIL' end,
         case when fn is null then 'function missing' else 'anon=' || has_function_privilege('anon', fn, 'EXECUTE') || ' authenticated=' || has_function_privilege('authenticated', fn, 'EXECUTE') || ' service_role=' || has_function_privilege('service_role', fn, 'EXECUTE') end from o
  union all
  select 61, 'rate-limit function is SECURITY DEFINER with an EMPTY search_path',
         case when fn is not null and (select prosecdef and coalesce(proconfig, '{}'::text[]) @> array['search_path=""'] from pg_proc where oid = fn) then 'PASS' else 'FAIL' end,
         coalesce((select 'secdef=' || prosecdef || ' config=' || coalesce(proconfig::text, 'none') from pg_proc where oid = fn), 'function missing') from o
  union all
  select 62, 'rate-limit function owner = owner of chess_ai_rate_limits (so it keeps working with RLS on)',
         case when fn is not null and rl is not null and (select proowner from pg_proc where oid = fn) = (select relowner from pg_class where oid = rl) then 'PASS' else 'FAIL' end,
         coalesce((select pg_get_userbyid(proowner) from pg_proc where oid = fn), 'function missing') || ' / ' || coalesce((select pg_get_userbyid(relowner) from pg_class where oid = rl), 'table missing') from o
  union all
  -- 70 informational context
  select 70, 'INFO: SQL session time zone (data fingerprints below are only comparable when this is UTC)', case when current_setting('TimeZone') = 'UTC' then 'INFO' else 'FAIL' end, current_setting('TimeZone')
  union all
  select 71, 'INFO: D1.1B objects present (expected FALSE until D1.1B is separately approved and applied)', 'INFO',
         (to_regclass('public.chess_profile_classification_log') is not null)::text || ' / D1.2 chess_ai_requests present: ' || (to_regclass('public.chess_ai_requests') is not null)::text
  union all
  -- 80 data preservation. Compare with the snapshot taken immediately before the release. chess_ai_rate_limits changes with normal use
  -- (and chess_profiles when someone consents), so a difference there after the migration can be legitimate activity: judge it by the clock.
  select 80, 'INFO: chess_profiles rows / fingerprint (UTC)', 'INFO',
         (select count(*) from public.chess_profiles)::text || ' rows, md5 ' || (select md5(coalesce(string_agg(t::text, '|' order by t.user_id), '')) from public.chess_profiles t)
  union all
  select 81, 'INFO: puzzles rows / fingerprint (UTC)', 'INFO',
         (select count(*) from public.puzzles)::text || ' rows, md5 ' || (select md5(coalesce(string_agg(t::text, '|' order by t.lichess_puzzle_id), '')) from public.puzzles t)
  union all
  select 82, 'INFO: chess_ai_rate_limits rows (changes with normal use; compare the count only)', 'INFO', (select count(*) from public.chess_ai_rate_limits)::text || ' rows'
)
select 0 as seq, 'OVERALL D1.1A VERDICT' as check_name,
       case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status,
       (select count(*) from checks where status = 'PASS')::text || ' passed, ' || (select count(*) from checks where status = 'FAIL')::text || ' failed' as detail
union all
select seq, name, status, detail from checks
order by seq;
