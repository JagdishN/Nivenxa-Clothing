import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import { databaseLevelProblem, databaseLevelProblemCached, REQUIRED_DATABASE_LEVEL } from '../../src/lib/living/databaseLevel'

const root = join(__dirname, '..', '..'), read = (...p: string[]) => readFileSync(join(root, ...p), 'utf8')
let calls = 0
const db = (data: unknown, code?: string) => ({ rpc: async () => { calls++; return { data, error: code ? { code, message: 'x' } : null } } }) as unknown as SupabaseClient

test('an older database is recognised, and a failed answer is not taken for a level', async () => {
  assert.equal(await databaseLevelProblem(db(REQUIRED_DATABASE_LEVEL)), null)
  assert.equal(await databaseLevelProblem(db(REQUIRED_DATABASE_LEVEL + 1)), null)
  assert.equal(await databaseLevelProblem(db(REQUIRED_DATABASE_LEVEL - 1)), 'too_old')
  assert.equal(await databaseLevelProblem(db(null, 'PGRST202')), 'too_old')
  assert.equal(await databaseLevelProblem(db(null, '42883')), 'too_old')
  assert.equal(await databaseLevelProblem(db(null, '08006')), 'unknown')
  assert.equal(await databaseLevelProblem(db(null)), 'too_old')
})
test('a bad answer is asked again every time; a good one is kept for five minutes', async () => {
  const log = console.error; console.error = () => {}
  try {
    const t0 = Date.now() + 1e9; calls = 0
    assert.equal(await databaseLevelProblemCached(db(null, 'PGRST202'), t0), 'too_old'); assert.equal(await databaseLevelProblemCached(db(null, '08006'), t0), 'unknown'); assert.equal(calls, 2)
    assert.equal(await databaseLevelProblemCached(db(REQUIRED_DATABASE_LEVEL), t0), null); assert.equal(await databaseLevelProblemCached(db(null, 'PGRST202'), t0 + 299_000), null); assert.equal(calls, 3)
    assert.equal(await databaseLevelProblemCached(db(null, 'PGRST202'), t0 + 301_000), 'too_old')
  } finally { console.error = log }
})
test('every way in asks: the membership of every page and action, every API route, and sign-up', () => {
  assert.match(read('src', 'lib', 'living', 'auth.ts'), /await requireDatabaseLevel\(supabase\)/)
  assert.match(read('src', 'lib', 'living', 'api', 'context.ts'), /databaseLevelProblemCached\(auth\.identity\.supabase\)/)
  const signup = read('src', 'app', 'living', 'signup', 'actions.ts'); assert.equal(signup.split('createLivingServerClient()').length, signup.split('await requireDatabaseLevel(supabase)').length)
  const routes = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? routes(join(d, e.name)) : e.name === 'route.ts' ? [join(d, e.name)] : []))
  for (const f of routes(join(root, 'src', 'app', 'api', 'v1', 'living'))) assert.match(readFileSync(f, 'utf8'), /authenticateLiving\(/, f)
})
test('the level the application needs is the one the database package sets', () => {
  const m = /function public\.living_database_level\(\) returns integer[^$]*\$\$ select (\d+) \$\$/.exec(read('supabase', 'proposed', '20261231999940_living_bill_basis_and_tanker_rates.sql'))
  assert.equal(Number(m?.[1]), REQUIRED_DATABASE_LEVEL)
})
