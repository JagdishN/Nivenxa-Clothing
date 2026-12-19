/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// CR-08: keeps the LIST OF PACKAGES in supabase/proposed/hosted-package-register.json equal to the files (path and SHA-256). It never adds, changes or removes an APPROVAL: those are written by hand after the owner's written approval.
//   node scripts/ops/build-hosted-register.cjs            check (exit 1 when the register does not match the files)
//   node scripts/ops/build-hosted-register.cjs --write    refresh the packages, keep the approvals exactly as they are
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const { HISTORY_DDL } = require('./migrate.cjs')
const SUP = path.resolve(__dirname, '..', '..', 'supabase'), FILE = path.join(SUP, 'proposed', 'hosted-package-register.json')
// packages outside the manifest (supabase/proposed/migration-manifest.json), in the order they were first released
const OWN = [['d1-1a', 'migrations/20261203100000_d1_security_containment.sql'], ['chess-ai-usage', 'migrations/20261203110000_chess_ai_usage_controls.sql'], ['nxp018', 'proposed/20261203120000_living_nxp018_authorization_fix.sql'],
  ['nxp020-023', 'proposed/20261205100000_living_nxp020_023_authorization_hardening.sql'], ['r42', 'proposed/20261208100000_living_recovery_atomic_publication.sql'], ['l1', 'proposed/20261209100000_living_legacy_privilege_hardening.sql'],
  ['r51a', 'proposed/r51a-legacy-least-privilege.sql'], ['pgd3', 'proposed/pgd3-admin-cap-search-path.sql'], ['r51b', 'proposed/r51b-flat-privacy.sql'], ['r55c1', 'proposed/r55c1-claim-detect-safeupdate.sql'], ['cr02a', 'proposed/cr02a-living-sequence-privileges.sql']]
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')
const build = () => {
  const list = OWN.map(([key, file]) => ({ key, file }))
  // the recovery switches of every package are packages of their own: switching something off on a hosted database needs an approval as well
  for (const f of fs.readdirSync(path.join(SUP, 'proposed')).sort()) { const m = /^(.+)-forward-recovery(-reenable)?\.sql$/.exec(f); if (m) list.push({ key: `recovery${m[2] || ''}:${m[1]}`, file: 'proposed/' + f }) }
  return [...list.map((p) => ({ ...p, sha256: sha(fs.readFileSync(path.join(SUP, p.file))) })), { key: 'history-bootstrap', file: null, sha256: sha(HISTORY_DDL) }]
}
module.exports = { build, FILE }
if (require.main === module) {
  const now = JSON.parse(fs.readFileSync(FILE, 'utf8')), packages = build()
  if (process.argv.includes('--write')) { fs.writeFileSync(FILE, JSON.stringify({ ...now, packages }, null, 2) + '\n'); console.log(`register written: ${packages.length} packages outside the manifest, ${now.approvals.length} approval(s) kept unchanged`); process.exit(0) }
  const ok = JSON.stringify(now.packages) === JSON.stringify(packages); console.log(ok ? `register matches the files: ${packages.length} packages, ${now.approvals.length} approval(s)` : 'the register does not match the files: run with --write and review the difference'); process.exit(ok ? 0 : 1)
}
