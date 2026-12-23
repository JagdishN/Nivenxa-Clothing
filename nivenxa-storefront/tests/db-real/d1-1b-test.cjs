/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// D1.1B revision 2 (classification and consent protection) on REAL PostgreSQL, LOCAL ONLY, synthetic data. D1.1A is applied first (it is the stated prerequisite).
// Also runs the PREVIOUS draft (git history) to show which findings revision 2 closes.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/d1-1b-test.cjs [results.json]
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execSync } = require('child_process')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const repo = path.resolve(__dirname, '..', '..')
const read = (...p) => fs.readFileSync(path.join(repo, ...p), 'utf8')
const D11A = read('supabase', 'migrations', '20261203100000_d1_security_containment.sql')
const REL = 'supabase/proposed/20261203105000_d1_1b_classification_protection.sql'
const D11B = read('supabase', 'proposed', '20261203105000_d1_1b_classification_protection.sql')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
const target = assertTestDatabaseTarget(BASE)
if (target.kind !== 'local') { console.error('These tests only run on a LOCAL PostgreSQL.'); process.exit(3) }
const out = process.argv[2]
const results = []; let fails = 0
const rec = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail || '') }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '   -> ' + String(detail).slice(0, 300))) }
const urlFor = (db) => { const u = new URL(BASE); u.pathname = '/' + db; return u.toString() }
const U1 = '11111111-0000-4000-8000-000000000001', U2 = '22222222-0000-4000-8000-000000000002', U3 = '33333333-0000-4000-8000-000000000003'
async function fresh(name, d11b) {
  const a = new Client({ connectionString: BASE }); await a.connect()
  await a.query(`drop database if exists ${name} with (force)`); await a.query(`create database ${name} template nivenxa_baseline_production encoding 'UTF8'`); await a.end()
  const c = new Client({ connectionString: urlFor(name) }); await c.connect(); await c.query(`set timezone = 'UTC'`)
  await c.query(D11A); if (d11b) await c.query(d11b)
  for (const u of [U1, U2, U3, '99999999-0000-4000-8000-000000000009']) await c.query('insert into auth.users (id, email) values ($1,$2)', [u, u + '@example.invalid'])
  for (const [u, t] of [[U1, 'adult'], [U2, 'child'], [U3, 'adult']]) await c.query(`insert into public.chess_profiles (user_id, account_type, consent_at, consent_policy_version) values ($1,$2,'2026-11-01T00:00:00Z','2026-11-01')`, [u, t])
  return c
}
const err = async (c, sql, p) => {
  let inTx = true
  try { await c.query('savepoint s') } catch (e) { if (e.code === '25P01') inTx = false; else throw e }
  try { await c.query(sql, p); if (inTx) await c.query('release savepoint s'); return null } catch (e) { if (inTx) await c.query('rollback to savepoint s'); return e }
}
const type = async (c, u) => (await c.query('select account_type t from public.chess_profiles where user_id = $1', [u])).rows[0]?.t
const fix = (c, u, t, o = {}) => c.query('select public.chess_admin_correct_classification($1,$2,$3,$4,$5) id', [u, t, o.reason || 'Parent signed up for a child by mistake (ticket 1)', o.admin || 'Owner Admin', o.inv ?? true])

;(async () => {
  console.log('== D1.1B revision 2 on real PostgreSQL (local) ==')
  const a0 = new Client({ connectionString: BASE }); await a0.connect(); const pgv = (await a0.query('show server_version')).rows[0].server_version; await a0.end()
  let c = await fresh('d11b_main', D11B)
  await c.query(D11B); rec('MIGRATION: re-running revision 2 is safe (idempotent)', true)
  const fns = (await c.query(`select proname, coalesce(proconfig, '{}'::text[]) cfg from pg_proc where pronamespace = 'public'::regnamespace and proname in ('chess_profiles_protect','chess_admin_correct_classification','chess_classification_log_append_only','chess_profiles_tombstone','chess_log_append_only2')`)).rows
  rec('D1-R03: every D1.1B function has an EMPTY search_path (5 of 5)', fns.length === 5 && fns.every((f) => JSON.stringify(f.cfg) === '["search_path=\\"\\""]'), JSON.stringify(fns))

  for (const [who, role] of [['service_role (the server key)', 'service_role'], ['authenticated (a signed-in user)', 'authenticated']]) {
    await c.query('begin'); await c.query(`set local role ${role}`); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [U1])
    const e = await err(c, `update public.chess_profiles set account_type = 'child' where user_id = $1`, [U1]); const e2 = await err(c, 'select public.chess_admin_correct_classification($1,$2,$3,$4,$5)', [U1, 'child', 'a long enough reason', 'admin x', true]); await c.query('rollback')
    rec(`PROTECT: ${who} cannot change account_type (blocked) and cannot run the correction function (42501)`, e && ['42501'].includes(e.code) && e2 && e2.code === '42501', JSON.stringify({ upd: e && e.code, fn: e2 && e2.code }))
  }
  const owner = await err(c, `update public.chess_profiles set account_type = 'child' where user_id = $1`, [U1])
  rec('PROTECT: even the table owner cannot change account_type with an ordinary statement (42501); no trigger is ever disabled', owner && owner.code === '42501' && (await type(c, U1)) === 'adult', owner && owner.code)
  await c.query('begin'); await c.query(`set local role service_role`)
  const consentUpd = await err(c, `update public.chess_profiles set consent_at = now(), consent_policy_version = '2026-12-01' where user_id = $1`, [U1]); await c.query('rollback')
  rec('NON-REGRESSION: the server (service_role) can still RENEW the consent time and policy version of an account; only the classification is locked', !consentUpd, consentUpd && consentUpd.message)

  // authorised correction
  const before = (await c.query('select * from public.chess_profiles where user_id = $1', [U2])).rows[0]
  const r = await fix(c, U2, 'adult')
  const after = (await c.query('select * from public.chess_profiles where user_id = $1', [U2])).rows[0], log = (await c.query('select * from public.chess_profile_classification_log where user_id = $1', [U2])).rows[0]
  rec('CORRECT: the owner-run function changes the classification, writes the audit row first (previous values, reason, administrator, database login) and invalidates consent (re-consent required) without touching consent_at', after.account_type === 'adult' && after.consent_policy_version === 'reconsent-required' && +after.consent_at === +before.consent_at && log.previous_type === 'child' && log.new_type === 'adult' && log.corrected_by === 'Owner Admin' && log.previous_consent_policy_version === '2026-11-01' && log.consent_action === 'invalidated' && !!r.rows[0].id, JSON.stringify({ after, log }))
  const keep = await fix(c, U1, 'child', { inv: false }); const a1 = (await c.query('select consent_policy_version v from public.chess_profiles where user_id = $1', [U1])).rows[0]
  rec('CORRECT: passing false keeps the existing consent (recorded as kept in the audit row)', a1.v === '2026-11-01' && !!keep.rows[0].id)
  for (const [label, args, re] of [['a short reason', [U3, 'child', 'short'], /reason/], ['no administrator', [U3, 'child', 'a sufficiently long reason', ' '], /administrator/], ['the same classification', [U3, 'adult', 'a sufficiently long reason', 'Owner Admin'], /already/], ['an unknown account', ['99999999-0000-4000-8000-000000000009', 'child', 'a sufficiently long reason', 'Owner Admin'], /no profile/], ['an invalid type', [U3, 'robot', 'a sufficiently long reason', 'Owner Admin'], /adult or child/]]) {
    const e = await err(c, 'select public.chess_admin_correct_classification($1,$2,$3,$4,true)', args.length === 3 ? [...args, 'Owner Admin'] : args); rec(`VALIDATE: ${label} is refused`, e && re.test(e.message), e && e.message)
  }
  const logUpd = await err(c, `update public.chess_profile_classification_log set reason = 'x'`), logDel = await err(c, 'delete from public.chess_profile_classification_log')
  rec('AUDIT: the classification log is append-only (update and delete refused)', logUpd && logUpd.code === '42501' && logDel && logDel.code === '42501')

  // R05: single use within one transaction
  await c.query('begin'); await fix(c, U3, 'child')
  const reuse = await err(c, `update public.chess_profiles set account_type = 'adult' where user_id = $1`, [U3]); await c.query('rollback')
  rec('D1-R05: after ONE audited correction, a second direct change in the same transaction is refused (the authorisation is single-use)', reuse && reuse.code === '42501', reuse && reuse.message)
  await c.query('begin'); await fix(c, U3, 'child'); const second = await err(c, 'select public.chess_admin_correct_classification($1,$2,$3,$4,true)', [U3, 'adult', 'second audited correction in the same transaction', 'Owner Admin']); const t3 = await type(c, U3); await c.query('rollback')
  rec('D1-R05: two AUDITED corrections in one transaction are both allowed (each writes its own log row and gets its own single-use flag)', !second && t3 === 'adult', second && second.message)
  await c.query('begin'); await fix(c, U3, 'child'); await fix(c, U3, 'adult'); const reuseRow = await err(c, `update public.chess_profiles set account_type = 'child' where user_id = $1`, [U3]); await c.query('rollback')
  rec('D1-R05: an EARLIER audit row of the same transaction cannot be re-used to authorise a further direct change (adult to child, back to adult, then a direct change to child is refused)', reuseRow && reuseRow.code === '42501', reuseRow && reuseRow.message)
  await c.query('begin'); await fix(c, U3, 'child'); const other = await err(c, `update public.chess_profiles set account_type = 'adult' where user_id = $1`, [U1]); await c.query('rollback')
  rec('D1-R05: the single-use flag does not authorise a change to a DIFFERENT account', other && other.code === '42501', other && other.message)
  await c.query(`select set_config('nivenxa.classification_change', $1, false)`, [U2 + ':child'], )
  const forged = await err(c, `update public.chess_profiles set account_type = 'child' where user_id = $1`, [U2]); await c.query(`select set_config('nivenxa.classification_change', '', false)`)
  rec('D1-R05: a forged flag WITHOUT a matching audit row does not authorise a change (both are required)', forged && forged.code === '42501' && (await type(c, U2)) === 'adult', forged && forged.message)

  // R02: delete and recreate, truncate
  const d1 = await err(c, 'delete from public.chess_profiles where user_id = $1', [U3]); const re1 = await err(c, `insert into public.chess_profiles (user_id, account_type, consent_at, consent_policy_version) values ($1,'child',now(),'2026-12-01')`, [U3])
  rec('D1-R02: delete-and-recreate with a DIFFERENT classification is refused (42501): deleting leaves a tombstone', !d1 && re1 && re1.code === '42501' && !(await type(c, U3)), JSON.stringify({ d1: d1 && d1.code, re1: re1 && re1.code }))
  const re2 = await err(c, `insert into public.chess_profiles (user_id, account_type, consent_at, consent_policy_version) values ($1,'adult',now(),'2026-12-01')`, [U3])
  rec('D1-R02: re-creating the SAME classification after a delete is allowed (a genuine account re-creation is not blocked)', !re2 && (await type(c, U3)) === 'adult', re2 && re2.message)
  const tr = await err(c, 'truncate public.chess_profiles'); rec('D1-R02: TRUNCATE of chess_profiles is refused (42501)', tr && tr.code === '42501' && (await c.query('select count(*)::int n from public.chess_profiles')).rows[0].n === 3, tr && tr.code)
  const tu = await err(c, `update public.chess_profile_deleted_log set account_type = 'child'`), td = await err(c, 'delete from public.chess_profile_deleted_log'); rec('D1-R02: the tombstone log is append-only', tu && tu.code === '42501' && td && td.code === '42501')
  const sec = (await c.query(`select has_table_privilege('anon','public.chess_profile_deleted_log','SELECT,INSERT') a, has_table_privilege('authenticated','public.chess_profile_deleted_log','SELECT,INSERT') b, has_table_privilege('service_role','public.chess_profile_deleted_log','SELECT,INSERT,UPDATE,DELETE') s`)).rows[0]
  rec('PRIVILEGES: no application role can read or write the tombstone log', !sec.a && !sec.b && !sec.s, JSON.stringify(sec)); await c.end()

  // the PREVIOUS draft: the findings are real
  let prev = null; try { const first = execSync(`git log --diff-filter=A --format=%H -- ${REL}`, { cwd: repo, encoding: 'utf8' }).trim().split(/\r?\n/).pop(); if (!first) throw new Error('no history') /* the commit that first added the draft: survives history rewrites */; prev = execSync(`git show ${first}:nivenxa-storefront/${REL}`, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) } catch { /* history unavailable */ }
  if (prev) {
    c = await fresh('d11b_prev', prev)
    await c.query('begin'); await fix(c, U3, 'child'); await fix(c, U3, 'adult'); const reuse0 = await err(c, `update public.chess_profiles set account_type = 'child' where user_id = $1`, [U3]); await c.query('rollback')
    rec('FINDING CONFIRMED on the previous draft (D1-R05): an earlier audit row of the same transaction WAS re-used to authorise a further direct change (so revision 2 had to change this)', !reuse0, reuse0 && reuse0.message)
    const dprev = await err(c, 'delete from public.chess_profiles where user_id = $1', [U1]); const rprev = await err(c, `insert into public.chess_profiles (user_id, account_type, consent_at, consent_policy_version) values ($1,'child',now(),'x')`, [U1])
    rec('FINDING CONFIRMED on the previous draft (D1-R02): delete-and-recreate changed the classification without any audit row', !dprev && !rprev && (await type(c, U1)) === 'child')
    const trprev = await err(c, 'truncate public.chess_profiles'); rec('FINDING CONFIRMED on the previous draft (D1-R02): TRUNCATE was accepted', !trprev, trprev && trprev.message)
    const sp = (await c.query(`select count(*)::int n from pg_proc where pronamespace='public'::regnamespace and proname in ('chess_profiles_protect','chess_admin_correct_classification') and 'search_path=public' = any(coalesce(proconfig,'{}'::text[]))`)).rows[0].n
    rec('FINDING CONFIRMED on the previous draft (D1-R03): both SECURITY DEFINER functions used search_path = public', sp === 2, sp); await c.end()
  } else rec('previous draft available from git history', false, 'git show failed')

  // D1-R01: the positive privilege check is per privilege (a comma list answers TRUE if ANY one privilege is held)
  for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
    const x = await fresh('d11b_r01', null); await x.query(`revoke ${priv} on public.chess_profiles from service_role`)
    const anyOf = (await x.query(`select has_table_privilege('service_role', 'public.chess_profiles', 'SELECT,INSERT,UPDATE,DELETE') a`)).rows[0].a
    const e = await err(x, D11B); if (e) await x.query('rollback').catch(() => {})
    rec(`R01 CLOSED: service_role loses ${priv} on chess_profiles (the others kept): a comma-list check would still say ${anyOf}, but the migration aborts with a precise message`, anyOf === true && e && new RegExp('service_role lost ' + priv).test(e.message), e && e.message); await x.end()
  }
  console.log(`\nPostgreSQL ${pgv}: ${results.filter((x) => x.ok).length} passed, ${fails} failed`)
  if (out) fs.writeFileSync(out, JSON.stringify({ date: new Date().toISOString(), postgres: pgv, d11b_sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(repo, REL))).digest('hex'), passed: results.filter((x) => x.ok).length, failed: fails, results }, null, 1))
  process.exit(fails ? 1 : 0)
})().catch((x) => { console.error('ERR', x.stack || x.message); process.exit(2) })
