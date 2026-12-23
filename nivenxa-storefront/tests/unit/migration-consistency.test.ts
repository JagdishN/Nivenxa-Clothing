import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

test('the consistency script fails closed on a CRLF copy, a BOM and a changed byte (planted faults in a scratch copy of the proposed folder)', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'mc-'))
  mkdirSync(path.join(root, 'scripts', 'lib'), { recursive: true }); mkdirSync(path.join(root, 'scripts', 'ops'), { recursive: true }); mkdirSync(path.join(root, 'supabase', 'proposed'), { recursive: true })
  const src = path.resolve(__dirname, '..', '..')
  for (const f of ['scripts/lib/migration-manifest.cjs', 'scripts/ops/verify-migration-consistency.cjs']) copyFileSync(path.join(src, f), path.join(root, f))
  const man = JSON.parse(readFileSync(path.join(src, 'supabase/proposed/migration-manifest.json'), 'utf8')); writeFileSync(path.join(root, 'supabase/proposed/migration-manifest.json'), JSON.stringify(man))
  for (const p of man.packages) copyFileSync(path.join(src, 'supabase/proposed', p.file), path.join(root, 'supabase/proposed', p.file))
  const run = () => spawnSync(process.execPath, [path.join(root, 'scripts/ops/verify-migration-consistency.cjs')], { cwd: root, encoding: 'utf8' })
  assert.equal(run().status, 0, run().stderr)                                       // a clean copy (outside git) passes
  const f = path.join(root, 'supabase/proposed', man.packages[1].file); const orig = readFileSync(f)
  writeFileSync(f, Buffer.from(orig.toString('utf8').replace(/\n/g, '\r\n'))); assert.equal(run().status, 1); assert.match(run().stderr, /carriage return/)
  writeFileSync(f, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), orig])); assert.equal(run().status, 1); assert.match(run().stderr, /BOM/)
  writeFileSync(f, Buffer.concat([orig, Buffer.from('-- x\n')])); assert.equal(run().status, 1); assert.match(run().stderr, /checksum differs/)
  writeFileSync(f, orig); assert.equal(run().status, 0)
})
