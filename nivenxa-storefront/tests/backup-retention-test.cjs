/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Tests of scripts/ops/backup-retention.cjs: pure planning on synthetic names; no file is read or removed.   node --test tests/backup-retention-test.cjs
const { test } = require('node:test'), assert = require('node:assert/strict')
const { plan, parseDate } = require('../scripts/ops/backup-retention.cjs')
const day = (s) => parseDate(s)
const names = []; for (let d = 0; d < 400; d++) names.push(new Date(day('2027-03-01') - d * 86400000).toISOString().slice(0, 10) + '-daily')
const p = plan(names, day('2027-03-01')); const keep = new Set(p.keep.map((x) => x.name))
test('the newest backup and the last 14 days of dailies are kept; day 15 is only kept if it is a weekly or monthly', () => {
  assert.ok(keep.has('2027-03-01-daily') && keep.has('2027-02-15-daily'))
  const day15 = '2027-02-14-daily'; assert.ok(!keep.has(day15) || p.keep.find((x) => x.name === day15).reasons.some((r) => r !== 'daily'))
})
test('Sundays are kept for 8 weeks, the first backup of each month for 12 months; other old dailies are eligible for removal', () => {
  assert.ok(keep.has('2027-01-10-daily') /* a Sunday within 8 weeks */ && !keep.has('2027-01-11-daily'))
  assert.ok(keep.has('2026-04-01-daily') && !keep.has('2026-04-02-daily'))
  assert.ok(p.eligibleForRemoval.includes('2026-04-02-daily') && p.eligibleForRemoval.includes('2026-02-15-daily'))
})
test('a pre-migration backup is kept for 90 days even when it would otherwise be removable; after 90 days it is not special', () => {
  const q = plan(['2027-01-05-pre-migration-foundation', '2026-10-01-pre-migration-old', '2027-03-01-daily'], day('2027-03-01'))
  assert.ok(q.keep.some((x) => x.name === '2027-01-05-pre-migration-foundation' && x.reasons.includes('pre-migration')))
  assert.ok(!q.keep.some((x) => x.reasons.includes('pre-migration') && x.name.includes('old')))
})
test('unrecognised names are reported and never planned for removal; impossible dates are unrecognised; the plan never contains an invented name', () => {
  const q = plan(['notes.txt', '2027-02-30-bad', '2027-03-01-ok'], day('2027-03-01')); assert.deepEqual(q.unrecognised.sort(), ['2027-02-30-bad', 'notes.txt']); assert.deepEqual(q.eligibleForRemoval, [])
  assert.deepEqual(plan([], day('2027-03-01')), { keep: [], eligibleForRemoval: [], unrecognised: [] })
})
test('keep + eligible always partition the recognised input (nothing is lost or duplicated)', () => {
  const all = p.keep.map((x) => x.name).concat(p.eligibleForRemoval); assert.equal(all.length, names.length); assert.equal(new Set(all).size, names.length)
})
