// CS-02: the role end text is built from the database's instant and zone, never the browser's zone.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { roleInstantText, validZone } from '../../src/lib/living/roleExpiry'

test('local midnight in India: 19 Dec 18:30 UTC is 20 Dec 00:00 IST', () => {
  assert.equal(roleInstantText('2026-12-19T18:30:00Z', 'Asia/Kolkata', 'en'), '20 Dec 2026, 00:00 IST (Asia/Kolkata)')
})
test('a converted row ending at UTC midnight shows its true instant, 05:30 IST', () => {
  assert.equal(roleInstantText('2026-12-19T00:00:00Z', 'Asia/Kolkata', 'en'), '19 Dec 2026, 05:30 IST (Asia/Kolkata)')
})
test('the same instant in another zone is shown in that zone, named', () => {
  assert.match(roleInstantText('2026-12-20T00:00:00Z', 'Europe/London', 'en'), /^20 Dec 2026, 00:00 GMT \(Europe\/London\)$/)
})
test('no valid zone: shown in UTC and says so', () => {
  assert.match(roleInstantText('2026-12-20T00:00:00Z', 'Mars/Olympus', 'en'), /^20 Dec 2026, 00:00 UTC \(UTC\)$/)
  assert.equal(validZone('Mars/Olympus'), null)
  assert.equal(validZone(null), null)
})
test('the result does not depend on the process time zone', () => {
  const before = process.env.TZ
  const a = roleInstantText('2026-12-19T18:30:00Z', 'Asia/Kolkata', 'en')
  process.env.TZ = 'America/Los_Angeles'
  const b = roleInstantText('2026-12-19T18:30:00Z', 'Asia/Kolkata', 'en')
  process.env.TZ = before
  assert.equal(a, b)
})
test('Telugu and Hindi carry the same instant and zone name', () => {
  for (const l of ['te', 'hi'] as const) { const s = roleInstantText('2026-12-19T18:30:00Z', 'Asia/Kolkata', l); assert.match(s, /2026/); assert.match(s, /00:00/); assert.match(s, /\(Asia\/Kolkata\)$/) }
})
test('missing or broken instants give no text', () => {
  assert.equal(roleInstantText(null, 'Asia/Kolkata'), '')
  assert.equal(roleInstantText('not a date', 'Asia/Kolkata'), '')
})
