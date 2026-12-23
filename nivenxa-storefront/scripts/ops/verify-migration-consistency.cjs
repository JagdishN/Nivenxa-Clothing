/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS script */
// CI-ready consistency check of the proposed migrations. No network, no database. Exits 1 on any problem.
//   1. the manifest verifies against the working tree (LF only, UTF-8, no BOM, checksum equal);
//   2. every manifest file has the SAME checksum as its committed blob (`git show HEAD:path`), so the working tree, the commit and a fresh checkout agree (skipped when not inside a git work tree, e.g. a source tarball);
//   3. `git ls-files --eol` reports LF in the index and, for the working tree, no CRLF;
//   4. released migrations (supabase/migrations) keep their recorded checksums when a baseline file `supabase/migrations/.released-checksums.json` exists (never rewritten here).
const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path')
const mm = require('../lib/migration-manifest.cjs')
const problems = mm.verify()
const root = path.resolve(__dirname, '..', '..')
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'buffer', stdio: ['ignore', 'pipe', 'ignore'] })
let inGit = true
try { git('rev-parse', '--is-inside-work-tree') } catch { inGit = false }
if (inGit) {
  for (const p of mm.load().packages) {
    const rel = 'supabase/proposed/' + p.file
    try {
      const blob = git('show', 'HEAD:./' + rel)
      if (mm.sha256(blob) !== p.sha256) problems.push(`${p.key}: the committed blob differs from the manifest checksum (commit the file or regenerate the manifest)`)
      const eol = git('ls-files', '--eol', rel).toString()
      if (!/i\/lf/.test(eol)) problems.push(`${p.key}: the index is not LF (${eol.trim().slice(0, 60)})`)
      if (/w\/(crlf|mixed)/.test(eol)) problems.push(`${p.key}: the working tree has CRLF (${eol.trim().slice(0, 60)})`)
    } catch { problems.push(`${p.key}: not committed yet (git show failed)`) }
  }
}
const rel = path.join(root, 'supabase', 'migrations', '.released-checksums.json')
if (fs.existsSync(rel)) { const r = JSON.parse(fs.readFileSync(rel, 'utf8')); for (const [f, sha] of Object.entries(r)) { const b = fs.readFileSync(path.join(root, 'supabase', 'migrations', f)); if (mm.sha256(b) !== sha) problems.push(`released migration ${f} changed`) } }
if (problems.length) { console.error(problems.join('\n')); process.exit(1) }
console.log('migration consistency OK: ' + mm.load().packages.length + ' packages; working tree, ' + (inGit ? 'committed blobs and index' : 'manifest') + ' agree')
