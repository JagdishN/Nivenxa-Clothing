import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitSelect } from '../../src/lib/living/syntheticUiClient'

// R51B compatibility checks run the screens in synthetic mode against a restored copy; the synthetic client must read the same embedded selects as PostgREST.
test('a select list is split at top-level commas only', () => {
  assert.deepEqual(splitSelect('*, flat:living_flats(id, apartment_id, flat_no)'), ['*', 'flat:living_flats(id, apartment_id, flat_no)'])
  assert.deepEqual(splitSelect('id, flat_no'), ['id', 'flat_no'])
  assert.deepEqual(splitSelect('*, flat:living_flats(flat_no), apartment:living_apartments(name)'), ['*', 'flat:living_flats(flat_no)', 'apartment:living_apartments(name)'])
  assert.deepEqual(splitSelect('*'), ['*'])
})

test('the financial module: on in synthetic mode unless explicitly 0 there; elsewhere only with NIVENXA_FINANCE_MODULE=1', async () => {
  const { financeModuleEnabled } = await import('../../src/lib/living/syntheticUi')
  const syn = { NODE_ENV: 'development', NIVENXA_SYNTHETIC_UI: '1', NIVENXA_SYNTHETIC_DATABASE_URL: 'postgres://postgres@localhost:54331/x' }
  assert.equal(financeModuleEnabled(syn), true)
  assert.equal(financeModuleEnabled({ ...syn, NIVENXA_FINANCE_MODULE: '0' }), false)
  assert.equal(financeModuleEnabled({ NODE_ENV: 'production', NIVENXA_FINANCE_MODULE: '1' }), true)
  assert.equal(financeModuleEnabled({ NODE_ENV: 'production', NIVENXA_FINANCE_MODULE: '0' }), false)
  assert.equal(financeModuleEnabled({ NODE_ENV: 'production', NIVENXA_SYNTHETIC_UI: '1', NIVENXA_SYNTHETIC_DATABASE_URL: 'postgres://localhost/x' }), false)
})
