/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS helper */
// The CANONICAL migration manifest for the proposed financial packages: one ordered list (supabase/proposed/migration-manifest.json) that the synthetic seed, the verifier and the staging
// proposal all read, so no second sequence is maintained. The manifest records the SHA-256 of each file's raw bytes (LF line endings, UTF-8, no BOM, as .gitattributes enforces); the
// migration runner still demands the checksum on its own command line and is not changed by this file.
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const dir = path.resolve(__dirname, '..', '..', 'supabase', 'proposed')
const manifestPath = path.join(dir, 'migration-manifest.json')
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')
const load = () => JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
// canonical application order; `until` (a package key) stops after that package
function ordered(opts = {}) {
  const m = load().packages; const out = []
  for (const p of m) { if (opts.skipKeys && opts.skipKeys.includes(p.key)) continue; out.push(p); if (opts.until && p.key === opts.until) break }
  return out
}
// problems found in the files on disk against the manifest: wrong bytes, CR characters, a BOM, missing files, a package that precedes one it needs
function verify() {
  const problems = []; const seen = new Set()
  for (const p of load().packages) {
    const f = path.join(dir, p.file)
    if (!fs.existsSync(f)) { problems.push(`${p.key}: file missing (${p.file})`); continue }
    const buf = fs.readFileSync(f)
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) problems.push(`${p.key}: UTF-8 BOM present`)
    if (buf.includes(0x0d)) problems.push(`${p.key}: carriage return present (must be LF only)`)
    try { new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch { problems.push(`${p.key}: not valid UTF-8`) }
    if (sha256(buf) !== p.sha256) problems.push(`${p.key}: checksum differs from the manifest (${sha256(buf).slice(0, 12)} vs ${p.sha256.slice(0, 12)})`)
    for (const r of p.requires || []) if (!seen.has(r)) problems.push(`${p.key}: needs ${r}, which is not earlier in the manifest`)
    seen.add(p.key)
  }
  return problems
}
module.exports = { dir, manifestPath, load, ordered, verify, sha256 }
