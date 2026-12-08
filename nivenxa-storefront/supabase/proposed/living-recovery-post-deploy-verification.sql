-- LIVING RECOVERY (atomic publication, revision 2): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT; catalogue reads and counts only; changes nothing, returns no names, amounts or text.
-- FIRST row = overall verdict. A missing object produces FAIL, never a silent pass. A SQL error is a FAILED verification, not a pass. Function bodies are checked by the EXACT hash of
-- their text with carriage returns removed. Run after 20261208100000_living_recovery_atomic_publication.sql, with the session time zone on UTC.
with o as (
  select to_regprocedure('public.living_publish_period(uuid)') f, to_regprocedure('public.living_guard_recovery_consumption()') g, to_regclass('public.living_maintenance_months') t
),
checks(seq, name, status, detail) as (
  select 10, 'the period table, the publication function and the guard function exist', case when f is not null and g is not null and t is not null then 'PASS' else 'FAIL' end,
         'function=' || (f is not null) || ' guard=' || (g is not null) || ' table=' || (t is not null) from o
  union all
  select 20, 'recovery_consumption: text, NOT NULL, default the SAFE legacy value, CHECK allows only the two values',
         case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'living_maintenance_months' and column_name = 'recovery_consumption' and data_type = 'text' and is_nullable = 'NO' and column_default like '''at_draft_start''%')
                   and exists (select 1 from pg_constraint where conrelid = 'public.living_maintenance_months'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%at_draft_start%at_publication%') then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'living_publish_period: SECURITY INVOKER with exactly an empty search_path',
         case when f is not null and not (select prosecdef from pg_proc where oid = f) and (select coalesce(proconfig, '{}'::text[]) = array['search_path=""'] from pg_proc where oid = f) then 'PASS' else 'FAIL' end, '' from o
  union all
  select 40, 'living_publish_period: NOT executable by anon or PUBLIC; executable by authenticated and service_role',
         case when f is not null and not has_function_privilege('anon', f, 'EXECUTE')
                   and not exists (select 1 from pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a2 where p2.oid = f and a2.grantee = 0 and a2.privilege_type = 'EXECUTE')
                   and has_function_privilege('authenticated', f, 'EXECUTE') and has_function_privilege('service_role', f, 'EXECUTE') then 'PASS' else 'FAIL' end,
         case when f is null then 'function missing' else 'anon=' || has_function_privilege('anon', f, 'EXECUTE') || ' authenticated=' || has_function_privilege('authenticated', f, 'EXECUTE') || ' service_role=' || has_function_privilege('service_role', f, 'EXECUTE') end from o
  union all
  select 50, 'living_publish_period: body is EXACTLY the approved revision-2 text', case when f is not null and (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = f) = '199621e61f8e349ded35f7dc47e99beb' then 'PASS' else 'FAIL' end, '' from o
  union all
  select 60, 'guard function: body is EXACTLY the approved text, SECURITY INVOKER, empty search_path, not callable by anon, authenticated or PUBLIC',
         case when g is not null and (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = g) = 'e1cc0c4f16c6db7be7174bae25f98d7e'
                   and not (select prosecdef from pg_proc where oid = g) and (select coalesce(proconfig, '{}'::text[]) = array['search_path=""'] from pg_proc where oid = g)
                   and not has_function_privilege('anon', g, 'EXECUTE') and not has_function_privilege('authenticated', g, 'EXECUTE') then 'PASS' else 'FAIL' end, '' from o
  union all
  select 70, 'the immutability trigger exists, is enabled, and is a BEFORE UPDATE row trigger on recovery_consumption',
         case when exists (select 1 from pg_trigger tg where tg.tgrelid = 'public.living_maintenance_months'::regclass and tg.tgname = 'living_recovery_consumption_immutable' and not tg.tgisinternal and tg.tgenabled = 'O'
                             and tg.tgtype & 1 = 1 and tg.tgtype & 2 = 2 and tg.tgtype & 16 = 16 and tg.tgfoid = 'public.living_guard_recovery_consumption()'::regprocedure) then 'PASS' else 'FAIL' end, ''
  union all
  select 75, 'the publish guard trigger exists, is enabled, and calls the approved guard function (body hash c187ff9f81560457b4cf86dc8ded0c77): a corrected draft cannot be published by a direct status update',
         case when exists (select 1 from pg_trigger tg where tg.tgrelid = 'public.living_maintenance_months'::regclass and tg.tgname = 'living_recovery_publish_guard' and not tg.tgisinternal and tg.tgenabled = 'O' and tg.tgfoid = 'public.living_guard_direct_publication()'::regprocedure
                             and (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = tg.tgfoid) = 'c187ff9f81560457b4cf86dc8ded0c77') then 'PASS' else 'FAIL' end, ''
  union all
  select 80, 'every period carries a valid marker; counts by marker (legacy rows must be at_draft_start)',
         case when t is not null and (select count(*) from public.living_maintenance_months where recovery_consumption not in ('at_draft_start', 'at_publication')) = 0 then 'PASS' else 'FAIL' end,
         'at_draft_start=' || (select count(*) from public.living_maintenance_months where recovery_consumption = 'at_draft_start') || ' at_publication=' || (select count(*) from public.living_maintenance_months where recovery_consumption = 'at_publication') from o
  union all
  select 90, 'no PUBLISHED period is marked at_publication before the corrected application has been deployed (informational: expected 0 until it is)', 'INFO',
         'published_at_publication=' || (select count(*) from public.living_maintenance_months where status = 'published' and recovery_consumption = 'at_publication')
)
select case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, 'OVERALL: every check below must be PASS (INFO rows are not verdicts)' as check_name, '' as detail, 0 as seq
union all select status, name, detail, seq from checks order by seq;
