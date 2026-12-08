-- NXP-018 FORWARD RECOVERY (revision 2) — NOT a migration. Use ONLY after the NXP-018 correction has been applied and a legitimate Living flow
-- breaks (for example flat owners get "permission denied" when writing a note or raising a dispute). It restores EXECUTE for signed-in users and
-- the server and enforces the SAME invariants as the correction: it first requires the EXACT corrected function bodies (by hash, carriage
-- returns ignored), the exact ownership helper, ownership, SECURITY DEFINER, an empty search_path, RLS configuration and the exact captured
-- policies, and only then re-grants. It NEVER grants anon or PUBLIC, never restores or accepts a vulnerable or modified body, and aborts and
-- changes nothing if any invariant fails. Idempotent. One transaction. Touches no rows, no policy and no function body.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
declare
  fns oid[];
  f oid;
begin
  if to_regprocedure('public.living_raise_dispute(uuid,text)') is null or to_regprocedure('public.living_set_reading_note(uuid,text)') is null or to_regprocedure('public.living_owner_flat_id()') is null
     or to_regclass('public.living_water_readings') is null or to_regclass('public.living_memberships') is null then raise exception 'a required object is missing: aborting'; end if;
  fns := array['public.living_raise_dispute(uuid,text)'::regprocedure::oid, 'public.living_set_reading_note(uuid,text)'::regprocedure::oid];
  if (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = fns[1]) <> 'eb81b364780ce1d7f1fe8d533ebac998' then raise exception 'living_raise_dispute is not exactly the corrected body: aborting (recovery never restores or accepts another body)'; end if;
  if (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = fns[2]) <> '07a5a38d56667b33699a8ce036605ff5' then raise exception 'living_set_reading_note is not exactly the corrected body: aborting (recovery never restores or accepts another body)'; end if;
  if (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = 'public.living_owner_flat_id()'::regprocedure) <> 'bdaf737c9052f45f9baa16ae2c2f18a0' then raise exception 'living_owner_flat_id() is not exactly the known body: aborting'; end if;
  foreach f in array fns loop
    if not (select prosecdef from pg_proc where oid = f) then raise exception '% is not SECURITY DEFINER: aborting', f::regprocedure; end if;
    if not (select coalesce(proconfig, '{}'::text[]) = array['search_path=""'] from pg_proc where oid = f) then raise exception '% does not have exactly an empty search_path: aborting', f::regprocedure; end if;
    if (select proowner from pg_proc where oid = f) is distinct from (select relowner from pg_class where oid = 'public.living_water_readings'::regclass) then raise exception '% has a different owner than the readings table: aborting', f::regprocedure; end if;
  end loop;
  if not (select relrowsecurity and not relforcerowsecurity from pg_class where oid = 'public.living_water_readings'::regclass) or (select relforcerowsecurity from pg_class where oid = 'public.living_memberships'::regclass) then raise exception 'RLS configuration is not as expected (RLS on / FORCE off): aborting'; end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'living_water_readings') <> 2
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'living_water_readings' and md5(concat_ws('|', policyname, cmd, permissive, roles::text, coalesce(qual, ''), coalesce(with_check, ''))) = '4880e55f96eff3cc19fc62a6089519ca')
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'living_water_readings' and md5(concat_ws('|', policyname, cmd, permissive, roles::text, coalesce(qual, ''), coalesce(with_check, ''))) = '2963bf2b3591ca66c046db678d3f764d') then
    raise exception 'the policies on living_water_readings are not exactly the captured definitions: aborting';
  end if;
end $$;

revoke all on function public.living_raise_dispute(uuid, text), public.living_set_reading_note(uuid, text) from public, anon;
grant execute on function public.living_raise_dispute(uuid, text), public.living_set_reading_note(uuid, text) to authenticated, service_role;

do $$
declare
  fns oid[] := array['public.living_raise_dispute(uuid,text)'::regprocedure::oid, 'public.living_set_reading_note(uuid,text)'::regprocedure::oid];
  f oid;
begin
  foreach f in array fns loop
    if has_function_privilege('anon', f, 'EXECUTE') or exists (select 1 from pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a where p2.oid = f and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
      raise exception 'recovery would leave % executable by anon or PUBLIC: aborting', f::regprocedure; end if;
    if not has_function_privilege('authenticated', f, 'EXECUTE') or not has_function_privilege('service_role', f, 'EXECUTE') then raise exception 'recovery could not restore EXECUTE on %: aborting', f::regprocedure; end if;
  end loop;
end $$;

commit;
