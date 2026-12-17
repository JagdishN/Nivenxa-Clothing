import { test } from 'node:test'
import assert from 'node:assert/strict'
import { systemLabel } from '../../src/lib/living/systemText'

// PG-L1: database-written names are shown in the reader's language; anything a person typed is never changed.
test('water headings written by the database are translated, with the month in the reader’s language', () => {
  assert.equal(systemLabel('Water charges Dec 2026', 'en'), 'Water charges Dec 2026')
  assert.match(systemLabel('Water charges Dec 2026', 'te'), /^నీటి ఛార్జీలు .*2026$/)
  assert.match(systemLabel('Water charges Dec 2026', 'hi'), /^पानी शुल्क .*2026$/)
  assert.match(systemLabel('Water fixed charges Jan 2027', 'hi'), /^पानी के स्थायी शुल्क .*2027$/)
  assert.doesNotMatch(systemLabel('Water charges Dec 2026', 'te'), /Dec/)
})
test('a heading an administrator typed is shown exactly as typed', () => {
  for (const s of ['General maintenance (Phase G synthetic)', 'Water charges for the tanker', 'Water charges', 'Lift AMC', '']) for (const l of ['te', 'hi'] as const) assert.equal(systemLabel(s, l), s)
})
test('only the system prefix of a deposit entry is translated; the person’s words stay', () => {
  assert.equal(systemLabel('Deposit: Phase G synthetic refundable deposit', 'hi'), 'जमा राशि: Phase G synthetic refundable deposit')
  assert.equal(systemLabel('Deposit refund: balance refunded', 'te'), 'డిపాజిట్ వాపసు: balance refunded')
  assert.equal(systemLabel(null, 'te'), '')
})
