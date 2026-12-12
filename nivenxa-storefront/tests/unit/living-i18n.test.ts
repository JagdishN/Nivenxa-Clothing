import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DICT, LANGS, tr } from '../../src/lib/living/i18n-shared'

test('every resident phrase exists in English, Telugu and Hindi, with the same placeholders', () => {
  for (const [key, e] of Object.entries(DICT)) {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')
    for (const { code } of LANGS) {
      const v = (e as Record<string, string>)[code]
      assert.ok(typeof v === 'string' && v.trim().length > 0, `${key} is missing in ${code}`)
      assert.equal(ph(v), ph(e.en), `${key} in ${code} has different placeholders`)
    }
    assert.notEqual(e.te, e.en, `${key} is not translated into Telugu`)
    assert.notEqual(e.hi, e.en, `${key} is not translated into Hindi`)
  }
})
test('placeholders are filled in every language', () => {
  assert.equal(tr('en', 'dueBy', { date: '5 Dec 2026' }), 'Due by 5 Dec 2026')
  assert.ok(tr('te', 'dueBy', { date: '5 Dec 2026' }).includes('5 Dec 2026'))
  assert.ok(tr('hi', 'totalConfirmed', { amount: '₹500.00' }).includes('₹500.00'))
})
