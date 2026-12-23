/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Builds package 7q (apartment-local dates; DT-01, DT-02; document 52, Option A) from the installed release stack on a throwaway local PostgreSQL.
//   NIVENXA_TEST_DATABASE_URL=… node scripts/dev/build-local-dates-package.cjs [--check]
// Every function and view that used the UTC day (current_date) is listed here with the apartment it belongs to. The package replaces only that expression; it refuses to
// install unless every object is exactly the version read here (MD5), and checks every result (MD5). A use that is not listed stops the build.
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const { createDb, MIGRATIONS, readMigration } = require('../../tests/db-real/lib/pg-caller-client.cjs')
const manifest = require('../lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const SUP = path.join(__dirname, '..', '..', 'supabase'), OUT = path.join(SUP, 'proposed', '20261231999920_living_apartment_local_dates.sql')
const readRepo = (f) => fs.readFileSync(path.join(SUP, f), 'utf8').replace(/\r/g, '')
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex'), sha = (s) => crypto.createHash('sha256').update(s).digest('hex')
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const PRE = ['migrations/20261203100000_d1_security_containment.sql', 'migrations/20261203110000_chess_ai_usage_controls.sql', 'proposed/20261203120000_living_nxp018_authorization_fix.sql',
  'proposed/20261205100000_living_nxp020_023_authorization_hardening.sql', 'proposed/20261208100000_living_recovery_atomic_publication.sql', 'proposed/20261209100000_living_legacy_privilege_hardening.sql']

const T = (a) => `public.fnd_local_today(${a})`, ST = (a) => `public.fnd_i_start_day(${a})`
// the first line after which the apartment is known and the caller is allowed: a missing date is filled in there
const ALLOWED = (a, fn = 'fnd_is_admin') => `if not public.${fn}(${a}) then raise exception 'not allowed' using errcode = '42501'; end if;`
const fill = (p, a, fn) => [[ALLOWED(a, fn), ALLOWED(a, fn) + `\n  ${p} := coalesce(${p}, ${T(a)});   -- 7q: no date means today where the apartment is`]]

// function -> the apartment for the remaining uses of current_date, or special edits [old, new] applied first
const FN = {
  biz_add_flat_relationship: { edits: fill('p_from', 'p_apartment') },
  biz_apartment_today: { edits: [['  return public.biz_i_local_today(p_apartment);', '  -- 7q: the day where the apartment is; NULL (never another zone\'s day) while it has no valid time zone. Rules use fnd_local_today, which refuses instead\n  return (select (public.fnd_now() at time zone z.tz)::date from public.fnd_i_zone(p_apartment, public.fnd_now()) z);']] },
  biz_apply_unapplied_money: { a: 'p.apartment_id' },
  biz_bank_stage: { a: 'p_apartment' },
  biz_claim_decision_status: {},
  biz_correct_expense: { a: 'e.apartment_id' },
  biz_create_apartment: { edits: [
    ['v_code text;', 'v_code text; v_today date;'],
    ['\n  loop\n', '\n  -- 7q: the first records carry the day of the zone the apartment is created in (its template); the settings do not exist yet\n  select public.fnd_i_local_today(t.timezone) into v_today from public.fnd_regional_templates t where t.code = p_template;\n  if v_today is null then raise exception \'unknown regional template %\', p_template using errcode = \'22023\'; end if;\n  loop\n'],
    ['insert into public.fnd_memberships (user_id, apartment_id, created_by) values (v_uid, v_apt, v_uid)', 'insert into public.fnd_memberships (user_id, apartment_id, created_by, valid_during, recorded_on) values (v_uid, v_apt, v_uid, daterange(v_today, null, \'[)\'), v_today)'],
    ['insert into public.fnd_management_roles (apartment_id, membership_id, role) values (v_apt, v_mem, \'admin\');', 'insert into public.fnd_management_roles (apartment_id, membership_id, role, valid_during, recorded_on, valid_period) values (v_apt, v_mem, \'admin\', daterange(v_today, null, \'[)\'), v_today, tstzrange(now(), null, \'[)\'));'],
    ['public.fnd_apply_regional_template(v_apt, p_template, p_effective_from)', 'public.fnd_apply_regional_template(v_apt, p_template, coalesce(p_effective_from, v_today))']] },
  biz_decide_approval_policy: {},
  biz_decide_join_request: { edits: [['valid_during @> current_date', 'public.fnd_covers_today(valid_during, apartment_id)']] },
  biz_decide_late_charge_policy: {},
  biz_end_flat_relationship: { edits: fill('p_end', 'r.apartment_id') },
  biz_expected_resident_link: { edits: [['\n  p_from := coalesce(p_from, current_date);', '']] },   // both functions it calls fill the day in
  biz_expense_cycle_for: { a: 'p_apartment' },
  biz_financial_report: { a: 'p_apartment' },
  biz_grant_role: { edits: [['if p_from <> current_date then', `if p_from is not null and p_from <> ${T('m.apartment_id')} then`], ['coalesce(p_from, current_date)', `coalesce(p_from, ${ST('m.apartment_id')})`]] },
  biz_i_activation_status: { edits: [['public.fnd_settings_on(p_apartment, current_date)', 'public.fnd_settings_on(p_apartment, public.fnd_access_day(p_apartment))']] },
  biz_i_budget_split: { a: 'b.apartment_id' },
  biz_i_claim_block: {}, biz_i_flat_owner: {}, biz_i_governance_version: {}, biz_i_is_poster: {}, biz_i_sole_decider: {}, biz_i_user_may_decide: {}, biz_i_water_operator_count: {},
  biz_i_recovery_candidates: {}, biz_i_recovery_confirmer: {}, biz_i_recovery_confirmer_x: {},
  biz_i_do_grant_role: { a: 'START m.apartment_id' }, biz_i_do_remove_role: { a: 'START m.apartment_id' },
  biz_i_do_revoke_membership: { edits: [['v_end date := current_date;', 'v_end date;'], ["if m.status = 'revoked' then return; end if;", `if m.status = 'revoked' then return; end if;\n  v_end := ${ST('m.apartment_id')};`]] },
  biz_i_expense_natural_month: { a: 'p_apartment' },
  biz_i_flat_config_write: { a: 'v_apt' },
  biz_i_late_fix_exec: {}, biz_i_money_check: {}, biz_prepare_late_charges: {}, biz_propose_late_charge_policy: {}, biz_reverse_advance_transfer: {}, biz_reverse_money_entry: {}, biz_transfer_advance: {},
  biz_i_local_today: { body: `\n  select public.fnd_local_today(p_apartment)\n` }, biz_i_report_today: { body: `\n  select public.fnd_local_today(p_apartment)\n` },
  biz_i_policy_check: { a: 'p_apartment' },
  biz_i_post_adjustment_exec: { a: 'per.apartment_id' },
  biz_i_request_confirmer: { edits: ['biz_i_recovery_confirmer_x', 'biz_i_recovery_confirmer'].map((f) => [f + '(q.apartment_id, p_user, q.requested_at::date)', f + '(q.apartment_id, p_user, public.fnd_i_start_day(q.apartment_id, q.requested_at))']) },
  biz_i_reverse_expense_payment_exec: { edits: fill('p_date', 'p.apartment_id', 'fnd_can_post') },
  biz_i_reverse_resident_payment_exec: { edits: fill('p_date', 'p.apartment_id', 'fnd_can_post') },
  biz_i_rule: { a: 'p_apartment' },
  biz_meter_evidence_register: { a: 'v_ap' },
  biz_meter_fault_close: { a: 'f.apartment_id' },
  biz_meter_fault_confirm: { edits: [['v_on date := current_date;', 'v_on date;'], [ALLOWED('f.apartment_id', 'fnd_can_post'), ALLOWED('f.apartment_id', 'fnd_can_post') + `\n  v_on := ${T('f.apartment_id')};`]] },
  biz_meter_fault_report: { a: 'm.apartment_id' },
  biz_meter_fault_run: { a: 'p_apartment', edits: fill('p_on', 'p_apartment', 'fnd_can_post') },
  biz_meter_fault_set_policy: { a: 'p_apartment' },
  biz_meter_replacement_record: { a: 'f.apartment_id' },
  biz_meter_replacement_verify: { a: 'r.apartment_id' },
  biz_opening_decide: { a: 'b.apartment_id' },
  // the application sends no date when none was typed: today where the apartment is. A repeated request without a date is the same request, also after midnight
  biz_pay_expense: { edits: [['v_old.amount = p_amount and v_old.paid_date = p_date then', 'v_old.amount = p_amount and (p_date is null or v_old.paid_date = p_date) then'],
    ["  if e.status <> 'recognised' then", `  p_date := coalesce(p_date, ${T('e.apartment_id')});   -- 7q: no date means today where the apartment is\n  if e.status <> 'recognised' then`]] },
  biz_preview_payment_remainder: { a: 'p_apartment' },
  biz_propose_budget_outcome: { a: 'r.apartment_id' },
  biz_reallocate_payment: { a: 'p.apartment_id' },
  biz_record_budget_reconciliation: { a: 'b.apartment_id' },
  biz_request_governance_recovery: { a: 'START p_apartment' }, biz_request_governance_recovery_exceptional: { a: 'START p_apartment' },
  biz_reschedule_recovery: { a: 's.apartment_id' },
  biz_reverse_expense_payment: { edits: [["'date', p_date", `'date', coalesce(p_date, ${T('p.apartment_id')})`]] },
  biz_reverse_resident_payment: { edits: [["'date', p_date", `'date', coalesce(p_date, ${T('p.apartment_id')})`]] },
  biz_set_responsible: { edits: fill('p_from', 'v_apt') },
  biz_transition_flat: { edits: fill('p_on', 'v_apt') },
  biz_update_expense_claim: { a: 'e.apartment_id' },
  biz_utility_fault_apply_estimate: { a: 'f.apartment_id' }, biz_utility_fault_confirm: { a: 'f.apartment_id' }, biz_utility_fault_report: { a: 'm.apartment_id' },
  biz_void_expense: { edits: fill('p_date', 'e.apartment_id', 'fnd_can_post') },
  biz_water_bulk_readings: { a: 'p_apartment' },
  fnd_accept_invitation: { edits: [['valid_during @> current_date', 'public.fnd_covers_today(valid_during, apartment_id)']] },
  // memberships of the earlier system start on the UTC day they were created, as before; only a day that has not begun where the apartment is (or, without a zone, anywhere) is brought back:
  // otherwise a person who joined today would start in the future, and opening the records of an apartment created today would be refused for half a day
  fnd_backfill_from_legacy: { edits: [["v_since := (l.created_at at time zone 'UTC')::date;", `v_since := least((l.created_at at time zone 'UTC')::date, ${ST('p_apartment')});`]], utcInstant: true },
  fnd_apply_regional_template: { edits: [['  v_today := public.fnd_i_local_today(t.timezone);', '  v_today := public.fnd_i_local_today(t.timezone);\n  p_effective_from := coalesce(p_effective_from, v_today);   -- 7q: no date means today in the template\'s own zone']] },
  fnd_has_role: {}, fnd_is_member: {}, fnd_my_flat_ids: {},
  fnd_i_local_today: { edits: [['now() at time zone p_timezone', 'public.fnd_now() at time zone p_timezone']] },
  fnd_i_role_bound: { a: 'START p_apartment' },
  fnd_i_trg_role_period: { a: 'START new.apartment_id' },
  living_i_records_guard: { edits: [["(n->>'period_end')::date >= (now() at time zone 'utc')::date then date_trunc('month', now() at time zone 'utc')::date", "(n->>'period_end')::date >= public.living_i_today(v_apt) then date_trunc('month', public.living_i_today(v_apt))::date"]] },
}
const VIEW = { biz_v_apartment_profile: 'a.id', biz_v_apartment_setup: '', biz_v_expense_cycle: 'a.id', biz_v_flat_config: 'c.apartment_id', biz_v_flat_directory: 'f.apartment_id', biz_v_maintenance_policies: 'apartment_id', biz_v_member_roles: 'r.apartment_id',
  biz_v_members: '', biz_v_meter_faults: 'f.apartment_id', biz_v_meter_health: 'a.id', biz_v_my_contexts: '', biz_v_receipts: '', biz_v_utility_meter_faults: 'f.apartment_id', biz_v_water_config: 'a.id', biz_v_water_meter_mappings: 'x.apartment_id', biz_v_water_tariffs: 'apartment_id' }

const USES = /current_date|localtimestamp|localtime\b|(?<!_)now\(\)::date|(?<!_)now\(\) at time zone|_at::date|_at\)::date|_at at time zone|biz_apartment_today\(/i
const once = (s, a, b, who) => { const n = s.split(a).length - 1; if (n !== 1) throw new Error(`${who}: expected once, found ${n}: ${a}`); return s.replace(a, () => b) }
function change(name, src) {
  const r = FN[name]; if (!r) throw new Error('not listed: ' + name)
  if (r.body) return r.body
  let s = src
  for (const [a, b] of r.edits || []) s = once(s, a, b, name)
  s = s.replace(/(\w+)\.valid_during @> current_date/g, 'public.fnd_covers_today($1.valid_during, $1.apartment_id)')
  if (name !== 'biz_apartment_today') s = s.replace(/public\.biz_apartment_today\(/g, 'public.fnd_local_today(')
  if (/current_date/i.test(s)) { if (!r.a) throw new Error('no apartment for ' + name); s = s.replace(/current_date/gi, r.a.startsWith('START ') ? ST(r.a.slice(6)) : T(r.a)) }
  if (!r.utcInstant && USES.test(s.replace(/\('now'\)/g, ''))) throw new Error('still uses a UTC day: ' + name + ' ' + s.match(USES)[0])
  return s
}
function changeView(name, d) {
  if (!(name in VIEW)) throw new Error('view not listed: ' + name)
  let s = d.replace(/(\w+)\.valid_during @> CURRENT_DATE/g, 'public.fnd_covers_today($1.valid_during, $1.apartment_id)')
  if (name === 'biz_v_receipts') s = once(s, '(r.recorded_at)::date', 'public.biz_apartment_day(r.apartment_id, r.recorded_at)', name)
  if (/CURRENT_DATE/.test(s)) { if (!VIEW[name]) throw new Error('no apartment for view ' + name); s = s.replace(/CURRENT_DATE/g, `public.biz_apartment_today(${VIEW[name]})`) }
  return s
}
async function main() {
  const c = await createDb(BASE, 'nivenxa_local_dates_build')
  try {
    await c.query('grant select, insert, update, delete on storage.objects to anon, authenticated')
    for (const f of PRE) await c.query(readRepo(f))
    for (const m of MIGRATIONS) await c.query(readMigration(m))
    for (const p of manifest.ordered({ until: '7p' }).filter((x) => !['1', '2', '3', '4', '5'].includes(x.key))) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
    await c.query("set search_path = ''")
    const fns = (await c.query(`select p.proname n, p.oid::regprocedure::text sig, p.prosrc src, pg_get_function_arguments(p.oid) args from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%' or p.proname like 'living\\_i\\_%') order by 2`)).rows
      .filter((f) => USES.test(f.src) || /CURRENT_DATE/.test(f.args) || ['fnd_i_local_today', 'biz_apartment_today', 'biz_pay_expense'].includes(f.n))
    const rows = []
    for (const f of fns) {
      const after = change(f.n, f.src)
      rows.push({ sig: f.sig, before: md5(f.src), after: md5(after), src: f.src, out: after, dflt: /CURRENT_DATE/.test(f.args) })
    }
    for (const k of Object.keys(FN)) if (!rows.some((r) => r.sig.startsWith('public.' + k + '('))) throw new Error('listed but not found: ' + k)
    const views = (await c.query(`select c.relname n, pg_get_viewdef(c.oid) d, c.reloptions o from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v' and pg_get_viewdef(c.oid) ~* 'CURRENT_DATE|_at\\)::date|_at at time zone|now\\(\\)\\)?::date' order by 1`)).rows
      .map((v) => ({ n: v.n, o: v.o, d: v.d, out: changeView(v.n, v.d), before: md5(v.d) }))
    for (const k of Object.keys(VIEW)) if (!views.some((v) => v.n === k)) throw new Error('view listed but not found: ' + k)
    const recon = (await c.query('select sha256, body from public.biz_recon_definitions order by installed_at desc, sha256 limit 1')).rows[0]
    const sql = template(rows, views, recon)
    if (process.argv.includes('--check')) { const same = fs.existsSync(OUT) && fs.readFileSync(OUT, 'utf8') === sql.package; console.log(same ? 'the package file is exactly what this script builds' : 'DIFFERENT from the package file'); process.exitCode = same ? 0 : 1 }
    else { fs.writeFileSync(OUT, sql.package); fs.writeFileSync(path.join(path.dirname(OUT), 'financial-acceptance-reconciliation.sql'), sql.recon); console.log(`${rows.length} functions (${rows.filter((r) => r.dflt).length} with a default date), ${views.length} views; reconciliation ${sql.reconSha}; wrote ${path.basename(OUT)} ${sql.package.length} bytes`) }
  } finally { await c.end() }
}
const RECON_OLD = 'left join lateral public.fnd_settings_on(a.id, current_date) s on true'
const RECON_NEW = 'left join lateral (select x.* from public.fnd_apartment_settings x where x.apartment_id = a.id and x.effective_from <= (now() at time zone x.timezone)::date order by x.effective_from desc limit 1) s on true'
function template(rows, views, recon) {
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`
  const newRecon = once(recon.body, RECON_OLD, RECON_NEW, 'reconciliation'), reconSha = sha(newRecon)
  const ap = (n) => { const a = FN[n].a || ''; return a.startsWith('START ') ? [a.slice(6), 'start'] : [a, a ? 'today' : ''] }
  const name = (sig) => sig.replace(/^public\./, '').replace(/\(.*/, '')
  const edits = rows.flatMap((r) => (FN[name(r.sig)].body ? [] : (FN[name(r.sig)].edits || []).map((e, i) => [r.sig, i + 1, e[0], e[1]])))
  const pkg = `-- LIVING: "TODAY" IS THE APARTMENT'S OWN DAY (package 7q, 20261231999920; DT-01 and DT-02, document 52 Option A). PROPOSED; NOT installed on staging or production.
-- Installs AFTER 7p (20261231999910) and BEFORE 7r and CR-02 Part A. Generated by scripts/dev/build-local-dates-package.cjs from the installed release stack; reviewed and checksummed
-- like every package.
--
-- BEFORE: every rule about "today" read the database's UTC day. In India that day starts at 05:30, so for five and a half hours each night today's meter reading was "in the future" (DT-02),
--   an apartment configured "from today" looked unconfigured to the integrity check (DT-01), and a correction made on the 1st was posted in the month before.
-- AFTER: one function answers "which day is it in this apartment": fnd_local_today(apartment), from the time zone in the apartment's own settings (the setting in force on ITS day), or, before any
--   setting exists, from the regional template it was created with. WITHOUT a valid zone it REFUSES with the reason. No rule uses UTC or the browser's zone instead.
-- ACCESS (members, roles, links to a flat) cannot answer with an error, so for an apartment without a valid zone a date that still differs somewhere on Earth is read strictly: access that
--   ends is over as soon as the day has begun anywhere (fnd_access_day). For almost every row the question does not arise and no zone is looked up (fnd_covers_today).
-- START DATES the system fills in itself (a new membership, the day a record was entered) use the apartment's day; without a zone, the earliest day still running anywhere, so that a record
--   never starts in the future.
-- UNCHANGED: every stored date and record, every column type, every instant (created, posted, approved, audit, role periods, invitations), and who may do what.
-- ${rows.length} functions and ${views.length} views change only in that expression; the package refuses to install unless each is exactly the reviewed version. One transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $$
begin
  if to_regprocedure('public.biz_i_payment_moves(uuid)') is null then raise exception 'package 7p (payment reversal) must be installed first'; end if;
  if to_regprocedure('public.fnd_local_today(uuid)') is not null then raise exception 'this package is already installed'; end if;
  if (select sha256 from public.biz_recon_definitions order by installed_at desc, sha256 limit 1) is distinct from ${q(recon.sha256)} then raise exception 'the stored reconciliation is not the reviewed version'; end if;
end $$;

-- ═══ 1. the clock, the zone, the day ═══
-- one place that reads the clock for a DAY (a test replaces this function in its own database; the verification checks that it is now())
create function public.fnd_now() returns timestamptz language sql stable as $$ select now() $$;
comment on function public.fnd_now() is '7q: the instant from which "today" is worked out. Instants that are stored (created, posted, approved) keep using now()';

create function public.fnd_i_zone(p_apartment uuid, p_at timestamptz, out tz text, out problem text) returns record language plpgsql stable security definer set search_path = '' as $$
declare s record; v_first text; v text;
begin
  for s in select x.effective_from, x.timezone from public.fnd_apartment_settings x where x.apartment_id = p_apartment order by x.effective_from desc loop
    begin
      if s.effective_from <= (p_at at time zone s.timezone)::date then tz := s.timezone; return; end if;   -- the setting in force on the apartment's OWN day
    exception when invalid_parameter_value then problem := 'the time zone recorded for this apartment is not valid: correct its regional settings first'; return; end;
    v_first := s.timezone;
  end loop;
  if v_first is not null then tz := v_first; return; end if;   -- configured, but only from a later day: the zone is known all the same
  select t.timezone into v from public.fnd_audit_events e join public.fnd_regional_templates t on t.code = e.detail ->> 'template'
   where e.apartment_id = p_apartment and e.action in ('regional_template_applied', 'initial_settings_applied') order by e.at desc, e.id desc limit 1;
  if v is null then problem := 'this apartment has no time zone yet: complete its regional settings first'; return; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = v) then problem := 'the time zone recorded for this apartment is not valid: correct its regional settings first'; return; end if;
  tz := v;
end $$;

create function public.fnd_i_local_day(p_apartment uuid, p_at timestamptz) returns date language plpgsql stable security definer set search_path = '' as $$
declare z record;
begin
  select * into z from public.fnd_i_zone(p_apartment, p_at);
  if z.tz is null then raise exception '%', z.problem using errcode = '22023'; end if;   -- never another zone's day
  return (p_at at time zone z.tz)::date;
end $$;

create function public.fnd_local_today(p_apartment uuid) returns date language sql stable security definer set search_path = '' as $$ select public.fnd_i_local_day(p_apartment, public.fnd_now()) $$;

-- the day a record the system creates by itself starts on
create function public.fnd_i_start_day(p_apartment uuid, p_at timestamptz default null) returns date language plpgsql stable security definer set search_path = '' as $$
declare z record; v_at timestamptz := coalesce(p_at, public.fnd_now());
begin
  select * into z from public.fnd_i_zone(p_apartment, v_at);
  if z.tz is null then return ((v_at at time zone 'UTC') - interval '12 hours')::date; end if;   -- the earliest calendar day still running anywhere on Earth
  return (v_at at time zone z.tz)::date;
end $$;

-- the day access is judged by. Callable, because views call it as the signed-in person: for an apartment the caller has no connection with it answers as for one that does not exist (CS-03)
create function public.fnd_access_day(p_apartment uuid) returns date language plpgsql stable security definer set search_path = '' as $$
declare z record; v_at timestamptz := public.fnd_now(); v_last date := ((v_at at time zone 'UTC') + interval '14 hours')::date;   -- the latest calendar day that has begun anywhere on Earth
begin
  if auth.uid() is not null and not exists (select 1 from public.fnd_memberships m where m.user_id = auth.uid() and m.apartment_id = p_apartment)
     and not exists (select 1 from public.living_memberships m where m.user_id = auth.uid() and m.apartment_id = p_apartment)
     and not exists (select 1 from public.biz_opening_reviewers r where r.user_id = auth.uid() and r.apartment_id = p_apartment) then return v_last; end if;
  select * into z from public.fnd_i_zone(p_apartment, v_at);
  if z.tz is null then return v_last; end if;
  return (v_at at time zone z.tz)::date;
end $$;

-- is this period running today in that apartment? Looks the zone up only when the answer depends on it (the period starts or ends within a day of now). No fixed search_path: PostgreSQL can then
-- fold it into the query; every name in it is qualified.
create function public.fnd_covers_today(p_period daterange, p_apartment uuid) returns boolean language sql stable as $$
  select case
    when p_period operator(pg_catalog.@>) pg_catalog.daterange(((public.fnd_now() at time zone 'UTC') - interval '12 hours')::date, ((public.fnd_now() at time zone 'UTC') + interval '14 hours')::date, '[]') then true
    when not (p_period operator(pg_catalog.&&) pg_catalog.daterange(((public.fnd_now() at time zone 'UTC') - interval '12 hours')::date, ((public.fnd_now() at time zone 'UTC') + interval '14 hours')::date, '[]')) then false
    else p_period operator(pg_catalog.@>) public.fnd_access_day(p_apartment) end
$$;

-- the apartment's day of an instant, for views (NULL to outsiders, like biz_apartment_today)
create function public.biz_apartment_day(p_apartment uuid, p_at timestamptz) returns date language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.fnd_is_member(p_apartment) then return null; end if;
  return (select (p_at at time zone z.tz)::date from public.fnd_i_zone(p_apartment, p_at) z);
end $$;

-- the day for the screens and for the earlier system (its apartments have no settings until they move): the apartment's own zone, or, before any setting exists, the zone of the regional template every
-- apartment is set up with here ('IN', the same one the "Open your records" step applies). An invalid zone is refused, never replaced.
create function public.living_i_today(p_apartment uuid) returns date language plpgsql stable security definer set search_path = '' as $$
declare z record; v_tz text;
begin
  select * into z from public.fnd_i_zone(p_apartment, public.fnd_now());
  if z.tz is null and not exists (select 1 from public.fnd_apartment_settings x where x.apartment_id = p_apartment) and not exists (select 1 from public.fnd_audit_events e where e.apartment_id = p_apartment and e.action in ('regional_template_applied', 'initial_settings_applied')) then
    select t.timezone into v_tz from public.fnd_regional_templates t where t.code = 'IN';
    if exists (select 1 from pg_catalog.pg_timezone_names n where n.name = v_tz) then return (public.fnd_now() at time zone v_tz)::date; end if;
  end if;
  if z.tz is null then raise exception '%', z.problem using errcode = '22023'; end if;
  return (public.fnd_now() at time zone z.tz)::date;
end $$;
create function public.living_apartment_today(p_apartment uuid) returns date language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not (public.fnd_is_member(p_apartment) or exists (select 1 from public.living_memberships m where m.user_id = auth.uid() and m.apartment_id = p_apartment)) then return null; end if;
  return public.living_i_today(p_apartment);
end $$;

revoke all on function public.fnd_now(), public.fnd_i_zone(uuid, timestamptz), public.fnd_i_local_day(uuid, timestamptz), public.fnd_local_today(uuid), public.fnd_i_start_day(uuid, timestamptz),
  public.fnd_access_day(uuid), public.fnd_covers_today(daterange, uuid), public.biz_apartment_day(uuid, timestamptz), public.living_i_today(uuid), public.living_apartment_today(uuid) from public, anon, authenticated;
grant execute on function public.fnd_now(), public.fnd_access_day(uuid), public.fnd_covers_today(daterange, uuid), public.biz_apartment_day(uuid, timestamptz), public.living_apartment_today(uuid) to authenticated;

-- ═══ 2. the functions ═══
-- apt: the apartment in that function. kind: today = refuse without a zone; start = a day the system fills in. d: it also had CURRENT_DATE as a default argument (now NULL = today there)
create temp table dt_fn (sig text primary key, apt text not null, kind text not null, d boolean not null, before_md5 text not null, after_md5 text not null) on commit drop;
insert into pg_temp.dt_fn values
${rows.map((r) => `  (${[r.sig, ...ap(name(r.sig))].map(q).join(', ')}, ${r.dflt}, ${q(r.before)}, ${q(r.after)})`).join(',\n')};
-- the edits that are more than that expression, in order
create temp table dt_edit (sig text not null, n int not null, old_text text not null, new_text text not null, primary key (sig, n)) on commit drop;
insert into pg_temp.dt_edit values
${edits.map((e) => `  (${q(e[0])}, ${e[1]}, ${q(e[2])}, ${q(e[3])})`).join(',\n')};

do $$
declare r record; e record; p pg_catalog.pg_proc; d text; s text;
begin
  for r in select * from pg_temp.dt_fn order by sig loop
    select * into p from pg_catalog.pg_proc where oid = to_regprocedure(r.sig);
    if p.oid is null or md5(p.prosrc) <> r.before_md5 then raise exception '% is not the reviewed version', r.sig; end if;
    s := p.prosrc;
    if p.proname in ('biz_i_local_today', 'biz_i_report_today') then s := E'\\n  select public.fnd_local_today(p_apartment)\\n'; end if;
    for e in select * from pg_temp.dt_edit x where x.sig = r.sig order by x.n loop
      if length(s) - length(replace(s, e.old_text, '')) <> length(e.old_text) then raise exception 'edit % of % does not fit', e.n, r.sig; end if;
      s := replace(s, e.old_text, e.new_text);
    end loop;
    s := regexp_replace(s, '(\\w+)\\.valid_during @> current_date', 'public.fnd_covers_today(\\1.valid_during, \\1.apartment_id)', 'g');
    if p.proname <> 'biz_apartment_today' then s := replace(s, 'public.biz_apartment_today(', 'public.fnd_local_today('); end if;
    if r.kind <> '' then s := regexp_replace(s, 'current_date', case r.kind when 'start' then 'public.fnd_i_start_day(' else 'public.fnd_local_today(' end || r.apt || ')', 'gi'); end if;
    if md5(s) <> r.after_md5 then raise exception 'unexpected result for %', r.sig; end if;
    d := replace(pg_get_functiondef(p.oid), p.prosrc, s);
    if r.d then d := replace(d, 'date DEFAULT CURRENT_DATE', 'date DEFAULT NULL::date'); end if;
    execute d;
    if (select md5(x.prosrc) from pg_catalog.pg_proc x where x.oid = p.oid) <> r.after_md5 or pg_get_function_arguments(p.oid) ~ 'CURRENT_DATE' then raise exception '% was not replaced as reviewed', r.sig; end if;
  end loop;
end $$;

-- ═══ 3. the views ═══
create temp table dt_view (name text primary key, apt text not null, before_md5 text not null, after_md5 text not null) on commit drop;
insert into pg_temp.dt_view values
${views.map((v) => `  (${[v.n, VIEW[v.n], v.before, md5(v.out)].map(q).join(', ')})`).join(',\n')};
do $$
declare r record; d text; s text; o text[];
begin
  for r in select * from pg_temp.dt_view order by name loop
    select pg_get_viewdef(c.oid), c.reloptions into d, o from pg_catalog.pg_class c where c.oid = to_regclass('public.' || r.name);
    if d is null or md5(d) <> r.before_md5 then raise exception 'the view % is not the reviewed version', r.name; end if;
    if o is distinct from array['security_barrier=true'] then raise exception 'the view % has unexpected options', r.name; end if;
    s := regexp_replace(d, '(\\w+)\\.valid_during @> CURRENT_DATE', 'public.fnd_covers_today(\\1.valid_during, \\1.apartment_id)', 'g');
    s := replace(s, '(r.recorded_at)::date', 'public.biz_apartment_day(r.apartment_id, r.recorded_at)');
    if r.apt <> '' then s := replace(s, 'CURRENT_DATE', 'public.biz_apartment_today(' || r.apt || ')'); end if;
    if md5(s) <> r.after_md5 then raise exception 'unexpected result for the view %', r.name; end if;
    execute 'create or replace view public.' || quote_ident(r.name) || ' with (security_barrier = true) as ' || s;
  end loop;
end $$;

-- ═══ 4. start dates the tables filled in with the UTC day ═══
create function public.fnd_i_trg_local_day() returns trigger language plpgsql security definer set search_path = '' as $$
declare v date;
begin
  if new.valid_during is null then v := public.fnd_i_start_day(new.apartment_id); new.valid_during := daterange(v, null, '[)'); end if;
  if tg_argv[0] = 'recorded_on' then   -- on its own: the responsibility table has no such column, and one condition naming it would be refused there
    if new.recorded_on is null then new.recorded_on := coalesce(v, public.fnd_i_start_day(new.apartment_id)); end if;
  end if;
  return new;
end $$;
revoke all on function public.fnd_i_trg_local_day() from public, anon, authenticated;
alter table public.fnd_memberships alter column valid_during drop default, alter column recorded_on drop default;
alter table public.fnd_management_roles alter column valid_during drop default, alter column recorded_on drop default;
alter table public.fnd_flat_relationships alter column valid_during drop default, alter column recorded_on drop default;
alter table public.fnd_flat_responsibility alter column valid_during drop default;
-- the name sorts before every other trigger of these tables: the day is there when they run
create trigger a_fnd_local_day before insert on public.fnd_memberships for each row execute function public.fnd_i_trg_local_day('recorded_on');
create trigger a_fnd_local_day before insert on public.fnd_management_roles for each row execute function public.fnd_i_trg_local_day('recorded_on');
create trigger a_fnd_local_day before insert on public.fnd_flat_relationships for each row execute function public.fnd_i_trg_local_day('recorded_on');
create trigger a_fnd_local_day before insert on public.fnd_flat_responsibility for each row execute function public.fnd_i_trg_local_day('');

-- ═══ 5. the stored reconciliation: each apartment's settings on its own day (DT-01) ═══
do $$
declare v text; w text;
begin
  select body into v from public.biz_recon_definitions where sha256 = ${q(recon.sha256)};
  w := replace(v, ${q(RECON_OLD)}, ${q(RECON_NEW)});
  if encode(sha256(convert_to(w, 'UTF8')), 'hex') <> ${q(reconSha)} then raise exception 'unexpected reconciliation text'; end if;
  insert into public.biz_recon_definitions (sha256, body, label) values (${q(reconSha)}, w, 'financial-acceptance-reconciliation.sql, 7q (DT-01)');
end $$;

-- ═══ 6. nothing is left ═══
do $$
declare v text;
begin
  select string_agg(p.oid::regprocedure::text, ', ') into v from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%' or p.proname like 'living\\_i\\_%')
    and (p.prosrc || ' ' || pg_get_function_arguments(p.oid)) ~* 'current_date|localtimestamp|(^|[^_])now\\(\\)(::date| at time zone ''utc'')';
  if v is not null then raise exception 'still uses the UTC day: %', v; end if;
  select string_agg(c.relname, ', ') into v from pg_catalog.pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v' and pg_get_viewdef(c.oid) ~* 'current_date|now\\(\\)\\)?::date';
  if v is not null then raise exception 'views still using the UTC day: %', v; end if;
  if exists (select 1 from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\\_%' or p.proname like 'biz\\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')) then
    raise exception 'a financial function is callable by anonymous visitors'; end if;
end $$;
commit;
`
  return { package: pkg, recon: newRecon, reconSha }
}
main().catch((e) => { console.error(e.message); process.exit(1) })
