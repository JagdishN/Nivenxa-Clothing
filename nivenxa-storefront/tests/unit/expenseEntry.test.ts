import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SupabaseClient } from '@supabase/supabase-js'
import { validateOperation } from '@nivenxa/validation'
import { detectMime, safeFileName, uploadExpenseDocument, uploadMoneyDocument, downloadExpenseDocument, MAX_DOCUMENT_BYTES } from '../../src/lib/living/api/documents'
import { mapDbError, expenseAction } from '../../src/lib/living/api/finance'
import { runOperation } from '../../src/lib/living/api/operations'

const APT = '11111111-1111-4111-8111-111111111111', EXP = '22222222-2222-4222-8222-222222222222', DOC = '33333333-3333-4333-8333-333333333333'
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])

function fakeClient(opts: { uploadError?: boolean; rpcError?: { code: string } } = {}) {
  const calls: { kind: string; args: unknown[] }[] = []
  const client = {
    storage: { from: (b: string) => ({ upload: async (p: string, body: Uint8Array, o: unknown) => { calls.push({ kind: 'upload', args: [b, p, body.length, o] }); return opts.uploadError ? { data: null, error: { message: 'denied' } } : { data: { path: p }, error: null } } }) },
    rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ kind: 'rpc:' + fn, args: [args] }); return opts.rpcError ? { data: null, error: opts.rpcError } : { data: DOC, error: null } },
    // CR-07: the upload first asks the documents view whether the same file is already attached; here it never is (the retry cases are in living-upload-orphans.test.ts)
    from: () => { const q = { select: () => q, eq: () => q, limit: async () => ({ data: [], error: null }) }; return q },
  } as unknown as SupabaseClient
  return { client, calls }
}

test('detectMime decides by the first bytes, not by any claimed type or name', () => {
  assert.equal(detectMime(PDF), 'application/pdf'); assert.equal(detectMime(PNG), 'image/png'); assert.equal(detectMime(JPG), 'image/jpeg')
  assert.equal(detectMime(new Uint8Array([0x4d, 0x5a, 0x90, 0])), null)   // an executable renamed to .pdf is refused
  assert.equal(detectMime(new TextEncoder().encode('<html><script>alert(1)</script>')), null)
  assert.equal(detectMime(new Uint8Array([])), null)
})
test('safeFileName: never a path, only safe characters, extension from the detected type', () => {
  assert.equal(safeFileName('../../etc/passwd.exe', 'application/pdf'), 'passwd.pdf')
  assert.equal(safeFileName('C:\\Users\\me\\Plumber bill (final).pdf', 'application/pdf'), 'Plumber-bill-final.pdf')
  assert.equal(safeFileName('', 'image/png'), 'document.png')
  assert.ok(safeFileName('a'.repeat(300) + '.jpg', 'image/jpeg').length <= 64)
  assert.match(safeFileName('naïve ₹ bill.png', 'image/png'), /^[A-Za-z0-9._-]+$/)
})
test('upload: stores in the private bucket under apartment/expense/uuid-name through the caller\'s client, then registers sha256, type and size', async () => {
  const { client, calls } = fakeClient()
  const r = await uploadExpenseDocument(client, APT, EXP, { name: 'bill.pdf', bytes: PDF })
  assert.ok(r.ok && r.value.documentId === DOC)
  const up = calls[0], reg = calls[1]
  assert.equal(up.kind, 'upload'); assert.equal(up.args[0], 'expense-documents'); assert.match(String(up.args[1]), new RegExp(`^${APT}/${EXP}/[0-9a-f-]{36}-bill\\.pdf$`))
  assert.equal(reg.kind, 'rpc:biz_add_expense_document')
  const a = reg.args[0] as Record<string, unknown>
  assert.equal(a.p_mime, 'application/pdf'); assert.equal(a.p_bytes, PDF.length); assert.match(String(a.p_sha256), /^[0-9a-f]{64}$/); assert.equal(a.p_path, up.args[1])
})
test('upload: refuses an unrecognised type, an empty file, an oversized file and bad ids BEFORE touching storage', async () => {
  const { client, calls } = fakeClient()
  for (const bytes of [new TextEncoder().encode('hello'), new Uint8Array([]), new Uint8Array(MAX_DOCUMENT_BYTES + 1).fill(0x25)]) {
    const r = await uploadExpenseDocument(client, APT, EXP, { name: 'x.pdf', bytes }); assert.ok(!r.ok && r.error.reason === 'invalid_request')
  }
  assert.ok(!(await uploadExpenseDocument(client, 'nope', EXP, { name: 'x.pdf', bytes: PDF })).ok)
  assert.equal(calls.length, 0)
})
test('upload: a storage policy refusal is reported as forbidden and nothing is registered; a database refusal maps by code', async () => {
  const a = fakeClient({ uploadError: true }); const r1 = await uploadExpenseDocument(a.client, APT, EXP, { name: 'x.pdf', bytes: PDF })
  assert.ok(!r1.ok && r1.error.code === 'forbidden'); assert.equal(a.calls.length, 1)
  const b = fakeClient({ rpcError: { code: '23505' } }); const r2 = await uploadExpenseDocument(b.client, APT, EXP, { name: 'x.pdf', bytes: PDF })
  assert.ok(!r2.ok && r2.error.reason === 'duplicate_or_idempotency_conflict')
})
test('download: an unknown or invisible document is not found; the view decides visibility', async () => {
  const empty = { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) }) }) } as unknown as SupabaseClient
  const r = await downloadExpenseDocument(empty, APT, EXP, DOC); assert.ok(!r.ok && r.error.code === 'not_found')
  assert.ok(!(await downloadExpenseDocument(empty, APT, 'bad', DOC)).ok)
})
test('error mapping: NXPUB becomes the stable cycle_published reason', () => {
  const e = mapDbError({ code: 'NXPUB', message: 'anything' }); assert.equal(e.reason, 'cycle_published'); assert.equal(e.code, 'conflict')
})
test('operations: plan-recovery accepts 1 to 24 whole months only and a first-of-month cycle', () => {
  const ok = (b: Record<string, unknown>) => validateOperation('expense/plan-recovery', { expenseId: EXP, firstCycle: '2027-03-01', ...b }).ok
  assert.ok(ok({ months: 2 }) && ok({ months: 24 }) && ok({ months: 1 }) && ok({}))
  assert.ok(!ok({ months: 0 }) && !ok({ months: 25 }) && !ok({ months: -3 }) && !ok({ months: 2.5 }) && !ok({ months: '4' }))
  assert.ok(!ok({ firstCycle: '2027-03-15' }) && !validateOperation('expense/plan-recovery', { expenseId: EXP, months: 3 }).ok && !ok({ confirmShift: 'yes' }))
})
test('operations: correct needs a reason; document removal needs a reason', () => {
  assert.ok(!validateOperation('expense/correct', { expenseId: EXP }).ok && !validateOperation('expense/correct', { expenseId: EXP, reason: '  ' }).ok && validateOperation('expense/correct', { expenseId: EXP, reason: 'wrong amount', amount: 1200 }).ok)
  assert.ok(!validateOperation('expense/correct', { expenseId: EXP, reason: 'wrong amount', amount: -5 }).ok)
  assert.ok(!validateOperation('expense/remove-document', { documentId: DOC }).ok && validateOperation('expense/remove-document', { documentId: DOC, reason: 'wrong file' }).ok)
})
test('operations: plan-recovery calls ONE function with the mapped parameters; unset optional values are passed as null', async () => {
  const calls: { fn: string; args: Record<string, unknown> }[] = []
  const client = { rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return { data: { first_cycle: '2027-03-01', months: 4, shifted: false }, error: null } } } as unknown as SupabaseClient
  const r = await runOperation(client, 'apartment', APT, 'expense/plan-recovery', { expenseId: EXP, firstCycle: '2027-03-01', months: 4 }, null)
  assert.ok(r.ok); assert.equal(calls[0].fn, 'biz_plan_expense_recovery'); assert.equal(calls[0].args.p_months, 4); assert.equal(calls[0].args.p_first_cycle, '2027-03-01')
  const bad = await runOperation(client, 'apartment', APT, 'expense/plan-recovery', { expenseId: EXP, firstCycle: '2027-03-01', months: 99 }, null); assert.ok(!bad.ok); assert.equal(calls.length, 1)
})
test('expense action schedule-recovery without months or cycle uses the saved plan', async () => {
  const calls: string[] = []
  const client = { rpc: async (fn: string) => { calls.push(fn); return { data: DOC, error: null } } } as unknown as SupabaseClient
  const r = await expenseAction(client, EXP, 'schedule-recovery', {}, null); assert.ok(r.ok); assert.deepEqual(calls, ['biz_create_planned_recovery_schedule'])
  await expenseAction(client, EXP, 'schedule-recovery', { months: 3, firstCycle: '2027-03-01' }, null); assert.equal(calls[1], 'biz_create_recovery_schedule')
})
test('upload: a document of an income entry goes through the same checks and is registered against the entry', async () => {
  const { client, calls } = fakeClient()
  const r = await uploadMoneyDocument(client, APT, EXP, { name: 'bill.pdf', bytes: PDF }); assert.ok(r.ok)
  assert.equal(calls[1].kind, 'rpc:biz_add_money_document'); assert.equal((calls[1].args[0] as Record<string, unknown>).p_entry, EXP)
  assert.ok(!(await uploadMoneyDocument(client, APT, EXP, { name: 'x.pdf', bytes: new TextEncoder().encode('hello') })).ok)
})
