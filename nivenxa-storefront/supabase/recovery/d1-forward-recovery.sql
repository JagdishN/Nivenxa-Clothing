-- D1.1A FORWARD RECOVERY — the preferred recovery mechanism. NOT a migration (kept outside supabase/migrations on purpose).
-- Use it if a legitimate flow breaks after the D1.1A containment migration. It restores what the APPLICATION needs (server access to the
-- three tables, server EXECUTE on the rate-limit function, guest and signed-in puzzle reading, signed-in own-profile reading) and then
-- enforces the SAME security invariants as the containment migration: it NEVER restores anonymous or signed-in-browser write access,
-- never reopens chess_profiles or chess_ai_rate_limits to anonymous callers, and never makes the rate-limit function callable by a
-- client role. If the end state would violate any invariant it aborts and changes nothing. Idempotent. One transaction.
-- Changes privileges, policies and row level security only; touches no rows and no function body.
--
-- Typical symptoms and what this fixes:
--   * server-side consent / rate-limit / puzzle-import calls fail with "permission denied"  -> service_role privileges re-granted
--   * guests or signed-in users cannot load puzzles                                           -> read policy and SELECT re-created
--   * a signed-in user cannot read their own chess profile                                    -> own-row read policy re-created
-- If the symptom is something else, do not widen access here: diagnose first (D1.1-Containment-Review.md, "If something breaks").

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Re-assert the closed state first, then restore only what the application needs.
alter table public.chess_profiles enable row level security;
alter table public.chess_ai_rate_limits enable row level security;
alter table public.puzzles enable row level security;
revoke all on table public.chess_profiles, public.chess_ai_rate_limits, public.puzzles from anon, authenticated;
revoke all on function public.chess_ai_rate_limit_increment(uuid, int, int) from public, anon, authenticated;

grant select, insert, update, delete on table public.chess_profiles to service_role;
grant select, insert, update, delete on table public.chess_ai_rate_limits to service_role;
grant select, insert, update, delete on table public.puzzles to service_role;
grant execute on function public.chess_ai_rate_limit_increment(uuid, int, int) to service_role;

-- The exact policy sets for these three tables are defined by the containment migration, so ANY other policy (a leftover, a stray
-- permissive one) is removed here before the expected ones are re-created.
do $$
declare pol record;
begin
  for pol in select tablename, policyname from pg_policies where schemaname = 'public' and tablename in ('chess_profiles', 'chess_ai_rate_limits', 'puzzles') loop
    execute format('drop policy %I on public.%I', pol.policyname, pol.tablename);
  end loop;
end $$;

grant select on table public.chess_profiles to authenticated;
create policy chess_profiles_select_own on public.chess_profiles for select to authenticated using ((select auth.uid()) = user_id);

grant select on table public.puzzles to anon, authenticated;
create policy puzzles_public_read on public.puzzles for select to anon, authenticated using (true);

-- Self-check: the same invariants as the containment migration. Any failure aborts and rolls back this whole script.
do $$
declare
  fn oid;
  v_tbl text;
  v_priv text;
begin
  fn := to_regprocedure('public.chess_ai_rate_limit_increment(uuid,int,int)');
  if fn is null then raise exception 'the rate-limit function does not exist: aborting'; end if;

  if not (select relrowsecurity from pg_class where oid = 'public.chess_profiles'::regclass) then raise exception 'chess_profiles RLS is off: aborting'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.chess_ai_rate_limits'::regclass) then raise exception 'chess_ai_rate_limits RLS is off: aborting'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.puzzles'::regclass) then raise exception 'puzzles RLS is off: aborting'; end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'chess_ai_rate_limits') <> 0 then raise exception 'chess_ai_rate_limits has a policy: aborting'; end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'chess_profiles') <> 1
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'chess_profiles' and policyname = 'chess_profiles_select_own'
                    and cmd = 'SELECT' and roles = '{authenticated}'::name[] and qual ~ 'auth\.uid\(\)' and qual ~ 'user_id' and with_check is null) then
    raise exception 'chess_profiles policy set is not exactly chess_profiles_select_own: aborting'; end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'puzzles') <> 1
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'puzzles' and policyname = 'puzzles_public_read'
                    and cmd = 'SELECT' and roles @> '{anon,authenticated}'::name[] and cardinality(roles) = 2 and qual = 'true' and with_check is null) then
    raise exception 'puzzles policy set is not exactly puzzles_public_read: aborting'; end if;

  if has_table_privilege('anon', 'public.chess_profiles', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_table_privilege('anon', 'public.chess_ai_rate_limits', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'recovery would leave anon access on chess_profiles or chess_ai_rate_limits: aborting';
  end if;
  if has_table_privilege('authenticated', 'public.chess_profiles', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_table_privilege('authenticated', 'public.chess_ai_rate_limits', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'recovery would leave authenticated write or rate-limit access: aborting';
  end if;
  if not has_table_privilege('authenticated', 'public.chess_profiles', 'SELECT') then raise exception 'authenticated cannot read chess_profiles: aborting'; end if;
  if has_table_privilege('anon', 'public.puzzles', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_table_privilege('authenticated', 'public.puzzles', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'recovery would leave a client write privilege on puzzles: aborting';
  end if;
  if not has_table_privilege('anon', 'public.puzzles', 'SELECT') or not has_table_privilege('authenticated', 'public.puzzles', 'SELECT') then
    raise exception 'puzzles are not readable by guests: aborting';
  end if;

  -- Each required service_role privilege checked independently (a list passes on any one of them).
  foreach v_tbl in array array['public.chess_profiles', 'public.chess_ai_rate_limits', 'public.puzzles'] loop
    foreach v_priv in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
      if not has_table_privilege('service_role', v_tbl, v_priv) then raise exception 'service_role lacks % on %: aborting', v_priv, v_tbl; end if;
    end loop;
  end loop;

  if has_function_privilege('anon', fn, 'EXECUTE') or has_function_privilege('authenticated', fn, 'EXECUTE')
     or exists (select 1 from pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a where p2.oid = fn and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
    raise exception 'the rate-limit function is executable by a client role or PUBLIC: aborting';
  end if;
  if not has_function_privilege('service_role', fn, 'EXECUTE') then raise exception 'service_role cannot execute the rate-limit function: aborting'; end if;
  if not (select prosecdef from pg_proc where oid = fn) then raise exception 'the rate-limit function is not SECURITY DEFINER: aborting'; end if;
  if not (select coalesce(proconfig, '{}'::text[]) @> array['search_path=""'] from pg_proc where oid = fn) then raise exception 'the rate-limit function does not have an empty search_path: aborting'; end if;
  if (select proowner from pg_proc where oid = fn) is distinct from (select relowner from pg_class where oid = 'public.chess_ai_rate_limits'::regclass) then
    raise exception 'the rate-limit function and its table have different owners: aborting';
  end if;
end $$;

commit;
