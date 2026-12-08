-- NXP-020..023 FORWARD RECOVERY: NOT a migration. Use ONLY after the hardening has been applied and a legitimate Living flow breaks with "permission denied"
-- (for example an admin cannot approve a claim). It requires the EXACT corrected bodies (by hash, carriage returns ignored), SECURITY DEFINER and an empty
-- search_path, and only then re-grants EXECUTE to signed-in users and the server. It NEVER grants anon or PUBLIC, never restores or accepts a previous or modified
-- body, and aborts and changes nothing if any invariant fails. Touches no rows, no table, no policy and no function body. Idempotent. One transaction.
-- If a corrected body itself misbehaves, the remedy is a NEW reviewed corrective migration, not a revert to the NULL-unsafe bodies.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
declare
  r record;
  f oid;
begin
  for r in select * from (values
      ('public.living_approve_claim(uuid)',             '022106268c9848d3c67de25e0bfc15ac'),
      ('public.living_reject_claim(uuid)',              '0612dd76aec8fe775a259f6c5ecc31ef'),
      ('public.living_resolve_dispute(uuid,text,text)', '0d7af045178273f064e3427af1bb1a38'),
      ('public.living_record_consent(text)',            '2fab3016b0be4fd676d61b7d9225abb7')
    ) as t(sig, want) loop
    f := to_regprocedure(r.sig)::oid;
    if f is null then raise exception 'a required function is missing: %', r.sig; end if;
    if (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = f) <> r.want then raise exception '% is not exactly the corrected body: aborting', r.sig; end if;
    if not (select prosecdef from pg_proc where oid = f) then raise exception '% is not SECURITY DEFINER: aborting', r.sig; end if;
    if not (select coalesce(proconfig, '{}'::text[]) = array['search_path=""'] from pg_proc where oid = f) then raise exception '% does not have exactly an empty search_path: aborting', r.sig; end if;
  end loop;
end $$;

revoke all on function public.living_approve_claim(uuid), public.living_reject_claim(uuid), public.living_resolve_dispute(uuid, text, text), public.living_record_consent(text) from public, anon;
grant execute on function public.living_approve_claim(uuid), public.living_reject_claim(uuid), public.living_resolve_dispute(uuid, text, text), public.living_record_consent(text) to authenticated, service_role;

do $$
declare
  fns oid[] := array['public.living_approve_claim(uuid)'::regprocedure::oid, 'public.living_reject_claim(uuid)'::regprocedure::oid,
                     'public.living_resolve_dispute(uuid,text,text)'::regprocedure::oid, 'public.living_record_consent(text)'::regprocedure::oid];
  f oid;
begin
  foreach f in array fns loop
    if has_function_privilege('anon', f, 'EXECUTE') or exists (select 1 from pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a where p2.oid = f and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
      raise exception 'recovery would leave % executable by anon or PUBLIC: aborting', f::regprocedure; end if;
    if not has_function_privilege('authenticated', f, 'EXECUTE') or not has_function_privilege('service_role', f, 'EXECUTE') then raise exception 'recovery could not restore EXECUTE for %: aborting', f::regprocedure; end if;
  end loop;
end $$;

commit;
