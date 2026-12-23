/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// After a production build: the test-only stand-in client (src/lib/living/syntheticUiClient.ts) and the working part of the test-only file route must not be in it. Looks through every built file for the stand-in's own words.
//   node scripts/dev/check-no-synthetic-in-build.cjs <build folder, e.g. .next or .next-prodcheck>
const fs = require('fs'), path = require('path')
const dir = path.resolve(process.argv[2] || '.next')
if (!fs.existsSync(path.join(dir, 'BUILD_ID'))) { console.error(`Not a finished build: ${dir}`); process.exit(2) }
// the stand-in client, and the working part of the test-only file route (app/api/living/synthetic-file): only its 404 may be built
const MARKS = ['NX-SYNTHETIC-UI-CLIENT', '.synthetic-storage', 'createSyntheticClient', 'readSyntheticFile', 'NX-SYNTHETIC-FILE-ROUTE']
const found = []; let files = 0
;(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name)
    if (e.isDirectory()) { if (e.name !== 'cache') walk(p); continue }
    if (!/\.(js|mjs|cjs|json|map)$/.test(e.name)) continue
    files++; const s = fs.readFileSync(p, 'utf8')
    for (const m of MARKS) if (s.includes(m)) found.push(`${path.relative(dir, p)}: ${m}`)
  }
})(dir)
if (found.length) { console.log(`FAIL the stand-in client is in the build (${found.length}):\n` + found.slice(0, 20).join('\n')); process.exit(1) }
console.log(`PASS the stand-in client is not in the build (${files} built files looked through)`)
