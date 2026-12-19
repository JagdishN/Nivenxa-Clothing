import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ARCHIVE, differences, sha256 } from '../../scripts/ops/living-legal-archive'

// People agree to a VERSION of the Living Privacy Policy and Terms of Use. The words may therefore not change while the version stays the same.
test('the application shows exactly the archived texts of the current consent version', () => {
  assert.deepEqual(differences(), [], 'a legal text changed: decide its version (docs/legal-archive/living/README.md) instead of editing the archive')
})

test('every archived version is complete, listed, and unchanged since it was archived', () => {
  const index = readFileSync(join(ARCHIVE, 'README.md'), 'utf8')
  for (const v of readdirSync(ARCHIVE, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    const row = index.split('\n').find((l) => l.startsWith(`| \`${v.name}\``)); assert.ok(row, v.name + ' is listed')
    for (const f of ['privacy-policy.md', 'terms-of-use.md']) { const p = join(ARCHIVE, v.name, f); assert.ok(existsSync(p), `${v.name}/${f}`); assert.ok(row.includes(sha256(readFileSync(p, 'utf8'))), `${v.name}/${f} equals its recorded checksum`) }
  }
})
