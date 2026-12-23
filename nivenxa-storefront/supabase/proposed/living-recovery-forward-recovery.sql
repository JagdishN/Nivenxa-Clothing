-- LIVING RECOVERY (revision 2): FORWARD RECOVERY. NOT a migration. Use ONLY after the atomic-publication migration has been applied and a legitimate publication breaks (for example administrators get "permission denied for function living_publish_period",
-- or the guard trigger was disabled by mistake). It restores EXECUTE for signed-in users and the server and re-enables the guard trigger, but ONLY after confirming the function bodies are EXACTLY the approved text (by hash, carriage returns ignored), the
-- functions are SECURITY INVOKER with an empty search_path, and the marker column is intact. It NEVER grants anon or PUBLIC, never accepts a modified body, aborts and changes nothing if any invariant fails, touches no row, no policy and no function body. Idempotent. One transaction.
-- It does NOT undo anything the migration did: there is nothing to undo safely (dropping the marker column would lose which periods consume at publication). To stop using the function, redeploy the previous application; see Recovery-Rollout-Notes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if to_regprocedure('public.living_publish_period(uuid)') is null or to_regprocedure('public.living_guard_recovery_consumption()') is null or to_regclass('public.living_maintenance_months') is null then raise exception 'a required object is missing: aborting'; end if;
  if (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = 'public.living_publish_period(uuid)'::regprocedure) <> '199621e61f8e349ded35f7dc47e99beb' then raise exception 'living_publish_period is not exactly the approved body: aborting (recovery never accepts another body)'; end if;
  if (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = 'public.living_guard_recovery_consumption()'::regprocedure) <> 'e1cc0c4f16c6db7be7174bae25f98d7e' then raise exception 'the guard function is not exactly the approved body: aborting'; end if;
  if (select prosecdef from pg_proc where oid = 'public.living_publish_period(uuid)'::regprocedure) or (select prosecdef from pg_proc where oid = 'public.living_guard_recovery_consumption()'::regprocedure) then raise exception 'a recovery function is SECURITY DEFINER: aborting'; end if;
  if not (select coalesce(proconfig, '{}'::text[]) = array['search_path=""'] from pg_proc where oid = 'public.living_publish_period(uuid)'::regprocedure) then raise exception 'living_publish_period does not have exactly an empty search_path: aborting'; end if;
  if to_regprocedure('public.living_guard_direct_publication()') is null or (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = 'public.living_guard_direct_publication()'::regprocedure) <> 'c187ff9f81560457b4cf86dc8ded0c77' then raise exception 'the publish guard function is not exactly the approved body: aborting'; end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.living_maintenance_months'::regclass and tgname = 'living_recovery_publish_guard' and not tgisinternal and tgfoid = 'public.living_guard_direct_publication()'::regprocedure) then raise exception 'the publish guard trigger does not exist or points elsewhere: aborting (re-apply the migration instead)'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'living_maintenance_months' and column_name = 'recovery_consumption') then raise exception 'the recovery_consumption column is missing: aborting'; end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.living_maintenance_months'::regclass and tgname = 'living_recovery_consumption_immutable' and not tgisinternal and tgfoid = 'public.living_guard_recovery_consumption()'::regprocedure) then raise exception 'the guard trigger does not exist or points elsewhere: aborting (re-apply the migration instead)'; end if;
end $$;

revoke all on function public.living_publish_period(uuid) from public, anon;
grant execute on function public.living_publish_period(uuid) to authenticated, service_role;
alter table public.living_maintenance_months enable trigger living_recovery_consumption_immutable;
alter table public.living_maintenance_months enable trigger living_recovery_publish_guard;

do $$
declare f oid := 'public.living_publish_period(uuid)'::regprocedure;
begin
  if has_function_privilege('anon', f, 'EXECUTE') or exists (select 1 from pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a where p2.oid = f and a.grantee = 0 and a.privilege_type = 'EXECUTE') then raise exception 'recovery would leave the function executable by anon or PUBLIC: aborting'; end if;
  if not has_function_privilege('authenticated', f, 'EXECUTE') or not has_function_privilege('service_role', f, 'EXECUTE') then raise exception 'recovery could not restore EXECUTE: aborting'; end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.living_maintenance_months'::regclass and tgname = 'living_recovery_consumption_immutable' and tgenabled = 'O') then raise exception 'the guard trigger is not enabled: aborting'; end if;
end $$;

commit;
