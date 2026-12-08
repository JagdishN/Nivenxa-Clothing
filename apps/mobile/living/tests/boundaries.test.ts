import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { messages } from '@nivenxa/localisation'

function files(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (['node_modules', 'dist', 'dist-web', '.expo', 'tests'].includes(e)) continue
    const p = join(dir, e)
    statSync(p).isDirectory() ? files(p, out) : /\.(ts|tsx)$/.test(e) && out.push(p)
  }
  return out
}
const src = [...files('app'), ...files('src')]

test('mobile code never imports storefront internals, server-only clients or secrets', () => {
  for (const f of src) {
    const text = readFileSync(f, 'utf8')
    assert.ok(!/nivenxa-storefront/.test(text), `${f} references the storefront`)
    assert.ok(!/@supabase\/|service[_-]?role|SUPABASE_|sb_secret|ANTHROPIC/i.test(text), `${f} mentions a server-only client or secret`)
    assert.ok(!/from ['"]@\//.test(text), `${f} uses the web '@/' alias`)
  }
})
test('every translation key used by a screen exists in English, Telugu and Hindi', () => {
  const used = new Set<string>()
  for (const f of src) for (const m of readFileSync(f, 'utf8').matchAll(/\bt\(\s*['"`]([a-zA-Z.]+)['"`]/g)) used.add(m[1])
  assert.ok(used.size > 20, `found ${used.size} keys`)
  for (const k of used) for (const l of ['en', 'te', 'hi'] as const) assert.ok((messages[l] as Record<string, string>)[k], `${l} is missing ${k}`)
})
test('dynamic translation keys are covered by their option sets', () => {
  for (const k of ['paid', 'partial', 'unpaid', 'not_billed']) assert.ok(messages.en[`status.${k}` as 'status.paid'])
  for (const k of ['admin', 'treasurer', 'owner']) assert.ok(messages.en[`role.${k}` as 'role.owner'])
})
