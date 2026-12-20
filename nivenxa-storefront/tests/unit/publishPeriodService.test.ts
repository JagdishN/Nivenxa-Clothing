import { test } from 'node:test'
import assert from 'node:assert/strict'
import { publishCurrentPeriod, type PublishDeps } from '../../src/lib/living/maintenance/publishPeriod'
import { httpStatusFor, API_ERROR_CODES } from '@nivenxa/contracts'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Apartment, Flat, MaintenanceMonth } from '../../src/lib/living/types'

// The publish service's own rules, with fake read helpers and a fake database function (no network). The atomic part (recovery instalments + status change in one
// transaction) is tested on real PostgreSQL in tests/db-real/living-recovery-publication-test.cjs; here we test the ordering and the error mapping around it.
const apartment = { id: 'apt-1' } as Apartment
const period = { id: 'per-1', apartment_id: 'apt-1', month: '2026-03-01', period_end: '2026-03-28', status: 'draft' } as unknown as MaintenanceMonth
const flat = (n: string) => ({ id: 'f-' + n, flat_no: n, is_billable: true, is_common: false }) as unknown as Flat

function setup(o: { current?: MaintenanceMonth | null; locked?: boolean; readings?: Record<string, { previous_reading: number | null; current_reading: number | null } | null>; rpc?: { data?: unknown; error?: { code: string; message: string } } } = {}) {
  const log: string[] = []
  const supabase = { rpc: async (name: string, args: unknown) => { log.push(`rpc:${name}:${JSON.stringify(args)}`); return o.rpc ?? { data: { result: 'published', consumed: [{ expense_id: 'e1', instalment_no: 2, of: 3, amount: '6666.66' }], skipped_voided: ['e2'] }, error: null } } } as unknown as SupabaseClient
  const deps = {
    getCurrentMaintenancePeriod: async () => (o.current === undefined ? period : o.current),
    isPeriodFinancialStatementLocked: async () => !!o.locked,
    getFlats: async () => [flat('101'), flat('102')],
    getWaterReading: async (_s: unknown, flatId: string) => (o.readings ? (o.readings[flatId] ?? null) : { previous_reading: 1, current_reading: 2 }),
    getMaintenanceMonth: async () => period,
    refreshAdvanceLines: async (_s: unknown, _a: unknown, flats: Flat[]) => { for (const f of flats) log.push('sync:' + f.flat_no); return [] },
    getApartmentToday: async () => '2026-03-20',
  } as unknown as PublishDeps
  return { supabase, deps, log }
}

test('no current period: not_found, nothing called', async () => {
  const { supabase, deps, log } = setup({ current: null })
  const r = await publishCurrentPeriod({ supabase, apartment, userId: 'u' }, deps)
  assert.ok(!r.ok && r.error.code === 'not_found' && r.error.reason === 'no_current_period')
  assert.deepEqual(log, [])
})
test('a locked (financial statement published) period is refused before the database is touched', async () => {
  const { supabase, deps, log } = setup({ locked: true })
  const r = await publishCurrentPeriod({ supabase, apartment, userId: 'u' }, deps)
  assert.ok(!r.ok && r.error.code === 'locked' && r.error.reason === 'period_locked')
  assert.deepEqual(log, [])
})
test('missing water readings block publication and name the flats; the database function is NOT called', async () => {
  const { supabase, deps, log } = setup({ readings: { 'f-101': { previous_reading: 1, current_reading: 5 }, 'f-102': { previous_reading: 3, current_reading: null } } })
  const r = await publishCurrentPeriod({ supabase, apartment, userId: 'u' }, deps)
  assert.ok(!r.ok && r.error.code === 'precondition_failed' && r.error.reason === 'water_readings_missing')
  assert.deepEqual(r.ok ? [] : r.error.details?.flats, ['102'])
  assert.deepEqual(log, [])
})
test('database errors map to stable codes: 42501 forbidden, 55000 conflict, anything else internal with a generic message', async () => {
  for (const [code, expectCode, expectReason] of [['42501', 'forbidden', 'forbidden'], ['55000', 'conflict', 'not_current_period'], ['XX000', 'internal', 'publish_failed']] as const) {
    const { supabase, deps, log } = setup({ rpc: { error: { code, message: 'SECRET internal detail ' + code } } })
    const r = await publishCurrentPeriod({ supabase, apartment, userId: 'u' }, deps)
    assert.ok(!r.ok && r.error.code === expectCode && r.error.reason === expectReason, code)
    if (code === 'XX000') assert.ok(!r.ok && !r.error.message.includes('SECRET'), 'a raw database message must not reach the client')
    assert.ok(!log.some((l) => l.startsWith('sync:')), 'no advance resync after a failed publication')
  }
})
test('success: one transactional call, consumed instalments mapped to the contract, then each billable flat resynced', async () => {
  const { supabase, deps, log } = setup()
  const r = await publishCurrentPeriod({ supabase, apartment, userId: 'u' }, deps)
  assert.ok(r.ok)
  if (r.ok) {
    assert.equal(r.value.periodId, 'per-1'); assert.equal(r.value.result, 'published')
    assert.deepEqual(r.value.recoveryConsumed, [{ expenseId: 'e1', instalmentNo: 2, of: 3, amount: 6666.66 }])
    assert.deepEqual(r.value.skippedVoidedExpenses, ['e2'])
  }
  assert.deepEqual(log, ['rpc:living_publish_period:{"p_period_id":"per-1"}', 'sync:101', 'sync:102'])
})
test('error contract: every code has an HTTP status and none is a success status', () => {
  for (const c of API_ERROR_CODES) { const s = httpStatusFor(c); assert.ok(s >= 400 && s <= 599, c) }
  assert.equal(httpStatusFor('unauthenticated'), 401); assert.equal(httpStatusFor('forbidden'), 403)
})
