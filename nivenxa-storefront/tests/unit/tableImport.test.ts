import test from 'node:test'
import assert from 'node:assert/strict'
import { normaliseAmount, normaliseDate, tableToImportRows } from '../../src/lib/living/tableImport'
import { validateOperation, OPERATIONS } from '@nivenxa/validation'

test('dates: day-first bank formats become ISO dates; unreadable text is left for the database to report', () => {
  assert.equal(normaliseDate('05/12/2026'), '2026-12-05')
  assert.equal(normaliseDate('5-12-26'), '2026-12-05')
  assert.equal(normaliseDate('05.12.2026'), '2026-12-05')
  assert.equal(normaliseDate('05-Dec-2026'), '2026-12-05')
  assert.equal(normaliseDate('5 Dec 2026'), '2026-12-05')
  assert.equal(normaliseDate('2026-12-05'), '2026-12-05')
  assert.equal(normaliseDate('2026-12-05T10:00:00Z'), '2026-12-05')
  assert.equal(normaliseDate('tomorrowish'), 'tomorrowish')
})
test('amounts: Indian grouping, rupee signs and Cr/Dr suffixes are removed; text is left for the database to report', () => {
  assert.equal(normaliseAmount('1,23,456.50'), '123456.50')
  assert.equal(normaliseAmount('₹ 1,200'), '1200')
  assert.equal(normaliseAmount('Rs. 1200 Cr'), '1200')
  assert.equal(normaliseAmount('-50'), '-50')
  assert.equal(normaliseAmount(''), '')
  assert.equal(normaliseAmount('abc'), 'abc')
})
test('a bank statement is mapped by header synonyms, with debit and credit columns or an amount and direction', () => {
  const a = tableToImportRows('bank', [['Txn Date', 'Narration', 'Chq/Ref No', 'Withdrawal Amt', 'Deposit Amt', 'Balance'], ['02/12/2026', 'UPI/UTR111', 'UTR111', '', '1,200.00', '51,200.00'], ['07/12/2026', 'Bank charges', '', '100', '', '']])
  assert.deepEqual(a.rows[0], { date: '2026-12-02', description: 'UPI/UTR111', reference: 'UTR111', debit: '', credit: '1200.00', balance: '51200.00' })
  assert.equal(a.rows[1].debit, '100')
  const b = tableToImportRows('bank', [['Date', 'Particulars', 'Amount', 'Dr/Cr'], ['02-12-2026', 'x', '10', 'CR'], ['03-12-2026', 'y', '5', 'DR']])
  assert.equal(b.rows[0].direction, 'credit'); assert.equal(b.rows[1].direction, 'debit')
  assert.match(tableToImportRows('bank', [['Date', 'Narration'], ['1/1/2026', 'x']]).problems[0], /debit and a credit column/)
  assert.match(tableToImportRows('bank', [['Narration', 'Credit']]).problems[0], /date/)
})
test('flats and residents are mapped by header, the first row must name the key columns, blank rows are dropped', () => {
  const f = tableToImportRows('flats', [['Tower', 'Flat No', 'Area (sq ft)', 'BHK', 'Billable'], ['A', '101', '1,050', '2BHK', 'Yes'], ['', '', '', '', '']])
  assert.deepEqual(f.rows, [{ block: 'A', flat_no: '101', chargeable_area: '1050', flat_type: '2BHK', eligible: 'Yes' }])
  assert.match(tableToImportRows('flats', [['Block', 'Area']]).problems[0], /flat_no/)
  const r = tableToImportRows('residents', [['Flat', 'Email', 'Name', 'Role', 'Pays'], ['101', 'A@B.in', 'Asha', 'owner', 'yes']])
  assert.deepEqual(r.rows[0], { flat_no: '101', email: 'A@B.in', name: 'Asha', relationship: 'owner', responsible: 'yes' })
  assert.deepEqual(tableToImportRows('flats', [['Flat', 'Mystery'], ['1', 'x']]).unknownColumns, ['Mystery'])
})
test('the import limits are enforced and reported', () => {
  const big = [['Flat'], ...Array.from({ length: 2005 }, (_, i) => [String(i + 1)])]
  const r = tableToImportRows('flats', big)
  assert.equal(r.rows.length, 2000); assert.match(r.problems[0], /first 2000/)
})
test('the new operations validate their bodies and name database functions', () => {
  for (const n of ['change/propose-flat-config', 'occupancy/set', 'import/stage', 'import/confirm', 'import/discard', 'resident/link-expected', 'bank/stage', 'bank/import-confirm', 'bank/match', 'bank/record-from-line', 'bank/unmatch', 'bank/reconciliation', 'bank/signoff', 'report/financial', 'report/lines', 'notification/retry']) assert.ok(OPERATIONS[n], n)
  for (const n of ['flat-config/set', 'water/set-flat-mode', 'water/set-rule', 'water/set-billing-basis']) assert.equal(OPERATIONS[n], undefined, n + ' must not be callable outside the approval lifecycle')
  assert.equal(OPERATIONS['import/confirm'].keyParam, 'p_key'); assert.equal(OPERATIONS['bank/match'].keyParam, 'p_key'); assert.equal(OPERATIONS['bank/signoff'].keyParam, 'p_key')
  const u = '11111111-1111-4111-8111-111111111111'
  assert.equal(validateOperation('bank/match', { lineId: u, items: [{ txn: u, amount: 10.5 }] }).ok, true)
  assert.equal(validateOperation('bank/match', { lineId: u, items: [{ txn: 'x', amount: 10 }] }).ok, false)
  assert.equal(validateOperation('bank/match', { lineId: u, items: [] }).ok, false)
  assert.equal(validateOperation('bank/record-from-line', { lineId: u, splits: [{ flat: u, amount: 100, allocations: [{ bill: u, amount: 100 }] }] }).ok, true)
  assert.equal(validateOperation('bank/record-from-line', { lineId: u, splits: [{ flat: u, amount: -1 }] }).ok, false)
  assert.equal(validateOperation('bank/stage', { accountId: u, source: 'a.csv', rows: [{ date: '2026-12-01', credit: '10' }], closing: -250.5 }).ok, true)
  assert.equal(validateOperation('bank/stage', { accountId: u, source: 'a.csv', rows: Array.from({ length: 5001 }, () => ({ date: '2026-12-01' })) }).ok, false)
  assert.equal(validateOperation('import/stage', { kind: 'flats', source: 'f.csv', rows: [{ flat_no: '1' }] }).ok, false)   // effective month required for flats
  assert.equal(validateOperation('import/stage', { kind: 'flats', source: 'f.csv', rows: [{ flat_no: '1' }], effectiveFrom: '2026-11-01' }).ok, true)
  assert.equal(validateOperation('report/financial', { granularity: 'weekly', from: '2026-01-01', to: '2026-02-01' }).ok, false)
  assert.equal(validateOperation('report/financial', { granularity: 'quarterly', from: '2026-01-01', to: '2026-12-31' }).ok, true)
  assert.equal(validateOperation('change/propose-flat-config', { flatId: u, effectiveFrom: '2026-05-15', eligible: true, reason: 'x y z' }).ok, false)
  assert.equal(validateOperation('change/propose-flat-config', { flatId: u, effectiveFrom: '2026-05-01', eligible: true, area: 1000, reason: 'Re-measured' }).ok, true)
})
