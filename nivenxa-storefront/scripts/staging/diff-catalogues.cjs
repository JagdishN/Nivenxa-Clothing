/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Usage: node scripts/staging/diff-catalogues.cjs <production.json> <other.json> [--md out.md]
const fs = require('fs')
const { diffCatalogues } = require('./catalogue.cjs')
const rd = (p) => { const j = JSON.parse(fs.readFileSync(p, 'utf8')); return j.catalogue }
const a = rd(process.argv[2]), b = rd(process.argv[3])
const { total, report } = diffCatalogues(a, b, 'production', 'other')
for (const [cat, r] of Object.entries(report)) {
  const n = r.only_in_production.length + r.only_in_other.length + r.different.length
  if (!n) { console.log(`${cat}: identical`); continue }
  console.log(`\n${cat}: ${n} difference(s)`)
  for (const k of r.only_in_production) console.log('  only in production:', k)
  for (const k of r.only_in_other) console.log('  only in other:     ', k)
  for (const d of r.different) console.log('  different:', d.key, '\n     production:', String(d.production).slice(0, 220), '\n     other:     ', String(d.other).slice(0, 220))
}
console.log(`\nTOTAL differences: ${total}`)
process.exitCode = total ? 1 : 0
