/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// POST-SNAPSHOT RECORDS REPORT on REAL PostgreSQL: the record fingerprint (supabase/proposed/living-record-fingerprint.sql) and the offline comparer
// (scripts/ops/living-post-snapshot-report.cjs). Synthetic data on the production-state baseline (template nivenxa_baseline_production).
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-post-snapshot-report-test.cjs [results.json]
const fs = require('fs'), path = require('path'), os = require('os')
const { execFileSync } = require('child_process')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const { checkReadOnlyScript } = require('../../scripts/lib/readonly-sql-guard.cjs')
const { compare, load } = require('../../scripts/ops/living-post-snapshot-report.cjs')

const BASE = process.env.NIVENXA_TEST_DATABASE_URL
const target = assertTestDatabaseTarget(BASE)
if (target.kind !== 'local') { console.error('These tests only run on a LOCAL PostgreSQL.'); process.exit(3) }
const repo = path.resolve(__dirname, '..', '..')
const FP = fs.readFileSync(path.join(repo, 'supabase', 'proposed', 'living-record-fingerprint.sql'), 'utf8')
const REPORT = path.join(repo, 'scripts', 'ops', 'living-post-snapshot-report.cjs')
const outPath = process.argv[2] || path.join(os.tmpdir(), 'living-post-snapshot-report-results.json')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-psr-'))
const results = []; let fails = 0
const rec = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail || '') }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '   -> ' + String(detail).slice(0, 300))) }
const urlFor = (db) => { const u = new URL(BASE); u.pathname = '/' + db; return u.toString() }
const ID = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`
const U = { adminA: ID(1), treasA: ID(2), adminB: ID(3), newOwner: ID(4) }
const APT = { A: 'aaaaaaaa-0000-4000-8000-00000000000a', B: 'bbbbbbbb-0000-4000-8000-00000000000b' }
const FLAT = { A1: 'a1a1a1a1-0000-4000-8000-0000000000a1', A2: 'a2a2a2a2-0000-4000-8000-0000000000a2', B1: 'b1b1b1b1-0000-4000-8000-0000000000b1' }
const MM = { A: 'cccccccc-0000-4000-8000-00000000000a', B: 'cccccccc-0000-4000-8000-00000000000b' }
const PAY = { keep: 'eeeeeeee-0000-4000-8000-000000000001', edit: 'eeeeeeee-0000-4000-8000-000000000002', del: 'eeeeeeee-0000-4000-8000-000000000003', added: 'eeeeeeee-0000-4000-8000-000000000004', backdated: 'eeeeeeee-0000-4000-8000-000000000005' }
const EXP = { voided: 'ffffffff-0000-4000-8000-000000000001' }
const WR = { A1: '99999999-0000-4000-8000-000000000001' }
const SECRET_TEXT = 'Very private description 4711'

async function fingerprint(c, file) {
  await c.query('begin read only')
  try { const r = await c.query({ name: 'fp', text: FP }); fs.writeFileSync(file, JSON.stringify({ target: 'local test', rows: r.rows })); return r.rows } finally { await c.query('rollback') }
}

;(async () => {
  const gate = checkReadOnlyScript(FP)
  rec('the fingerprint script passes the production read-only gate (one SELECT, no write or side-effect keyword or function)', gate.ok, gate.problems.join('; '))
  const a = new Client({ connectionString: BASE }); await a.connect()
  await a.query('drop database if exists psr with (force)'); await a.query("create database psr template nivenxa_baseline_production encoding 'UTF8'"); await a.end()
  const c = new Client({ connectionString: urlFor('psr') }); await c.connect(); await c.query("set timezone = 'UTC'")
  for (const [k, id] of Object.entries(U)) await c.query('insert into auth.users (id, email) values ($1, $2)', [id, k + '@psr.invalid'])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JOINAAAA',$3), ($2,'B','x','x','JOINBBBB',$4)`, [APT.A, APT.B, U.adminA, U.adminB])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$4,'A1'),($2,$4,'A2'),($3,$5,'B1')`, [FLAT.A1, FLAT.A2, FLAT.B1, APT.A, APT.B])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$5,'admin',null)`, [U.adminA, U.treasA, U.adminB, APT.A, APT.B])
  await c.query(`insert into public.living_maintenance_months (id, apartment_id, month, created_by, period_end) values ($1,$3,'2026-11-01',$4,'2026-11-30'),($2,$5,'2026-11-01',$6,'2026-11-30')`, [MM.A, MM.B, APT.A, U.adminA, APT.B, U.adminB])
  await c.query(`insert into public.living_payments (id, apartment_id, maintenance_month_id, flat_id, amount, recorded_by, payment_date) values ($1,$4,$5,$6,1000,$7,'2026-11-05'),($2,$4,$5,$6,2000,$7,'2026-11-06'),($3,$4,$5,$6,3000,$7,'2026-11-07')`, [PAY.keep, PAY.edit, PAY.del, APT.A, MM.A, FLAT.A1, U.treasA])
  await c.query(`insert into public.living_expenses (id, apartment_id, maintenance_month_id, description, amount, recorded_by, expense_date) values ($1,$2,$3,$4,555,$5,'2026-11-10')`, [EXP.voided, APT.A, MM.A, SECRET_TEXT, U.treasA])
  await c.query(`insert into public.living_water_readings (id, apartment_id, flat_id, month, previous_reading, current_reading) values ($1,$2,$3,'2026-11-01',100,120)`, [WR.A1, APT.A, FLAT.A1])
  await c.query(`insert into public.living_service_types (name, created_by) values ('Plumber', $1)`, [U.adminA])
  await c.query(`insert into public.living_expense_categories (name) values ('Global default')`)

  const before = (await c.query(`select count(*)::int n from public.living_payments`)).rows[0].n
  const snapFile = path.join(tmp, 'snapshot.json'), curFile = path.join(tmp, 'current.json')
  const s1 = await fingerprint(c, snapFile)
  rec('the fingerprint runs inside a READ ONLY transaction and changes nothing', (await c.query(`select count(*)::int n from public.living_payments`)).rows[0].n === before, '')
  rec('the fingerprint holds no name, description or amount: only identifiers, row hashes, dates and statuses', !JSON.stringify(s1).includes(SECRET_TEXT) && !JSON.stringify(s1).includes('Plumber') && !JSON.stringify(s1).includes('3000'), 'value found in output')
  rec('the fingerprint has one structure row per legacy table (31) plus a row per record', s1.filter((r) => r.record_type === '__schema__').length === 31, s1.filter((r) => r.record_type === '__schema__').length)
  const snapAt = s1[0].fingerprint_taken_at
  await c.query(`select pg_sleep(0.05)`)

  // ── changes after the snapshot ─────────────────────────────────────────
  await c.query(`insert into public.living_payments (id, apartment_id, maintenance_month_id, flat_id, amount, recorded_by, payment_date) values ($1,$2,$3,$4,700,$5,'2026-12-01')`, [PAY.added, APT.A, MM.A, FLAT.A2, U.treasA])
  await c.query(`update public.living_payments set amount = 2100 where id = $1`, [PAY.edit])
  await c.query(`delete from public.living_payments where id = $1`, [PAY.del])
  await c.query(`update public.living_expenses set voided_at = now(), void_reason = 'duplicate' where id = $1`, [EXP.voided])
  await c.query(`update public.living_water_readings set current_reading = 125, updated_at = now() where id = $1`, [WR.A1])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,'owner',$3)`, [U.newOwner, APT.A, FLAT.A2])
  await c.query(`insert into public.living_service_types (name, created_by) values ('Lift', $1)`, [U.adminB])
  // A record whose creation time lies BEFORE the snapshot but which was not in it (e.g. a back-dated or restored row): must be flagged.
  await c.query(`insert into public.living_payments (id, apartment_id, maintenance_month_id, flat_id, amount, recorded_by, payment_date, created_at) values ($1,$2,$3,$4,10,$5,'2026-10-01','2026-10-01T00:00:00Z')`, [PAY.backdated, APT.A, MM.A, FLAT.A2, U.treasA])
  await fingerprint(c, curFile)

  const res = compare(load(snapFile, 's'), load(curFile, 'c'))
  const find = (id) => res.rows.filter((r) => r.record_id === id)
  const one = (id) => { const f = find(id); return f.length === 1 ? f[0] : null }
  rec('comparable: same table structure on both sides', res.comparable, JSON.stringify(res.problems))
  rec('the snapshot time defaults to the time the snapshot fingerprint was taken', res.snapshotAt === new Date(snapAt).toISOString(), res.snapshotAt)
  const pAdded = one(PAY.added)
  rec('a payment recorded after the snapshot is reported as CREATED, with apartment, creation time, effective date and financial reconciliation', pAdded && pAdded.change === 'created' && pAdded.apartment_ref === APT.A && pAdded.created_at && pAdded.effective_date === '2026-12-01' && pAdded.financial && /re-reconcile/.test(pAdded.reconciliation) && /freeze-time load/.test(pAdded.migration), JSON.stringify(pAdded))
  const pEdit = one(PAY.edit)
  rec('a corrected payment is reported as MODIFIED, and its change time is stated as not recorded (payments keep none)', pEdit && pEdit.change === 'modified' && /not recorded/.test(pEdit.changed_at), JSON.stringify(pEdit))
  const pDel = one(PAY.del)
  rec('a deleted payment is reported as DELETED from the snapshot, with the deletion time stated as not recorded', pDel && pDel.change === 'deleted' && /not recorded/.test(pDel.changed_at) && pDel.effective_date === '2026-11-07' && /must not be used/.test(pDel.migration), JSON.stringify(pDel))
  const eVoid = one(EXP.voided)
  rec('a voided expense is reported as a REVERSAL, with its void time and the previous status', eVoid && eVoid.change === 'reversed (voided)' && eVoid.status === 'voided' && eVoid.previous_status === 'manual' && /as recorded/.test(eVoid.changed_at), JSON.stringify(eVoid))
  const wr = one(WR.A1)
  rec('a changed water reading is MODIFIED with the change time the application recorded', wr && wr.change === 'modified' && /as recorded by the application/.test(wr.changed_at) && wr.effective_date === '2026-11-01', JSON.stringify(wr))
  const mem = res.rows.find((r) => r.record_type === 'living_memberships' && r.change === 'created')
  rec('a new resident membership is CREATED with an access reconciliation note', mem && /access/.test(mem.reconciliation) && !mem.financial, JSON.stringify(mem))
  const st = res.rows.find((r) => r.record_type === 'living_service_types' && r.change === 'created')
  rec('a shared-list entry is attributed to the apartment of the person who added it', st && st.apartment_ref === APT.B, JSON.stringify(st))
  const bd = one(PAY.backdated)
  rec('a record created "before" the snapshot but absent from it is flagged as an ANOMALY', bd && /investigate/.test(bd.anomaly), JSON.stringify(bd))
  rec('unchanged records are not listed (the untouched payment, the global category, apartment B\'s month)', find(PAY.keep).length === 0 && !res.rows.some((r) => r.apartment_ref === 'global') && find(MM.B).length === 0, JSON.stringify(res.rows.map((r) => r.record_id)))
  rec('exactly the 8 expected changes are reported', res.rows.length === 8, res.rows.length + ': ' + res.rows.map((r) => r.record_type + ':' + r.change).join(' '))

  // ── the CLI writes JSON, CSV and Markdown, and holds no value ─────────
  const outDir = path.join(tmp, 'out')
  const cli = JSON.parse(execFileSync(process.execPath, [REPORT, '--snapshot', snapFile, '--current', curFile, '--out-dir', outDir], { encoding: 'utf8' }))
  const md = fs.readFileSync(path.join(outDir, 'living-post-snapshot-report.md'), 'utf8'), csvText = fs.readFileSync(path.join(outDir, 'living-post-snapshot-report.csv'), 'utf8')
  rec('the command writes the JSON, CSV and Markdown report with the same counts', cli.created === 4 && cli.modified === 2 && cli.reversed === 1 && cli.deleted === 1 && cli.anomalies === 1 && fs.existsSync(path.join(outDir, 'living-post-snapshot-report.json')), JSON.stringify(cli))
  rec('the written report holds no description, name or amount', !md.includes(SECRET_TEXT) && !csvText.includes('2100') && !md.includes('Lift'), 'value found')
  rec('the written report states its limitations (deletions, change times, repeated changes)', /Limitations/.test(md) && /keeps no audit trail/.test(md) && /changed several times/.test(md), '')
  rec('the written report says it is not a migration mechanism', /not a migration mechanism/.test(md), '')

  // ── a structure change makes the fingerprints incomparable (no misleading report) ─
  await c.query(`alter table public.living_notices add column psr_extra text`)
  const curFile2 = path.join(tmp, 'current2.json'); await fingerprint(c, curFile2)
  let code = 0; try { execFileSync(process.execPath, [REPORT, '--snapshot', snapFile, '--current', curFile2, '--out-dir', path.join(tmp, 'out2')], { stdio: 'pipe' }) } catch (e) { code = e.status }
  rec('if a table\'s structure changed between the fingerprints the command refuses (exit 3) and writes no report', code === 3 && !fs.existsSync(path.join(tmp, 'out2')), 'exit ' + code)
  let code2 = 0; try { execFileSync(process.execPath, [REPORT, '--snapshot', snapFile], { stdio: 'pipe' }) } catch (e) { code2 = e.status }
  rec('incomplete arguments are refused (exit 2)', code2 === 2, 'exit ' + code2)

  await c.end()
  const z = new Client({ connectionString: BASE }); await z.connect(); await z.query('drop database if exists psr with (force)'); await z.end()
  fs.rmSync(tmp, { recursive: true, force: true })
  fs.writeFileSync(outPath, JSON.stringify({ when: new Date().toISOString(), passed: results.filter((r) => r.ok).length, failed: fails, results }, null, 1))
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`)
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('ERR', e.message); process.exit(2) })
