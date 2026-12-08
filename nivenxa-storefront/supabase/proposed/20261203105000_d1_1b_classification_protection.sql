-- D1.1B DRAFT, REVISION 2 — classification and consent protection. NOT APPROVED, NOT FOR PRODUCTION. Local implementation and testing only.
-- REVISION 2 addresses the open review findings: D1-R03 (every function now has an EMPTY search_path), D1-R05 (the authorisation is SINGLE-USE inside a transaction: the audit row AND a transaction-local flag that the
-- protection trigger clears after one change, so a second change in the same transaction is refused), D1-R02 (a profile cannot be deleted and re-created with another classification: deletes leave an append-only
-- tombstone and re-creation must match it; TRUNCATE of the table is refused). D1-R04 stays an application rule (a consent version that does not equal the current policy version is treated as no consent), tested in the app unit tests.
-- Split out of the original combined D1.1 migration so that immediate containment (D1.1A) is not delayed by it.
-- D1-R01 is closed (positive privilege checks are per privilege, below). D1-R04 is closed in the application (isConsentCurrent, strict equality, unit-tested). Raw SQL access (the database owner) can always bypass any trigger; that is outside this protection.
-- REQUIRES D1.1A to be applied first (row level security on chess_profiles); it refuses to run otherwise.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local timezone = 'UTC';

do $$
begin
  if to_regclass('public.chess_profiles') is null then raise exception 'precondition: public.chess_profiles does not exist'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.chess_profiles'::regclass) then raise exception 'precondition: D1.1A has not been applied (chess_profiles row level security is off)'; end if;
end $$;
lock table public.chess_profiles in access exclusive mode;

-- ── A2. Controlled correction of the adult/child classification ─────────────
-- The initial classification is protected: no role can change it with an ordinary statement, including the server's service role
-- and the table owner. The ONLY path is chess_admin_correct_classification(), which first writes an append-only audit row in the
-- same transaction; the protection trigger accepts a change only when that matching audit row exists. The function is executable by
-- the database owner only (NOT by service_role, NOT by the application), so a correction is an administrative act performed with
-- direct database credentials, never something application code can do. No trigger is ever disabled.
create table if not exists public.chess_profile_classification_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,                       -- no foreign key on purpose: the history outlives the account
  previous_type text not null check (previous_type in ('adult', 'child')),
  new_type text not null check (new_type in ('adult', 'child')),
  reason text not null check (length(trim(reason)) >= 10),
  corrected_by text not null check (length(trim(corrected_by)) >= 3),   -- the authorised administrator, as stated by the operator
  db_session_user text not null default session_user,                  -- the database login that ran it (recorded automatically)
  corrected_at timestamptz not null default now(),
  previous_consent_at timestamptz,
  previous_consent_policy_version text,
  consent_action text not null check (consent_action in ('invalidated', 'kept')),
  txid bigint not null default txid_current(),
  check (previous_type <> new_type)
);
create index if not exists chess_profile_classification_log_user_idx on public.chess_profile_classification_log (user_id, corrected_at desc);

alter table public.chess_profile_classification_log enable row level security;
revoke all on table public.chess_profile_classification_log from anon, authenticated, service_role;
grant select on table public.chess_profile_classification_log to service_role;   -- read-only: the server can never write an audit row

create or replace function public.chess_classification_log_append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'chess_profile_classification_log is append-only' using errcode = '42501';
end;
$$;
revoke all on function public.chess_classification_log_append_only() from public, anon, authenticated, service_role;
drop trigger if exists chess_classification_log_append_only on public.chess_profile_classification_log;
create trigger chess_classification_log_append_only before update or delete on public.chess_profile_classification_log
  for each row execute function public.chess_classification_log_append_only();

create or replace function public.chess_profiles_protect() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'chess_profiles.user_id cannot be changed' using errcode = '42501';
  end if;
  if new.account_type is distinct from old.account_type then
    if coalesce(current_setting('nivenxa.classification_change', true), '') <> old.user_id::text || ':' || new.account_type
       or not exists (
      select 1 from public.chess_profile_classification_log l
      where l.user_id = old.user_id and l.previous_type = old.account_type and l.new_type = new.account_type and l.txid = txid_current()
    ) then
      raise exception 'chess_profiles.account_type can only be changed by chess_admin_correct_classification()' using errcode = '42501';
    end if;
    perform set_config('nivenxa.classification_change', '', true);   -- single use: a second change in this transaction needs a new, separately audited correction
  end if;
  return new;
end;
$$;
revoke all on function public.chess_profiles_protect() from public, anon, authenticated, service_role;

drop trigger if exists chess_profiles_protect on public.chess_profiles;
create trigger chess_profiles_protect before update on public.chess_profiles
  for each row execute function public.chess_profiles_protect();

-- D1-R02: delete-and-recreate and TRUNCATE cannot be used to change a classification. A delete leaves an append-only tombstone; an insert whose user already has a tombstone with another classification is refused.
create table if not exists public.chess_profile_deleted_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  account_type text not null,
  deleted_at timestamptz not null default now(),
  db_session_user text not null default session_user
);
alter table public.chess_profile_deleted_log enable row level security;
revoke all on table public.chess_profile_deleted_log from anon, authenticated, service_role;
create or replace function public.chess_profiles_tombstone() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    insert into public.chess_profile_deleted_log (user_id, account_type) values (old.user_id, old.account_type);
    return old;
  elsif tg_op = 'INSERT' then
    if exists (select 1 from public.chess_profile_deleted_log d where d.user_id = new.user_id and d.account_type <> new.account_type) then
      raise exception 'a deleted profile cannot be re-created with a different classification' using errcode = '42501';
    end if;
    return new;
  end if;
  raise exception 'chess_profiles cannot be truncated' using errcode = '42501';
end;
$$;
revoke all on function public.chess_profiles_tombstone() from public, anon, authenticated, service_role;
create or replace function public.chess_log_append_only2() returns trigger language plpgsql set search_path = '' as $$
begin raise exception '% is append-only', tg_table_name using errcode = '42501'; end;
$$;
revoke all on function public.chess_log_append_only2() from public, anon, authenticated, service_role;
drop trigger if exists chess_deleted_log_append_only on public.chess_profile_deleted_log;
create trigger chess_deleted_log_append_only before update or delete on public.chess_profile_deleted_log for each row execute function public.chess_log_append_only2();
drop trigger if exists chess_profiles_tombstone_del on public.chess_profiles;
create trigger chess_profiles_tombstone_del before delete on public.chess_profiles for each row execute function public.chess_profiles_tombstone();
drop trigger if exists chess_profiles_tombstone_ins on public.chess_profiles;
create trigger chess_profiles_tombstone_ins before insert on public.chess_profiles for each row execute function public.chess_profiles_tombstone();
drop trigger if exists chess_profiles_no_truncate on public.chess_profiles;
create trigger chess_profiles_no_truncate before truncate on public.chess_profiles for each statement execute function public.chess_profiles_tombstone();

-- Review point for the owner: a correction INVALIDATES the account's consent by default (p_invalidate_consent = true): the consent text
-- differs for an adult and for a parent acting for a child, so the account holder is asked to consent again, for the corrected
-- classification, at their next sign-in. The previous consent time and policy version are kept in the audit row and consent_at is
-- left untouched. Pass false only when you have separately confirmed the existing consent covers the corrected classification.
create or replace function public.chess_admin_correct_classification(
  p_user_id uuid,
  p_new_type text,
  p_reason text,
  p_admin text,
  p_invalidate_consent boolean default true
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.chess_profiles%rowtype;
  v_log uuid;
begin
  if p_new_type is null or p_new_type not in ('adult', 'child') then raise exception 'new classification must be adult or child'; end if;
  if p_reason is null or length(trim(p_reason)) < 10 then raise exception 'a reason of at least 10 characters is required'; end if;
  if p_admin is null or length(trim(p_admin)) < 3 then raise exception 'the authorised administrator must be named'; end if;
  select * into v_old from public.chess_profiles where user_id = p_user_id for update;
  if not found then raise exception 'no profile exists for that account'; end if;
  if v_old.account_type = p_new_type then raise exception 'the account already has that classification'; end if;

  insert into public.chess_profile_classification_log
    (user_id, previous_type, new_type, reason, corrected_by, previous_consent_at, previous_consent_policy_version, consent_action)
    values (p_user_id, v_old.account_type, p_new_type, trim(p_reason), trim(p_admin), v_old.consent_at, v_old.consent_policy_version,
            case when p_invalidate_consent then 'invalidated' else 'kept' end)
    returning id into v_log;

  perform set_config('nivenxa.classification_change', p_user_id::text || ':' || p_new_type, true);
  update public.chess_profiles
    set account_type = p_new_type,
        consent_policy_version = case when p_invalidate_consent then 'reconsent-required' else consent_policy_version end
    where user_id = p_user_id;
  return v_log;
end;
$$;
revoke all on function public.chess_admin_correct_classification(uuid, text, text, text, boolean) from public, anon, authenticated, service_role;

do $$
declare fix oid := 'public.chess_admin_correct_classification(uuid,text,text,text,boolean)'::regprocedure; p text;
begin
  -- D1-R01: POSITIVE privilege checks one privilege at a time. A comma-separated list answers TRUE if ANY one of them is held, so it cannot prove that ALL are.
  foreach p in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
    if not has_table_privilege('service_role', 'public.chess_profiles', p) then raise exception 'service_role lost % on chess_profiles (the application would break)', p; end if;
  end loop;
  if not (select relrowsecurity from pg_class where oid = 'public.chess_profile_classification_log'::regclass) then raise exception 'classification log RLS is off'; end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'chess_profile_classification_log') <> 0 then raise exception 'classification log must have no policy'; end if;
  if has_table_privilege('anon', 'public.chess_profile_classification_log', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_table_privilege('authenticated', 'public.chess_profile_classification_log', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'a client role holds a privilege on the classification log';
  end if;
  if has_table_privilege('service_role', 'public.chess_profile_classification_log', 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'service_role can write the classification audit log'; end if;
  if has_function_privilege('anon', fix, 'EXECUTE') or has_function_privilege('authenticated', fix, 'EXECUTE') or has_function_privilege('service_role', fix, 'EXECUTE') then
    raise exception 'the classification correction function is executable by an application role';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.chess_profiles'::regclass and tgname = 'chess_profiles_protect' and tgenabled = 'O') then raise exception 'classification protection trigger is missing or disabled'; end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.chess_profile_classification_log'::regclass and tgname = 'chess_classification_log_append_only' and tgenabled = 'O') then raise exception 'audit-log protection trigger is missing or disabled'; end if;
end $$;

commit;
