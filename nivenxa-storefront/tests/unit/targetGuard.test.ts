import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluateTarget, refOf, refsFromEnv } from '../../scripts/lib/target-guard.cjs'

const PROD = 'pbntpdlvaikwmqagqnyi'
const STG = 'abcdefghijklmnopqrst'
const prodEnv = { SUPABASE_URL: `https://${PROD}.supabase.co`, NEXT_PUBLIC_SUPABASE_URL: `https://${PROD}.supabase.co`, SUPABASE_host: `db.${PROD}.supabase.co`, SUPABASE_JWKS_URL: `https://${PROD}.supabase.co/auth/v1/.well-known/jwks.json` }
const stgEnv = { SUPABASE_URL: `https://${STG}.supabase.co`, NEXT_PUBLIC_SUPABASE_URL: `https://${STG}.supabase.co`, SUPABASE_host: `db.${STG}.supabase.co`, NIVENXA_TARGET: 'staging' }

test('project references are read from URLs, database hosts and pooler users', () => {
  assert.equal(refOf(`https://${PROD}.supabase.co`), PROD)
  assert.equal(refOf(`db.${PROD}.supabase.co`), PROD)
  assert.equal(refOf(`postgres.${PROD}`), PROD)
  assert.equal(refOf('localhost'), null)
  assert.deepEqual(Object.values(refsFromEnv(prodEnv)).every((r) => r === PROD), true)
})

test('production: write and destructive work is refused by default', () => {
  for (const p of ['write', 'destructive'] as const) assert.equal(evaluateTarget(prodEnv, p).ok, false)
})

test('production: read is refused unless explicitly allowed', () => {
  assert.equal(evaluateTarget(prodEnv, 'read').ok, false)
  assert.equal(evaluateTarget({ ...prodEnv, NIVENXA_ALLOW_PRODUCTION_READ: '1' }, 'read').ok, true)
})

test('production: a write override needs both the acknowledgement and an approval reference', () => {
  assert.equal(evaluateTarget({ ...prodEnv, NIVENXA_ALLOW_PRODUCTION_WRITE: 'I_HAVE_WRITTEN_APPROVAL' }, 'write').ok, false)
  assert.equal(evaluateTarget({ ...prodEnv, NIVENXA_ALLOW_PRODUCTION_WRITE: 'yes', NIVENXA_PRODUCTION_APPROVAL_REF: 'APPROVAL-2026-0001' }, 'write').ok, false)
  assert.equal(evaluateTarget({ ...prodEnv, NIVENXA_ALLOW_PRODUCTION_WRITE: 'I_HAVE_WRITTEN_APPROVAL', NIVENXA_PRODUCTION_APPROVAL_REF: 'short' }, 'write').ok, false)
  assert.equal(evaluateTarget({ ...prodEnv, NIVENXA_ALLOW_PRODUCTION_WRITE: 'I_HAVE_WRITTEN_APPROVAL', NIVENXA_PRODUCTION_APPROVAL_REF: 'APPROVAL-2026-0001' }, 'write').ok, true)
})

test('tests and development servers can never be given a production write override', () => {
  const overridden = { ...prodEnv, NIVENXA_ALLOW_PRODUCTION_WRITE: 'I_HAVE_WRITTEN_APPROVAL', NIVENXA_PRODUCTION_APPROVAL_REF: 'APPROVAL-2026-0001' }
  assert.equal(evaluateTarget(overridden, 'destructive', { testOrDev: true }).ok, false)
  assert.equal(evaluateTarget(overridden, 'write', { testOrDev: true }).ok, false)
})

test('staging: allowed for write and destructive work only when declared as staging', () => {
  assert.equal(evaluateTarget(stgEnv, 'destructive').ok, true)
  const undeclared = { ...stgEnv, NIVENXA_TARGET: undefined }
  assert.equal(evaluateTarget(undeclared, 'write').ok, false) // an unknown project (for example another client's) is never written to
  assert.equal(evaluateTarget(undeclared, 'read').ok, true)
})

test('a mixed environment (staging URL with the production database host, or the reverse) is refused', () => {
  assert.equal(evaluateTarget({ ...stgEnv, SUPABASE_host: `db.${PROD}.supabase.co` }, 'read').ok, false)
  assert.equal(evaluateTarget({ ...prodEnv, SUPABASE_URL: `https://${STG}.supabase.co`, NIVENXA_TARGET: 'staging' }, 'destructive').kind, 'mixed')
})

test('no Supabase reference at all: reads pass, writes need an explicit local declaration', () => {
  assert.equal(evaluateTarget({}, 'read').ok, true)
  assert.equal(evaluateTarget({}, 'write').ok, false)
  assert.equal(evaluateTarget({ NIVENXA_TARGET: 'local' }, 'write').ok, true)
})
