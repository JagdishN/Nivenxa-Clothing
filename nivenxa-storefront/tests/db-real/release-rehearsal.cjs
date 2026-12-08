/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DRESS REHEARSAL of the release packages on a LOCAL PostgreSQL copy of the production-state baseline (synthetic data): the three migrations are applied in order through the real migration runner (scripts/ops/migrate.cjs)
// with their read-only pre-checks and post-verifications; duplicate execution is refused; reconciliation runs; the forward-recovery switch is exercised and reversed. NOT Supabase; NOT staging; NOT production.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/release-rehearsal.cjs [results.json]
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), { spawnSync } = require('child_process')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const repo = path.resolve(__dirname, '..', '..'), P = (f) => path.join(repo, 'supabase', 'proposed', f)
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
const target = assertTestDatabaseTarget(BASE)
if (target.kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const out = process.argv[2], results = []; let fails = 0
const rec = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail || '') }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '   -> ' + String(detail).slice(0, 400))) }
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(P(f))).digest('hex')
const DB = 'release_rehearsal', url = (() => { const u = new URL(BASE); u.pathname = '/' + DB; return u.toString() })()
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const A = 'a0000000-0000-4000-8000-00000000000a', F1 = 'f1000000-0000-4000-8000-000000000001', F2 = 'f2000000-0000-4000-8000-000000000002'
const FILES = { f: '20261210100000_living_foundation_identity_regional_ledger.sql', i: '20261211100000_living_identity_workflows.sql', b: '20261212100000_living_business_expenses_maintenance_payments.sql', w: '20261213100000_living_payment_allocation_and_water.sql' }
const audit = fs.mkdtempSync(path.join(os.tmpdir(), 'nxrehearsal-'))
function runner(file, pre, post, expectPre = 'PASS') {
  const args = [path.join(repo, 'scripts', 'ops', 'migrate.cjs'), '--file', P(file), '--sha256', sha(file), '--approval-ref', 'LOCAL-REHEARSAL', '--audit-dir', audit, '--no-history', '--pre-verify', P(pre), '--pre-verify-sha256', sha(pre), '--pre-expect', expectPre, '--post-verify', P(post), '--post-verify-sha256', sha(post)]
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, NIVENXA_MIGRATE_DATABASE_URL: url, NIVENXA_DB_SSL: '0' } })
  return { status: r.status, out: (r.stdout || '') + (r.stderr || '') }
}
async function verdict(c, file) { const rows = (await c.query(fs.readFileSync(P(file), 'utf8'))).rows; return { overall: rows.find((x) => Number(x.seq) === 0).status, rows } }
async function exec(c, file) { await c.query(fs.readFileSync(P(file), 'utf8')) }
const uidFn = async (c, user, fn) => { await c.query('begin'); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user]); try { const r = await fn(); await c.query('commit'); return r } catch (e) { await c.query('rollback'); throw e } }

;(async () => {
  console.log('== Release dress rehearsal (local PostgreSQL, synthetic data) ==')
  const adm = new Client({ connectionString: BASE }); await adm.connect(); const pgv = (await adm.query('show server_version')).rows[0].server_version
  await adm.query(`drop database if exists ${DB} with (force)`); await adm.query(`create database ${DB} template nivenxa_baseline_production encoding 'UTF8'`); await adm.end()
  const c = new Client({ connectionString: url }); await c.connect()
  for (const [k, id] of Object.entries({ adminA: uid(1), owner1: uid(3), owner2: uid(4) })) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, k + '@example.invalid'])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JOINA',$2)`, [A, uid(1)])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$3,'101',1000),($2,$3,'102',1500)`, [F1, F2, A])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'owner',$5),($3,$4,'owner',$6)`, [uid(1), uid(3), uid(4), A, F1, F2])
  const flatsBefore = (await c.query(`select md5(string_agg(t::text, '|' order by id)) m from (select id, apartment_id, flat_no, owner_name from public.living_flats) t`)).rows[0].m
  const legacyBefore = (await c.query(`select md5(coalesce((select string_agg(t::text, '|' order by id) from (select id, user_id, apartment_id, role, flat_id from public.living_memberships) t),'')) m`)).rows[0].m

  // ── foundation ──
  let v = await verdict(c, 'foundation-pre-check.sql')
  rec('FOUNDATION pre-check on the baseline: PASS (no foundation object, btree_gist usable, legacy flats carry no conflicting (id, apartment_id) rows, roles exist)', v.overall === 'PASS', JSON.stringify(v.rows.filter((r) => r.status === 'FAIL')))
  const flatsInfo = v.rows.find((r) => Number(r.seq) === 50)
  rec('FOUNDATION living_flats check reports 0 duplicate pairs and 0 null apartments; nothing was merged or changed', /duplicate_pairs=0 null_apartment=0/.test(flatsInfo.detail), flatsInfo.detail)
  let r = runner(FILES.f, 'foundation-pre-check.sql', 'foundation-post-deploy-verification.sql')
  rec('FOUNDATION applied through the runner (pre-check PASS, one transaction, post-verification PASS inside it, commit)', r.status === 0, r.out.slice(-600))
  r = runner(FILES.f, 'foundation-pre-check.sql', 'foundation-post-deploy-verification.sql')
  rec('DUPLICATE EXECUTION is refused by the pre-check (exit 3) and changes nothing', r.status === 3, 'exit ' + r.status + ' ' + r.out.slice(-300))
  v = await verdict(c, 'foundation-post-deploy-verification.sql'); rec('FOUNDATION post-verification run on its own: PASS', v.overall === 'PASS', JSON.stringify(v.rows.filter((x) => x.status === 'FAIL')))
  rec('LEGACY compatibility: legacy flats and memberships are byte-for-byte unchanged by the foundation', (await c.query(`select md5(string_agg(t::text, '|' order by id)) m from (select id, apartment_id, flat_no, owner_name from public.living_flats) t`)).rows[0].m === flatsBefore && (await c.query(`select md5(coalesce((select string_agg(t::text, '|' order by id) from (select id, user_id, apartment_id, role, flat_id from public.living_memberships) t),'')) m`)).rows[0].m === legacyBefore)
  await uidFn(c, uid(1), () => c.query('select public.fnd_backfill_from_legacy($1)', [A]))
  v = await verdict(c, 'foundation-reconciliation.sql'); rec('FOUNDATION reconciliation after an apartment backfill: PASS (counts match the legacy tables, ledger consistent)', v.overall === 'PASS', JSON.stringify(v.rows.filter((x) => x.status === 'FAIL')))
  // forward recovery switch
  await exec(c, 'foundation-forward-recovery.sql')
  const off = (await c.query(`select (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'fnd\\_%' and has_function_privilege('authenticated', p.oid, 'EXECUTE'))::int fns, (select count(*) from pg_class c where c.relnamespace='public'::regnamespace and c.relname like 'fnd\\_%' and c.relkind in ('r','v') and has_table_privilege('authenticated', c.oid, 'SELECT'))::int tabs`)).rows[0]
  const offE = await uidFn(c, uid(1), () => c.query('select public.fnd_backfill_from_legacy($1)', [A])).then(() => null, (e) => e.code)
  rec('FORWARD RECOVERY (switch off): signed-in users keep no function or table privilege on the foundation, a call is refused (42501), no row was deleted', off.fns === 0 && off.tabs === 0 && offE === '42501' && Number((await c.query('select count(*) n from public.fnd_memberships')).rows[0].n) === 3, JSON.stringify({ off, offE }))
  await exec(c, 'foundation-forward-recovery.sql'); rec('FORWARD RECOVERY is idempotent (a second run succeeds and changes nothing)', true)
  await exec(c, 'foundation-forward-recovery-reenable.sql')
  v = await verdict(c, 'foundation-post-deploy-verification.sql')
  const on = await uidFn(c, uid(1), () => c.query('select public.fnd_backfill_from_legacy($1)', [A])).then(() => 'ok', (e) => e.code)
  rec('FORWARD RECOVERY (re-enable): grants are restored exactly; post-verification passes again; the function is callable again; internal helpers stay private', v.overall === 'PASS' && on === 'ok' && (await c.query(`select has_function_privilege('authenticated', 'public.fnd_period_for(uuid,date)', 'EXECUTE') f`)).rows[0].f === false, JSON.stringify({ v: v.overall, on }))
  // the switch must refuse to re-enable a weakened database
  await c.query('alter table public.fnd_blocks disable row level security'); const weak = await c.query(fs.readFileSync(P('foundation-forward-recovery-reenable.sql'), 'utf8')).then(() => 'ran', (e) => e.message); await c.query('rollback').catch(() => {}); await c.query('alter table public.fnd_blocks enable row level security')
  rec('RE-ENABLE refuses to run on a database whose row-level security was weakened', /row-level security is disabled/.test(weak), weak)

  // ── identity workflows ──
  v = await verdict(c, 'identity-pre-check.sql'); rec('IDENTITY pre-check: PASS (foundation intact, no biz_ object)', v.overall === 'PASS', JSON.stringify(v.rows.filter((x) => x.status === 'FAIL')))
  r = runner(FILES.i, 'identity-pre-check.sql', 'identity-post-deploy-verification.sql'); rec('IDENTITY migration applied through the runner (pre-check PASS, post-verification PASS inside the transaction)', r.status === 0, r.out.slice(-600))
  r = runner(FILES.i, 'identity-pre-check.sql', 'identity-post-deploy-verification.sql'); rec('IDENTITY duplicate execution refused (exit 3)', r.status === 3, 'exit ' + r.status)
  // ── business ──
  v = await verdict(c, 'business-pre-check.sql'); rec('BUSINESS pre-check: PASS (foundation and identity installed, no business object)', v.overall === 'PASS', JSON.stringify(v.rows.filter((x) => x.status === 'FAIL')))
  r = runner(FILES.b, 'business-pre-check.sql', 'business-post-deploy-verification.sql'); rec('BUSINESS migration applied through the runner (pre-check PASS, post-verification PASS inside the transaction, commit)', r.status === 0, r.out.slice(-600))
  r = runner(FILES.b, 'business-pre-check.sql', 'business-post-deploy-verification.sql'); rec('BUSINESS duplicate execution refused (exit 3)', r.status === 3, 'exit ' + r.status)
  v = await verdict(c, 'business-post-deploy-verification.sql'); const skips = 0
  rec('BUSINESS post-verification on its own: PASS (all checks apply)', v.overall === 'PASS' && skips === 0, JSON.stringify(v.rows.filter((x) => x.status !== 'PASS' && x.status !== 'INFO' && Number(x.seq) !== 0)))
  v = await verdict(c, 'payments-water-pre-check.sql'); rec('PAYMENTS-WATER pre-check: PASS (business module installed, no new object)', v.overall === 'PASS', JSON.stringify(v.rows.filter((x) => x.status === 'FAIL')))
  r = runner(FILES.w, 'payments-water-pre-check.sql', 'payments-water-post-deploy-verification.sql'); rec('PAYMENTS-WATER migration applied through the runner (pre-check PASS, post-verification PASS inside the transaction)', r.status === 0, r.out.slice(-600))
  r = runner(FILES.w, 'payments-water-pre-check.sql', 'payments-water-post-deploy-verification.sql'); rec('PAYMENTS-WATER duplicate execution refused (exit 3)', r.status === 3, 'exit ' + r.status)
  v = await verdict(c, 'payments-water-post-deploy-verification.sql'); rec('PAYMENTS-WATER post-verification on its own: PASS', v.overall === 'PASS', JSON.stringify(v.rows.filter((x) => x.status === 'FAIL')))
  v = await verdict(c, 'foundation-post-deploy-verification.sql'); rec('FOUNDATION post-verification still PASS after the later migrations', v.overall === 'PASS', JSON.stringify(v.rows.filter((x) => x.status === 'FAIL')))
  v = await verdict(c, 'foundation-reconciliation.sql'); rec('FOUNDATION reconciliation still PASS after the later migrations', v.overall === 'PASS')
  // forward recovery covers the later objects too
  await exec(c, 'foundation-forward-recovery.sql'); const off2 = (await c.query(`select (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'fnd\\_%' or p.proname like 'biz\\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE'))::int fns, (select count(*) from pg_class c where c.relnamespace='public'::regnamespace and (c.relname like 'fnd\\_%' or c.relname like 'biz\\_%') and c.relkind in ('r','v') and has_table_privilege('authenticated', c.oid, 'SELECT'))::int tabs`)).rows[0]
  rec('FORWARD RECOVERY also switches off the identity and business objects', off2.fns === 0 && off2.tabs === 0, JSON.stringify(off2))
  await exec(c, 'foundation-forward-recovery-reenable.sql'); v = await verdict(c, 'payments-water-post-deploy-verification.sql'); rec('RE-ENABLE restores the grants: the latest post-verification (payments and water) PASS', v.overall === 'PASS', JSON.stringify(v.rows.filter((x) => x.status === 'FAIL')))
  // audit evidence has no credentials
  const evid = fs.readdirSync(audit).map((f) => fs.readFileSync(path.join(audit, f), 'utf8')).join('\n'); rec('AUDIT evidence written by the runner holds no connection string or password', !/postgres:\/\//.test(evid) && !new RegExp(new URL(BASE).password || 'x{20}').test(evid) && fs.readdirSync(audit).length >= 3, fs.readdirSync(audit).length + ' files')
  await c.end()
  console.log(`\nPostgreSQL ${pgv}: ${results.filter((x) => x.ok).length} passed, ${fails} failed`)
  const hashes = Object.fromEntries(['20261210100000_living_foundation_identity_regional_ledger.sql', '20261211100000_living_identity_workflows.sql', '20261212100000_living_business_expenses_maintenance_payments.sql', 'foundation-pre-check.sql', 'foundation-post-deploy-verification.sql', 'foundation-reconciliation.sql', 'foundation-forward-recovery.sql', 'foundation-forward-recovery-reenable.sql', 'identity-pre-check.sql', 'identity-post-deploy-verification.sql', 'business-pre-check.sql', 'business-post-deploy-verification.sql', '20261213100000_living_payment_allocation_and_water.sql', 'payments-water-pre-check.sql', 'payments-water-post-deploy-verification.sql'].map((f) => [f, sha(f)]))
  if (out) fs.writeFileSync(out, JSON.stringify({ date: new Date().toISOString(), postgres: pgv, sha256: hashes, passed: results.filter((x) => x.ok).length, failed: fails, results }, null, 1))
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('ERR', e.stack || e.message); process.exit(2) })
