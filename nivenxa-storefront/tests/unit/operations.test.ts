import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SupabaseClient } from '@supabase/supabase-js'
import { OPERATIONS, validateOperation } from '@nivenxa/validation'
import { readiness, runOperation } from '../../src/lib/living/api/operations'

const APT = '11111111-1111-4111-8111-111111111111', PER = '33333333-3333-4333-8333-333333333333', MET = '44444444-4444-4444-8444-444444444444'
function fake(result: { data?: unknown; error?: { code?: string; message?: string } | null } = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = []
  const client = { rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return { data: result.data ?? null, error: result.error ?? null } } } as unknown as SupabaseClient
  return { client, calls }
}

test('registry: every operation names one database function, a scope, and has unique field keys and parameters', () => {
  for (const [name, op] of Object.entries(OPERATIONS)) {
    assert.match(op.fn, /^(biz|fnd)_[a-z0-9_]+$/, name); assert.ok(op.scope === 'apartment' || op.scope === 'period', name)
    assert.equal(new Set(op.fields.map((f) => f.key)).size, op.fields.length, name); assert.equal(new Set(op.fields.map((f) => f.param)).size, op.fields.length, name)
  }
})
test('validateOperation: required fields, month must be the first of a month, enums, positive amounts, estimates need a note', () => {
  assert.ok(!validateOperation('water/open-period', {}).ok)
  assert.ok(!validateOperation('water/open-period', { month: '2027-02-10' }).ok && validateOperation('water/open-period', { month: '2027-02-01' }).ok)
  assert.ok(!validateOperation('water/add-source', { kind: 'lake', name: 'x' }).ok && validateOperation('water/add-source', { kind: 'public_tanker', name: 'Gov tanker', capacity: 6000 }).ok)
  assert.ok(!validateOperation('water/add-source', { kind: 'private_tanker', name: 'x', capacity: 0 }).ok)
  assert.ok(!validateOperation('water/set-rule', { method: 'rate', commonPolicy: 'absorb' }).ok && validateOperation('water/set-rule', { method: 'rate', rate: 4.5, commonPolicy: 'absorb' }).ok)
  const est = validateOperation('water/enter-reading', { meterId: MET, month: '2027-02-01', closing: 12, date: '2027-02-28', estimated: true }); assert.ok(!est.ok && est.field === 'note')
  assert.ok(validateOperation('water/enter-reading', { meterId: MET, month: '2027-02-01', closing: 12, date: '2027-02-28', estimated: true, note: 'meter broken' }).ok)
  assert.ok(!validateOperation('period/adjust', { flatId: MET, direction: 'credit', amount: 0, reason: 'x' }).ok && !validateOperation('period/set-status', { status: 'draft' }).ok)
  assert.ok(!validateOperation('nope', {}).ok)
})
test('validateOperation: optional fields become null (or false for flags); charge parameters are gathered into p_params', () => {
  const v = validateOperation('water/enter-reading', { meterId: MET, month: '2027-02-01', closing: 12, date: '2027-02-28' }); assert.ok(v.ok)
  if (v.ok) { assert.equal(v.value.p_opening, null); assert.equal(v.value.p_estimated, false); assert.equal(v.value.p_note, null) }
  const c = validateOperation('period/set-charge', { description: 'Security', method: 'fixed', amountPerFlat: 500 }); assert.ok(c.ok); if (c.ok) assert.deepEqual(c.value.p_params, { amount_per_flat: 500 })
  const e = validateOperation('period/set-charge', { description: 'General', method: 'equal', total: 1000 }); assert.ok(e.ok); if (e.ok) assert.deepEqual(e.value.p_params, {})
})
test('runOperation: one database call through the caller client with the scope id; wrong scope, bad id and missing key never reach the database', async () => {
  const { client, calls } = fake({ data: 'new-id' })
  assert.ok((await runOperation(client, 'apartment', APT, 'water/open-period', { month: '2027-02-01' }, null)).ok)
  assert.deepEqual(calls.map((c) => c.fn), ['biz_create_water_period']); assert.equal(calls[0].args.p_apartment, APT); assert.equal(calls[0].args.p_month, '2027-02-01')
  const a = await runOperation(client, 'period', PER, 'water/open-period', { month: '2027-02-01' }, null); assert.ok(!a.ok && a.error.code === 'not_found')
  const b = await runOperation(client, 'apartment', 'not-a-uuid', 'water/open-period', { month: '2027-02-01' }, null); assert.ok(!b.ok && b.error.code === 'validation_failed')
  const k = await runOperation(client, 'period', PER, 'period/adjust', { flatId: MET, direction: 'credit', amount: 10, reason: 'fix' }, null); assert.ok(!k.ok && k.error.details?.field === 'Idempotency-Key')
  assert.equal(calls.length, 1)
  const ok = await runOperation(client, 'period', PER, 'period/adjust', { flatId: MET, direction: 'credit', amount: 10, reason: 'fix' }, 'adj-key-0001'); assert.ok(ok.ok); assert.equal(calls[1].args.p_key, 'adj-key-0001'); assert.equal(calls[1].args.p_period, PER)
})
test('runOperation: database refusals map to stable codes (readings missing is a validation refusal, not a server error)', async () => {
  const { client } = fake({ error: { code: '22023', message: 'water readings are missing for flat(s): 101' } })
  const r = await runOperation(client, 'period', PER, 'period/prepare-water', {}, null); assert.ok(!r.ok && r.error.code === 'validation_failed' && !/101/.test(r.error.message))
})
test('readiness: requires a first-of-month date and calls the matching database function', async () => {
  const { client, calls } = fake({ data: { ready: true, items: [] } })
  assert.ok(!(await readiness(client, 'water', APT, null)).ok && !(await readiness(client, 'water', APT, '2027-02-10')).ok); assert.equal(calls.length, 0)
  assert.ok((await readiness(client, 'maintenance', APT, '2027-02-01')).ok); assert.equal(calls[0].fn, 'biz_maintenance_readiness')
})

test('readView filters: a month (first day), a period id, a flat id and a status are accepted; anything else is refused before the query', async () => {
  const { readView } = await import('../../src/lib/living/api/finance')
  const seen: [string, unknown][] = []
  const b: Record<string, unknown> = {}
  Object.assign(b, { select: () => b, limit: () => b, eq: (c: string, v: unknown) => { seen.push([c, v]); return b }, then: (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res) })
  const client = { from: () => b } as unknown as SupabaseClient
  assert.ok((await readView(client, 'waterReadings', APT, { month: '2027-02-01' })).ok)
  assert.ok((await readView(client, 'billPreview', APT, { period_id: PER })).ok && (await readView(client, 'bills', APT, { status: 'published' })).ok)
  for (const f of [{ month: '2027-02-15' }, { month: 'x' }, { period_id: 'nope' }, { status: 'a b' }, { owner: 'x' }] as Record<string, string>[]) assert.ok(!(await readView(client, 'waterReadings', APT, f)).ok, JSON.stringify(f))
  assert.deepEqual(seen.filter(([c]) => c === 'month'), [['month', '2027-02-01']])
})

test('approval/set-policy: mode enum; threshold required for threshold and forbidden otherwise; reason required', () => {
  assert.ok(validateOperation('approval/set-policy', { mode: 'single', reason: 'small apartment' }).ok)
  assert.ok(validateOperation('approval/set-policy', { mode: 'threshold', threshold: 10000, reason: 'big spend needs two' }).ok)
  for (const b of [{ mode: 'threshold', reason: 'abc' }, { mode: 'single', threshold: 5, reason: 'abc' }, { mode: 'weird', reason: 'abc' }, { mode: 'single', reason: 'ab' }, { mode: 'threshold', threshold: 0, reason: 'abc' }, { mode: 'maker_checker' }]) assert.ok(!validateOperation('approval/set-policy', b).ok, JSON.stringify(b))
})
