import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkActionApartment, readActionRequest } from '../../src/lib/living/apartmentRequest'
import { unconfirmedChoice, type SwitchableContext } from '../../src/lib/living/apartmentContextRules'
import { formNumber } from '../../src/lib/living/formNumber'
import { addMonths, freeMonths, isWholeMonth, lastOfMonth, monthAfter, monthFromForm, monthsOf } from '../../src/lib/living/periodMonths'
import { rowIds, saveRows } from '../../src/lib/living/rowUpdates'
import { dayInZone, dayOf, financialYear, nextDay, startOfDay } from '../../src/lib/living/zoneDates'
import { formatActivityTimestamp, formatInstant } from '../../src/lib/living/format'
import { GUARD } from '../../src/app/living/_ui/text/guard'

const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const req = (h: Record<string, string>) => readActionRequest(new Headers(h))

// ── RV-08 ──
test('RV-08: an action pressed for another apartment is refused, one that does not say is refused, a page view is not an action', () => {
  assert.equal(checkActionApartment(req({ 'next-action': 'x', 'x-living-apartment': A }), A), 'ok')
  assert.equal(checkActionApartment(req({ 'next-action': 'x', 'x-living-apartment': B }), A), 'other_apartment')
  assert.equal(checkActionApartment(req({ 'next-action': 'x' }), A), 'not_said')
  assert.equal(checkActionApartment(req({ 'content-type': 'multipart/form-data; boundary=1' }), A), 'not_said')
  assert.equal(checkActionApartment(req({ 'content-type': 'multipart/form-data; boundary=1', rsc: '1' }), A), 'ok')
  assert.equal(checkActionApartment(req({}), A), 'ok')
})
test('RV-08: a chosen apartment that can no longer be opened is reported, never replaced by the home apartment', () => {
  const ctx = [{ apartment_id: A, apartment_name: 'Heights', switchable: true }, { apartment_id: B, apartment_name: 'Court', switchable: false }] as unknown as SwitchableContext[]
  assert.equal(unconfirmedChoice(null, ctx), null)
  assert.equal(unconfirmedChoice(A, ctx), null)
  assert.deepEqual(unconfirmedChoice(B, ctx), { name: 'Court' })
  assert.deepEqual(unconfirmedChoice('c', ctx), { name: null })
  assert.deepEqual(unconfirmedChoice(A, []), { name: null })
})

// ── RV-09, RV-15, RV-16 ──
test('a form number is a number or nothing, never 0 by accident', () => {
  const fd = new FormData(); const set = (v: string) => { fd.set('n', v); return formNumber(fd, 'n') }
  assert.equal(formNumber(fd, 'n'), null)
  for (const bad of ['', '  ', 'abc', '1,000', '1e3', '12x', '.', 'NaN', 'Infinity', '0x10']) assert.equal(set(bad), null, bad)
  assert.equal(set('0'), 0); assert.equal(set(' 12.50 '), 12.5); assert.equal(set('-3'), -3)
})
test('RV-09: several rows: exactly the confirmed ones are reported as saved, also when a write throws', async () => {
  const out = await saveRows([{ name: 'a', save: async () => null }, { name: 'b', save: async () => 'refused' }, { name: 'c', save: async () => { throw new Error('network') } }, { name: 'd', save: async () => null }])
  assert.deepEqual(out, { saved: ['a', 'd'], failed: [{ name: 'b', problem: 'refused' }, { name: 'c', problem: '' }] })
  const fd = new FormData(); fd.set(`item_name_${A}`, 'x'); fd.set('item_name_new', 'x'); fd.set('other', 'x')
  assert.deepEqual(rowIds(fd, 'item_name_'), [A])
})

// ── RV-05 ──
test('RV-05: whole months, leap years and the turn of the year', () => {
  assert.equal(lastOfMonth('2028-02-01'), '2028-02-29'); assert.equal(lastOfMonth('2027-02-01'), '2027-02-28')
  assert.equal(addMonths('2026-12-01', 1), '2027-01-01'); assert.equal(addMonths('2026-01-01', -1), '2025-12-01')
  assert.ok(isWholeMonth('2026-12-01', '2026-12-31')); assert.ok(!isWholeMonth('2026-12-02', '2026-12-31')); assert.ok(!isWholeMonth('2026-12-01', '2027-01-31'))
  for (const bad of ['2026-13-01', '2026-12-02', '2026-12', '', null, 5]) assert.equal(monthFromForm(bad), null)
  assert.equal(monthFromForm('2026-12-01'), '2026-12-01')
  assert.equal(monthAfter('2026-07-14'), '2026-08-01'); assert.equal(monthAfter('2026-12-31'), '2027-01-01')
  assert.deepEqual(freeMonths('2026-06-01', 4, [{ month: '2026-06-15', period_end: '2026-07-14' }]), ['2026-08-01', '2026-09-01'])
  assert.deepEqual(monthsOf('2026-11-15', '2027-01-14'), ['2026-11-01', '2026-12-01', '2027-01-01'])
})

// ── RV-13 ──
test('RV-13: a moment belongs to the apartment\'s day, east and west of UTC', () => {
  const at = '2026-12-19T20:00:00Z'
  assert.equal(dayOf(at, 'Asia/Kolkata'), '2026-12-20'); assert.equal(dayOf(at, 'America/New_York'), '2026-12-19'); assert.equal(dayOf(at, 'Pacific/Kiritimati'), '2026-12-20')
  assert.equal(dayOf(at, null), '2026-12-19 UTC'); assert.equal(dayOf('2026-12-19', 'Pacific/Kiritimati'), '2026-12-19'); assert.equal(dayOf(null, null), '')
})
test('RV-13: a local day begins at the right instant, also when the clocks change', () => {
  const at = (d: string, z: string | null) => startOfDay(d, z)
  assert.equal(at('2026-12-20', 'Asia/Kolkata'), '2026-12-19T18:30:00.000Z'); assert.equal(at('2026-12-20', null), '2026-12-20T00:00:00.000Z')
  assert.equal(at('2026-12-20', 'Pacific/Kiritimati'), '2026-12-19T10:00:00.000Z'); assert.equal(at('2026-12-20', 'Etc/GMT+12'), '2026-12-20T12:00:00.000Z')
  for (const [zone, day, hours] of [['America/New_York', '2026-03-08', 23], ['America/New_York', '2026-11-01', 25], ['Asia/Beirut', '2026-03-29', 23], ['Asia/Kolkata', '2026-03-08', 24]] as const) {
    const from = Date.parse(at(day, zone)), to = Date.parse(at(nextDay(day), zone))
    assert.equal((to - from) / 3600_000, hours, zone + day)
    assert.equal(dayInZone(new Date(from), zone), day); assert.notEqual(dayInZone(new Date(from - 1), zone), day); assert.equal(dayInZone(new Date(to - 1), zone), day)
  }
})
test('RV-13: the financial year comes from the apartment\'s settings', () => {
  assert.deepEqual(financialYear('2026-12-20', 4, 1), { start: '2026-04-01', next: '2027-04-01', previous: '2025-04-01' })
  assert.deepEqual(financialYear('2026-03-31', 4, 1), { start: '2025-04-01', next: '2026-04-01', previous: '2024-04-01' })
  assert.equal(financialYear('2026-04-01', 4, 1).start, '2026-04-01'); assert.equal(financialYear('2026-12-20', 1, 1).start, '2026-01-01'); assert.equal(financialYear('2026-06-29', 6, 30).start, '2025-06-30')
})
test('RV-13: "Today" and "Yesterday" are the apartment\'s, and an unknown zone is named', () => {
  assert.match(formatActivityTimestamp('2026-12-19T20:00:00Z', 'en', 'Asia/Kolkata', '2026-12-20'), /^Today, 1:30/)
  assert.match(formatActivityTimestamp('2026-12-19T18:00:00Z', 'en', 'Asia/Kolkata', '2026-12-20'), /^Yesterday, 11:30/)
  assert.match(formatInstant('2026-12-19T20:00:00Z', null), /UTC$/); assert.match(formatInstant('2026-12-19T20:00:00Z', 'Asia/Kolkata'), /20 Dec 2026/)
})

test('every text of the guards exists in English, Telugu and Hindi with the same placeholders', () => {
  for (const [k, v] of Object.entries(GUARD) as [string, Record<'en' | 'te' | 'hi', string>][]) {
    const ph = (x: string) => (x.match(/\{\w+\}/g) ?? []).sort().join()
    for (const l of ['en', 'te', 'hi'] as const) { assert.ok(v[l]?.trim(), `${k}.${l}`); assert.equal(ph(v[l]), ph(v.en), `${k}.${l}`) }
    assert.notEqual(v.te, v.en, k); assert.notEqual(v.hi, v.en, k)
  }
})
