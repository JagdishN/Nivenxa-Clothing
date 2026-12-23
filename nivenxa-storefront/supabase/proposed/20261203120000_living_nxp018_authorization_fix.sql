-- NXP-018 (P0) Living authorisation correction, REVISION 2 — PROPOSED, NOT APPLIED. Kept OUT of supabase/migrations until the owner approves this exact text.
-- Independent of D1.1A/D1.1B/D1.2 and of the Living financial redesign. Scope: exactly TWO functions and their EXECUTE privileges.
-- No table, policy, trigger, row, helper or other function is touched.
--
-- THE BUG (live, confirmed by reproduction): in living_raise_dispute and living_set_reading_note the guard
--     if v_flat_id is null or v_flat_id <> living_owner_flat_id() then raise exception ...
-- is NULL (not true) whenever living_owner_flat_id() is NULL, i.e. for every caller who is not a flat owner: an anonymous caller, or an
-- admin/treasurer of ANY apartment. The IF is then skipped and the SECURITY DEFINER UPDATE runs with the function owner's rights,
-- bypassing RLS. Knowing a reading's UUID is enough to overwrite owner_note / dispute on it, across apartments.
-- THE FIX: (1) reject unauthenticated callers; (2) derive the caller's owned flat once, from the authenticated caller, and refuse when it is
-- NULL; (3) lock the caller's owner membership FOR SHARE so a revocation or flat change cannot commit between the check and the write;
-- (4) put the authorised flat in the UPDATE predicate and require exactly one affected row, so a reading moved to another flat meanwhile
-- is not written; (5) empty search_path, every object schema-qualified; (6) EXECUTE removed from PUBLIC and anon (signed-in users and the
-- server keep it: the Living app calls both through the signed-in session, src/app/living/(dashboard)/bill/page.tsx).
-- Function bodies are accepted ONLY by exact hash of the text with carriage returns removed (production bodies were created from CRLF text,
-- so their raw hashes differ from the LF hashes; both are the same text). A body that merely mentions NXP-018 is NOT accepted.
-- Legitimate behaviour preserved: a flat owner may write the note and raise a dispute ONLY on a reading of their own flat (a repeated dispute
-- still overwrites the previous one: existing behaviour, tracked as NXP-024); admins and treasurers keep resolving disputes through
-- living_resolve_dispute (untouched). Everything else is refused.
-- Transaction: one. Any failure rolls back everything. Safe to re-run (a second run recognises the corrected bodies by exact hash).
-- Production facts checked read-only on 3 Dec 2026: both functions and the helper owned by postgres (which also owns living_water_readings,
-- RLS on, FORCE off), SECURITY DEFINER, search_path=public, EXECUTE granted to PUBLIC, anon, authenticated, service_role.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local timezone = 'UTC';

-- ── 0. Preconditions: refuse to overwrite anything that is not exactly the known live definition (or exactly this fix) ──
do $$
declare
  f_raise oid := to_regprocedure('public.living_raise_dispute(uuid,text)');
  f_note  oid := to_regprocedure('public.living_set_reading_note(uuid,text)');
  f_help  oid := to_regprocedure('public.living_owner_flat_id()');
  v_h text;
begin
  if f_raise is null or f_note is null or f_help is null then raise exception 'precondition: living_raise_dispute / living_set_reading_note / living_owner_flat_id do not exist'; end if;
  if to_regclass('public.living_water_readings') is null or to_regclass('public.living_memberships') is null then raise exception 'precondition: living_water_readings / living_memberships do not exist'; end if;
  if not (select prosecdef from pg_proc where oid = f_raise) or not (select prosecdef from pg_proc where oid = f_note) then
    raise exception 'precondition: the functions are not SECURITY DEFINER as expected';
  end if;
  v_h := (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = f_raise);
  if v_h not in ('5d01c198f2d8574893410e0ccede14b8', 'eb81b364780ce1d7f1fe8d533ebac998') then raise exception 'precondition: living_raise_dispute is neither exactly the known live body nor exactly the corrected body (drift): refusing to overwrite'; end if;
  v_h := (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = f_note);
  if v_h not in ('6bc7185cb55663abb64ea0fb07da67f0', '07a5a38d56667b33699a8ce036605ff5') then raise exception 'precondition: living_set_reading_note is neither exactly the known live body nor exactly the corrected body (drift): refusing to overwrite'; end if;
  -- The ownership helper is relied upon (and RLS policies depend on it): it must be exactly the known body.
  if (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = f_help) <> 'bdaf737c9052f45f9baa16ae2c2f18a0' then raise exception 'precondition: living_owner_flat_id() is not exactly the known body (drift)'; end if;
  -- The functions must keep running as the table owner and bypassing RLS on the readings table: same owner, FORCE RLS off.
  if (select proowner from pg_proc where oid = f_raise) is distinct from (select relowner from pg_class where oid = 'public.living_water_readings'::regclass)
     or (select proowner from pg_proc where oid = f_note) is distinct from (select relowner from pg_class where oid = 'public.living_water_readings'::regclass)
     or (select relowner from pg_class where oid = 'public.living_memberships'::regclass) is distinct from (select relowner from pg_class where oid = 'public.living_water_readings'::regclass) then
    raise exception 'precondition: function / table owners differ';
  end if;
  if (select relforcerowsecurity from pg_class where oid = 'public.living_water_readings'::regclass) or (select relforcerowsecurity from pg_class where oid = 'public.living_memberships'::regclass) then raise exception 'precondition: FORCE ROW LEVEL SECURITY is on'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.living_water_readings'::regclass) then raise exception 'precondition: RLS is off on living_water_readings'; end if;
  -- The exact existing policies on the readings table (not just their number): captured from production, never modified here.
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'living_water_readings') <> 2
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'living_water_readings' and md5(concat_ws('|', policyname, cmd, permissive, roles::text, coalesce(qual, ''), coalesce(with_check, ''))) = '4880e55f96eff3cc19fc62a6089519ca')
     or not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'living_water_readings' and md5(concat_ws('|', policyname, cmd, permissive, roles::text, coalesce(qual, ''), coalesce(with_check, ''))) = '2963bf2b3591ca66c046db678d3f764d') then
    raise exception 'precondition: the policies on living_water_readings are not exactly the captured production definitions';
  end if;
  if (select count(*) from pg_roles where rolname in ('anon', 'authenticated', 'service_role')) <> 3 then raise exception 'precondition: Supabase roles are missing'; end if;
end $$;

-- ── 0b. Block writers to the readings table for the length of this transaction, then fingerprint it ──
-- (SHARE mode: reads continue; writes wait for milliseconds. It proves THIS TRANSACTION changed no reading.)
lock table public.living_water_readings in share mode;
create temp table _nxp018_before on commit drop as
  select (select count(*) from public.living_water_readings) as n,
         (select md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from public.living_water_readings t) as md5,
         (select string_agg(md5(concat_ws('|', policyname, cmd, permissive, roles::text, coalesce(qual, ''), coalesce(with_check, ''))), ',' order by policyname) from pg_policies where schemaname = 'public' and tablename = 'living_water_readings') as policy_md5s;

-- ── A. The two corrected functions ──────────────────────────────────────────
create or replace function public.living_raise_dispute(p_reading_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_owner_flat uuid;
  v_rows int;
begin
  -- NXP-018: authenticated callers only; the caller must own the flat the reading belongs to.
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  v_owner_flat := public.living_owner_flat_id();
  if v_owner_flat is null then raise exception 'not authorized'; end if;
  -- Serialise with membership changes: while this transaction runs, the caller's owner membership of that flat cannot be revoked or moved.
  perform 1 from public.living_memberships m where m.user_id = auth.uid() and m.role = 'owner' and m.flat_id = v_owner_flat for share;
  if not found then raise exception 'not authorized'; end if;
  -- The authorised flat is part of the UPDATE predicate: a reading moved to another flat meanwhile is not touched.
  update public.living_water_readings
    set dispute = jsonb_build_object('raised_by', auth.uid(), 'reason', p_reason, 'raised_at', now(), 'status', 'open', 'admin_response', null),
        updated_at = now()
    where id = p_reading_id and flat_id = v_owner_flat;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then raise exception 'not authorized'; end if;
end;
$$;

create or replace function public.living_set_reading_note(p_reading_id uuid, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_owner_flat uuid;
  v_rows int;
begin
  -- NXP-018: authenticated callers only; the caller must own the flat the reading belongs to.
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  v_owner_flat := public.living_owner_flat_id();
  if v_owner_flat is null then raise exception 'not authorized'; end if;
  -- Serialise with membership changes: while this transaction runs, the caller's owner membership of that flat cannot be revoked or moved.
  perform 1 from public.living_memberships m where m.user_id = auth.uid() and m.role = 'owner' and m.flat_id = v_owner_flat for share;
  if not found then raise exception 'not authorized'; end if;
  -- The authorised flat is part of the UPDATE predicate: a reading moved to another flat meanwhile is not touched.
  update public.living_water_readings set owner_note = p_note, updated_at = now() where id = p_reading_id and flat_id = v_owner_flat;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then raise exception 'not authorized'; end if;
end;
$$;

revoke all on function public.living_raise_dispute(uuid, text), public.living_set_reading_note(uuid, text) from public, anon;
grant execute on function public.living_raise_dispute(uuid, text), public.living_set_reading_note(uuid, text) to authenticated, service_role;

-- ── B. Assertions (any failure aborts and rolls back the whole transaction) ─
do $$
declare
  f_raise oid := 'public.living_raise_dispute(uuid,text)'::regprocedure::oid;
  f_note  oid := 'public.living_set_reading_note(uuid,text)'::regprocedure::oid;
  fns oid[];
  f oid;
  b record;
begin
  fns := array[f_raise, f_note];
  select * into b from _nxp018_before;
  if (select count(*) from public.living_water_readings) <> b.n
     or (select md5(coalesce(string_agg(t::text, '|' order by t.id), '')) from public.living_water_readings t) <> b.md5 then
    raise exception 'living_water_readings data changed'; end if;
  if (select string_agg(md5(concat_ws('|', policyname, cmd, permissive, roles::text, coalesce(qual, ''), coalesce(with_check, ''))), ',' order by policyname) from pg_policies where schemaname = 'public' and tablename = 'living_water_readings') is distinct from b.policy_md5s then
    raise exception 'a policy on living_water_readings changed'; end if;
  if (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = f_raise) <> 'eb81b364780ce1d7f1fe8d533ebac998' then raise exception 'living_raise_dispute is not exactly the corrected body'; end if;
  if (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = f_note) <> '07a5a38d56667b33699a8ce036605ff5' then raise exception 'living_set_reading_note is not exactly the corrected body'; end if;
  if (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = 'public.living_owner_flat_id()'::regprocedure) <> 'bdaf737c9052f45f9baa16ae2c2f18a0' then raise exception 'living_owner_flat_id() changed'; end if;

  foreach f in array fns loop
    -- each EXECUTE state asserted on its own (PUBLIC included)
    if has_function_privilege('anon', f, 'EXECUTE') then raise exception 'anon can still execute %', f::regprocedure; end if;
    if exists (select 1 from pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a where p2.oid = f and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
      raise exception 'PUBLIC can still execute %', f::regprocedure; end if;
    if not has_function_privilege('authenticated', f, 'EXECUTE') then raise exception 'signed-in users lost EXECUTE on %: the Living app would break', f::regprocedure; end if;
    if not has_function_privilege('service_role', f, 'EXECUTE') then raise exception 'service_role lost EXECUTE on %', f::regprocedure; end if;
    if not (select prosecdef from pg_proc where oid = f) then raise exception '% lost SECURITY DEFINER', f::regprocedure; end if;
    if not (select coalesce(proconfig, '{}'::text[]) = array['search_path=""'] from pg_proc where oid = f) then raise exception '% does not have exactly an empty search_path', f::regprocedure; end if;
    if (select proowner from pg_proc where oid = f) is distinct from (select relowner from pg_class where oid = 'public.living_water_readings'::regclass) then raise exception '% has a different owner than the readings table', f::regprocedure; end if;
  end loop;
end $$;

commit;
