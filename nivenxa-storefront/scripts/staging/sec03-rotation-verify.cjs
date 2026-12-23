/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// SEC-03 POST-ROTATION VERIFICATION (staging). Run ONLY after the owner confirms that the staging secret key and database password have been rotated:
//   node scripts/ops/with-env.cjs .env.staging.local --purpose read -- node scripts/staging/sec03-rotation-verify.cjs [--old-env-file <file>] [--production-env-file .env.local]
// READ-ONLY. It prints PASS / FAIL lines and 8-character fingerprints that are already on record; NEVER a credential, connection string or response body.
//   1. the configured secret key and database password are NOT the values exposed in commit 61df6cf (fingerprints 33d30d75 and 822c0489);
//   2. the configured secret key is accepted by the staging project (one read-only Auth Admin call, page size 1);
//   3. the configured database password works over a TLS-verified connection, inside a READ ONLY transaction that is rolled back;
//   4. with --old-env-file (a copy of the pre-rotation file the OWNER kept for this check and deletes afterwards): the OLD secret key is REJECTED and the OLD
//      database password is REJECTED. Without it, the revocation must be confirmed in the staging dashboard (step 4 is reported as NOT CHECKED, not as passed);
//   5. with --production-env-file: the production file names only the production project and holds none of the staging values (no network call to production).
const fs = require('fs')
const { Client } = require('pg')
const { fingerprint } = require('../lib/secret-detect.cjs')
const { tlsOptions, sanitise } = require('../lib/conn-diagnostics.cjs')
const { checkIdentity, verify, STAGING_PROJECT_REF } = require('./secret-check.cjs')
const { PRODUCTION_REFS, refsFromEnv } = require('../lib/target-guard.cjs')

const EXPOSED = { SUPABASE_SECRET_KEY: '33d30d75', SUPABASE_DB_PASSWORD: '822c0489' } // secret-scan-redacted.json, 8 Dec 2026 (commit 61df6cf)
const argv = process.argv.slice(2)
const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
const fp8 = (v) => String(fingerprint(v)).replace(/^sha256:/, '').slice(0, 8)
const results = []
const line = (status, name, detail = '') => { results.push({ status, name }); console.log(`${status.padEnd(11)} ${name}${detail ? '  (' + detail + ')' : ''}`) }

function readEnvFile(file) {
  const env = {}
  for (const l of fs.readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/)) { const m = l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/); if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '') }
  return env
}

async function dbConnects(env, password) {
  const tls = tlsOptions(env, env.SUPABASE_host)
  if (!tls.ssl || tls.ssl.rejectUnauthorized !== true) return { ok: false, reason: 'TLS verification is not configured (a CA file is required)' }
  const c = new Client({ host: env.SUPABASE_host, port: Number(env.SUPABASE_port || 5432), database: env.SUPABASE_database || 'postgres', user: env.SUPABASE_user, password, ssl: tls.ssl, application_name: 'nivenxa-sec03-verify', connectionTimeoutMillis: 15000 })
  c.on('error', () => {})
  try {
    await c.connect()
    await c.query('begin read only'); const r = (await c.query("select current_setting('transaction_read_only') ro")).rows[0]; await c.query('rollback')
    return { ok: r.ro === 'on', reason: 'connected with verified TLS; read-only transaction rolled back' }
  } catch (e) {
    return { ok: false, code: e.code || '', reason: e.code === '28P01' ? 'password authentication failed' : sanitise(String(e.message), { ...env, SUPABASE_DB_PASSWORD: password }).slice(0, 120) }
  } finally { await c.end().catch(() => {}) }
}

;(async () => {
  const env = process.env
  if (env.NIVENXA_TARGET !== 'staging') { console.error('Run through the staging launcher (NIVENXA_TARGET=staging). Nothing was checked.'); process.exit(3) }
  const id = checkIdentity(env)
  if (!id.ok) { console.error('REFUSED: ' + id.reason + '. Nothing was checked.'); process.exit(3) }
  console.log(`SEC-03 rotation verification, staging project ${STAGING_PROJECT_REF}\n`)
  // 1. not the exposed values
  for (const [k, exposed] of Object.entries(EXPOSED)) {
    if (!env[k]) { line('FAIL', `${k} is configured`); continue }
    const now = fp8(env[k])
    line(now === exposed ? 'FAIL' : 'PASS', `${k} differs from the value exposed in 61df6cf`, now === exposed ? 'STILL THE EXPOSED VALUE: rotation not done or not saved' : `exposed ${exposed}, now ${now}`)
  }
  // 2. new secret key accepted
  const sk = await verify(env, require('@supabase/supabase-js').createClient)
  line(sk.ok ? 'PASS' : 'FAIL', 'the replacement secret key is accepted by the staging project', sk.reason)
  // 3. new DB password works over verified TLS
  const db = await dbConnects(env, env.SUPABASE_DB_PASSWORD)
  line(db.ok ? 'PASS' : 'FAIL', 'the replacement database password works over a TLS-verified connection', db.reason)
  // 4. old credentials revoked
  const oldFile = get('--old-env-file')
  if (!oldFile) {
    line('NOT CHECKED', 'the exposed secret key is revoked', 'no --old-env-file: confirm in the staging dashboard that the old secret key was deleted')
    line('NOT CHECKED', 'the exposed database password is rejected', 'no --old-env-file: confirm in the staging dashboard that the database password was reset')
  } else {
    const old = readEnvFile(oldFile)
    if (fp8(old.SUPABASE_SECRET_KEY || '') !== EXPOSED.SUPABASE_SECRET_KEY || fp8(old.SUPABASE_DB_PASSWORD || '') !== EXPOSED.SUPABASE_DB_PASSWORD) line('FAIL', 'the old file holds the exposed values', 'its fingerprints do not match the exposed ones: wrong file')
    else {
      const oldKey = await verify({ ...env, SUPABASE_SECRET_KEY: old.SUPABASE_SECRET_KEY }, require('@supabase/supabase-js').createClient)
      line(!oldKey.ok && /rejected/.test(oldKey.reason) ? 'PASS' : 'FAIL', 'the exposed secret key is REJECTED by the staging project', oldKey.ok ? 'IT IS STILL ACCEPTED: delete it in the dashboard' : oldKey.reason)
      const oldDb = await dbConnects(env, old.SUPABASE_DB_PASSWORD)
      line(!oldDb.ok && oldDb.code === '28P01' ? 'PASS' : 'FAIL', 'the exposed database password is REJECTED', oldDb.ok ? 'IT STILL WORKS: reset the database password' : oldDb.reason)
      console.log('            Delete the old file now; it holds the exposed values.')
    }
  }
  // 5. production configuration untouched by the rotation (local file only; no production connection)
  const prodFile = get('--production-env-file')
  if (prodFile) {
    const p = readEnvFile(prodFile); const refs = [...new Set(Object.values(refsFromEnv(p)).filter(Boolean))]
    const onlyProd = refs.length > 0 && refs.every((r) => PRODUCTION_REFS.includes(r))
    const noStaging = !['SUPABASE_SECRET_KEY', 'SUPABASE_DB_PASSWORD'].some((k) => p[k] && (p[k] === env[k] || fp8(p[k]) === EXPOSED[k]))
    line(onlyProd && noStaging ? 'PASS' : 'FAIL', 'the production configuration names only production and holds no staging credential (old or new)', onlyProd ? (noStaging ? '' : 'a staging value is present in the production file') : 'the production file names another project')
  } else line('NOT CHECKED', 'production configuration', 'pass --production-env-file .env.local to check the local production file')
  const failed = results.filter((r) => r.status === 'FAIL').length, open = results.filter((r) => r.status === 'NOT CHECKED').length
  console.log(`\nSEC-03: ${failed ? 'NOT RESOLVED' : open ? 'PASSED SO FAR, items not checked remain' : 'RESOLVED'}  (${results.length - failed - open} pass, ${failed} fail, ${open} not checked)`)
  process.exitCode = failed ? 1 : 0
})().catch((e) => { console.error('ERR', sanitise(String(e.message)).slice(0, 160)); process.exit(1) })
