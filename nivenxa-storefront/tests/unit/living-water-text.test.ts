import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { WATER, readingCheckText } from '../../src/app/living/_ui/text/water'
import { translator } from '../../src/app/living/_ui/i18n'

// The reading check (package 7b, biz_water_bulk_readings) sends fixed English sentences. Each must map to its translated sentence with its numbers kept;
// an unknown sentence must come through unchanged. The SQL is read so a change of wording in the database fails here rather than silently falling back to English.
const sql = readFileSync('supabase/proposed/20261227200000_living_water_configuration_impact.sql', 'utf8')
const te = translator(WATER, 'te'), en = translator(WATER, 'en')

test('every reading-check sentence in the SQL is recognised', () => {
  const plain = [...sql.matchAll(/v_(?:errs|warns) := v_(?:errs|warns) \|\| '([^']+)'::text/g)].map((m) => m[1])
  assert.ok(plain.length >= 13, `found ${plain.length}`)
  for (const m of plain) assert.notEqual(readingCheckText(m, te), m, m)
})
test('numbers inside sentences are kept', () => {
  assert.equal(readingCheckText('consumption 42 is more than three times the recent average (10.5)', en), 'consumption 42 is more than three times the recent average (10.5)')
  assert.match(readingCheckText('consumption 42 is more than three times the recent average (10.5)', te), /42.*10\.5/)
  assert.match(readingCheckText('the opening reading must equal the carried-forward reading (120)', te), /120/)
  assert.match(readingCheckText('changed by someone else since you loaded it (now no reading): reload and review', te), new RegExp(te('rc_noReading')))
})
test('an unknown sentence is shown as it came', () => {
  assert.equal(readingCheckText('something new from the database', te), 'something new from the database')
})
