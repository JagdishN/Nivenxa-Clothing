-- NXP-020..023 Living authorisation HARDENING: PROPOSED, NOT APPLIED to production. Kept OUT of supabase/migrations until the owner approves this exact text.
-- Separate from NXP-018, D1.1A/B, D1.2 and from the membership/financial redesign. Scope: exactly FOUR functions and their EXECUTE privileges. No table, policy,
-- trigger, helper, row or other function is touched.
--
-- THE WEAKNESS (staging-tested 5 Dec 2026; not exploitable, but latent): the guards `living_my_role() <> 'admin'` and `living_my_role() not in (...)` evaluate to
-- NULL (not true) for a caller without a membership, so the guard does not raise; unauthorised callers are stopped only by a SECOND condition
-- (`apartment_id = living_my_apartment_id()`, also NULL for them). living_reject_claim answers an unauthorised caller with success (HTTP 204) while changing nothing.
-- The functions are executable by anon. living_record_consent stores any caller-supplied string (own row only).
-- THE HARDENING: (1) explicit authentication check; (2) the caller's membership is read ONCE, NULL-safely (`is distinct from`), and locked FOR SHARE so it cannot
-- change mid-call; (3) apartment authorisation is explicit and part of every predicate; (4) every write verifies the affected row count and raises when it is not
-- exactly one, so an unauthorised or stale call is an ERROR, not a silent success; (5) claims are checked against the flat's apartment; (6) empty search_path, every
-- object schema-qualified; (7) EXECUTE removed from PUBLIC and anon; (8) living_record_consent additionally rejects a malformed version string and a caller without
-- a membership. Policy-version ENFORCEMENT (is this the current version?) is NOT done here: it is coordinated with D1.1B.
-- Legitimate behaviour preserved: an apartment admin approves/rejects pending claims of their own apartment; admin or treasurer responds to disputes of their own
-- apartment; a member records their own consent. Error texts the app shows are unchanged where they existed ("only an admin can approve flat claims", "claim not found", ...).
-- The helper functions (living_my_role, living_my_apartment_id, living_owner_flat_id) are NOT used and NOT changed; they are replaced by the membership redesign.
-- Bodies are accepted ONLY by exact hash of the text with carriage returns removed. Preconditions refuse to overwrite any body that is not exactly the known
-- repository/staging body. PRODUCTION FINGERPRINTS OF THE FOUR CURRENT BODIES AND ACLs HAVE NOT YET BEEN READ: a read-only check is required before any production
-- approval (the staging copy of living_record_consent differs from the repository migration 20261022090100: no search_path, anon executable).
-- Transaction: one; any failure rolls back everything; safe to re-run (a second run recognises the corrected bodies by exact hash).
-- Locks: only brief catalogue locks (CREATE OR REPLACE FUNCTION, REVOKE, GRANT); no table lock. lock_timeout 5s, statement_timeout 60s.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local timezone = 'UTC';

-- ── 0. Preconditions ───────────────────────────────────────────────────────
do $$
declare
  v_oid oid;
  v_h text;
  r record;
begin
  for r in select * from (values
      ('public.living_approve_claim(uuid)',               'f878b1902edde5ab88c386e4ad20f1fb', '022106268c9848d3c67de25e0bfc15ac'),
      ('public.living_reject_claim(uuid)',                '152c4a0d7e770c76ec30e0fffb9dd705', '0612dd76aec8fe775a259f6c5ecc31ef'),
      ('public.living_resolve_dispute(uuid,text,text)',   'f3b4479a13127790c27ecd4b8e7c3e38', '0d7af045178273f064e3427af1bb1a38'),
      ('public.living_record_consent(text)',              '00268bbe10fd065e079a45a2d4e1ffb6', '2fab3016b0be4fd676d61b7d9225abb7')
    ) as t(sig, old_hash, new_hash) loop
    v_oid := to_regprocedure(r.sig);
    if v_oid is null then raise exception 'precondition: % does not exist', r.sig; end if;
    if not (select prosecdef from pg_proc where oid = v_oid) then raise exception 'precondition: % is not SECURITY DEFINER', r.sig; end if;
    v_h := (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = v_oid);
    if v_h not in (r.old_hash, r.new_hash) then raise exception 'precondition: % is neither exactly the known body nor exactly the corrected body (hash %)', r.sig, v_h; end if;
  end loop;
  if to_regclass('public.living_memberships') is null or to_regclass('public.living_flat_claims') is null or to_regclass('public.living_water_readings') is null
     or to_regclass('public.living_flats') is null then raise exception 'precondition: a required Living table does not exist'; end if;
  if (select count(*) from pg_roles where rolname in ('anon', 'authenticated', 'service_role')) <> 3 then raise exception 'precondition: Supabase roles are missing'; end if;
  -- the functions must keep running as the table owner (RLS bypass is required for the membership insert and the reading update), FORCE RLS off
  if exists (select 1 from pg_proc p where p.oid in (to_regprocedure('public.living_approve_claim(uuid)'), to_regprocedure('public.living_reject_claim(uuid)'),
        to_regprocedure('public.living_resolve_dispute(uuid,text,text)'), to_regprocedure('public.living_record_consent(text)'))
        and p.proowner is distinct from (select relowner from pg_class where oid = 'public.living_memberships'::regclass)) then
    raise exception 'precondition: a function owner differs from the owner of living_memberships'; end if;
  if (select relforcerowsecurity from pg_class where oid = 'public.living_memberships'::regclass) or (select relforcerowsecurity from pg_class where oid = 'public.living_flat_claims'::regclass)
     or (select relforcerowsecurity from pg_class where oid = 'public.living_water_readings'::regclass) then raise exception 'precondition: FORCE ROW LEVEL SECURITY is on'; end if;
end $$;

-- ── A. The four hardened functions ─────────────────────────────────────────
create or replace function public.living_approve_claim(p_claim_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_apartment uuid;
  v_claim public.living_flat_claims%rowtype;
  v_rows int;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select m.role, m.apartment_id into v_role, v_apartment from public.living_memberships m where m.user_id = v_uid for share;
  if v_role is distinct from 'admin' or v_apartment is null then raise exception 'only an admin can approve flat claims' using errcode = '42501'; end if;
  select * into v_claim from public.living_flat_claims c where c.id = p_claim_id and c.apartment_id = v_apartment and c.status = 'pending' for update;
  if not found then raise exception 'claim not found' using errcode = 'PT404'; end if;
  if not exists (select 1 from public.living_flats f where f.id = v_claim.flat_id and f.apartment_id = v_apartment) then
    raise exception 'claim not found' using errcode = 'PT404'; end if;
  insert into public.living_memberships (user_id, apartment_id, role, flat_id) values (v_claim.requested_by, v_apartment, 'owner', v_claim.flat_id);
  update public.living_flat_claims set status = 'approved', decided_at = now(), decided_by = v_uid where id = p_claim_id and apartment_id = v_apartment and status = 'pending';
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then raise exception 'claim not found' using errcode = 'PT404'; end if;
end;
$$;

create or replace function public.living_reject_claim(p_claim_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_apartment uuid;
  v_rows int;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select m.role, m.apartment_id into v_role, v_apartment from public.living_memberships m where m.user_id = v_uid for share;
  if v_role is distinct from 'admin' or v_apartment is null then raise exception 'only an admin can reject flat claims' using errcode = '42501'; end if;
  update public.living_flat_claims set status = 'rejected', decided_at = now(), decided_by = v_uid
    where id = p_claim_id and apartment_id = v_apartment and status = 'pending';
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then raise exception 'claim not found' using errcode = 'PT404'; end if;
end;
$$;

create or replace function public.living_resolve_dispute(p_reading_id uuid, p_status text, p_admin_response text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_apartment uuid;
  v_rows int;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select m.role, m.apartment_id into v_role, v_apartment from public.living_memberships m where m.user_id = v_uid for share;
  if v_role is null or v_apartment is null or v_role not in ('admin', 'treasurer') then raise exception 'not authorized' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('open', 'reviewed', 'resolved') then raise exception 'invalid status' using errcode = '22023'; end if;
  update public.living_water_readings
    set dispute = dispute || jsonb_build_object('status', p_status, 'admin_response', p_admin_response), updated_at = now()
    where id = p_reading_id and apartment_id = v_apartment and dispute is not null;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then raise exception 'not found' using errcode = 'PT404'; end if;
end;
$$;

create or replace function public.living_record_consent(p_policy_version text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_rows int;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_policy_version is null or p_policy_version !~ '^[0-9A-Za-z._:-]{1,64}$' then raise exception 'invalid policy version' using errcode = '22023'; end if;
  update public.living_memberships set consent_at = now(), consent_policy_version = p_policy_version where user_id = v_uid;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then raise exception 'no membership' using errcode = '42501'; end if;
end;
$$;

revoke all on function public.living_approve_claim(uuid), public.living_reject_claim(uuid), public.living_resolve_dispute(uuid, text, text), public.living_record_consent(text) from public, anon;
grant execute on function public.living_approve_claim(uuid), public.living_reject_claim(uuid), public.living_resolve_dispute(uuid, text, text), public.living_record_consent(text) to authenticated, service_role;

-- ── B. Assertions (any failure aborts and rolls back the whole transaction) ─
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
    f := r.sig::regprocedure::oid;
    if (select md5(replace(prosrc, chr(13), '')) from pg_proc where oid = f) <> r.want then raise exception '% is not exactly the corrected body', r.sig; end if;
    if has_function_privilege('anon', f, 'EXECUTE') then raise exception 'anon can still execute %', r.sig; end if;
    if exists (select 1 from pg_proc p2, aclexplode(coalesce(p2.proacl, acldefault('f', p2.proowner))) a where p2.oid = f and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
      raise exception 'PUBLIC can still execute %', r.sig; end if;
    if not has_function_privilege('authenticated', f, 'EXECUTE') then raise exception 'signed-in users lost EXECUTE on %: the Living app would break', r.sig; end if;
    if not has_function_privilege('service_role', f, 'EXECUTE') then raise exception 'service_role lost EXECUTE on %', r.sig; end if;
    if not (select prosecdef from pg_proc where oid = f) then raise exception '% lost SECURITY DEFINER', r.sig; end if;
    if not (select coalesce(proconfig, '{}'::text[]) = array['search_path=""'] from pg_proc where oid = f) then raise exception '% does not have exactly an empty search_path', r.sig; end if;
    if (select proowner from pg_proc where oid = f) is distinct from (select relowner from pg_class where oid = 'public.living_memberships'::regclass) then raise exception '% owner changed', r.sig; end if;
  end loop;
end $$;

commit;
