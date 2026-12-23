/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Inventory and review of verification and recovery tools kept OUTSIDE version control (code review CR-10, 18 Dec 2026). READ-ONLY: it reads the tool
// files and writes one report; it never runs a tool, never connects anywhere and never prints a value it flags (counts and pattern names only).
//   node scripts/ops/tool-inventory.cjs --dir <tools folder> --out <report.json> [--md <report.md>]
// For every code file (.cjs .js .mjs .ts .sh .ps1 .sql): folder, size, first comment line (purpose), and review flags:
//   secrets      secret-shaped values (the repository guard's rules) and any VALUE of the local .env files
//   personal     e-mail addresses other than example/test/invalid domains, phone-number shapes
//   production   the production project reference or production-key paths; "--purpose write|destructive" with a production env file
//   staging      the staging project reference (an identifier, not a secret: listed so the copy is reviewed)
//   uuids        literal UUIDs (may be real record ids from evidence)
//   paths        machine-specific absolute paths (D:/, C:/ and similar)
//   requires     repository modules it loads (dependency on the repository layout)
const fs = require('fs'), path = require('path')
const det = require('../lib/secret-detect.cjs')
const { PRODUCTION_REFS } = require('../lib/target-guard.cjs')
const args = process.argv.slice(2)
const arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null }
const DIR = arg('--dir'), OUT = arg('--out'), MD = arg('--md')
if (!DIR || !OUT) { console.error('usage: --dir <tools folder> --out <report.json> [--md <report.md>]'); process.exit(2) }
const ROOT = path.resolve(__dirname, '..', '..', '..')
const local = det.loadLocalSecrets(ROOT)
const STAGING_REF = (() => { try { const t = fs.readFileSync(path.join(ROOT, 'nivenxa-storefront', '.env.staging.local'), 'utf8'); const m = t.match(/([a-z0-9]{20})\.supabase\.co/); return m ? m[1] : null } catch { return null } })()
const CODE = /\.(cjs|js|mjs|ts|sh|ps1|sql)$/i
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]))
const rows = []
for (const f of walk(DIR).filter((x) => CODE.test(x)).sort()) {
  const rel = path.relative(DIR, f).split(path.sep).join('/'), text = fs.readFileSync(f, 'utf8'), lines = text.split(/\r?\n/)
  let secrets = 0, known = 0
  for (const l of lines) { secrets += det.scanLine(l).length; known += det.crossCheckLine(l, local).length }
  const emails = (text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []).filter((e) => !/@(example\.(com|org|invalid)|example|nivenxa-staging\.test|[a-z.-]*\.test|[a-z.-]*\.invalid|anthropic\.com)$/i.test(e) && !/^(postgres|noreply)@/i.test(e))
  const phones = (text.match(/(?<![\d.])(?:\+91[ -]?)?[6-9]\d{9}(?!\d)/g) || []).length
  const prod = PRODUCTION_REFS.some((r) => text.includes(r)) || /living-production-backup\.key/.test(text) || /\.env\.local\b[^.]/.test(text) && /--purpose (write|destructive)/.test(text)
  const stag = STAGING_REF ? text.includes(STAGING_REF) : false
  const uuids = (text.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi) || []).filter((u) => !/^(0{8}|1{8}|2{8}|3{8}|4{8}|5{8}|6{8}|7{8}|8{8}|9{8}|a{8}|b{8}|c{8}|d{8}|e{8}|f{8})-/i.test(u))
  const paths = (text.match(/\b[A-Z]:[\\/][^\s'"`)]+/g) || []).length + (text.match(/\/[a-z]\/Nivenxa[^\s'"`]*/gi) || []).length
  const requires = [...new Set((text.match(/require\(([^)]{1,160})\)/g) || []).filter((r) => /REPO|nivenxa-storefront|scripts\/|\.\.\//.test(r)).map((r) => r.replace(/^require\(|\)$/g, '').replace(/REPO \+ /, '').replace(/['"`]/g, '')))]
  const purpose = (lines.find((l) => /^\s*(\/\/|--|#)(?!!)/.test(l) && l.replace(/^[\s/#-]+/, '').length > 8 && !/eslint-disable/.test(l)) || '').replace(/^[\s/#-]+/, '').slice(0, 180)
  rows.push({ file: rel, folder: rel.includes('/') ? rel.split('/')[0] : '(top)', bytes: Buffer.byteLength(text), purpose, flags: { secrets, knownLocalSecretValues: known, personalEmails: emails.length, phoneShapes: phones, production: prod, stagingRef: stag, literalUuids: uuids.length, machinePaths: paths }, requires })
}
const sum = (k) => rows.reduce((a, r) => a + (typeof r.flags[k] === 'boolean' ? (r.flags[k] ? 1 : 0) : r.flags[k] ? 1 : 0), 0)
const report = { tool: 'tool-inventory.cjs', at: new Date().toISOString(), dir: path.basename(DIR), files: rows.length, filesFlagged: { secrets: sum('secrets'), knownLocalSecretValues: sum('knownLocalSecretValues'), personalEmails: sum('personalEmails'), phoneShapes: sum('phoneShapes'), production: sum('production'), stagingRef: sum('stagingRef'), literalUuids: sum('literalUuids'), machinePaths: sum('machinePaths') }, rows }
fs.writeFileSync(OUT, JSON.stringify(report, null, 1))
if (MD) {
  const y = (b) => (b ? 'yes' : '')
  const md = ['| File | Purpose (first comment) | Secret-shaped | Personal | Production | Staging ref | UUIDs | Machine paths |', '|---|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.file} | ${r.purpose.replace(/\|/g, '/').slice(0, 110)} | ${r.flags.secrets + r.flags.knownLocalSecretValues || ''} | ${r.flags.personalEmails + r.flags.phoneShapes || ''} | ${y(r.flags.production)} | ${y(r.flags.stagingRef)} | ${r.flags.literalUuids || ''} | ${r.flags.machinePaths || ''} |`)]
  fs.writeFileSync(MD, md.join('\n') + '\n')
}
console.log(JSON.stringify({ files: report.files, filesFlagged: report.filesFlagged }))
