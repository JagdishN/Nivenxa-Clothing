import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isConsentCurrent } from '../../src/lib/chess/consentRules'

// D1-R04: a consent version that does not equal the current policy version is treated as NO consent.
const CUR = '2026-12-01'
test('R04: the exact current version is consent', () => { assert.equal(isConsentCurrent({ consent_policy_version: CUR }, CUR), true) })
test('R04: no row, no version, an empty version and a non-string are NO consent', () => {
  for (const row of [null, undefined, {}, { consent_policy_version: null }, { consent_policy_version: '' }, { consent_policy_version: 20261201 }, { consent_policy_version: true }, { consent_policy_version: ['2026-12-01'] }]) assert.equal(isConsentCurrent(row as never, CUR), false, JSON.stringify(row))
})
test('R04: a stale, newer, differently cased or padded version is NO consent (strict equality, no normalisation)', () => {
  for (const v of ['2026-11-01', '2027-01-01', ' 2026-12-01', '2026-12-01 ', '2026-12-01\n', '2026-12-01T00:00:00Z', 'v2026-12-01']) assert.equal(isConsentCurrent({ consent_policy_version: v }, CUR), false, v)
  assert.equal(isConsentCurrent({ consent_policy_version: 'ABC' }, 'abc'), false)
})
test('R04: an empty or missing CURRENT version never grants consent, even to an empty stored version', () => {
  assert.equal(isConsentCurrent({ consent_policy_version: '' }, ''), false); assert.equal(isConsentCurrent({ consent_policy_version: undefined }, undefined as never), false)
})
