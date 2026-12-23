/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// NXP-027: the env-template hygiene check must catch real credential values however they enter the repository, and must never print them.
//   node tests/env-template-check-test.cjs [results.json]
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')

const CHECK = path.resolve(__dirname, '..', 'scripts', 'ops', 'check-env-templates.cjs')
const results = []
let pass = 0
let fail = 0
function check(name, ok, detail) { results.push({ name, ok: !!ok, detail: ok ? undefined : detail }); if (ok) pass++; else { fail++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) } }
const SECRET_PW = 'Zq8!vT4rLm2#Xe9w'
const SECRET_KEY = 'sb_secret_9fA2kLm4QxZ7vB1nC8dE3gH5' // secret-guard:allow synthetic test value
const SECRET_JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.abcDEF123ghiJKL456mnoPQR' // secret-guard:allow synthetic test value
const ALL = [SECRET_PW, SECRET_KEY, SECRET_JWT]

function repo(files, { ignore = '.env*\n!.env*.example\n' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nxenv-'))
  spawnSync('git', ['init', '-q'], { cwd: dir })
  fs.writeFileSync(path.join(dir, '.gitignore'), ignore)
  for (const [f, content] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), content) }
  return dir
}
const run = (dir) => { const r = spawnSync('node', [CHECK, '--root', dir], { encoding: 'utf8' }); return { code: r.status, out: (r.stdout || '') + (r.stderr || '') } }
const noLeak = (o) => ALL.every((s) => !o.includes(s))
const dirs = []
const t = (name, files, expectFail, re, opts) => { const d = repo(files, opts); dirs.push(d); const r = run(d); check(name, (expectFail ? r.code === 1 : r.code === 0) && (!re || re.test(r.out)) && noLeak(r.out), { code: r.code, out: r.out.slice(0, 300) }) }

const TPL_OK = '# template\nNIVENXA_TARGET=staging\nSUPABASE_URL=\nSUPABASE_host=\nSUPABASE_port=5432\nSUPABASE_database=postgres\nSUPABASE_DB_PASSWORD=\nSUPABASE_SECRET_KEY=\nSUPABASE_CA_CERT_FILE=\n'
t('names-only template passes', { '.env.staging.example': TPL_OK }, false, /env hygiene ok/)
t('placeholders and safe defaults pass', { '.env.staging.example': 'SUPABASE_SECRET_KEY=sb_secret_xxxxxxxxxxxxxxxxxxxx\nSUPABASE_URL=https://your-project-ref.supabase.co\nSUPABASE_port=5432\n' }, false, /env hygiene ok/) // secret-guard:allow synthetic test value
t('a real-looking password under a secret-named key is rejected (name and length only)', { '.env.staging.example': `SUPABASE_DB_PASSWORD=${SECRET_PW}\n` }, true, /SUPABASE_DB_PASSWORD has a value \(16 characters\)/)
t('a Supabase secret key is rejected and identified as such', { '.env.staging.example': `SUPABASE_SECRET_KEY=${SECRET_KEY}\n` }, true, /looks like a Supabase API key/)
t('a Supabase key hidden under an INNOCENT variable name is still rejected (shape check)', { '.env.staging.example': `FOO_SETTING=${SECRET_KEY}\n` }, true, /looks like a Supabase API key/)
t('a JWT under an innocent name is rejected', { '.env.staging.example': `NOTE=${SECRET_JWT}\n` }, true, /looks like a JWT/)
t('a connection URI with a password under an innocent name is rejected', { '.env.staging.example': 'BASE_URL=postgresql://postgres.abcdefghijklmnopqrst:' + 'Zq8vT4rLm2Xe9w' + '@host.example.com:5432/postgres\n' }, true, /connection URI with a password/)
t('a long random string under an innocent name is rejected', { '.env.staging.example': `FOO=${SECRET_PW}aB9\n` }, true, /random secret/)
t('a certificate path is allowed to be non-empty? NO: the CA setting is a named setting and must be blank in a template', { '.env.staging.example': 'SUPABASE_CA_CERT_FILE="D:/certs/prod-ca-2021.crt"\n' }, true, /SUPABASE_CA_CERT_FILE has a value/)

// C: a real value from the ignored local file pasted somewhere committable
t('a secret VALUE from .env.staging.local pasted into a document is rejected (file and key name only)', { '.env.staging.local': `SUPABASE_DB_PASSWORD=${SECRET_PW}\n`, '.env.staging.example': TPL_OK, 'docs/notes.md': `the password is ${SECRET_PW} ok\n` }, true, /docs\/notes\.md: contains the VALUE of SUPABASE_DB_PASSWORD from \.env\.staging\.local/)
t('a secret VALUE pasted into a template under a DIFFERENT key name is rejected', { '.env.staging.local': `SUPABASE_SECRET_KEY=${SECRET_KEY}\n`, '.env.staging.example': `SOMETHING_ELSE=${SECRET_KEY}\n` }, true, /contains the VALUE of SUPABASE_SECRET_KEY|looks like a Supabase API key/)
t('a secret value pasted into a script is rejected', { '.env.local': `SUPABASE_SECRET_KEY=${SECRET_KEY}\n`, 'scripts/x.cjs': `const k = '${SECRET_KEY}'\n`, '.env.staging.example': TPL_OK }, true, /scripts\/x\.cjs/)
t('the real value staying ONLY in the ignored local file passes', { '.env.staging.local': `SUPABASE_DB_PASSWORD=${SECRET_PW}\nSUPABASE_SECRET_KEY=${SECRET_KEY}\n`, '.env.staging.example': TPL_OK, 'README.md': 'set the values in your local env file\n' }, false, /env hygiene ok/)

// D: env files git would commit
t('an env file that is NOT ignored (would be committed by git add .) is rejected', { '.env.staging.local': `SUPABASE_DB_PASSWORD=${SECRET_PW}\n`, '.env.staging.example': TPL_OK }, true, /\.env\.staging\.local: an env file that is not a template is not ignored/, { ignore: '' })
{
  const d = repo({ '.env.staging.example': TPL_OK, '.env.prod': `SUPABASE_DB_PASSWORD=${SECRET_PW}\n` }); dirs.push(d)
  spawnSync('git', ['add', '-f', '.env.prod'], { cwd: d })
  const r = run(d)
  check('a TRACKED non-template env file is rejected', r.code === 1 && /\.env\.prod/.test(r.out) && noLeak(r.out), { code: r.code, out: r.out.slice(0, 200) })
}
{
  const d = repo({ '.env.staging.example': `SUPABASE_DB_PASSWORD=${SECRET_PW}\n` }); dirs.push(d)
  const r = run(d)
  check('output lists only file and variable names, never a value, even with several findings', r.code === 1 && noLeak(r.out) && !r.out.includes('Zq8'), { out: r.out.slice(0, 200) })
}
// the real repository must itself be clean right now
{
  const r = spawnSync('node', [CHECK], { encoding: 'utf8' })
  check('the real repository passes the hygiene check right now', r.status === 0, (r.stdout + r.stderr).slice(0, 300))
}

for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
console.log(`\nenv-template-check tests: ${pass} passed, ${fail} failed`)
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), pass, fail, results }, null, 2))
process.exit(fail ? 1 : 0)
