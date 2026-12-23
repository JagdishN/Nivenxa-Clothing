/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// NXP-027: real credential values must never enter a committable file. Exits 1 on any finding. Prints variable NAMES and FILE paths only, never values.
//   npm run check:env-templates            (also suitable for a pre-commit hook: node scripts/ops/check-env-templates.cjs)
// Four independent checks:
//   A. every committable template (.env*.example) holds names only (a few safe defaults and obvious placeholders are allowed);
//   B. no value in ANY template or any other non-ignored text file is SHAPED like a secret (sb_secret_/sb_publishable_ keys, JWTs, connection URIs,
//      long random strings), whatever the variable is called;
//   C. no secret VALUE held in the git-ignored local files (.env.local, .env.staging.local, .env.staging) appears in any tracked or non-ignored file
//      (this catches a real value pasted under a different name, or into docs, scripts or reports inside the repository);
//   D. no non-template .env* file is tracked or sitting untracked-but-not-ignored (it would be committed by `git add .`).
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : null }
const root = path.resolve(arg('--root') || path.join(__dirname, '..', '..'))
const SAFE_DEFAULTS = { NIVENXA_TARGET: ['staging', 'local'], SUPABASE_port: ['5432'], SUPABASE_database: ['postgres'], BASE_URL: ['http://localhost:3000', ''] }
const SECRET_NAME = /(PASSWORD|SECRET|TOKEN|PRIVATE|API_KEY|_KEY$|DATABASE_URL|CONNECTION|CA_CERT)/i
const SHAPES = [
  [/sb_(secret|publishable)_[A-Za-z0-9_-]{16,}/, 'a Supabase API key'],
  [/eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'a JWT'],
  [/postgres(ql)?:\/\/[^\s'"]*:[^\s'"@]+@/i, 'a connection URI with a password'],
  [/sk-ant-[A-Za-z0-9_-]{20,}/, 'an Anthropic key'],
]
const isPlaceholder = (v) => { const r = v.replace(/^sb_(secret|publishable)_/, '').replace(/^https?:\/\//, ''); return /your|example|placeholder|changeme|<|\.\.\.|\$\{/i.test(r) || new Set(r.replace(/[.\/:-]/g, '')).size <= 3 }
const looksRandom = (v) => v.length >= 16 && /[A-Za-z]/.test(v) && /\d/.test(v) && !/\s/.test(v) && !/^[a-z]+:\/\//i.test(v) && !/^[A-Za-z]:[\\/]/.test(v)
const parse = (text) => { const o = []; for (const raw of text.split('\n')) { const l = raw.replace('﻿', '').replace('\r', ''); if (l.trim().startsWith('#') || !l.includes('=')) continue; o.push([l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]) } return o }
const git = (args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' })

let findings = 0
const bad = (msg) => { console.error(msg); findings++ }
const isRepo = git(['rev-parse', '--is-inside-work-tree']).status === 0

// files git would commit: tracked + untracked-not-ignored
let committable = []
if (isRepo) {
  const tracked = git(['ls-files', '-z']).stdout.split('\0').filter(Boolean)
  const untracked = git(['ls-files', '-z', '--others', '--exclude-standard']).stdout.split('\0').filter(Boolean)
  committable = [...new Set([...tracked, ...untracked])]
} else console.log('note: not a git repository; checks C and D need one and were skipped')

// A + B on templates
const templates = fs.readdirSync(root).filter((n) => /^\.env.*\.example$/.test(n))
for (const f of templates) {
  for (const [k, v] of parse(fs.readFileSync(path.join(root, f), 'utf8'))) {
    if (v === '' || (SAFE_DEFAULTS[k] || []).includes(v)) continue
    const shape = SHAPES.find(([re]) => re.test(v))
    // A value with a secret SHAPE is excused only when it is plainly repeated filler (sb_secret_xxxxxxxx); words like "example" are not enough.
    if (shape ? new Set(v.replace(/^sb_(secret|publishable)_/, '').replace(/[.\/:-]/g, '')).size <= 3 : isPlaceholder(v)) continue
    bad(`${f}: ${k} has a value (${v.length} characters)${shape ? ' that looks like ' + shape[1] : SECRET_NAME.test(k) ? ' (a secret setting)' : looksRandom(v) ? ' that looks like a random secret' : ''}. Templates must contain names only.`)
  }
}
// B on every other committable text file (shape only, never prints the match)
const TEXT = /\.(md|txt|json|ya?ml|toml|cjs|mjs|js|jsx|ts|tsx|mts|sql|sh|ps1|env|example|html|css)$|^\.env/i
for (const rel of committable) {
  if (/(^|\/)(node_modules|\.next|package-lock\.json)/.test(rel) || !TEXT.test(rel) || /^public\//.test(rel) || /^tests\/.*(test|spec)\./.test(rel) || /^scripts\/ops\/check-env-templates/.test(rel)) continue
  let txt; try { const st = fs.statSync(path.join(root, rel)); if (st.size > 2e6) continue; txt = fs.readFileSync(path.join(root, rel), 'utf8') } catch { continue }
  for (const [re, what] of SHAPES) { if (re.test(txt) && !/\.example$/.test(rel) && !isPlaceholder((txt.match(re) || [''])[0])) bad(`${rel}: contains a value shaped like ${what}. Remove it and keep real values only in the git-ignored env files.`) }
}
// C: secret values from the local ignored env files must not appear in any committable file
if (isRepo) {
  const secrets = []
  for (const f of ['.env.local', '.env.staging.local', '.env.staging']) {
    const p = path.join(root, f); if (!fs.existsSync(p)) continue
    for (const [k, v] of parse(fs.readFileSync(p, 'utf8'))) if (v.length >= 8 && SECRET_NAME.test(k) && !SAFE_DEFAULTS[k] && !/^[A-Za-z]:[\\/]/.test(v)) secrets.push({ f, k, v })
  }
  for (const rel of committable) {
    if (/^\.env(\..*)?$/.test(path.basename(rel)) && !/\.example$/.test(rel)) continue
    let txt; try { const st = fs.statSync(path.join(root, rel)); if (st.size > 2e6) continue; txt = fs.readFileSync(path.join(root, rel), 'utf8') } catch { continue }
    for (const s of secrets) if (txt.includes(s.v)) bad(`${rel}: contains the VALUE of ${s.k} from ${s.f}. Remove it from this file (and rotate the credential if it was ever committed or shared).`)
  }
  // D: non-template env files that git would commit
  for (const rel of committable) { const b = path.basename(rel); if (/^\.env/.test(b) && !/\.example$/.test(b)) bad(`${rel}: an env file that is not a template is not ignored by git (it would be committed). Add it to .gitignore.`) }
}
if (findings) { console.error(`\n${findings} finding(s). Nothing was changed. Fix them before any commit.`); process.exit(1) }
console.log(`env hygiene ok: ${templates.length} template(s) names-only; no secret-shaped values or local secret values in ${committable.length} committable file(s)`)
