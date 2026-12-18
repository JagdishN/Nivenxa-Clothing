-- PG-D3 PRODUCTION CONTEXT: READ-ONLY (one SELECT). Doc 36 §5.2. Counts and catalogue facts only: no names, emails, user ids or apartment ids are returned.
-- Answers: how many apartments and administrators exist; the largest administrator count in any apartment (the limit is 3); how many administrator memberships
-- have no recorded consent (these are the people the PG-D3 defect blocks at the consent screen); which consent policy versions are recorded (version labels only);
-- and the current state of the two functions involved (body md5, settings, security, owner, privileges) and of the trigger.
with adm as (
  select apartment_id, count(*) n from public.living_memberships where role = 'admin' group by apartment_id
),
hist as (
  select coalesce(json_object_agg(n, apartments order by n), '{}'::json) h from (select n, count(*) apartments from adm group by n) x
),
versions as (
  select coalesce(json_object_agg(coalesce(v, '(none)'), c order by coalesce(v, '(none)')), '{}'::json) j
  from (select consent_policy_version v, count(*) c from public.living_memberships where role = 'admin' group by consent_policy_version) y
),
fn as (
  select json_object_agg(p.proname, json_build_object(
           'md5', md5(replace(p.prosrc, chr(13), '')), 'security_definer', p.prosecdef, 'config', p.proconfig, 'owner', pg_get_userbyid(p.proowner),
           'acl', coalesce(p.proacl::text, '(default)'))) j
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('living_enforce_admin_cap', 'living_record_consent')
),
tg as (
  select json_agg(json_build_object('name', t.tgname, 'enabled', t.tgenabled::text, 'type', t.tgtype, 'function', t.tgfoid::regproc::text)) j
  from pg_trigger t where t.tgrelid = 'public.living_memberships'::regclass and not t.tgisinternal
)
select
  (select count(*) from public.living_apartments)::int apartments,
  (select count(*) from public.living_memberships)::int memberships,
  (select count(*) from public.living_memberships where role = 'admin')::int admin_memberships,
  (select coalesce(max(n), 0) from adm)::int max_admins_in_one_apartment,
  (select h from hist) apartments_by_admin_count,
  (select count(*) from public.living_memberships where role = 'admin' and consent_at is null)::int admins_without_consent,
  (select count(*) from public.living_memberships where role = 'admin' and consent_at >= timestamptz '2026-12-15 11:39:59+00')::int admins_consented_since_nxp020_023,
  (select j from versions) admin_consent_versions,
  (select j from fn) functions,
  (select j from tg) membership_triggers;
