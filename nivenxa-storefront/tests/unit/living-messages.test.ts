import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DB_EXPLAIN } from '../../src/app/living/_ui/text/dbExplain'
import { READINESS } from '../../src/app/living/_ui/text/messages'
import { errorText, explainCode, expenseCategoryName, fundName, readinessText } from '../../src/lib/living/messages'
import { bucketOf, keepBill } from '../../src/lib/living/billsView'

const dir = join(__dirname, '..', '..', 'supabase', 'proposed')
const sql = readdirSync(dir).filter((f) => f.endsWith('.sql')).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n')
const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')

test('every catalogued database sentence still exists in the migrations, so a reworded message cannot silently lose its translation', () => {
  for (const [code, e] of Object.entries(DB_EXPLAIN)) assert.ok(sql.includes(`'${e.tpl}'`) || sql.includes(`'${e.tpl.split('%')[0]}`), `${code}: "${e.tpl}" not found in supabase/proposed`)
})
test('catalogued sentences exist in three languages with the same placeholders as their % count', () => {
  for (const [code, e] of Object.entries(DB_EXPLAIN)) {
    const n = e.tpl.split('%').length - 1, want = Array.from({ length: n }, (_, i) => `p${i + 1}`).sort().join(',')
    for (const l of ['en', 'te', 'hi'] as const) assert.equal(ph(e[l]), want, `${code}.${l}`)
    assert.notEqual(e.te, e.en); assert.notEqual(e.hi, e.en)
  }
})
test('every readiness code the database emits has a translation', () => {
  const codes = new Set([...sql.matchAll(/'code', *'([a-z_]+)'/g)].map((m) => m[1]).filter((c) => c !== 'period_'))
  for (const c of codes) assert.ok(c in READINESS, `readiness code ${c} has no translation`)
})
test('a database sentence is recognised with its parameters; anything else is not', () => {
  assert.deepEqual(explainCode('charge "Lift": flat 101 has no area'), { code: 'charge_no_area', params: ['Lift', '101'] })
  assert.deepEqual(explainCode('a reason is required.'), { code: 'reason_required', params: [] })
  assert.equal(explainCode('relation x does not exist'), null)
})
test('error text: translated reason and explanation; unknown explanations keep the original as a marked detail; English keeps the API sentence', () => {
  const e = { message: 'The request is not valid.', reason: 'invalid_request', explanation: 'charge "Lift": flat 101 has no area' }
  assert.match(errorText(e, 'te'), /ఫ్లాట్ 101/)
  assert.equal(errorText(e, 'en'), 'The request is not valid. Charge "Lift": flat 101 has no area recorded.')
  assert.match(errorText({ ...e, explanation: 'something new from the database' }, 'hi'), /\(विवरण \(अंग्रेज़ी में\): something new from the database\)/)
  assert.match(errorText({ message: 'x', reason: 'network' }, 'hi'), /सर्वर/)
  assert.match(errorText({ message: 'x', reason: 'never-heard-of' }, 'te'), /పొరపాటు/)
})
test('readiness items are translated by code and filled from their fields; an unknown code keeps the database sentence', () => {
  assert.equal(readinessText({ code: 'reading_missing', message: 'x', flat_no: '204' }, 'en'), 'Flat 204: no meter reading for this month.')
  assert.equal(readinessText({ code: 'brand_new_code', message: 'Original sentence.' }, 'te'), 'Original sentence.')
  assert.match(readinessText({ code: 'water_status', message: 'x', water_period_status: 'published' }, 'hi'), /प्रकाशित/)
})
test('system names by code; apartment-defined names are kept as typed', () => {
  assert.equal(fundName('RESERVE', 'Reserve fund', 'te'), 'రిజర్వ్ నిధి')
  assert.equal(fundName('CORPUS_2026', 'Corpus 2026', 'hi'), 'Corpus 2026')
  assert.equal(expenseCategoryName('LIFT', 'Lift maintenance', 'hi'), 'लिफ़्ट रखरखाव')
})
test('bills: age groups come from the database due status and days overdue; filters and flat search', () => {
  assert.equal(bucketOf({ due_status: 'not_yet_due', days_overdue: 0 }), 'b_not_due')
  assert.equal(bucketOf({ due_status: 'overdue', days_overdue: 30 }), 'b_0_30')
  assert.equal(bucketOf({ due_status: 'overdue', days_overdue: 31 }), 'b_31_60')
  assert.equal(bucketOf({ due_status: 'overdue', days_overdue: 91 }), 'b_90_plus')
  const r = { flat_no: 'A-101', outstanding: 10, due_status: 'overdue' }
  assert.ok(keepBill(r, 'owed', '')); assert.ok(keepBill(r, 'overdue', 'a-1')); assert.ok(!keepBill(r, 'settled', '')); assert.ok(!keepBill(r, 'all', '202'))
  assert.ok(keepBill({ flat_no: '1', outstanding: 0, due_status: 'settled' }, 'settled', ''))
})
