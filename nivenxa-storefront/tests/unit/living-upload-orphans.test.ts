import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { contentPrefix, uploadExpenseDocument, uploadMoneyDocument } from '../../src/lib/living/api/documents'
import { uploadMeterEvidence, uploadReadingPhoto } from '../../src/lib/living/api/readingPhotos'
import { removeIfUnreferenced } from '../../src/lib/living/storageCleanup'

// CR-07: orphaned uploads. An in-memory stand-in for the Supabase client: a storage bucket that, like the real evidence buckets, accepts insert and read but no
// delete or overwrite, a register function whose answer each test decides, and the documents view. Nothing here talks to a network or a database.
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const E = 'e0000000-0000-4000-8000-00000000000e', F = 'f0000000-0000-4000-8000-00000000000f'
const pdf = (tag: string) => new Uint8Array(Buffer.from(`%PDF-1.4 ${tag}`))
const png = (tag: string) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.from(tag)])
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
type Row = Record<string, unknown>
type RpcAnswer = { data?: unknown; error?: { code: string; message: string; details?: string } }

function fake(opts: { canStore?: (path: string) => boolean } = {}) {
  const objects = new Map<string, Uint8Array>()   // `${bucket}:${path}`
  const views: Record<string, Row[]> = { biz_v_expense_documents: [], biz_v_money_documents: [], biz_v_meter_evidence: [], living_bill_documents: [], living_expenses: [] }
  const calls = { upload: 0, rpc: [] as string[], remove: [] as string[] }
  let rpcImpl: (fn: string, args: Row) => RpcAnswer = () => ({ data: 'doc-1' })
  let queryError = false
  const client = {
    storage: { from: (bucket: string) => ({
      upload: async (path: string, bytes: Uint8Array) => {
        calls.upload++
        if (opts.canStore && !opts.canStore(path)) return { error: { status: 400, statusCode: '403', message: 'new row violates row-level security policy' } }
        if (objects.has(`${bucket}:${path}`)) return { error: { status: 400, statusCode: '409', message: 'The resource already exists' } }
        objects.set(`${bucket}:${path}`, bytes); return { error: null }
      },
      download: async (path: string) => { const b = objects.get(`${bucket}:${path}`); return b ? { data: new Blob([Buffer.from(b)]), error: null } : { data: null, error: { message: 'not found' } } },
      remove: async (paths: string[]) => { for (const p of paths) { calls.remove.push(p); objects.delete(`${bucket}:${p}`) } return { error: null } },
    }) },
    from: (view: string) => {
      const filters: [string, unknown][] = []
      const q = { select: () => q, eq: (k: string, v: unknown) => { filters.push([k, v]); return q },
        limit: async (n: number) => queryError ? { data: null, error: { message: 'down' } } : { data: (views[view] ?? []).filter((r) => filters.every(([k, v]) => r[k] === v)).slice(0, n), error: null } }
      return q
    },
    rpc: async (fn: string, args: Row) => { calls.rpc.push(fn); const r = rpcImpl(fn, args); return { data: r.data ?? null, error: r.error ?? null } },
  }
  return { client: client as unknown as SupabaseClient, objects, views, calls, onRpc: (f: typeof rpcImpl) => { rpcImpl = f }, failQueries: () => { queryError = true } }
}
const registerInto = (f: ReturnType<typeof fake>, view: string, idColumn: string, apartment = A) => (fn: string, args: Row): RpcAnswer => {
  if (!fn.startsWith('biz_add_')) return { data: null }
  const owner = (args.p_expense ?? args.p_entry) as string
  const id = `doc-${f.views[view].length + 1}`
  f.views[view].push({ document_id: id, apartment_id: apartment, [idColumn]: owner, sha256: args.p_sha256, storage_path: args.p_path }); return { data: id }
}
const objectsIn = (f: ReturnType<typeof fake>) => [...f.objects.keys()]

test('the stored path is derived from the content and the name, inside the apartment and expense folders', async () => {
  const f = fake(); f.onRpc(registerInto(f, 'biz_v_expense_documents', 'expense_id'))
  const bytes = pdf('invoice'), r = await uploadExpenseDocument(f.client, A, E, { name: 'Invoice Jan.pdf', bytes })
  assert.equal(r.ok, true)
  assert.deepEqual(objectsIn(f), [`expense-documents:${A}/${E}/${contentPrefix(sha(bytes))}-Invoice-Jan.pdf`])
  assert.match(contentPrefix(sha(bytes)), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)   // the 36 characters the register functions require
})

test('a failed registration after a successful upload: the file is kept (never deleted), reported, and ADOPTED by the retry, so no second file appears', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  const f = fake(); const bytes = pdf('receipt')
  f.onRpc(() => ({ error: { code: '55000', message: 'documents cannot be added to a voided expense' } }))
  const first = await uploadExpenseDocument(f.client, A, E, { name: 'r.pdf', bytes })
  assert.equal(first.ok, false)
  assert.equal(f.objects.size, 1); assert.equal(f.calls.remove.length, 0)
  assert.match(String(warn.mock.calls[0]?.arguments[0]), /stored but not registered .*bucket=expense-documents path=a0000000/)
  f.onRpc(registerInto(f, 'biz_v_expense_documents', 'expense_id'))
  const retry = await uploadExpenseDocument(f.client, A, E, { name: 'r.pdf', bytes })
  assert.equal(retry.ok, true)
  assert.equal(f.objects.size, 1, 'the retry used the file already stored')
  assert.equal(f.views.biz_v_expense_documents.length, 1)
})

test('an interrupted upload (file stored, nothing registered) is completed by the next attempt with the same file', async () => {
  const f = fake(); f.onRpc(registerInto(f, 'biz_v_expense_documents', 'expense_id'))
  const bytes = pdf('interrupted'); f.objects.set(`expense-documents:${A}/${E}/${contentPrefix(sha(bytes))}-x.pdf`, bytes)
  const r = await uploadExpenseDocument(f.client, A, E, { name: 'x.pdf', bytes })
  assert.equal(r.ok, true); assert.equal(f.objects.size, 1); assert.deepEqual(f.calls.rpc, ['biz_add_expense_document'])
})

test('a duplicate request returns the document already attached: nothing is stored or registered twice', async () => {
  const f = fake(); f.onRpc(registerInto(f, 'biz_v_expense_documents', 'expense_id'))
  const bytes = pdf('twice')
  const a = await uploadExpenseDocument(f.client, A, E, { name: 'a.pdf', bytes })
  const b = await uploadExpenseDocument(f.client, A, E, { name: 'a.pdf', bytes })
  assert.ok(a.ok && b.ok)
  assert.equal(b.value.documentId, a.value.documentId); assert.equal(b.value.alreadyAttached, true)
  assert.equal(f.calls.upload, 1); assert.equal(f.calls.rpc.length, 1)
})

test('two identical requests at the same moment: the one that loses the race answers with the winner’s document', async () => {
  const f = fake(); const bytes = pdf('race')
  f.onRpc((_fn, args) => { f.views.biz_v_expense_documents.push({ document_id: 'winner', apartment_id: A, expense_id: E, sha256: args.p_sha256 }); return { error: { code: '23505', message: 'that document is already attached' } } })
  const r = await uploadExpenseDocument(f.client, A, E, { name: 'a.pdf', bytes })
  assert.ok(r.ok); assert.equal(r.value.documentId, 'winner'); assert.equal(r.value.alreadyAttached, true)
})

test('a failed storage operation registers nothing', async () => {
  const f = fake({ canStore: () => false })
  const r = await uploadExpenseDocument(f.client, A, E, { name: 'a.pdf', bytes: pdf('denied') })
  assert.equal(r.ok, false); if (!r.ok) assert.equal(r.error.reason, 'not_allowed')
  assert.equal(f.calls.rpc.length, 0); assert.equal(f.objects.size, 0)
})

test('a different file already at the path is never overwritten or adopted: a fresh path is used', async () => {
  const f = fake(); f.onRpc(registerInto(f, 'biz_v_expense_documents', 'expense_id'))
  const bytes = pdf('mine'), squatter = pdf('not mine'), p = `${A}/${E}/${contentPrefix(sha(bytes))}-a.pdf`
  f.objects.set(`expense-documents:${p}`, squatter)
  const r = await uploadExpenseDocument(f.client, A, E, { name: 'a.pdf', bytes })
  assert.equal(r.ok, true)
  assert.deepEqual(f.objects.get(`expense-documents:${p}`), squatter, 'the existing object is untouched')
  const reg = f.views.biz_v_expense_documents[0]
  assert.notEqual(reg.storage_path, p); assert.match(String(reg.storage_path), new RegExp(`^${A}/${E}/[0-9a-f-]{36}-a\\.pdf$`))
  assert.deepEqual(f.objects.get(`expense-documents:${reg.storage_path}`), bytes)
})

test('a money document whose content path belongs to a removed document is stored once more under a fresh path', async () => {
  const f = fake(); const bytes = pdf('re-added'); let n = 0
  f.objects.set(`expense-documents:${A}/${F}/${contentPrefix(sha(bytes))}-s.pdf`, bytes)   // still kept for the removed document's history
  f.onRpc((fn, args) => (n++ === 0 ? { error: { code: '23505', message: 'duplicate key value violates unique constraint "biz_money_entry_documents_storage_path_key"' } } : registerInto(f, 'biz_v_money_documents', 'entry_id')(fn, args)))
  const r = await uploadMoneyDocument(f.client, A, F, { name: 's.pdf', bytes })
  assert.equal(r.ok, true); assert.equal(f.objects.size, 2); assert.equal(f.calls.remove.length, 0)
})

test('cross-apartment isolation: the same file attached in another apartment is not taken as attached here, and the path stays in this apartment', async () => {
  const f = fake(); const bytes = pdf('shared')
  f.views.biz_v_expense_documents.push({ document_id: 'other', apartment_id: B, expense_id: E, sha256: sha(bytes) })
  f.onRpc(registerInto(f, 'biz_v_expense_documents', 'expense_id'))
  const r = await uploadExpenseDocument(f.client, A, E, { name: 'a.pdf', bytes })
  assert.ok(r.ok); assert.notEqual(r.value.documentId, 'other'); assert.ok(objectsIn(f).every((k) => k.startsWith(`expense-documents:${A}/`)))
})

test('reading photograph: registered and stored, but the answer was lost before it was marked: the retry adopts the stored photograph and marks it', async () => {
  const f = fake(); const bytes = png('meter'), path = `${A}/202612/11111111-2222-4333-8444-555555555555-m.png`
  f.objects.set(`reading-evidence:${path}`, bytes)
  f.views.biz_v_reading_photos = [{ photo_id: 'p1', apartment_id: A, storage_path: path, status: 'registered' }]
  f.onRpc((fn) => (fn === 'biz_reading_photo_register' ? { data: { photo_id: 'p1', duplicate: true, status: 'registered', month: '2026-12-01' } } : { data: null }))
  const r = await uploadReadingPhoto(f.client, A, '2026-12-01', { name: 'm.png', bytes })
  assert.ok(r.ok); assert.equal(r.value.status, 'uploaded'); assert.deepEqual(f.calls.rpc, ['biz_reading_photo_register', 'biz_reading_photo_mark_uploaded'])
})

test('meter evidence: recorded but not stored (storage failed) is reported, and the retry with the same file completes THAT record', async (t) => {
  t.mock.method(console, 'warn', () => {})
  let allow = false; const f = fake({ canStore: () => allow }); const bytes = pdf('fault invoice')
  f.onRpc((fn, args) => { f.views.biz_v_meter_evidence.push({ file_id: 'ev1', apartment_id: A, purpose: 'fault', subject_id: F, sha256: args.p_sha256, storage_path: args.p_path }); return { data: 'ev1' } })
  const first = await uploadMeterEvidence(f.client, A, 'fault', F, { name: 'inv.pdf', bytes })
  assert.equal(first.ok, false); if (!first.ok) assert.match(first.error.message, /Add the same file again/)
  allow = true; f.onRpc(() => ({ error: { code: '23505', message: 'that file is already attached' } }))
  const retry = await uploadMeterEvidence(f.client, A, 'fault', F, { name: 'inv.pdf', bytes })
  assert.ok(retry.ok); assert.equal(retry.value.fileId, 'ev1'); assert.equal(retry.value.alreadyAttached, true)
  assert.deepEqual(f.objects.get(`reading-evidence:${f.views.biz_v_meter_evidence[0].storage_path}`), bytes)
})

test('meter evidence: a different file already stored under the record is refused, not replaced', async () => {
  const f = fake(); const bytes = pdf('new'), old = pdf('old'), path = `${A}/202612/11111111-2222-4333-8444-555555555555-e.pdf`
  f.objects.set(`reading-evidence:${path}`, old)
  f.views.biz_v_meter_evidence.push({ file_id: 'ev1', apartment_id: A, purpose: 'fault', subject_id: F, sha256: sha(bytes), storage_path: path })
  f.onRpc(() => ({ error: { code: '23505', message: 'that file is already attached' } }))
  const r = await uploadMeterEvidence(f.client, A, 'fault', F, { name: 'e.pdf', bytes })
  assert.equal(r.ok, false); assert.deepEqual(f.objects.get(`reading-evidence:${path}`), old)
})

test('legacy screens: a stored file is removed only when no record refers to it, and kept when that cannot be shown', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const f = fake(); f.objects.set('expense-receipts:a/1-r.jpg', png('r')); f.objects.set('expense-receipts:a/2-r.jpg', png('s'))
  f.views.living_expenses.push({ id: 'x', receipt_path: 'a/2-r.jpg' })
  assert.equal(await removeIfUnreferenced(f.client, 'expense-receipts', 'a/1-r.jpg', 'living_expenses', 'receipt_path'), true)
  assert.equal(await removeIfUnreferenced(f.client, 'expense-receipts', 'a/2-r.jpg', 'living_expenses', 'receipt_path'), false, 'referenced: kept')
  f.failQueries()
  f.objects.set('expense-receipts:a/3-r.jpg', png('t'))
  assert.equal(await removeIfUnreferenced(f.client, 'expense-receipts', 'a/3-r.jpg', 'living_expenses', 'receipt_path'), false, 'unknown: kept')
  assert.deepEqual(f.calls.remove, ['a/1-r.jpg'])
})
