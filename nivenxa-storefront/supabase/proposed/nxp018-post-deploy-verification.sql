-- NXP-018 POST-DEPLOYMENT VERIFICATION (revision 2) — READ-ONLY (one SELECT; catalogue reads and counts only; changes nothing).
-- Run in the Supabase SQL editor. FIRST row = overall verdict. A missing function produces FAIL, never a silent pass. A SQL error is a FAILED
-- verification, not a pass. Function bodies are checked by EXACT hash of the text with carriage returns removed (a body that only mentions
-- NXP-018 does not pass). Run with the session time zone on UTC (see the instructions).
-- Live behaviour for anonymous callers is checked separately through the public API (read-only probe).
with o as (
  select to_regprocedure('public.living_raise_dispute(uuid,text)') a, to_regprocedure('public.living_set_reading_note(uuid,text)') b,
         to_regprocedure('public.living_owner_flat_id()') h, to_regclass('public.living_water_readings') t, to_regclass('public.living_memberships') m
),
f(seq, name, fn, want) as (select 1, 'living_raise_dispute', a, 'eb81b364780ce1d7f1fe8d533ebac998' from o union all select 2, 'living_set_reading_note', b, '07a5a38d56667b33699a8ce036605ff5' from o),
checks(seq, name, status, detail) as (
  select 10, 'both functions, the ownership helper and the two tables exist', case when a is not null and b is not null and h is not null and t is not null and m is not null then 'PASS' else 'FAIL' end,
         'raise=' || (a is not null) || ' note=' || (b is not null) || ' helper=' || (h is not null) || ' readings=' || (t is not null) || ' memberships=' || (m is not null) from o
  union all
  select 20 + f.seq, f.name || ': NOT executable by anon or PUBLIC; executable by authenticated and service_role',
         case when f.fn is not null and not has_function_privilege('anon', f.fn, 'EXECUTE')
                   and not exists (select 1 from pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a2 where p2.oid = f.fn and a2.grantee = 0 and a2.privilege_type = 'EXECUTE')
                   and has_function_privilege('authenticated', f.fn, 'EXECUTE') and has_function_privilege('service_role', f.fn, 'EXECUTE') then 'PASS' else 'FAIL' end,
         case when f.fn is null then 'function missing' else 'anon=' || has_function_privilege('anon', f.fn, 'EXECUTE') || ' authenticated=' || has_function_privilege('authenticated', f.fn, 'EXECUTE') || ' service_role=' || has_function_privilege('service_role', f.fn, 'EXECUTE') end
  from f
  union all
  select 30 + f.seq, f.name || ': SECURITY DEFINER, exactly an empty search_path, same owner as living_water_readings',
         case when f.fn is not null and (select prosecdef and coalesce(proconfig, '{}'::text[]) = array['search_path=""'] and proowner = (select relowner from pg_class where oid = (select t from o)) from pg_proc where oid = f.fn) then 'PASS' else 'FAIL' end,
         coalesce((select 'secdef=' || prosecdef || ' config=' || coalesce(proconfig::text, 'none') || ' owner=' || pg_get_userbyid(proowner) from pg_proc where oid = f.fn), 'function missing')
  from f
  union all
  select 40 + f.seq, f.name || ': body is EXACTLY the approved corrected body (hash of the text without carriage returns)',
         case when f.fn is not null and (select md5(replace(prosrc, chr(13), '')) = f.want from pg_proc where oid = f.fn) then 'PASS' else 'FAIL' end,
         'body hash ' || coalesce((select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = f.fn), 'missing') || ' (expected ' || f.want || ')'
  from f
  union all
  -- Check 43 is LIFECYCLE-AWARE since 17 Dec 2026 (R51A). NXP-018 itself never changes this helper; R51A later replaces its body with the reviewed
  -- schema-qualified one (empty search path, anon no longer executes it). Exactly two states pass: the known production body (as before), or R51A's
  -- reviewed body with the empty search path and anon refused. Anything else is a FAIL. The detail names the state.
  select 43, 'living_owner_flat_id(): body is exactly the known production body (before R51A), or exactly R51A''s reviewed body with an empty search path and no anon execute (after R51A)',
         case when h is not null and (select md5(replace(prosrc, chr(13), '')) = 'bdaf737c9052f45f9baa16ae2c2f18a0'
                                         or (md5(replace(prosrc, chr(13), '')) = '13b5e72a6474e0328b73a5284d543473' and proconfig = array['search_path=""'] and not has_function_privilege('anon', h, 'EXECUTE'))
                                       from pg_proc where oid = h) then 'PASS' else 'FAIL' end,
         coalesce((select case md5(replace(prosrc, chr(13), '')) when 'bdaf737c9052f45f9baa16ae2c2f18a0' then 'before R51A: ' when '13b5e72a6474e0328b73a5284d543473' then 'R51A: ' else 'unknown body: ' end
                          || md5(replace(prosrc, chr(13), '')) from pg_proc where oid = h), 'missing') from o
  union all
  select 50, 'readings table: RLS on, FORCE off; memberships table FORCE off',
         case when t is not null and m is not null and (select relrowsecurity and not relforcerowsecurity from pg_class where oid = t) and (select not relforcerowsecurity from pg_class where oid = m) then 'PASS' else 'FAIL' end, '' from o
  union all
  -- Check 51 is LIFECYCLE-AWARE since 18 Dec 2026 (the text as installed is in verification-history/nxp018-post-deploy-verification.as-installed.sql).
  -- The two readings policies must be EXACTLY one reviewed pair (name, command, permissive, roles, USING, WITH CHECK), consistent with the legacy helpers' state:
  --   NXP-018 (the captured production definitions): roles public, helpers called directly       -> helpers still executable by anon (before R51A)
  --   R46 installed (policy rewrite, helpers read once per statement): roles public, (SELECT ...) -> helpers still executable by anon (before R51A)
  --   R51A installed (least privilege): the R46 expressions, granted to authenticated only           -> helpers not executable by anon
  -- Any other definition, a third policy, a mix of two states, or a pair that disagrees with the helpers' state is a FAIL. The detail names the pair found.
  select 51, 'readings table policies are EXACTLY one reviewed pair for the installed lifecycle: the captured NXP-018 production definitions, R46''s rewrite, or R51A''s (R46 expressions, authenticated only)',
         case when (select count(*) from pg_policies where schemaname = 'public' and tablename = 'living_water_readings') <> 2 then 'FAIL'
              when (select string_agg(md5(concat_ws('|', policyname, cmd, permissive, roles::text, coalesce(qual, ''), coalesce(with_check, ''))), ',' order by policyname) from pg_policies where schemaname = 'public' and tablename = 'living_water_readings')
                   in ('4880e55f96eff3cc19fc62a6089519ca,2963bf2b3591ca66c046db678d3f764d', 'b5656af4230dafc3aa82f51dc9d1b3d5,970a1103d5398ee3d03f359382eb3e02')
                   and has_function_privilege('anon', h, 'EXECUTE') then 'PASS'
              when (select string_agg(md5(concat_ws('|', policyname, cmd, permissive, roles::text, coalesce(qual, ''), coalesce(with_check, ''))), ',' order by policyname) from pg_policies where schemaname = 'public' and tablename = 'living_water_readings')
                   = '064b8074f1a9cac0811062b8d1e1e1b4,34fe8a79c9187e56fb44b4e6ca016b36'
                   and not has_function_privilege('anon', h, 'EXECUTE') then 'PASS'
              else 'FAIL' end,
         case (select string_agg(md5(concat_ws('|', policyname, cmd, permissive, roles::text, coalesce(qual, ''), coalesce(with_check, ''))), ',' order by policyname) from pg_policies where schemaname = 'public' and tablename = 'living_water_readings')
              when '4880e55f96eff3cc19fc62a6089519ca,2963bf2b3591ca66c046db678d3f764d' then 'NXP-018 pair'
              when 'b5656af4230dafc3aa82f51dc9d1b3d5,970a1103d5398ee3d03f359382eb3e02' then 'R46 pair'
              when '064b8074f1a9cac0811062b8d1e1e1b4,34fe8a79c9187e56fb44b4e6ca016b36' then 'R51A pair'
              else 'unreviewed: ' || coalesce((select string_agg(policyname || ':' || md5(concat_ws('|', policyname, cmd, permissive, roles::text, coalesce(qual, ''), coalesce(with_check, ''))), ' ' order by policyname) from pg_policies where schemaname = 'public' and tablename = 'living_water_readings'), 'no policy') end
         || '; helper executable by anon: ' || has_function_privilege('anon', h, 'EXECUTE') from o
  union all
  select 60, 'INFO: SQL session time zone', case when current_setting('TimeZone') = 'UTC' then 'INFO' else 'FAIL' end, current_setting('TimeZone')
  union all
  select 61, 'INFO: readings / readings with a dispute / readings with an owner note (production on 3 Dec 2026: 112 / 0 / 0; changes only through real owner activity)', 'INFO',
         (select count(*) from public.living_water_readings)::text || ' / ' || (select count(*) from public.living_water_readings where dispute is not null)::text || ' / ' || (select count(*) from public.living_water_readings where owner_note is not null)::text
  union all
  select 62, 'INFO: readings fingerprint (UTC)', 'INFO', (select md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from public.living_water_readings t)
)
select 0 as seq, 'OVERALL NXP-018 VERDICT' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status,
       (select count(*) from checks where status = 'PASS')::text || ' passed, ' || (select count(*) from checks where status = 'FAIL')::text || ' failed' as detail
union all select seq, name, status, detail from checks order by seq;
