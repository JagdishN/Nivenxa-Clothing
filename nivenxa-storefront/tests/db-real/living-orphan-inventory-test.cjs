/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// CR-07: the read-only stored-file inventory (scripts/staging/living-orphan-inventory.cjs --local-test) on REAL local PostgreSQL with the whole release stack: one file or record of every class is planted
// and must be classified as such, nothing may change, and the output may not hold a path or a file name. LOCAL ONLY, synthetic.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-orphan-inventory-test.cjs [results.json]
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process')
const { createDb, MIGRATIONS, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 700))) }
const id = (n) => `0f000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), U = id(9), DB = 'nivenxa_orphan_inv', PLANTED_NAME = 'Private-Resident-Name'
;(async () => {
  const c = await createDb(BASE, DB)
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const p of manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key))) { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  await c.query(`alter table storage.objects add column if not exists created_at timestamptz not null default now() - interval '10 days', add column if not exists updated_at timestamptz`)
  await c.query(`insert into storage.buckets (id, name) values ('living-documents', 'living-documents'), ('expense-receipts', 'expense-receipts') on conflict do nothing`)
  await c.query('set session_replication_role = replica')   // the records are planted directly: their workflows are tested elsewhere
  for (const [a, n] of [[A, 'A'], [B, 'B']]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'x','x',$3,$4)`, [a, n, 'J' + n, U])
  const obj = (bucket, p, size = 100, age = '10 days') => c.query(`insert into storage.objects (bucket_id, name, metadata, created_at) values ($1,$2,jsonb_build_object('size', $3::int, 'mimetype', 'application/pdf'), now() - $4::interval)`, [bucket, p, size, age])
  const exp = async (n, status) => { await c.query(`insert into public.biz_expenses (id, apartment_id, category_code, description, amount, expense_date, recognition_date, treatment, funding, status, created_by) values ($1,$2,'MAINTENANCE_REPAIR','x',1,'2026-11-01','2026-11-01','operating','bank',$3,$4)`, [id(n), A, status, U]); return id(n) }
  const doc = (n, e, p, sha, bytes = 100) => c.query(`insert into public.biz_expense_documents (id, apartment_id, expense_id, storage_path, sha256, mime_type, bytes, added_by) values ($1,$2,$3,$4,$5,'application/pdf',$6,$7)`, [id(n), A, e, p, sha.repeat(64), bytes, U])
  const live = await exp(100, 'draft'), voided = await exp(101, 'rejected')
  const P = (s) => `${A}/${s}-${PLANTED_NAME}.pdf`
  await doc(200, live, P('live'), 'a'); await obj('expense-documents', P('live'))                                              // active
  await doc(201, voided, P('voided'), 'b'); await obj('expense-documents', P('voided'))                                        // historical
  await doc(202, live, P('gone'), 'c')                                                                                        // missing file
  await obj('expense-documents', P('orphan'), 777)                                                                           // unreferenced
  await obj('expense-documents', P('just-now'), 5, '1 hour')                                                                 // recent: an upload may be in progress
  await obj('expense-documents', `stray/${PLANTED_NAME}.pdf`)                                                                      // unknown owner
  await doc(204, live, P('size'), 'd', 50); await obj('expense-documents', P('size'), 60)                                     // size differs
  await doc(205, live, P('live-copy'), 'a'); await obj('expense-documents', P('live-copy'))                                   // same content twice
  await c.query(`insert into public.living_expenses (id, apartment_id, maintenance_month_id, category, description, amount, recorded_by, receipt_path, expense_date) values ($1,$2,$6,'x','x',1,$3,$4,'2026-11-01'), ($5,$2,$6,'x','x',1,$3,$4,'2026-11-01')`, [id(300), A, U, P('receipt'), id(301), id(302)])
  await obj('expense-receipts', P('receipt'))                                                                                // two records, one file
  await c.query(`insert into public.living_bill_documents (id, apartment_id, month, label, category, file_path, uploaded_by) values ($1,$2,'2026-11-01','x','other',$3,$4)`, [id(400), B, P('wrong-apartment'), U])
  await obj('living-documents', P('wrong-apartment'))                                                                        // the file sits under another apartment
  await c.query(`insert into public.biz_reading_photos (id, apartment_id, month, storage_path, sha256, mime_type, bytes, purpose, status, uploaded_by) values ($1,$2,'2026-11-01',$3,$4,'image/jpeg',10,'reading','registered',$5)`, [id(500), A, P('photo'), 'e'.repeat(64), U])   // waits for its file
  await c.query('set session_replication_role = origin')
  const out = path.join(os.tmpdir(), `nx-orphan-${process.pid}.json`)
  const go = () => spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'scripts', 'staging', 'living-orphan-inventory.cjs'), '--local-test', '--out', out], { env: { ...process.env, INVENTORY_DB: DB }, encoding: 'utf8' })
  const r = go(); if (!fs.existsSync(out)) { rec('the inventory runs', false, r.stderr + r.stdout); process.exit(1) }
  const text = fs.readFileSync(out, 'utf8'), j = JSON.parse(text), e = j.livingBuckets['expense-documents']
  rec('the inventory runs in read-only transactions and ends cleanly', r.status === 0 && j.readOnly === true, r.stderr)
  rec('ACTIVE references are counted (3: the live document, its copy and the one whose size differs)', e.active === 3, JSON.stringify(e))
  rec('HISTORICAL: the file of a rejected expense is kept as history, not called an orphan', e.historical === 1 && j.detail.some((d) => d.class === 'historical' && d.records[0].includes('expense rejected')), JSON.stringify(e))
  rec('UNREFERENCED: exactly the one old file that no record names, with its size', e.unreferenced === 1 && e.unreferenced_bytes === 777, JSON.stringify(e))
  rec('PENDING: a file younger than a day with no record yet is not called an orphan', e.pending_or_interrupted === 1, JSON.stringify(e))
  rec('PENDING: an upload that was registered and never arrived is listed as waiting, not as missing evidence', j.livingBuckets['reading-evidence'].pending_records_without_file === 1 && j.livingBuckets['reading-evidence'].missing_files === 0, JSON.stringify(j.livingBuckets['reading-evidence']))
  rec('UNKNOWN: a file outside every apartment folder has unknown ownership', e.unknown_owner_or_purpose === 1, JSON.stringify(e))
  rec('MISSING: the record whose file is gone is listed', e.missing_files === 1 && j.missing.filter((m) => m.class === 'missing_file').length === 1, JSON.stringify(j.missing))
  rec('DUPLICATE: one file named by two records is ambiguous, and the same content stored twice is counted', j.livingBuckets['expense-receipts'].duplicate_or_ambiguous === 1 && j.sameContentStoredMoreThanOnce === 1, JSON.stringify(j.livingBuckets['expense-receipts']))
  rec('a file kept under another apartment\'s folder, and a size that differs from its record, are both flagged', j.detail.some((d) => d.path_outside_apartment) && j.detail.some((d) => d.size_differs_from_record), JSON.stringify(j.detail))
  rec('PRIVACY: the output holds no path, file name or apartment id', !text.includes(PLANTED_NAME) && !text.includes(A) && !text.includes(B), 'private text found')
  rec('NOTHING CHANGED: row counts, storage objects and migration history are identical before and after', j.unchanged === true && j.before.storageObjects.n === 9, JSON.stringify(j.before))
  const again = go(); rec('an existing output file is never overwritten', again.status === 2, again.status)
  fs.unlinkSync(out); await c.end()
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ test: 'living-orphan-inventory', at: new Date().toISOString(), results }, null, 1))
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('FATAL', e.message, e.where || ''); process.exit(1) })
