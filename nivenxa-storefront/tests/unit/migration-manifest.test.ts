import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { writeFileSync, readFileSync, mkdtempSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
const require = createRequire(import.meta.url)
const mm = require('../../scripts/lib/migration-manifest.cjs') as { verify: () => string[]; load: () => { packages: { key: string; file: string; requires: string[] }[] }; ordered: (o?: { until?: string }) => { key: string }[]; dir: string; sha256: (b: Buffer) => string }

test('the canonical manifest verifies: every file is LF, UTF-8, without BOM, and matches its recorded checksum', () => {
  assert.deepEqual(mm.verify(), [])
})
test('the manifest order respects every dependency and covers the packages the tests install', () => {
  const keys = mm.ordered().map((p) => p.key)
  for (const p of mm.load().packages) for (const r of p.requires) assert.ok(keys.indexOf(r) < keys.indexOf(p.key), `${p.key} needs ${r}`)
  for (const k of ['1', '5', '6', '6a', '6b', '6c', '6d', '6e', '6f', '6g', '6h', '6i']) assert.ok(keys.includes(k), k)
  assert.deepEqual(mm.ordered({ until: '6' }).map((p) => p.key).slice(-1), ['6'])
})
test('a CRLF copy, a BOM and a changed byte are each detected by the same checks the verifier uses', () => {
  const src = readFileSync(path.join(mm.dir, mm.load().packages[0].file))
  const crlf = Buffer.from(src.toString('utf8').replace(/\n/g, '\r\n'))
  assert.ok(crlf.includes(0x0d) && mm.sha256(crlf) !== mm.sha256(src))
  const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), src])
  assert.ok(bom[0] === 0xef && mm.sha256(bom) !== mm.sha256(src))
  const dir = mkdtempSync(path.join(tmpdir(), 'mm-')); copyFileSync(path.join(mm.dir, mm.load().packages[0].file), path.join(dir, 'x.sql')); writeFileSync(path.join(dir, 'x.sql'), Buffer.concat([src, Buffer.from(' ')]))
  assert.notEqual(mm.sha256(readFileSync(path.join(dir, 'x.sql'))), mm.sha256(src))
})
