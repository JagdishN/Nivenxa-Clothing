-- D1.1A immediate database containment: chess_profiles, chess_ai_rate_limits, chess_ai_rate_limit_increment(), puzzles.
-- NOT APPLIED. Written for review; apply to production only after the owner approves this exact text.
--
-- WHAT IT DOES: closes the anonymous and signed-in-browser access the live database currently allows (row level security off, full
-- table privileges for the anon and authenticated roles on these three tables, EXECUTE on a SECURITY DEFINER function for everyone).
--   * chess_profiles:        RLS on; a signed-in user may READ ONLY their own row; no client role can write.
--   * chess_ai_rate_limits:  RLS on, no policy, no client privilege.
--   * chess_ai_rate_limit_increment(uuid,int,int): executable by service_role only; search_path fixed to empty (body schema-qualified).
--   * puzzles:               RLS on; guests and signed-in users keep read access; no client role can write.
-- WHAT IT DOES NOT DO: no insert, update, delete, truncate, copy or merge on existing data; no column, row, sequence, role or trigger
-- change; nothing in Chess, Living or Studio beyond the three tables and one function named above. The classification audit table,
-- protection triggers, correction function and consent workflow are NOT here: they are the separately approved D1.1B release.
-- Roles: anon = public key / guests; authenticated = signed-in browser session; service_role = the server's secret key (bypasses RLS).
-- Transaction: one. Any failure, including any assertion in section E, rolls back everything. Safe to re-run.

begin;

-- Fail fast instead of queuing behind a long-running statement (a queued ACCESS EXCLUSIVE lock would block the app's own queries).
set local lock_timeout = '5s';
set local statement_timeout = '60s';
-- Row text (used in the data fingerprints below) must not depend on the session time zone.
set local timezone = 'UTC';

-- ── 0. Preconditions: the objects this migration changes must exist as expected ──
do $$
begin
  if to_regclass('public.chess_profiles') is null then raise exception 'precondition: public.chess_profiles does not exist'; end if;
  if to_regclass('public.chess_ai_rate_limits') is null then raise exception 'precondition: public.chess_ai_rate_limits does not exist'; end if;
  if to_regclass('public.puzzles') is null then raise exception 'precondition: public.puzzles does not exist'; end if;
  if to_regprocedure('public.chess_ai_rate_limit_increment(uuid,int,int)') is null then raise exception 'precondition: chess_ai_rate_limit_increment(uuid,int,int) does not exist'; end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') or not exists (select 1 from pg_roles where rolname = 'authenticated') or not exists (select 1 from pg_roles where rolname = 'service_role') then
    raise exception 'precondition: Supabase roles anon/authenticated/service_role are missing';
  end if;
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'chess_profiles'
        and column_name in ('user_id', 'account_type', 'consent_at', 'consent_policy_version')) <> 4 then
    raise exception 'precondition: public.chess_profiles does not have the expected columns';
  end if;
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'chess_ai_rate_limits'
        and column_name in ('user_id', 'window_start', 'request_count')) <> 3 then
    raise exception 'precondition: public.chess_ai_rate_limits does not have the expected columns';
  end if;
  if not (select prosecdef from pg_proc where oid = to_regprocedure('public.chess_ai_rate_limit_increment(uuid,int,int)')) then
    raise exception 'precondition: chess_ai_rate_limit_increment is not SECURITY DEFINER as expected';
  end if;
  -- The function runs as its owner and must keep bypassing RLS on the rate-limit table once RLS is on: owner must own the table.
  if (select proowner from pg_proc where oid = to_regprocedure('public.chess_ai_rate_limit_increment(uuid,int,int)'))
     is distinct from (select relowner from pg_class where oid = 'public.chess_ai_rate_limits'::regclass) then
    raise exception 'precondition: the rate-limit function and its table have different owners';
  end if;
  if to_regclass('auth.users') is null then raise exception 'precondition: auth.users does not exist'; end if;
end $$;

-- ── 0b. Freeze the three tables for the length of this transaction, then take the "before" fingerprint ──
-- With the locks held, nothing can change a row between the fingerprint and the final comparison, so the comparison is exact.
-- It proves THIS TRANSACTION changed no row. It does not (and cannot) compare with changes made by other sessions before or after it.
-- (Locks held for milliseconds: the tables hold 1, 1 and 258 rows.)
lock table public.chess_profiles, public.chess_ai_rate_limits, public.puzzles in access exclusive mode;

create temp table _d1_before on commit drop as
  select (select count(*) from public.chess_profiles) as profiles_n,
         (select md5(coalesce(string_agg(t::text, '|' order by t.user_id), '')) from public.chess_profiles t) as profiles_md5,
         (select count(*) from public.chess_ai_rate_limits) as limits_n,
         (select md5(coalesce(string_agg(t::text, '|' order by t.user_id), '')) from public.chess_ai_rate_limits t) as limits_md5,
         (select count(*) from public.puzzles) as puzzles_n,
         (select md5(coalesce(string_agg(t::text, '|' order by t.lichess_puzzle_id), '')) from public.puzzles t) as puzzles_md5;

-- ── A. chess_profiles (account classification + consent record) ─────────────
alter table public.chess_profiles enable row level security;

revoke all on table public.chess_profiles from anon, authenticated;
-- A signed-in user may read ONLY their own row. Nobody but the server can create or change one.
grant select on table public.chess_profiles to authenticated;

drop policy if exists chess_profiles_select_own on public.chess_profiles;
drop policy if exists chess_profiles_insert_own on public.chess_profiles;
drop policy if exists chess_profiles_update_own on public.chess_profiles;
create policy chess_profiles_select_own on public.chess_profiles
  for select to authenticated using ((select auth.uid()) = user_id);

-- ── B. chess_ai_rate_limits (per-account explain-move counter) ──────────────
-- No browser client ever reads or writes it: deny everything to anon and authenticated (RLS on, no policy).
alter table public.chess_ai_rate_limits enable row level security;
revoke all on table public.chess_ai_rate_limits from anon, authenticated;
drop policy if exists chess_ai_rate_limits_select_own on public.chess_ai_rate_limits;

-- ── C. chess_ai_rate_limit_increment(uuid, int, int) ────────────────────────
-- SECURITY DEFINER with a caller-supplied user id: must never be callable through the public API.
-- The body below is the live body (checked against the 3 Dec 2026 production export) with every object reference schema-qualified, so
-- that it can run with an EMPTY search_path. Same signature, same return type, same logic, same owner (CREATE OR REPLACE keeps both).
create or replace function public.chess_ai_rate_limit_increment(p_user_id uuid, p_limit integer, p_window_seconds integer)
 returns boolean
 language plpgsql
 security definer
 set search_path = ''
as $function$
declare
  v_count int;
begin
  insert into public.chess_ai_rate_limits (user_id, window_start, request_count)
  values (p_user_id, now(), 1)
  on conflict (user_id) do update
    set
      window_start = case
        when now() - chess_ai_rate_limits.window_start > (p_window_seconds || ' seconds')::interval then now()
        else chess_ai_rate_limits.window_start
      end,
      request_count = case
        when now() - chess_ai_rate_limits.window_start > (p_window_seconds || ' seconds')::interval then 1
        else chess_ai_rate_limits.request_count + 1
      end
  returning request_count into v_count;
  return v_count <= p_limit;
end;
$function$;
revoke all on function public.chess_ai_rate_limit_increment(uuid, int, int) from public, anon, authenticated;
grant execute on function public.chess_ai_rate_limit_increment(uuid, int, int) to service_role;

-- ── D. puzzles (public catalogue: world-readable, writable only by the server) ──
-- The app reads puzzles with the public key (src/lib/chess/puzzles.ts), so anon and authenticated keep SELECT.
-- Writes happen only in scripts/import-puzzles.ts with the secret key (service_role).
alter table public.puzzles enable row level security;
revoke all on table public.puzzles from anon, authenticated;
grant select on table public.puzzles to anon, authenticated;
drop policy if exists puzzles_public_read on public.puzzles;
create policy puzzles_public_read on public.puzzles for select to anon, authenticated using (true);

-- ── E. Assertions (any failure aborts and rolls back the whole transaction) ─
do $$
declare
  fn oid := 'public.chess_ai_rate_limit_increment(uuid,int,int)'::regprocedure;
  b record;
  v_tbl text;
  v_priv text;
begin
  select * into b from _d1_before;

  -- Data preservation inside this transaction: counts AND a fingerprint of every row (tables still locked, so the comparison is exact).
  if (select count(*) from public.chess_profiles) <> b.profiles_n
     or (select md5(coalesce(string_agg(t::text, '|' order by t.user_id), '')) from public.chess_profiles t) <> b.profiles_md5 then
    raise exception 'chess_profiles data changed'; end if;
  if (select count(*) from public.chess_ai_rate_limits) <> b.limits_n
     or (select md5(coalesce(string_agg(t::text, '|' order by t.user_id), '')) from public.chess_ai_rate_limits t) <> b.limits_md5 then
    raise exception 'chess_ai_rate_limits data changed'; end if;
  if (select count(*) from public.puzzles) <> b.puzzles_n
     or (select md5(coalesce(string_agg(t::text, '|' order by t.lichess_puzzle_id), '')) from public.puzzles t) <> b.puzzles_md5 then
    raise exception 'puzzles data changed'; end if;

  -- RLS on, exact policy sets and definitions.
  if not (select relrowsecurity from pg_class where oid = 'public.chess_profiles'::regclass) then raise exception 'chess_profiles RLS is off'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.chess_ai_rate_limits'::regclass) then raise exception 'chess_ai_rate_limits RLS is off'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.puzzles'::regclass) then raise exception 'puzzles RLS is off'; end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'chess_ai_rate_limits') <> 0 then raise exception 'chess_ai_rate_limits must have no policy'; end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'chess_profiles') <> 1
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'chess_profiles' and policyname = 'chess_profiles_select_own'
                    and cmd = 'SELECT' and roles = '{authenticated}'::name[] and qual ~ 'auth\.uid\(\)' and qual ~ 'user_id' and with_check is null) then
    raise exception 'chess_profiles must have exactly one policy: chess_profiles_select_own (SELECT, authenticated, own row)'; end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'puzzles') <> 1
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'puzzles' and policyname = 'puzzles_public_read'
                    and cmd = 'SELECT' and roles @> '{anon,authenticated}'::name[] and cardinality(roles) = 2 and qual = 'true' and with_check is null) then
    raise exception 'puzzles must have exactly one policy: puzzles_public_read (SELECT, anon+authenticated, true)'; end if;

  -- Client privileges. A comma-separated list means ANY of them, which is exactly what a prohibition needs.
  if has_table_privilege('anon', 'public.chess_profiles', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_table_privilege('anon', 'public.chess_ai_rate_limits', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'anon still holds a privilege on chess_profiles or chess_ai_rate_limits';
  end if;
  if has_table_privilege('authenticated', 'public.chess_profiles', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_table_privilege('authenticated', 'public.chess_ai_rate_limits', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'authenticated holds a privilege it should not on chess_profiles or chess_ai_rate_limits';
  end if;
  if not has_table_privilege('authenticated', 'public.chess_profiles', 'SELECT') then raise exception 'authenticated lost SELECT on chess_profiles'; end if;
  if has_table_privilege('anon', 'public.puzzles', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_table_privilege('authenticated', 'public.puzzles', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'a client role can still write puzzles';
  end if;
  if not has_table_privilege('anon', 'public.puzzles', 'SELECT') or not has_table_privilege('authenticated', 'public.puzzles', 'SELECT') then
    raise exception 'puzzles are no longer readable by guests';
  end if;

  -- Service role must hold EACH of SELECT, INSERT, UPDATE and DELETE (a list in has_table_privilege would pass on any one of them).
  foreach v_tbl in array array['public.chess_profiles', 'public.chess_ai_rate_limits', 'public.puzzles'] loop
    foreach v_priv in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
      if not has_table_privilege('service_role', v_tbl, v_priv) then raise exception 'service_role lost % on %', v_priv, v_tbl; end if;
    end loop;
  end loop;

  -- The rate-limit function: callable by service_role only (PUBLIC included), SECURITY DEFINER, empty search_path, owner = table owner.
  if has_function_privilege('anon', fn, 'EXECUTE') or has_function_privilege('authenticated', fn, 'EXECUTE') then
    raise exception 'rate-limit function is executable by anon or authenticated';
  end if;
  if exists (select 1 from pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a where p2.oid = fn and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
    raise exception 'rate-limit function is executable by PUBLIC';
  end if;
  if not has_function_privilege('service_role', fn, 'EXECUTE') then raise exception 'service_role lost EXECUTE on the rate-limit function'; end if;
  if not (select prosecdef from pg_proc where oid = fn) then raise exception 'rate-limit function lost SECURITY DEFINER'; end if;
  if not (select coalesce(proconfig, '{}'::text[]) @> array['search_path=""'] from pg_proc where oid = fn) then raise exception 'rate-limit function does not have an empty search_path'; end if;
  if (select proowner from pg_proc where oid = fn) is distinct from (select relowner from pg_class where oid = 'public.chess_ai_rate_limits'::regclass) then
    raise exception 'rate-limit function and its table have different owners';
  end if;
end $$;

commit;
