import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyRow, isPending, parseDelimited, rowKey, rowsFromTable, toApiRows } from '../../src/lib/living/readingText'

test('pasted Excel text (tab separated, header row) maps to reading rows; thousands separators and quotes are handled', () => {
  const t = 'Flat No\tCurrent Reading\tReading Date\tRemarks\n101\t1,234.5\t2027-04-30\t\n102\t"2,000"\t2027-04-30\t"cracked, estimated"\n'
  const { rows, problems } = rowsFromTable(parseDelimited(t))
  assert.equal(problems.length, 0); assert.equal(rows.length, 2)
  assert.deepEqual([rows[0].flat_no, rows[0].closing, rows[0].date], ['101', '1234.5', '2027-04-30'])
  assert.deepEqual([rows[1].closing, rows[1].note], ['2000', 'cracked, estimated'])
})
test('CSV with serial numbers and an estimated flag; without a header the columns are flat, closing, date', () => {
  const a = rowsFromTable(parseDelimited('serial,closing,estimated,note\nSN-1,10,yes,face cracked\nSN-2,20,,\n')).rows
  assert.equal(a[0].estimated, true); assert.equal(a[1].estimated, false); assert.equal(a[0].serial, 'SN-1')
  const b = rowsFromTable(parseDelimited('101,15,2027-04-30\n102,25,2027-04-30')).rows
  assert.deepEqual([b[0].flat_no, b[0].closing, b[0].date], ['101', '15', '2027-04-30'])
})
test('an empty sheet is reported, more than the limit is cut with a note, and quoted newlines stay inside the cell', () => {
  assert.equal(rowsFromTable([]).problems.length, 1)
  const big = rowsFromTable(Array.from({ length: 6 }, (_, i) => ['f' + i, String(i)]), 3); assert.equal(big.rows.length, 3); assert.match(big.problems[0], /first 3/)
  assert.equal(parseDelimited('a,"b\nc"\nd,e').length, 2)
})
test('readings already entered and left unchanged are not part of the batch; changed ones and new rows are', () => {
  const a = { ...emptyRow(), serial: 'S1', closing: '10', expected: '10' }, b = { ...emptyRow(), serial: 'S2', closing: '12', expected: '10' }, c = { ...emptyRow(), serial: 'S3', closing: '5', expected: '' }, d = { ...emptyRow(), serial: 'S4', closing: '7' }, e = { ...emptyRow(), serial: 'S5', closing: '', expected: '' }
  assert.deepEqual([a, b, c, d, e].map(isPending), [false, true, true, true, false])
  assert.deepEqual(toApiRows([a, b, c, d, e], '2027-04-30').map((r) => ('serial' in r ? r.serial : '')), ['S2', 'S3', 'S4'])
})
test('the API rows leave out empty readings, name the meter by serial first, and fall back to the default date', () => {
  const r = [{ ...emptyRow(), serial: 'SN-1', flat_no: '101', closing: '5' }, { ...emptyRow(), flat_no: '102', closing: '7', date: '2027-04-29', estimated: true, note: 'x y z' }, { ...emptyRow(), flat_no: '103' }]
  const out = toApiRows(r, '2027-04-30')
  assert.equal(out.length, 2); assert.deepEqual(out[0], { serial: 'SN-1', closing: '5', date: '2027-04-30' }); assert.deepEqual(out[1], { flat_no: '102', closing: '7', date: '2027-04-29', estimated: true, note: 'x y z' })
  assert.equal(rowKey(r[0]), 's:sn-1'); assert.equal(rowKey(r[1]), 'f:102')
})
