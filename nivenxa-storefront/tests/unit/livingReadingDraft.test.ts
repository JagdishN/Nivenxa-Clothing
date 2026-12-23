// RV-06 (document 56): typed meter readings kept in the browser. The rules, without a browser; the page itself is tested in scripts/dev/synthetic-ui-bulk-readings.cjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { afterEntered, compareKept, keptKey, putBack, readKept, unsavedRows, writeKept, type KeyValue } from '../../src/lib/living/readingDraft'
import { emptyRow, rowKey, type ReadingRow } from '../../src/lib/living/readingText'

const D = '2026-12-20'
const row = (flat: string, saved: string, over: Partial<ReadingRow> = {}): ReadingRow => ({ ...emptyRow(), serial: 'M-' + flat, flat_no: flat, closing: saved, expected: saved, ...over })
const map = (rows: ReadingRow[]) => new Map(rows.map((r) => [rowKey(r), r]))
const K = (f: string) => rowKey({ serial: 'M-' + f, flat_no: f })
const store = (): KeyValue & { data: Map<string, string> } => { const data = new Map<string, string>(); return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) } }
const NONE = new Map<string, string>(), KEY = keptKey('u1', 'a1', '2026-12-01')
/** Type on one page, then open the page again with what the database shows then. */
const reopen = (typed: ReadingRow[], before: { base: ReadingRow[]; shared: Map<string, string> | null }, after: { base: ReadingRow[]; shared: Map<string, string> | null }) => { const s = store(); writeKept(s, KEY, unsavedRows(typed, map(before.base), before.shared, D), [], D); return compareKept(readKept(s, KEY)?.rows ?? {}, map(after.base), after.shared) }

test('each person, apartment and month has its own place', () => {
  assert.equal(new Set([keptKey('u1', 'a1', '2026-12-01'), keptKey('u2', 'a1', '2026-12-01'), keptKey('u1', 'a2', '2026-12-01'), keptKey('u1', 'a1', '2027-01-01')]).size, 4)
})
test('only what a reload would lose is kept: typed over the saved reading, over the shared draft, or a note without a reading', () => {
  const base = [row('101', '50'), row('102', ''), row('103', '', { closing: '70', date: D })], shared = new Map([[K('103'), '70']])
  assert.deepEqual(unsavedRows(base, map(base), shared, D), {})
  assert.deepEqual(unsavedRows([base[0], base[1], { ...base[2], date: '' }], map(base), shared, D), {}, 'the same date, once as the default date')
  const u = unsavedRows([row('101', '50', { closing: '55' }), row('102', '', { estimated: true, note: 'locked house' }), row('103', '', { closing: '71' })], map(base), shared, D)
  assert.deepEqual(Object.keys(u), [K('101'), K('102'), K('103')]); assert.deepEqual([u[K('101')].expected, u[K('101')].under, u[K('103')].under, u[K('102')].note], ['50', null, '70', 'locked house'])
  assert.equal(unsavedRows([row('103', '', { closing: '' })], map(base), shared, D)[K('103')].closing, '', 'a draft value the person cleared is a change too')
})
test('THE DEFECT: the shared draft moved on for another flat, the typed value comes back', () => {
  const base = [row('301', ''), row('302', '')], typed = [row('301', '', { closing: '130' }), base[1]]
  const r = reopen(typed, { base, shared: NONE }, { base: [base[0], row('302', '', { closing: '99', date: D })], shared: new Map([[K('302'), '99']]) })
  assert.deepEqual([r.apply.map(([k, m]) => [k, m.closing]), r.conflicts, r.done], [[[K('301'), '130']], [], []])
})
test('THE DEFECT: the shared draft could not be read, the typed value comes back; once it can be read again, a different draft value is a question', () => {
  const base = [row('301', '')], typed = [row('301', '', { closing: '131' })]
  assert.equal(reopen(typed, { base, shared: NONE }, { base, shared: null }).apply.length, 1)
  const withDraft = [row('301', '', { closing: '140', date: D })], shared = new Map([[K('301'), '140']])
  assert.deepEqual(reopen(typed, { base, shared: null }, { base: withDraft, shared }).conflicts.map((c) => [c.kind, c.mine.closing, c.current]), [['draft', '131', '140']])
  assert.equal(reopen([row('301', '', { closing: '140' })], { base, shared: null }, { base: withDraft, shared }).conflicts.length, 0, 'the same value is no question')
})
test('nothing newer is overwritten: a reading entered meanwhile, or the same flat changed in the shared draft, is a question; the typed value stays kept', () => {
  const base = [row('301', '')], typed = [row('301', '', { closing: '130' })]
  let r = reopen(typed, { base, shared: NONE }, { base: [row('301', '125')], shared: NONE }); assert.deepEqual([r.apply, r.conflicts.map((c) => [c.kind, c.current])], [[], [['saved', '125']]])
  r = reopen(typed, { base, shared: NONE }, { base: [row('301', '', { closing: '128', date: D })], shared: new Map([[K('301'), '128']]) }); assert.deepEqual([r.apply, r.conflicts.map((c) => [c.kind, c.current])], [[], [['draft', '128']]])
  r = reopen(typed, { base, shared: NONE }, { base: [row('301', '130')], shared: NONE }); assert.deepEqual([r.apply, r.conflicts, r.done], [[], [], [K('301')]], 'entered already: nothing left to do, so it is not entered twice')
  r = reopen([row('301', '', { closing: '131' })], { base: [row('301', '', { closing: '130', date: D })], shared: new Map([[K('301'), '130']]) }, { base, shared: NONE }); assert.equal(r.apply.length, 1, 'a shared draft that was removed holds nothing newer')
})
test('putting a value back: over the reading saved now; a meter that is not in the grid gets its row again', () => {
  const kept = unsavedRows([row('301', '', { closing: '130', note: 'n', estimated: true })], map([row('301', '')]), NONE, D)[K('301')]
  const [a] = putBack([row('301', '125')], kept); assert.deepEqual([a.closing, a.expected, a.note, a.estimated], ['130', '125', 'n', true])
  assert.deepEqual(putBack([row('302', '1')], kept).map((r) => r.flat_no), ['302', '301'])
})
test('two tabs: each writes only its own rows; a value that still needs a decision stays until it is decided', () => {
  const s = store(), base = map([row('1', ''), row('2', ''), row('3', '')]), u = (f: string, v: string) => unsavedRows([row(f, '', { closing: v })], base, NONE, D)
  writeKept(s, KEY, u('1', '10'), [], D); writeKept(s, KEY, u('2', '20'), [], D); assert.deepEqual(Object.keys(readKept(s, KEY)!.rows), [K('1'), K('2')])
  writeKept(s, KEY, {}, [K('1')], D); assert.deepEqual(Object.keys(readKept(s, KEY)!.rows), [K('2')]); writeKept(s, KEY, {}, [K('2')], D); assert.equal(s.data.size, 0)
  assert.equal(readKept(s, keptKey('u2', 'a1', '2026-12-01')), null)
})
test('what is kept is read carefully: an unknown form is ignored and not removed; a refused storage is an error, not "nothing kept"', () => {
  for (const bad of ['', '{', 'null', '[]', '{"v":2,"rows":{}}', '{"v":3,"rows":null}']) { const s = store(); s.data.set(KEY, bad); assert.equal(readKept(s, KEY), null); assert.equal(s.data.get(KEY), bad) }
  const s = store(); s.data.set(KEY, JSON.stringify({ v: 3, date: 5, rows: { x: null, [K('1')]: { closing: 7, serial: 'M-1' } } })); assert.deepEqual([readKept(s, KEY)!.date, Object.keys(readKept(s, KEY)!.rows), readKept(s, KEY)!.rows[K('1')].closing], ['', [K('1')], ''])
  const no = { ...store(), setItem: () => { throw new Error('full') } }; assert.throws(() => writeKept(no, KEY, unsavedRows([row('1', '', { closing: '1' })], map([row('1', '')]), NONE, D), [], D), /full/)
})
test('a value typed while the batch is being entered is not marked as entered', () => {
  const sent = [row('301', '', { closing: '130', item: 'i1' }), row('302', '', { closing: '90' })]
  const now = afterEntered([{ ...sent[0], closing: '135' }, sent[1], row('303', '', { closing: '5' })], sent, D)
  assert.deepEqual(now.map((r) => [r.closing, r.expected, r.item]), [['135', '130', undefined], ['90', '90', undefined], ['5', '', undefined]])
})
