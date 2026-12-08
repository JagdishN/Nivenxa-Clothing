import { test } from 'node:test'
import assert from 'node:assert/strict'
import { syntheticUiEnabled } from '../../src/lib/living/syntheticUi'

const ok = { NODE_ENV: 'development', NIVENXA_SYNTHETIC_UI: '1', NIVENXA_SYNTHETIC_DATABASE_URL: 'postgres://u:p@localhost:54317/x' }
test('synthetic UI mode is on only in development or test, when explicitly enabled, with a local database', () => {
  assert.equal(syntheticUiEnabled(ok), true)
  assert.equal(syntheticUiEnabled({ ...ok, NODE_ENV: 'test' }), true)
})
test('synthetic UI mode FAILS CLOSED: production, missing or wrong switch, missing or remote database, malformed URL', () => {
  const bad = [
    { ...ok, NODE_ENV: 'production' },
    { ...ok, NODE_ENV: undefined },
    { ...ok, NIVENXA_SYNTHETIC_UI: 'true' },
    { ...ok, NIVENXA_SYNTHETIC_UI: undefined },
    { ...ok, NIVENXA_SYNTHETIC_DATABASE_URL: undefined },
    { ...ok, NIVENXA_SYNTHETIC_DATABASE_URL: 'postgres://u:p@db.abcdefgh.supabase.co:5432/postgres' },
    { ...ok, NIVENXA_SYNTHETIC_DATABASE_URL: 'not a url' },
    { ...ok, NIVENXA_SYNTHETIC_DATABASE_URL: 'postgres://u:p@localhost.evil.example/x' },
  ]
  for (const e of bad) assert.equal(syntheticUiEnabled(e), false, JSON.stringify(e))
})
