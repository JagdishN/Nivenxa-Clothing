import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ALL_TEXT } from '../../src/app/living/_ui/text'
import { fill } from '../../src/app/living/_ui/i18n'
import { flatNumbers, numberFlats, validateCreate } from '../../src/lib/living/onboarding'

const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')
for (const [name, dict] of Object.entries(ALL_TEXT)) {
  test(`${name}: every phrase exists in English, Telugu and Hindi with the same placeholders`, () => {
    for (const [k, e] of Object.entries(dict as Record<string, Record<string, string>>)) {
      for (const l of ['en', 'te', 'hi']) assert.ok(typeof e[l] === 'string' && e[l].trim(), `${name}.${k} missing ${l}`)
      assert.notEqual(e.te, e.en, `${name}.${k} not translated to Telugu`); assert.notEqual(e.hi, e.en, `${name}.${k} not translated to Hindi`)
      assert.equal(ph(e.te), ph(e.en), `${name}.${k} te placeholders`); assert.equal(ph(e.hi), ph(e.en), `${name}.${k} hi placeholders`)
    }
  })
}
test('placeholders are filled', () => assert.equal(fill('{n} of {total}', { n: 2, total: 5 }), '2 of 5'))
test('Create Apartment: required answers are checked, optional ones are not', () => {
  const ok = { name: 'Sai Residency', address: '12 Road', contact: '98480 00000', flat_count: '12', agree: 'on' }
  assert.deepEqual(validateCreate(ok).errors, {})
  assert.deepEqual(Object.keys(validateCreate({}).errors).sort(), ['address', 'agreed', 'contact', 'flatCount', 'name'])
  assert.equal(validateCreate({ ...ok, flat_count: '76' }).errors.flatCount, 'errCount')
  assert.equal(validateCreate({ ...ok, flat_count: '2.5' }).errors.flatCount, 'errCount')
  assert.equal(validateCreate({ ...ok, has_blocks: 'yes', blocks: ' , ' }).errors.blocks, 'errBlocks')
  assert.deepEqual(validateCreate({ ...ok, has_blocks: 'yes', blocks: 'A, B, A' }).value.blocks, ['A', 'B'])
  assert.deepEqual(validateCreate({ ...ok, has_blocks: 'no', blocks: 'A' }).value.blocks, []) // blocks typed and then "No" chosen are ignored
})
test('flat numbers: typed lists are de-duplicated; floors × flats per floor are numbered', () => {
  assert.deepEqual(flatNumbers('101, 102 102;103\n104'), ['101', '102', '103', '104'])
  assert.deepEqual(numberFlats(2, 3), ['101', '102', '103', '201', '202', '203'])
  assert.deepEqual(numberFlats(1, 2, 'A-'), ['A-101', 'A-102'])
  assert.deepEqual(numberFlats(10, 8), []) // more than 75: nothing is generated
})
