/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// CS-02 (19 Dec 2026): builds package 7m (supabase/proposed/20261231999800_living_role_expiry_apartment_time.sql) from the INSTALLED release stack, so every replaced
// function is the exact version the stack installs, changed only by the listed substitutions (each must match exactly the stated number of times, or the build stops).
// The output is a static, reviewed file with a checksum like every package; this script is how it was produced and how a reviewer re-produces it byte for byte.
// LOCAL PostgreSQL only (a throwaway database is created and dropped). Never staging or production.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node scripts/dev/build-role-expiry-package.cjs [--check]
//   --check: build in memory and compare with the committed file (exit 1 on any difference)
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const { createDb, MIGRATIONS, readMigration } = require('../../tests/db-real/lib/pg-caller-client.cjs')
const manifest = require('../lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const SUP = path.join(__dirname, '..', '..', 'supabase')
const OUT = path.join(SUP, 'proposed', '20261231999800_living_role_expiry_apartment_time.sql')
const readRepo = (f) => fs.readFileSync(path.join(SUP, f), 'utf8').replace(/\r/g, '')
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const PRE = ['migrations/20261203100000_d1_security_containment.sql', 'migrations/20261203110000_chess_ai_usage_controls.sql', 'proposed/20261203120000_living_nxp018_authorization_fix.sql',
  'proposed/20261205100000_living_nxp020_023_authorization_hardening.sql', 'proposed/20261208100000_living_recovery_atomic_publication.sql', 'proposed/20261209100000_living_legacy_privilege_hardening.sql']

// The role check, written the same way in every function: `r` is fnd_management_roles in each of these (verified by hand for every listed function).
const R = ['r.valid_during @> current_date', 'r.valid_period @> now()']
const REMOVE_OLD = "update public.fnd_management_roles set valid_during = daterange(lower(valid_during), greatest(p_end, lower(valid_during) + 1), '[)') where membership_id = m.id and role = p_role and upper_inf(valid_during);\n  if not found then raise exception 'that role is not currently held' using errcode = '55000'; end if;"
const REMOVE_NEW = `-- CS-02: the end is an instant. No date (a decision "now") ends it now; a date ends it at the start of that day in the apartment's time zone (refused without one,
  -- unless the date has already begun, which can only mean now). An earlier scheduled end is never moved later.
  if p_end is null then v_at := now(); v_tz := null; else select b.at, b.tz into v_at, v_tz from public.fnd_i_role_bound(m.apartment_id, p_end) b; end if;
  update public.fnd_management_roles
     set valid_during = daterange(lower(valid_during), case when upper_inf(valid_during) then greatest(coalesce(p_end, current_date), lower(valid_during) + 1)
                                                            else least(upper(valid_during), greatest(coalesce(p_end, current_date), lower(valid_during) + 1)) end, '[)'),
         ends_timezone = case when upper_inf(valid_period) or v_at < upper(valid_period) then v_tz else ends_timezone end,
         period_source = case when upper_inf(valid_period) or v_at < upper(valid_period) then 'apartment_time' else period_source end,
         valid_period = tstzrange(lower(valid_period), greatest(lower(valid_period), case when upper_inf(valid_period) then v_at else least(upper(valid_period), v_at) end), '[)')
   where membership_id = m.id and role = p_role and not isempty(valid_period) and (upper_inf(valid_period) or upper(valid_period) > now());
  if not found then raise exception 'that role is not currently held' using errcode = '55000'; end if;`
const REVOKE_OLD = "update public.fnd_management_roles set valid_during = daterange(lower(valid_during), greatest(v_end, lower(valid_during)), '[)') where membership_id = m.id and (upper_inf(valid_during) or upper(valid_during) > v_end);"
const REVOKE_NEW = `-- CS-02: every role of the membership ends NOW (the instant of the revocation); a role that had not started yet becomes empty. The dates are recorded as before.
  update public.fnd_management_roles
     set valid_during = case when upper_inf(valid_during) or upper(valid_during) > v_end then daterange(lower(valid_during), greatest(v_end, lower(valid_during)), '[)') else valid_during end,
         ends_timezone = null, period_source = 'apartment_time',
         valid_period = tstzrange(lower(valid_period), greatest(lower(valid_period), now()), '[)')
   where membership_id = m.id and not isempty(valid_period) and (upper_inf(valid_period) or upper(valid_period) > now());`
// signature -> [[from, to, expected count], ...]
const GRANT_INSERT_OLD = "insert into public.fnd_management_roles (apartment_id, membership_id, role, valid_during) values (m.apartment_id, m.id, p_role, daterange(p_from, null, '[)'));"
const GRANT_INSERT_NEW = "-- CS-02: no date means now; a date starts at the start of that day in the apartment's time zone (never earlier than now; a future date is refused without a zone)\n  insert into public.fnd_management_roles (apartment_id, membership_id, role, valid_during, valid_period) values (m.apartment_id, m.id, p_role, daterange(coalesce(p_from, current_date), null, '[)'),\n    tstzrange(case when p_from is null then now() else (select b.at from public.fnd_i_role_bound(m.apartment_id, p_from) b) end, null, '[)'));"
const FUNCS = {
  // the direct role functions: "no date" (the default, now NULL instead of the UTC calendar day) means now; an explicit date is the apartment's local day
  'biz_grant_role(uuid,text,date)': [['p_from date DEFAULT CURRENT_DATE', 'p_from date DEFAULT NULL::date', 1], [GRANT_INSERT_OLD, GRANT_INSERT_NEW, 1]],
  'biz_remove_role(uuid,text,date)': [['p_end date DEFAULT CURRENT_DATE', 'p_end date DEFAULT NULL::date', 1]],
  'biz_claim_decision_status(uuid)': [R.concat(1)],
  'biz_decide_approval_policy(uuid,boolean,text)': [R.concat(1)],
  'biz_decide_governance_change(uuid,boolean,text)': [R.concat(1), ['public.biz_i_do_remove_role(q.membership_id, q.role, current_date, q.requested_by)', 'public.biz_i_do_remove_role(q.membership_id, q.role, null, q.requested_by)', 1]],
  'biz_i_do_grant_role(uuid,text,uuid)': [['role = p_role and valid_during @> current_date', 'role = p_role and valid_period @> now()', 1]],
  'biz_i_do_remove_role(uuid,text,date,uuid)': [R.concat(1), ['declare m public.fnd_memberships;', 'declare m public.fnd_memberships; v_at timestamptz; v_tz text;', 1], [REMOVE_OLD, REMOVE_NEW, 1]],
  'biz_i_do_revoke_membership(uuid,text,uuid)': [R.concat(2), [REVOKE_OLD, REVOKE_NEW, 1]],
  'biz_i_governance_version(uuid)': [R.concat(1)],
  'biz_i_is_poster(uuid,uuid)': [R.concat(1)],
  'biz_i_posters(uuid)': [R.concat(1)],
  'biz_i_recovery_confirmer(uuid,uuid,date)': [R.concat(1)],
  'biz_i_recovery_confirmer_x(uuid,uuid,date)': [R.concat(1)],
  'biz_i_sole_decider(uuid,jsonb)': [R.concat(1)],
  'biz_i_user_may_decide(uuid,uuid,jsonb)': [R.concat(1)],
  'biz_i_water_operator_count(uuid)': [R.concat(1)],
  'biz_request_governance_change(uuid,text,uuid,text,boolean,text)': [['role = p_role and valid_during @> current_date', 'role = p_role and valid_period @> now()', 2]],
  'fnd_has_role(uuid,text[])': [R.concat(1)],
  'fnd_revoke_membership(uuid,text)': [R.concat(1)],
}
// view -> [[from, to, count]]; pg_get_viewdef's normalised text. In biz_v_apartment_setup `m` is fnd_management_roles (r is fnd_flat_responsibility there, unchanged).
const VIEWS = {
  biz_v_apartment_setup: [['(m.valid_during @> CURRENT_DATE)', '(m.valid_period @> now())', 2]],
  biz_v_members: [['(r.valid_during @> CURRENT_DATE)', '(r.valid_period @> now())', 1]],
  biz_v_my_contexts: [['(r.valid_during @> CURRENT_DATE)', '(r.valid_period @> now())', 1]],
}
const count = (s, sub) => s.split(sub).length - 1
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex')

const HEAD = `-- LIVING PACKAGE 7m (20261231999800): ROLE EXPIRY AT THE APARTMENT'S LOCAL TIME (CS-02). 19 December 2026. PROPOSED; local only until a separate approval.
-- Generated by scripts/dev/build-role-expiry-package.cjs from the installed release stack (section 4 is the installed text with the listed substitutions only).
-- The owner's decision of 19 December ("Remaining Corrections and Pre-Review Verification" §1):
--   A date-based role end is the start of that day in the APARTMENT's time zone: the time zone of the apartment's regional settings in force on that day; if it has none,
--   the time zone of the regional template recorded when its settings were created; if neither names a valid time zone, the date is REFUSED with an explanation.
--   Never the browser's time zone; never a silent fall-back to UTC. The end is calculated ONCE, when it is set, and stored as an exact instant (timestamptz): a later
--   change of the apartment's time zone never moves it.
-- WHAT IT DID BEFORE: fnd_management_roles.valid_during (daterange) was tested with "@> current_date", the database session's (UTC) calendar day: a role ending on a date
--   stopped at 00:00 UTC (05:30 in India), and a role given and removed on the same day stayed in force until the next UTC midnight or longer.
-- WHAT CHANGES
--   fnd_management_roles: new valid_period tstzrange (half-open [starts, ends)), ends_timezone (the zone a date-based end was calculated in; null when it ended at an
--   instant, is open, or predates this package) and period_source ('utc_dates_before_7m' for every existing row, 'apartment_time' afterwards).
--   EXISTING ROWS KEEP EXACTLY THE INSTANTS ENFORCED TODAY: valid_period = the UTC midnights of their dates. No permission is shortened or extended; the pre-check lists
--   every bounded row and the verification proves the conversion row by row. valid_during stays, unchanged, as the record of the dates as entered.
--   The overlap rule moves from valid_during to valid_period (so a role removed now can be given again the same day).
--   A role written after this package: the start is now (a date today or earlier) or the start of a later date in the apartment's time zone; the end is now (a removal or
--   revocation with no date, or a date that has begun) or the start of a later date in the apartment's time zone. The insert trigger fnd_i_trg_role_period derives the
--   period of every new role row from its dates, so the existing grant functions are unchanged.
--   Every check of a management role (fnd_has_role and 19 other functions and views) now tests "valid_period @> now()": the database clock, on every request.
--   biz_i_do_remove_role and biz_i_do_revoke_membership write the instant; a governance removal (biz_decide_governance_change) ends the role at the moment of approval.
--   New: fnd_i_role_timezone, fnd_i_role_bound (internal); biz_preview_role_end (an administrator sees the exact end before setting it); view biz_v_member_roles (each role's
--   start, end and time zone, for the role details).
-- NOT CHANGED: memberships, flat relationships and flat responsibility keep their calendar dates (residency and billing responsibility are calendar facts, decided separately);
--   the last-administrator rule, the second-person approval rule and every money rule (evaluated at now(), unchanged); every ledger record. NOTHING POSTS.
do $$
begin
  if to_regclass('public.biz_expense_events') is null then raise exception 'package 7l must be applied first'; end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fnd_management_roles' and column_name = 'valid_period') then raise exception 'this migration has already been applied'; end if;
  if (select count(*) from pg_constraint where conrelid = 'public.fnd_management_roles'::regclass and conname = 'fnd_management_roles_membership_id_role_valid_during_excl' and contype = 'x') <> 1 then
    raise exception 'the role overlap rule is not the reviewed one'; end if;
  if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc ~* 'update public\\.fnd_management_roles') <> 2 then raise exception 'a function other than the two reviewed ones changes roles'; end if;
`
const MID = `end $$;

-- ═══ 1. The instant columns; existing rows get exactly the instants enforced today (UTC midnights of their dates) ═══
alter table public.fnd_management_roles add column valid_period tstzrange, add column ends_timezone text, add column period_source text;
update public.fnd_management_roles
   set valid_period = case when isempty(valid_during) then 'empty'::tstzrange
                           else tstzrange(lower(valid_during)::timestamp at time zone 'UTC', case when upper_inf(valid_during) then null else upper(valid_during)::timestamp at time zone 'UTC' end, '[)') end,
       period_source = 'utc_dates_before_7m'
 where valid_period is null;
alter table public.fnd_management_roles alter column valid_period set not null, alter column period_source set not null,
  add constraint fnd_management_roles_period_source_check check (period_source in ('utc_dates_before_7m', 'apartment_time')),
  add constraint fnd_management_roles_ends_timezone_check check (ends_timezone is null or not upper_inf(valid_period));
alter table public.fnd_management_roles drop constraint fnd_management_roles_membership_id_role_valid_during_excl;
alter table public.fnd_management_roles add constraint fnd_management_roles_membership_id_role_valid_period_excl exclude using gist (membership_id with =, role with =, valid_period with &&);

-- ═══ 2. The apartment's time zone for a date, and a date as an instant ═══
-- The zone of the settings in force on that date; if none is in force, the zone of the regional template recorded when its settings were applied. A configured zone that
-- is not a valid IANA name is NOT replaced by the template: it is a configuration error and dates are refused until it is corrected. Returns null when nothing is configured.
create function public.fnd_i_role_timezone(p_apartment uuid, p_on date, out tz text, out source text, out problem text) language plpgsql stable security definer set search_path = '' as $$
declare v text;
begin
  select s.timezone into v from public.fnd_apartment_settings s where s.apartment_id = p_apartment and s.effective_from <= p_on order by s.effective_from desc limit 1;
  if v is not null then
    if exists (select 1 from pg_catalog.pg_timezone_names n where n.name = v) then tz := v; source := 'settings'; else problem := format('the apartment''s time zone "%s" is not a valid time zone', v); end if;
    return;
  end if;
  select t.timezone into v from public.fnd_audit_events e join public.fnd_regional_templates t on t.code = e.detail ->> 'template'
   where e.apartment_id = p_apartment and e.action in ('regional_template_applied', 'initial_settings_applied') order by e.at desc, e.id desc limit 1;
  if v is not null and exists (select 1 from pg_catalog.pg_timezone_names n where n.name = v) then tz := v; source := 'template'; return; end if;
  problem := case when v is not null then format('the apartment''s regional template names "%s", which is not a valid time zone', v) else 'the apartment has no time zone' end;
end $$;
-- A role bound from a date: the start of that date in the apartment's zone, never earlier than now (a role cannot take effect in the past, and a date that has already
-- begun means now). Without a valid zone, a date that has begun in UTC still means now; any later date is refused, because its local start cannot be known.
create function public.fnd_i_role_bound(p_apartment uuid, p_date date, out at timestamptz, out tz text) language plpgsql stable security definer set search_path = '' as $$
declare z record;
begin
  if p_date is null then return; end if;
  select * into z from public.fnd_i_role_timezone(p_apartment, p_date);
  if z.tz is not null then at := greatest(now(), (p_date::timestamp at time zone z.tz)); tz := z.tz; return; end if;
  if p_date <= current_date then at := now(); return; end if;
  raise exception 'set the apartment''s time zone first: % (a role with a date in the future needs it, in the apartment''s regional settings)', z.problem using errcode = '22023';
end $$;
-- every NEW role row: its period from its dates, unless the writer gave the instant itself
create function public.fnd_i_trg_role_period() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_start timestamptz; e record;
begin
  if new.valid_period is null then
    if isempty(new.valid_during) then new.valid_period := 'empty'::tstzrange;
    else
      -- the start: the system's "today" (every insert that gives no instant: a new apartment, an invitation, a governance grant, the earlier records) means now;
      -- a later date is the start of that day in the apartment's zone
      if lower(new.valid_during) <= current_date then v_start := now(); else select b.at into v_start from public.fnd_i_role_bound(new.apartment_id, lower(new.valid_during)) b; end if;
      if upper_inf(new.valid_during) then new.valid_period := tstzrange(v_start, null, '[)'); new.ends_timezone := null;
      else select * into e from public.fnd_i_role_bound(new.apartment_id, upper(new.valid_during)); new.valid_period := tstzrange(v_start, greatest(v_start, e.at), '[)'); new.ends_timezone := e.tz; end if;
    end if;
  end if;
  new.period_source := 'apartment_time';
  return new;
end $$;
create trigger fnd_management_roles_period before insert on public.fnd_management_roles for each row execute function public.fnd_i_trg_role_period();

-- ═══ 3. Before setting an end, and in the role details: the exact instant and its zone ═══
-- What a removal with this date would do, for an administrator of the apartment (nothing is written). Refuses exactly as the removal would.
create function public.biz_preview_role_end(p_membership uuid, p_role text, p_end date) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare m public.fnd_memberships; b record; r public.fnd_management_roles;
begin
  select * into m from public.fnd_memberships where id = p_membership;
  if m.id is null then raise exception 'not found' using errcode = 'PT404'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not public.fnd_is_admin(m.apartment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into r from public.fnd_management_roles where membership_id = m.id and role = p_role and not isempty(valid_period) and (upper_inf(valid_period) or upper(valid_period) > now()) order by lower(valid_period) limit 1;
  if r.id is null then raise exception 'that role is not currently held' using errcode = '55000'; end if;
  if p_end is null then return jsonb_build_object('ends_at', now(), 'timezone', null, 'immediate', true); end if;
  select * into b from public.fnd_i_role_bound(m.apartment_id, p_end);
  if not upper_inf(r.valid_period) and upper(r.valid_period) <= b.at then
    return jsonb_build_object('ends_at', upper(r.valid_period), 'timezone', r.ends_timezone, 'immediate', false, 'unchanged', true); end if;
  return jsonb_build_object('ends_at', b.at, 'timezone', b.tz, 'immediate', b.at <= now(), 'unchanged', false);
end $$;
-- each current, future or recently ended role (90 days), for the apartment's administrators (as biz_v_members). display_timezone: the zone the end was set in; otherwise the
-- apartment's zone now; 'UTC' only when the apartment has no valid zone (the screen then names UTC).
create view public.biz_v_member_roles with (security_barrier = true) as
select r.id as role_id, r.apartment_id, r.membership_id, u.email, r.role,
       lower(r.valid_period) as starts_at, upper(r.valid_period) as ends_at, upper_inf(r.valid_period) as open_ended, r.valid_period @> now() as held_now,
       lower(r.valid_during) as from_date, upper(r.valid_during) as to_date, r.period_source, r.ends_timezone,
       coalesce(r.ends_timezone, case when exists (select 1 from pg_catalog.pg_timezone_names n where n.name = z.timezone) then z.timezone end, 'UTC') as display_timezone
  from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id join auth.users u on u.id = m.user_id
  left join lateral (select coalesce((select s.timezone from public.fnd_apartment_settings s where s.apartment_id = r.apartment_id and s.effective_from <= current_date order by s.effective_from desc limit 1),
                                     (select t.timezone from public.fnd_audit_events e join public.fnd_regional_templates t on t.code = e.detail ->> 'template'
                                       where e.apartment_id = r.apartment_id and e.action in ('regional_template_applied', 'initial_settings_applied') order by e.at desc, e.id desc limit 1)) as timezone) z on true
 where not isempty(r.valid_period) and (upper_inf(r.valid_period) or upper(r.valid_period) > now() - interval '90 days') and public.fnd_is_admin(r.apartment_id);

-- ═══ 4. Every check of a management role: the instant, against the database clock ═══
`
const TAIL = `
-- ═══ 5. Privileges ═══
do $$
declare s text;
begin
  foreach s in array array['public.fnd_i_role_timezone(uuid,date)', 'public.fnd_i_role_bound(uuid,date)', 'public.fnd_i_trg_role_period()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', s);
  end loop;
  execute 'revoke all on function public.biz_preview_role_end(uuid,text,date) from public, anon';
  execute 'grant execute on function public.biz_preview_role_end(uuid,text,date) to authenticated';
  execute 'revoke all on public.biz_v_member_roles from public, anon, authenticated';
  execute 'grant select on public.biz_v_member_roles to authenticated';
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\\_post\\_%' or p.proname like 'biz\\_i\\_%' or p.proname like 'fnd\\_i\\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')) then
    raise exception 'an internal function is callable by signed-in users'; end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc ~ '(^|[^a-z_])r\\.valid_during @> current_date' and p.prosrc ~ 'fnd_management_roles') then
    raise exception 'a role check still uses the UTC calendar day'; end if;
end $$;
`

;(async () => {
  const c = await createDb(BASE, 'nivenxa_cs02_build')
  let out
  try {
    await c.query('grant select, insert, update, delete on storage.objects to anon, authenticated')
    for (const f of PRE) await c.query(readRepo(f))
    for (const m of MIGRATIONS) await c.query(readMigration(m))
    for (const p of manifest.ordered()) { if (['1', '2', '3', '4', '5', '7m'].includes(p.key)) continue; if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
    const guards = [], bodies = []
    for (const [sig, subs] of Object.entries(FUNCS)) {
      const r = (await c.query('select prosrc, pg_get_functiondef(oid) def from pg_proc where oid = $1::regprocedure', ['public.' + sig])).rows[0]
      if (!r) throw new Error('missing ' + sig)
      let def = r.def
      for (const [from, to, n] of subs) { const k = count(def, from); if (k !== n) throw new Error(`${sig}: "${from.slice(0, 60)}" found ${k} times, expected ${n}`); def = def.split(from).join(to) }
      guards.push(`  if md5((select prosrc from pg_proc where oid = 'public.${sig}'::regprocedure)) <> '${md5(r.prosrc)}' then raise exception 'public.${sig} is not the reviewed version'; end if;`)
      bodies.push(def.trimEnd() + ';\n')
    }
    const views = []
    for (const [v, subs] of Object.entries(VIEWS)) {
      const r = (await c.query(`select pg_get_viewdef(c.oid) def, c.reloptions from pg_class c where c.oid = $1::regclass`, ['public.' + v])).rows[0]
      let def = r.def
      for (const [from, to, n] of subs) { const k = count(def, from); if (k !== n) throw new Error(`${v}: "${from}" found ${k} times, expected ${n}`); def = def.split(from).join(to) }
      guards.push(`  if md5(pg_get_viewdef('public.${v}'::regclass)) <> '${md5(r.def)}' then raise exception 'public.${v} is not the reviewed version'; end if;`)
      const opts = r.reloptions && r.reloptions.length ? ` with (${r.reloptions.join(', ')})` : ''
      views.push(`create or replace view public.${v}${opts} as\n${def.trim().replace(/;$/, '')};\n`)
    }
    out = HEAD + guards.join('\n') + '\n' + MID + bodies.join('\n') + '\n' + views.join('\n') + TAIL
  } finally { await c.end(); const a = new (require('pg').Client)({ connectionString: BASE }); await a.connect(); await a.query('drop database if exists nivenxa_cs02_build with (force)'); await a.end() }
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : ''
    if (cur !== out) { console.error('the committed package differs from a fresh build'); process.exit(1) }
    console.log('the committed package equals a fresh build; sha256 ' + crypto.createHash('sha256').update(out).digest('hex'))
    return
  }
  fs.writeFileSync(OUT, out)
  console.log('written ' + path.relative(process.cwd(), OUT) + '; sha256 ' + crypto.createHash('sha256').update(out).digest('hex'))
})().catch((e) => { console.error(e.message); process.exit(1) })
