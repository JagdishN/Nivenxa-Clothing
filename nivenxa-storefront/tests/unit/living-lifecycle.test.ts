import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { financeModeFor, parseLifecycle, pathOpenDuringMigration, type ApartmentLifecycle } from '../../src/lib/living/lifecycleRules'
import { LIFECYCLE } from '../../src/app/living/_ui/text/lifecycle'

const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const lc = (state: ApartmentLifecycle['state'], hasEarlierRecords = true, apartmentId = A): ApartmentLifecycle => ({ apartmentId, state, cutoverDate: '2026-12-01', openingStatus: null, activatedAt: null, hasEarlierRecords })

test('module off for the deployment: the earlier screens whatever the lifecycle', () => {
  for (const s of ['legacy', 'migrating', 'openings_posted', 'active'] as const) assert.equal(financeModeFor(false, A, lc(s)), 'legacy')
})
test('the lifecycle of THIS apartment decides: legacy, migrating, waiting for activation, active', () => {
  assert.equal(financeModeFor(true, A, lc('legacy')), 'legacy')
  assert.equal(financeModeFor(true, A, lc('migrating')), 'migrating')
  assert.equal(financeModeFor(true, A, lc('openings_posted')), 'migrating')
  assert.equal(financeModeFor(true, A, lc('active')), 'new')
})
test('a new apartment not yet set up (no earlier records) keeps the normal new start', () => {
  assert.equal(financeModeFor(true, A, lc('legacy', false)), 'new')
})
test('another apartment\'s lifecycle is never reused: it fails closed', () => {
  assert.equal(financeModeFor(true, A, lc('active', false, B)), 'migrating')
})
test('unknown lifecycle (package not installed, view unreadable): the previous behaviour; the database remains the guard', () => {
  assert.equal(financeModeFor(true, A, null), 'new')
})
test('parseLifecycle accepts only the four states and well-formed rows', () => {
  assert.deepEqual(parseLifecycle({ apartment_id: A, state: 'openings_posted', cutover_date: '2026-12-01', opening_status: 'posted', activated_at: null, has_earlier_records: true }), { apartmentId: A, state: 'openings_posted', cutoverDate: '2026-12-01', openingStatus: 'posted', activatedAt: null, hasEarlierRecords: true })
  for (const bad of [null, undefined, 'x', {}, { apartment_id: A, state: 'activated' }, { apartment_id: 5, state: 'active' }]) assert.equal(parseLifecycle(bad), null)
})
test('during migration only the opening balances and the history open', () => {
  for (const p of ['/living/finance/opening', '/living/finance/history', '/living/finance/history/x']) assert.equal(pathOpenDuringMigration(p), true)
  for (const p of ['/living/finance/payments', '/living/finance/openingx', '/living/finance', '', null, undefined]) assert.equal(pathOpenDuringMigration(p), false)
})
test('every lifecycle text exists in English, Telugu and Hindi, with the same placeholders', () => {
  for (const [k, v] of Object.entries(LIFECYCLE)) {
    for (const l of ['en', 'te', 'hi'] as const) assert.ok(v[l] && v[l].trim().length > 0, `${k}.${l}`)
    const ph = (x: string) => (x.match(/\{\w+\}/g) ?? []).sort().join()
    assert.equal(ph(v.te), ph(v.en), `${k} te`); assert.equal(ph(v.hi), ph(v.en), `${k} hi`)
  }
})
test('no Living page decides the screens from the deployment flag alone any more', () => {
  const root = join(__dirname, '../../src/app/living/(dashboard)')
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') ? [p] : [] })
  const left = walk(root).filter((f) => readFileSync(f, 'utf8').includes('financeModuleEnabled'))
  assert.deepEqual(left, [])
})
