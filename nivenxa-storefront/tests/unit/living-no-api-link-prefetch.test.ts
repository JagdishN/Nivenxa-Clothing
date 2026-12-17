import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

// PG-L2: a Next.js <Link> prefetches its target when it is on screen. Pointed at a download route, that generated the whole export in the background
// on every visit (the finance dashboard, ledger and billing pages never went idle). Downloads use a plain <a download>; any <Link> to /api must not prefetch.
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : /\.tsx$/.test(n) ? [p] : [] })

test('no Living <Link> prefetches an API route', () => {
  const offenders: string[] = []
  for (const f of walk(join(process.cwd(), 'src', 'app', 'living'))) {
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(/<Link\b[^>]*>/g)) {
      const tag = m[0]
      if (/href=\{?[`'"]\/api\/|href=\{`\$\{export/.test(tag) && !/prefetch=\{false\}/.test(tag)) offenders.push(`${f}: ${tag.slice(0, 120)}`)
    }
  }
  assert.deepEqual(offenders, [])
})
