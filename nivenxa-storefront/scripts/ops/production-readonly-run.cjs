/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// CONTROLLED PRODUCTION READ-ONLY EXECUTION of ONE approved assessment script. NOT run by Claude without the owner's written approval of the exact script and method.
//
//   $env:NIVENXA_ALLOW_PRODUCTION_READ = "I_HAVE_WRITTEN_APPROVAL"; $env:NIVENXA_PRODUCTION_READ_APPROVAL_REF = "<REF>"
//   node scripts/ops/production-readonly-run.cjs --file <script.sql> --sha256 <approved sha-256> --approval-ref <REF> --pooler-host aws-0-ap-northeast-1.pooler.supabase.com \
//        --project-ref pbntpdlvaikwmqagqnyi --password-from-env-file .env.local --ca-file "D:\NIVENXA-Security\Certificates\Staging\prod-ca-2021.crt" --out result.json [--print] [--dry-run]
//
// What it does, in this order (any failure stops the run; nothing is retried automatically):
//   1 refuses unless BOTH approval variables are set and equal to --approval-ref (not required for --dry-run, which never connects);
//   2 refuses unless the file's SHA-256 equals the approved value (so a changed script cannot run);
//   3 static safety gate: exactly one WITH/SELECT statement, no write/DDL/transaction/side-effect keyword, no side-effect function (scripts/lib/readonly-sql-guard.cjs);
//   4 refuses unless the project reference is the known production reference and the pooler user is postgres.<that reference>; port 5432 (session pooler) only;
//   5 connects with STRICT TLS (certificate and host name verified against --ca-file); no insecure option exists in this script;
//   6 BEGIN READ ONLY; local statement_timeout / lock_timeout / idle_in_transaction_session_timeout; UTC;
//   7 INDEPENDENT target verification inside that transaction (scripts/lib/readonly-run-core.cjs): read-only on, database and role, PostgreSQL 17.6, 41 public base tables, the D1.1A
//     function body md5 and length (a staging or foreign database cannot satisfy this);
//   8 runs the script ONCE; writes the result rows to --out (the password and connection string are never printed or stored);
//   9 ALWAYS ROLLBACK and disconnect. The result file is created with mode 0600 and is never overwritten; output over 20,000 rows or 5 MB is refused.
//     Exit codes: 0 ok, 1 connection/query error (rolled back, no retry), 2 usage / file / CA / password problem, 3 refused by policy, 4 target verification failed, 5 output too large.
const fs = require('fs')
const path = require('path')
const { loadCa } = require('../lib/conn-diagnostics.cjs')
const { checkReadOnlyScript, sha256 } = require('../lib/readonly-sql-guard.cjs')

const PROD_REF = 'pbntpdlvaikwmqagqnyi'
// Production facts from the earlier read-only assessment (4 Dec 2026): 41 public tables, PostgreSQL 17.6, D1.1A function body md5/length. The staging database differs (42 tables, 17.12), so it cannot satisfy this profile.
const PROFILE = { name: 'production', projectRef: PROD_REF, expect: { publicTables: 41, serverVersionPrefix: '17.6', fnMd5: '86cd26d8bc8e776c255063d6398dff32', fnLen: 649 } }
const argv = process.argv.slice(2)
const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
const has = (k) => argv.includes(k)
const fail = (code, msg) => { console.error(msg); process.exit(code) }
const e = process.env

;(async () => {
  const file = get('--file'); const approved = (get('--sha256') || '').toLowerCase(); const ref = get('--approval-ref'); const projectRef = get('--project-ref') || PROD_REF
  const host = get('--pooler-host'); const pwFile = get('--password-from-env-file'); const caFile = get('--ca-file'); const out = get('--out'); const dry = has('--dry-run')
  if (!file || !/^[0-9a-f]{64}$/.test(approved) || !ref || ref.length < 8) fail(2, 'usage: --file <sql> --sha256 <64 hex> --approval-ref <8+ chars> --pooler-host <host> --project-ref <ref> --password-from-env-file <file> --ca-file <file> [--out file] [--print] [--dry-run] [--statement-timeout 15s] [--lock-timeout 2s]')
  if (!dry && (e.NIVENXA_ALLOW_PRODUCTION_READ !== 'I_HAVE_WRITTEN_APPROVAL' || e.NIVENXA_PRODUCTION_READ_APPROVAL_REF !== ref)) fail(3, 'REFUSED: production read needs NIVENXA_ALLOW_PRODUCTION_READ=I_HAVE_WRITTEN_APPROVAL and NIVENXA_PRODUCTION_READ_APPROVAL_REF equal to --approval-ref. Nothing was run.')
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch { fail(2, 'the script file cannot be read. Nothing was run.') }
  if (!text.trim()) fail(2, 'the script file is empty. Nothing was run.')
  const actual = sha256(fs.readFileSync(file))
  if (actual !== approved) fail(3, `REFUSED: the script's SHA-256 (${actual}) does not equal the approved value. Nothing was run.`)
  const gate = checkReadOnlyScript(text)
  if (!gate.ok) fail(3, 'REFUSED by the read-only gate: ' + gate.problems.join('; ') + '. Nothing was run.')
  if (projectRef !== PROD_REF) fail(3, 'REFUSED: --project-ref is not the production project reference. Nothing was run.')
  if (!host || !/^[A-Za-z0-9.-]+\.pooler\.supabase\.com$/.test(host)) fail(2, '--pooler-host must be a Supabase pooler host name (session pooler, port 5432). Nothing was run.')
  if (!pwFile || !caFile) fail(2, '--password-from-env-file and --ca-file are required (strict TLS needs an explicit trust anchor). Nothing was run.')
  const st = get('--statement-timeout') || '15s'; const lk = get('--lock-timeout') || '2s'
  if (!/^\d{1,3}(ms|s)$/.test(st) || !/^\d{1,3}(ms|s)$/.test(lk)) fail(2, 'invalid timeout value. Nothing was run.')
  let ca; try { ca = loadCa(caFile) } catch (err) { fail(2, 'CA file problem: ' + err.message + '. Nothing was run.') }
  let pw = ''
  try { for (const l of fs.readFileSync(pwFile, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) { const m = l.match(/^\s*SUPABASE_DB_PASSWORD\s*=\s*(.*?)\s*$/); if (m) pw = m[1].replace(/^["']|["']$/g, '') } } catch { fail(2, 'the password file cannot be read. Nothing was run.') }
  if (!pw && !dry) fail(2, 'SUPABASE_DB_PASSWORD is not set in the given file. Nothing was run.')
  process.env.SUPABASE_DB_PASSWORD = process.env.SUPABASE_DB_PASSWORD || pw // so sanitise() knows the secret; never printed
  const summary = { script: path.basename(file), sha256: actual, gate: { functions: gate.functions }, target: 'production ' + projectRef, host, port: 5432, tls: 'strict, verified against ' + path.basename(caFile), statementTimeout: st, lockTimeout: lk, dryRun: dry }
  if (dry) { console.log(JSON.stringify({ ...summary, outcome: 'dry_run_ok (no connection was made)' }, null, 2)); process.exit(0) }

  const { executeReadOnly } = require('../lib/readonly-run-core.cjs')
  const r = await executeReadOnly(PROFILE, { sqlText: text, host, port: 5432, password: pw, caPem: ca.pem, statementTimeout: st, lockTimeout: lk, out, print: has('--print') })
  const shown = { ...summary, ...r.summary }; delete shown.rows
  console.log(JSON.stringify(shown, null, 2))
  if (has('--print') && r.summary.rows) console.table(r.summary.rows)
  process.exit(r.code)
})()
