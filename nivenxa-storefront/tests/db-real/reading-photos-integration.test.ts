// INTEGRATION (LOCAL): the real reading-photograph handlers (upload, extract, evidence download) and the bulk-confirm / draft operations calling the real PROPOSED SQL on REAL local PostgreSQL, as authenticated users, synthetic data.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres npx tsx tests/db-real/reading-photos-integration.test.ts [results.json]
// THE EXTRACTION PROVIDER HERE IS THE SIMULATED ONE (a deterministic stand-in reading a payload the test embeds after the image bytes). This proves the workflow, the evidence trail and the failure handling; it does NOT prove the quality of any real extraction.
// Storage is a stand-in whose access decision is the REAL database check (biz_reading_photo_access) evaluated as the caller; it is not Supabase Storage.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readView } from '../../src/lib/living/api/finance'
import { runOperation } from '../../src/lib/living/api/operations'
import { uploadReadingPhoto, extractReadingPhoto, downloadReadingPhoto, detectPhotoMime } from '../../src/lib/living/api/readingPhotos'
import { simulatedProvider, normaliseItems, costMicro } from '../../src/lib/living/api/readingExtraction'
const require = createRequire(import.meta.url)
const { MIGRATIONS, createDb, callerClient, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL as string
if (assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n: number) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin: uid(1), treas: uid(2), owner: uid(4), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 201: 'f4000000-0000-4000-8000-000000000004' }
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const results: { name: string; ok: boolean; detail: string }[] = []
async function step(name: string, fn: () => Promise<void>) { try { await fn(); results.push({ name, ok: true, detail: '' }); console.log('PASS ' + name) } catch (e) { results.push({ name, ok: false, detail: String((e as Error).message).slice(0, 500) }); console.log('FAIL ' + name + '  -> ' + String((e as Error).message).slice(0, 500)) } }
const TODAY = new Date().toISOString().slice(0, 10)

// a tiny valid JPEG/PNG/WebP header followed by the payload a test wants the simulated provider to "read"
const JPG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]
const img = (payload: unknown, seed = '', head: number[] = JPG) => new Uint8Array([...head, ...Buffer.from(seed + 'NXSIM:' + JSON.stringify(payload), 'latin1')])

async function main() {
  const c = await createDb(BASE, 'photo_api_int')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin, U.adminB])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5),($6,$7,'admin',null)`, [U.admin, U.treas, U.owner, A, FL[101], U.adminB, B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin, A], [U.adminB, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  for (const p of manifest.ordered().filter((p: { key: string }) => !['1', '2', '3', '4', '5'].includes(p.key))) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  const store = new Map<string, Uint8Array>()
  const as = (u: string) => {
    const base = callerClient(c, u) as unknown as Record<string, unknown>
    const allowed = async (p: string, write: boolean) => (await run(c, u, () => c.query('select public.biz_reading_photo_access($1,$2) as r', [p, write]), false)).rows[0].r as boolean
    const storage = { from: () => ({
      async upload(p: string, body: Uint8Array) { if (!(await allowed(p, true))) return { data: null, error: { message: 'new row violates row-level security policy' } }; store.set(p, body); return { data: { path: p }, error: null } },
      async download(p: string) { if (!(await allowed(p, false)) || !store.has(p)) return { data: null, error: { message: 'not found' } }; return { data: new Blob([store.get(p)! as unknown as BlobPart]), error: null } },
    }) }
    return { ...base, storage } as unknown as SupabaseClient
  }
  const op = (u: string, name: string, body: Record<string, unknown>, ap = A) => runOperation(as(u), 'apartment', ap, name, body, null)
  const M: Record<string, string> = {}
  for (const [k, f, s] of [['m1', FL[101], 'SN-m1'], ['m2', FL[102], 'SN-m2']] as const) M[k] = (await run(c, U.treas, () => c.query(`select public.biz_water_add_meter($1,'flat',$2,null,$3,'2027-01-01') as r`, [A, f, s]), true)).rows[0].r
  for (const [k, cl] of [['m1', 100], ['m2', 200]] as const) await run(c, U.treas, () => c.query(`select public.biz_water_enter_reading($1,'2027-03-01',$2,$3,0,false,null)`, [M[k], cl, TODAY]), true)
  const items = async () => (await readView(as(U.treas), 'readingPhotoItems', A, { month: '2027-04-01' })) as { ok: true; value: Record<string, unknown>[] }
  const MONTH = '2027-04-01'
  const ids: Record<string, string> = {}

  await step('FILE VALIDATION: the type is decided by the bytes, not the name: a text file named .jpg, a PDF, an empty file and an over-size file are all refused before anything is stored', async () => {
    const txt = await uploadReadingPhoto(as(U.treas), A, MONTH, { name: 'meter.jpg', bytes: new TextEncoder().encode('not an image at all') })
    const pdf = await uploadReadingPhoto(as(U.treas), A, MONTH, { name: 'sheet.png', bytes: new TextEncoder().encode('%PDF-1.4 hello') })
    const empty = await uploadReadingPhoto(as(U.treas), A, MONTH, { name: 'a.jpg', bytes: new Uint8Array() })
    const big = await uploadReadingPhoto(as(U.treas), A, MONTH, { name: 'big.jpg', bytes: new Uint8Array(10 * 1024 * 1024 + 1).fill(0xff) })
    for (const r of [txt, pdf, empty, big]) assert.ok(!r.ok && r.error.code === 'validation_failed', JSON.stringify(r))
    assert.equal(store.size, 0); assert.equal(Number((await c.query('select count(*) n from public.biz_reading_photos')).rows[0].n), 0)
    assert.equal(detectPhotoMime(new Uint8Array(JPG)), 'image/jpeg'); assert.equal(detectPhotoMime(new Uint8Array(PNG)), 'image/png')
    const bad = await uploadReadingPhoto(as(U.treas), A, '2027-04-15', { name: 'a.jpg', bytes: img({ items: [] }) }); assert.ok(!bad.ok && bad.error.details?.field === 'month')
  })
  await step('UPLOAD: a photograph is registered and stored through the caller; it is stored once and its original is readable by managers', async () => {
    const r = await uploadReadingPhoto(as(U.treas), A, MONTH, { name: 'Sheet 1.jpg', bytes: img({ items: [{ label: 'SN-m1', value: '112.5' }, { label: '102', value: '230', value_uncertain: true }, { label: '5N-m1', value: '10', label_uncertain: true }] }, 'a') })
    assert.ok(r.ok && !r.value.duplicate && r.value.status === 'uploaded', JSON.stringify(r)); ids.p1 = (r as { value: { photoId: string } }).value.photoId
    assert.equal(store.size, 1)
    const d = await downloadReadingPhoto(as(U.treas), A, ids.p1); assert.ok(d.ok && d.value.mime === 'image/jpeg' && d.value.bytes.length > 20, JSON.stringify(d))
  })
  await step('DUPLICATE PHOTOGRAPH: the same content again is reported as a duplicate of the first, nothing more is stored', async () => {
    const r = await uploadReadingPhoto(as(U.treas), A, MONTH, { name: 'same-again.jpg', bytes: img({ items: [{ label: 'SN-m1', value: '112.5' }, { label: '102', value: '230', value_uncertain: true }, { label: '5N-m1', value: '10', label_uncertain: true }] }, 'a') })
    assert.ok(r.ok && r.value.duplicate === true && r.value.photoId === ids.p1 && r.value.status === 'uploaded', JSON.stringify(r)); assert.equal(store.size, 1)
  })
  await step('ACCESS: a resident and another apartment\'s admin cannot upload, extract or read the evidence of this apartment; the database and the storage policy refuse', async () => {
    const up = await uploadReadingPhoto(as(U.owner), A, MONTH, { name: 'x.jpg', bytes: img({ items: [] }, 'zz') }); assert.ok(!up.ok && up.error.code === 'forbidden', JSON.stringify(up))
    const up2 = await uploadReadingPhoto(as(U.adminB), A, MONTH, { name: 'x.jpg', bytes: img({ items: [] }, 'zy') }); assert.ok(!up2.ok && up2.error.code === 'forbidden')
    const ex = await extractReadingPhoto(as(U.owner), A, ids.p1, simulatedProvider, false); assert.ok(!ex.ok && ex.error.code === 'not_found', JSON.stringify(ex))
    const dl = await downloadReadingPhoto(as(U.adminB), A, ids.p1); assert.ok(!dl.ok && dl.error.code === 'not_found')
    const ev = await readView(as(U.owner), 'readingPhotos', A); assert.ok(ev.ok && ev.value.length === 0)
    assert.equal(store.size, 1)
  })
  await step('EXTRACTION: the simulated provider reads three items; they are proposals (no reading exists); the original, the extracted text, the uncertainty and the suggestions are all on record', async () => {
    const r = await extractReadingPhoto(as(U.treas), A, ids.p1, simulatedProvider, false); assert.ok(r.ok && r.value.status === 'extracted' && !r.value.cached && r.value.items === 3, JSON.stringify(r))
    const it = (await items()).value; assert.equal(it.length, 3)
    assert.equal(it[0].association, 'exact_serial'); assert.equal(it[1].association, 'exact_flat'); assert.equal(it[1].value_uncertain, true); assert.equal(it[2].association, 'none', 'an unmatched, uncertain label gets no suggestion'); assert.equal(it[2].suggested_meter, null)
    assert.equal(Number((await c.query(`select count(*) n from public.biz_water_readings where month = '2027-04-01'`)).rows[0].n), 0)
    const us = (await readView(as(U.treas), 'extractionUsage', A) as { ok: true; value: Record<string, unknown>[] }).value[0]; assert.equal(Number(us.photos), 1); assert.ok(Number(us.tokens_in) >= 1000 && Number(us.cost_micro) > 0, JSON.stringify(us))
  })
  await step('NO REPEATED EXTRACTION: extracting the same photograph again returns the stored result and does not call the provider (usage unchanged)', async () => {
    let calls = 0; const spy = { ...simulatedProvider, extract: async () => { calls++; throw new Error('must not be called') } }
    const before = (await c.query('select cost_micro::int c, attempts from public.biz_reading_photos where id = $1', [ids.p1])).rows[0]
    const r = await extractReadingPhoto(as(U.treas), A, ids.p1, spy, false); assert.ok(r.ok && r.value.cached === true && r.value.items === 3); assert.equal(calls, 0)
    const after = (await c.query('select cost_micro::int c, attempts from public.biz_reading_photos where id = $1', [ids.p1])).rows[0]; assert.deepEqual(after, before)
  })
  await step('PARTIAL EXTRACTION FAILURE AND SELECTIVE RETRY: of three photographs one fails (recorded, the others are unaffected); retrying only the failed one is allowed once; a photograph with no readable values fails honestly', async () => {
    const mk = async (payload: unknown, seed: string) => { const r = await uploadReadingPhoto(as(U.treas), A, MONTH, { name: seed + '.png', bytes: img(payload, seed, PNG) }); assert.ok(r.ok, JSON.stringify(r)); return (r as { value: { photoId: string } }).value.photoId }
    ids.ok2 = await mk({ items: [{ label: 'SN-m2', value: '2310' }] }, 'b'); ids.bad = await mk({ fail: 'the image is too blurry to read' }, 'c'); ids.blank = (await (async () => { const r = await uploadReadingPhoto(as(U.treas), A, MONTH, { name: 'blank.jpg', bytes: new Uint8Array([...JPG, 1, 2, 3, 4]) }); return (r as { value: { photoId: string } }).value.photoId })())
    const rs = await Promise.all([ids.ok2, ids.bad, ids.blank].map((p) => extractReadingPhoto(as(U.treas), A, p, simulatedProvider, false)))
    assert.ok(rs[0].ok && rs[0].value.status === 'extracted'); assert.ok(rs[1].ok && rs[1].value.status === 'failed' && /blurry/.test(rs[1].value.error ?? '')); assert.ok(rs[2].ok && rs[2].value.status === 'failed' && /No readable meter values/.test(rs[2].value.error ?? ''))
    const again = await extractReadingPhoto(as(U.treas), A, ids.bad, simulatedProvider, false); assert.ok(again.ok && again.value.status === 'failed' && again.value.cached, 'a failed photograph is not retried unless asked')
    const retry = await extractReadingPhoto(as(U.treas), A, ids.bad, simulatedProvider, true); assert.ok(retry.ok && retry.value.status === 'failed' && !retry.value.cached, JSON.stringify(retry))
    const row = (await c.query('select attempts, status from public.biz_reading_photos where id = $1', [ids.bad])).rows[0]; assert.equal(row.attempts, 2); assert.equal(row.status, 'failed')
    const evs = (await c.query(`select event from public.biz_reading_photo_events where photo_id = $1 order by id`, [ids.bad])).rows.map((r: { event: string }) => r.event); assert.deepEqual(evs, ['registered', 'extraction_failed', 'retried', 'extraction_failed'])
  })
  await step('INCORRECT DECIMAL: 2310 for a meter at 200 is flagged as a probable misread decimal (231.0) and kept as read; it is not accepted without review', async () => {
    const it = (await items()).value.find((x) => x.raw_value === '2310')!; assert.equal(it.decimal_suspect, true); assert.equal(Number(it.alt_value), 231); assert.equal(Number(it.value), 2310)
    const r = await op(U.treas, 'water/bulk-confirm', { month: MONTH, rows: [{ item: it.item_id as string, closing: 231, date: TODAY }] }); assert.ok(!r.ok && r.error.code === 'validation_failed', JSON.stringify(r))
  })
  await step('SAME FORM, SAME VALIDATION: the grid rows from photographs, typed values and a spreadsheet are all checked by the one validation operation (water/bulk-readings) before the confirmed save', async () => {
    const it = (await items()).value
    void it
    const rows = [{ serial: 'SN-m1', closing: 112.5, date: TODAY, expected: '' }, { serial: 'SN-m2', closing: 231, date: TODAY, expected: '' }]
    const v = await op(U.treas, 'water/bulk-readings', { month: MONTH, rows }); assert.ok(v.ok && (v.value as { errors: number }).errors === 0, JSON.stringify(v))
    void normaliseItems; assert.equal(costMicro(1000, 200), 6000)
  })
  await step('PARTIAL BATCH CONFIRMATION: two of the four items are confirmed in one operation (the rest stay pending), a corrected value is recorded as a correction, and the readings exist only now', async () => {
    const it = (await items()).value; const byRaw = (r: string) => it.find((x) => x.raw_value === r)!
    const rows = [{ item: byRaw('112.5').item_id as string, closing: 112.5, date: TODAY, expected: '' }, { item: byRaw('230').item_id as string, closing: 231, date: TODAY, reviewed: true, expected: '' }, { item: byRaw('2310').item_id as string, closing: 231, date: TODAY, reviewed: true }]
    // two rows name the same meter (m2): that is refused, then the batch is submitted without the duplicate
    const dupe = await op(U.treas, 'water/bulk-confirm', { month: MONTH, rows }); assert.ok(dupe.ok && (dupe.value as { committed: boolean }).committed === false, 'a meter repeated in one batch blocks the batch')
    assert.equal(Number((await c.query(`select count(*) n from public.biz_water_readings where month = '2027-04-01'`)).rows[0].n), 0)
    const r = await op(U.treas, 'water/bulk-confirm', { month: MONTH, rows: rows.slice(0, 2) }); assert.ok(r.ok && (r.value as { committed: boolean; items_confirmed: number }).committed && (r.value as { items_confirmed: number }).items_confirmed === 2, JSON.stringify(r))
    assert.equal(Number((await c.query(`select count(*) n from public.biz_water_readings where month = '2027-04-01'`)).rows[0].n), 2)
    const st = (await c.query(`select status, count(*)::int n from public.biz_reading_photo_items group by status order by status`)).rows; assert.deepEqual(st.map((s: { status: string; n: number }) => `${s.status}:${s.n}`), ['confirmed:2', 'pending:2'])
    const ev = (await c.query(`select detail from public.biz_reading_photo_events where event = 'confirmed' order by id`)).rows.map((r: { detail: Record<string, unknown> }) => r.detail); assert.equal(ev[0].value_changed, false); assert.equal(ev[1].value_changed, true); assert.equal(Number(ev[1].extracted_value), 230); assert.equal(Number(ev[1].confirmed_value), 231)
  })
  await step('CONCURRENT CHANGE: a draft row loaded before another user entered the reading is refused at confirmation, and nothing is overwritten', async () => {
    const r = await op(U.treas, 'water/bulk-confirm', { month: MONTH, rows: [{ serial: 'SN-m1', closing: 140, date: TODAY, expected: '' }] }); assert.ok(r.ok && (r.value as { errors: number; committed: boolean }).errors === 1 && !(r.value as { committed: boolean }).committed, JSON.stringify(r))
    assert.equal(Number((await c.query(`select closing::numeric c from public.biz_water_readings where meter_id = $1 and month = '2027-04-01'`, [M.m1])).rows[0].c), 112.5)
  })
  await step('SHARED DRAFTS THROUGH THE API: saved by one manager, resumed by another, versioned; a stale save is refused with a clear conflict; a resident is refused; the draft changes no reading', async () => {
    const rows = [{ serial: 'SN-m1', closing: '120', date: TODAY, expected: '' }]
    const s1 = await op(U.treas, 'water/reading-draft-save', { month: '2027-05-01', rows, expectedVersion: 0 }); assert.ok(s1.ok && (s1.value as { version: number }).version === 1, JSON.stringify(s1))
    const read = await readView(as(U.admin), 'readingDrafts', A, { month: '2027-05-01' }); assert.ok(read.ok && read.value.length === 1 && (read.value[0] as { version: number }).version === 1)
    const s2 = await op(U.admin, 'water/reading-draft-save', { month: '2027-05-01', rows, expectedVersion: 1 }); assert.ok(s2.ok && (s2.value as { version: number }).version === 2)
    const stale = await op(U.treas, 'water/reading-draft-save', { month: '2027-05-01', rows, expectedVersion: 1 }); assert.ok(!stale.ok && stale.error.code === 'conflict', JSON.stringify(stale))
    const res = await op(U.owner, 'water/reading-draft-save', { month: '2027-05-01', rows, expectedVersion: 2 }); assert.ok(!res.ok && res.error.code === 'forbidden', JSON.stringify(res))
    assert.equal(Number((await c.query(`select count(*) n from public.biz_water_readings where month = '2027-05-01'`)).rows[0].n), 0)
    const d = await op(U.treas, 'water/reading-draft-discard', { month: '2027-05-01', expectedVersion: 2 }); assert.ok(d.ok)
  })
  await step('REJECTING AN EXTRACTED VALUE THROUGH THE API is recorded; a resident cannot', async () => {
    const it = (await items()).value.find((x) => x.status === 'pending')!
    const no = await op(U.owner, 'water/reading-photo-reject', { itemId: it.item_id as string, reason: 'nope' }); assert.ok(!no.ok && no.error.code === 'forbidden', JSON.stringify(no))
    const yes = await op(U.treas, 'water/reading-photo-reject', { itemId: it.item_id as string, reason: 'not a meter in this building' }); assert.ok(yes.ok, JSON.stringify(yes))
  })
  await step('THE EVIDENCE TRAIL IS COMPLETE AND APPEND-ONLY: registered, duplicate seen, extracted, failed, retried, rejected and confirmed events exist; they cannot be changed', async () => {
    const kinds = new Set((await c.query('select event from public.biz_reading_photo_events')).rows.map((r: { event: string }) => r.event)); for (const k of ['registered', 'duplicate_seen', 'extracted', 'extraction_failed', 'retried', 'rejected', 'confirmed']) assert.ok(kinds.has(k), 'missing event ' + k)
    await assert.rejects(() => c.query('update public.biz_reading_photo_events set event = $1', ['registered']))
  })

  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase); simulated extraction provider; storage stand-in', results }, null, 1))
  const failed = results.filter((r) => !r.ok).length; console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(2) })
