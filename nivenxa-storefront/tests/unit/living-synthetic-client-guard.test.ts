// The test-only stand-in client (src/lib/living/syntheticUiClient.ts) must never be part of a production build. Three locks, kept by this test:
// 1. only supabaseServer.ts and the test-only file route (app/api/living/synthetic-file) import it, and only inside `if (process.env.NODE_ENV !== 'production') { ... }`, which a production build replaces with false and drops;
// 2. the stand-in itself stops at once if it is ever loaded with NODE_ENV production;
// 3. syntheticUiEnabled() is off in production whatever else is set.
// The built files are checked by scripts/dev/check-no-synthetic-in-build.cjs after a production build.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { syntheticUiEnabled } from '../../src/lib/living/syntheticUi'

const SRC = path.join(__dirname, '..', '..', 'src')
const files: string[] = []
;(function walk(d: string) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name)
    if (e.isDirectory()) walk(p)
    else if (/\.(ts|tsx|js|mjs|cjs)$/.test(e.name)) files.push(p)
  }
})(SRC)
const rel = (f: string) => path.relative(SRC, f).split(path.sep).join('/')

test('only supabaseServer.ts and the test-only file route import the stand-in client', () => {
  const importers = files.filter((f) => !f.endsWith('syntheticUiClient.ts') && /syntheticUiClient/.test(fs.readFileSync(f, 'utf8'))).map(rel).sort()
  assert.deepEqual(importers, ['app/api/living/synthetic-file/route.ts', 'lib/living/supabaseServer.ts'])
})

test('the file route does its work only inside the NODE_ENV block, and answers 404 otherwise', () => {
  const s = fs.readFileSync(path.join(SRC, 'app', 'api', 'living', 'synthetic-file', 'route.ts'), 'utf8').replace(/\r\n/g, '\n')
  const body = /export async function GET\(request: Request\) \{\n {2}if \(process\.env\.NODE_ENV !== 'production'\) \{\n([\s\S]*)\n {2}\}\n {2}return new NextResponse\('Not found', \{ status: 404 \}\)\n\}/.exec(s)
  assert.ok(body, 'the route is not: one NODE_ENV block, then the 404')
  assert.match(body[1], /import\('@\/lib\/living\/syntheticUiClient'\)/)
  assert.match(body[1], /if \(syntheticUiEnabled\(\)\)/)
  assert.doesNotMatch(s, /^import .*synthetic/m, 'no static import of the synthetic parts')
  assert.equal((s.match(/export async function/g) ?? []).length, 1, 'GET only')
})

test('synthetic mode is decided by the server environment only: no call passes anything from a request', () => {
  const calls = files.flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/syntheticUiEnabled\(([^)]*)\)/g)].map((m) => ({ f: rel(f), arg: m[1] })))
    .filter((c) => !(c.f === 'lib/living/syntheticUi.ts' && /env/.test(c.arg)))   // its own definition
  assert.ok(calls.length >= 5)
  assert.deepEqual(calls.filter((c) => c.arg.trim() !== ''), [])
})

test('its import sits inside the NODE_ENV block that a production build drops', () => {
  const s = fs.readFileSync(path.join(SRC, 'lib', 'living', 'supabaseServer.ts'), 'utf8').replace(/\r\n/g, '\n')
  const block = /if \(process\.env\.NODE_ENV !== 'production'\) \{\n([^}]*)\n {2}\}/.exec(s)
  assert.ok(block, 'the NODE_ENV block is missing')
  assert.match(block[1], /import\('\.\/syntheticUiClient'\)/)
  assert.equal(s.split("import('./syntheticUiClient')").length, 2, 'imported once only')
  assert.doesNotMatch(s, /^import .*syntheticUiClient/m, 'never a static import')
})

test('the stand-in stops at once if loaded in production', () => {
  const s = fs.readFileSync(path.join(SRC, 'lib', 'living', 'syntheticUiClient.ts'), 'utf8')
  assert.match(s, /^if \(process\.env\.NODE_ENV === 'production'\) throw new Error\('NX-SYNTHETIC-UI-CLIENT/m)
})

test('synthetic mode is off in production whatever else is set', () => {
  assert.equal(syntheticUiEnabled({ NODE_ENV: 'production', NIVENXA_SYNTHETIC_UI: '1', NIVENXA_SYNTHETIC_DATABASE_URL: 'postgres://localhost/x' }), false)
  assert.equal(syntheticUiEnabled({ NODE_ENV: 'test', NIVENXA_SYNTHETIC_UI: '1', NIVENXA_SYNTHETIC_DATABASE_URL: 'postgres://localhost/x' }), true)
})
