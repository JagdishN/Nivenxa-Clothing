import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PRODUCTION_PROJECT_REFS, assertNotProductionInDevelopment, isProductionProjectUrl, projectRefOf } from '../../src/lib/devTargetGuard'
import { PRODUCTION_REFS } from '../../scripts/lib/target-guard.cjs'

const PROD = 'https://pbntpdlvaikwmqagqnyi.supabase.co'
const STG = 'https://abcdefghijklmnopqrst.supabase.co'

test('the app guard and the script guard list exactly the same production project references', () => {
  assert.deepEqual([...PRODUCTION_PROJECT_REFS].sort(), [...PRODUCTION_REFS].sort())
})

test('production URLs are recognised and others are not', () => {
  assert.equal(projectRefOf(PROD), 'pbntpdlvaikwmqagqnyi')
  assert.equal(isProductionProjectUrl(PROD), true)
  assert.equal(isProductionProjectUrl(STG), false)
  assert.equal(isProductionProjectUrl(undefined), false)
  assert.equal(isProductionProjectUrl('http://localhost:54321'), false)
})

test('a development server pointed at production throws, with instructions', () => {
  assert.throws(() => assertNotProductionInDevelopment([PROD], { NODE_ENV: 'development' }), /PRODUCTION Supabase project[\s\S]*dev:staging/)
})

test('a development server pointed at staging, or at nothing, is fine', () => {
  assert.doesNotThrow(() => assertNotProductionInDevelopment([STG], { NODE_ENV: 'development' }))
  assert.doesNotThrow(() => assertNotProductionInDevelopment([undefined], { NODE_ENV: 'development' }))
})

test('deployed builds (production mode) are not affected, so the live site keeps working', () => {
  assert.doesNotThrow(() => assertNotProductionInDevelopment([PROD], { NODE_ENV: 'production' }))
  assert.doesNotThrow(() => assertNotProductionInDevelopment([PROD], { NODE_ENV: 'test' }))
})

test('the explicit opt-out exists but must be set deliberately', () => {
  assert.doesNotThrow(() => assertNotProductionInDevelopment([PROD], { NODE_ENV: 'development', NIVENXA_ALLOW_PRODUCTION_IN_DEV: '1' }))
  assert.throws(() => assertNotProductionInDevelopment([PROD], { NODE_ENV: 'development', NIVENXA_ALLOW_PRODUCTION_IN_DEV: 'true' }))
})
