/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Staging operations. ALWAYS run through the launcher so the production-safety checks apply:
//   npm run staging:check | staging:users | staging:baseline | staging:seed | staging:parity | staging:apply-d1
// Direct use: node scripts/ops/with-env.cjs .env.staging.local --purpose write -- node scripts/staging/staging.cjs <command> [options]
// Commands:
//   check                  show which project the environment points at (references only) and whether it is empty
//   users                  create the synthetic test accounts (Supabase Auth admin API, no password, no email sent)
//   baseline [--state production|target] [--dry-run]
//                          apply the repository's SQL to an EMPTY staging database. `production` (default) rebuilds production as it
//                          was on 3 Dec 2026 (including the exposure D1 fixes); `target` applies every repository file
//   seed                   insert the synthetic data (idempotent)
//   parity                 compare staging's structure with the production snapshot (expect 0 differences after `baseline --state production`)
//   apply-missing          apply the two repository migrations production does NOT have (Studio launch notifications; coach intro and profile pictures)
//   apply-d1               apply the two D1 migrations to staging
const fs = require('fs'), path = require('path')
const { Client } = require('pg')
const { assertSafeScriptTarget, refsFromEnv } = require('../lib/target-guard.cjs')
const { inspectDbEnv, tlsOptions, sanitise, describeCa } = require('../lib/conn-diagnostics.cjs')
const { markValidated } = require('../lib/validation-marker.cjs')
const files = require('./baseline-files.cjs')
const { extractCatalogue, diffCatalogues } = require('./catalogue.cjs')
const cmd = process.argv[2], rest = process.argv.slice(3)
const HANDLES = ['chess.adult', 'chess.parent', 'chess.fresh', 'living.admin.a', 'living.treasurer.a', 'living.owner.a1', 'living.owner.a2', 'living.admin.b', 'living.owner.b1']
const DOMAIN = '@nivenxa-staging.test'

const COMMANDS = ['check', 'users', 'baseline', 'seed', 'parity', 'apply-missing', 'apply-d1', 'apply-grants']
if (!COMMANDS.includes(cmd)) { console.error(`${cmd ? 'unknown command "' + String(cmd).slice(0, 30) + '"' : 'no command given'}. Commands: ${COMMANDS.join(', ')}. Nothing was run.`); process.exit(2) }
const purpose = ['users', 'baseline', 'seed', 'apply-d1', 'apply-missing', 'apply-grants'].includes(cmd) ? 'write' : 'read'
assertSafeScriptTarget({ purpose, script: `staging ${cmd}` })
if (process.env.NIVENXA_TARGET !== 'staging') { console.error('Run through the launcher (npm run staging:*): NIVENXA_TARGET=staging is required. Nothing was run.'); process.exit(3) }

// Configuration is validated BEFORE any connection and BEFORE any write; problems are described, never quoted (NXP-027).
const needsDb = !(cmd === 'users' || (cmd === 'baseline' && rest.includes('--dry-run')))
const dbCfg = inspectDbEnv(process.env)
if (needsDb) {
  const problems = [...dbCfg.problems]
  const urlRef = (refsFromEnv(process.env).SUPABASE_URL) || null
  const loopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(process.env.SUPABASE_host)
  if (!loopback && dbCfg.info.projectRef && urlRef && dbCfg.info.projectRef !== urlRef) problems.push('the database connection points at a DIFFERENT project than SUPABASE_URL (mixed target)')
  if (!loopback && !dbCfg.info.projectRef) problems.push('the database user/host does not identify a Supabase project (expected user postgres.<project-ref> on the session pooler)')
  if (loopback && process.env.NIVENXA_STAGING_LOCAL_TEST !== '1') problems.push('a local database is only accepted for the safety tests (NIVENXA_STAGING_LOCAL_TEST=1)')
  if (dbCfg.info.hostClass === 'transaction-pooler') problems.push('port 6543 is the transaction pooler; use the session pooler (5432) so one session carries every statement')
  if (problems.length) { console.error('Invalid staging database configuration (no connection was attempted):\n - ' + problems.join('\n - ')); process.exit(2) }
}

// Writes may only ever reach a project in this list (the actual NIVENXA staging project). Verified again BEFORE EVERY WRITE, not just at start-up.
const STAGING_REFS = ['ynmqvpkkygbekowbodun']
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]']
const verifyWriteTarget = async (c) => {
  const distinct = [...new Set(Object.values(refsFromEnv(process.env)))]
  const local = LOOPBACK_HOSTS.includes(process.env.SUPABASE_host) && process.env.NIVENXA_STAGING_LOCAL_TEST === '1'
  if (!local && (distinct.length !== 1 || !STAGING_REFS.includes(distinct[0]))) throw new Error('write refused: the configured project is not the declared staging project (' + (distinct.join(',') || 'none') + ')')
  if (c) {
    const id = (await c.query('select current_database() d')).rows[0]
    if (id.d !== (process.env.SUPABASE_database || 'postgres')) throw new Error('write refused: the connected database name is not the configured one')
  }
}

const connect = async () => {
  const tls = tlsOptions(process.env, process.env.SUPABASE_host)
  const c = new Client({ host: process.env.SUPABASE_host, port: Number(process.env.SUPABASE_port || 5432), database: process.env.SUPABASE_database || 'postgres', user: process.env.SUPABASE_user, password: process.env.SUPABASE_DB_PASSWORD, ssl: tls.ssl })
  c.tlsMode = tls.mode
  await c.connect(); return c
}
const runSql = async (c, file) => { if (purpose === 'write') await verifyWriteTarget(c); await c.query(fs.readFileSync(file, 'utf8')) }

;(async () => {
  if (cmd === 'check') {
    const c = await connect()
    const id = (await c.query(`select current_database() db, current_user u, split_part(version(), ' ', 2) pg`)).rows[0]
    const t = (await c.query(`select count(*)::int n from information_schema.tables where table_schema='public'`)).rows[0].n
    const u = (await c.query(`select count(*)::int n from auth.users`)).rows[0].n
    // Sanitised: references and counts only. No host user, password, key, URL or connection string is printed.
    const facts = { projectReferences: refsFromEnv(process.env), connection: { ca: describeCa(process.env), mode: dbCfg.info.hostClass, port: dbCfg.info.port, tls: c.tlsMode, userClass: dbCfg.info.userClass, database: id.db }, server: { postgres: id.pg }, publicTables: t, authUsers: u, empty: t === 0 }
    console.log(JSON.stringify(facts, null, 1)); await c.end()
    markValidated('check', { publicTables: t })
  } else if (cmd === 'users') {
    await verifyWriteTarget(null)
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) { console.error('users needs SUPABASE_URL and SUPABASE_SECRET_KEY in the staging environment file. Nothing was run.'); process.exit(2) }
    const { createClient } = require('@supabase/supabase-js')
    const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
    const existing = new Set(); let page = 1
    for (;;) { const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 }); if (error) throw error; data.users.forEach((u) => existing.add((u.email || '').toLowerCase())); if (data.users.length < 200) break; page++ }
    for (const h of HANDLES) {
      const email = h + DOMAIN
      if (existing.has(email)) { console.log('exists ', email); continue }
      const { error } = await sb.auth.admin.createUser({ email, email_confirm: true, user_metadata: { synthetic: true, handle: h } })
      console.log(error ? `FAILED ${email}: ${error.message}` : `created ${email}`)
    }
    console.log('No passwords were set and no email was sent. For a browser session use: npm run staging:login-link -- <handle>')
  } else if (cmd === 'baseline') {
    const state = rest.includes('--state') ? rest[rest.indexOf('--state') + 1] : 'production'
    const list = state === 'target' ? files.targetState : files.productionState
    const overrides = path.join(files.root, 'staging', '00_production_state_overrides.sql')
    const grantsFile = path.join(files.root, 'staging', '02_production_state_grants.sql')
    const plan = [...list, ...(state === 'production' ? [overrides, grantsFile] : [])]
    if (rest.includes('--dry-run')) { console.log(`baseline (${state}) would apply, in order:`); plan.forEach((f) => console.log('  ' + path.relative(files.root, f))); return }
    const c = await connect()
    const t = (await c.query(`select count(*)::int n from information_schema.tables where table_schema='public'`)).rows[0].n
    if (t > 0) { console.error(`REFUSED: the staging database already has ${t} public tables. The baseline is for an EMPTY database (create a fresh project or drop the public schema yourself). Nothing was changed.`); await c.end(); process.exit(3) }
    for (const f of plan) { process.stdout.write('applying ' + path.relative(files.root, f) + ' ... '); try { await runSql(c, f); console.log('ok') } catch (e) { console.log('FAILED: ' + sanitise(e.message)); await c.query('rollback').catch(() => {}); await c.end(); process.exit(4) } }
    console.log('baseline applied. Next: npm run staging:parity'); await c.end()
  } else if (cmd === 'seed') {
    const c = await connect()
    const have = (await c.query(`select count(*)::int n from auth.users where email like '%${DOMAIN}'`)).rows[0].n
    if (have < HANDLES.length) { console.error(`Only ${have} of ${HANDLES.length} test accounts exist: run npm run staging:users first. Nothing was changed.`); await c.end(); process.exit(3) }
    await runSql(c, path.join(files.root, 'staging', 'seed', 'synthetic-seed.sql')); console.log('synthetic seed applied')
    await runSql(c, path.join(files.root, 'staging', 'seed', 'synthetic-seed-studio.sql')); console.log('studio seed applied (or skipped if the Studio table does not exist yet)'); await c.end()
  } else if (cmd === 'parity') {
    const c = await connect(); await c.query('BEGIN READ ONLY'); const cat = await extractCatalogue(c); await c.query('ROLLBACK'); await c.end()
    const prod = JSON.parse(fs.readFileSync(path.join(files.root, 'staging', 'production-catalogue-2026-12-03.json'), 'utf8')).catalogue
    const { total: rawTotal, report } = diffCatalogues(prod, cat, 'production', 'staging')
    const allow = JSON.parse(fs.readFileSync(path.join(files.root, 'staging', 'intentional-differences.json'), 'utf8'))
    let total = rawTotal, intentional = 0
    for (const [k, r] of Object.entries(report)) {
      for (const side of ['only_in_production', 'only_in_staging']) {
        r[side] = r[side].filter((x) => { const hit = allow.find((al) => al.category === k && al.side === side && al.key === x); if (hit) { intentional++; total--; console.log(`   intentional (documented): ${k} ${side.replace(/_/g, ' ')}: ${x}`) } return !hit })
      }
      const n = r.only_in_production.length + r.only_in_staging.length + r.different.length
      console.log(`${k}: ${n ? n + ' difference(s)' : 'identical'}`)
      if (n) { r.only_in_production.forEach((x) => console.log('   only in production:', x)); r.only_in_staging.forEach((x) => console.log('   only in staging:   ', x)); r.different.forEach((d) => console.log('   different:', d.key)) }
    }
    console.log(`\nTOTAL unexplained differences vs the production snapshot of 3 Dec 2026: ${total} (documented intentional differences: ${intentional})`); process.exitCode = total ? 1 : 0
  } else if (cmd === 'apply-missing') {
    const c = await connect()
    for (const f of files.NOT_IN_PRODUCTION) { process.stdout.write('applying ' + f + ' ... '); try { await runSql(c, path.join(files.root, f)); console.log('ok') } catch (e) { console.log('FAILED: ' + sanitise(e.message)); await c.query('rollback').catch(() => {}); await c.end(); process.exit(4) } }
    await c.end()
  } else if (cmd === 'apply-grants') {
    // Re-applies ONLY the pre-D1.1A grant pattern to a baseline that was built before that file existed. Refuses anything that does not look like the baseline.
    const c = await connect()
    const t = (await c.query("select count(*)::int n from information_schema.tables where table_schema='public' and table_type='BASE TABLE'")).rows[0].n
    if (t !== 41) { console.error('REFUSED: expected the 41-table production-state baseline, found ' + t + ' public tables. Nothing was changed.'); await c.end(); process.exit(3) }
    process.stdout.write('applying 02_production_state_grants.sql ... '); try { await runSql(c, path.join(files.root, 'staging', '02_production_state_grants.sql')); console.log('ok') } catch (e) { console.log('FAILED: ' + sanitise(e.message)); await c.end(); process.exit(4) }
    await c.end()
  } else if (cmd === 'apply-d1') {
    const c = await connect()
    for (const f of ['20261203100000_d1_security_containment.sql', '20261203110000_chess_ai_usage_controls.sql']) { process.stdout.write('applying ' + f + ' ... '); try { await runSql(c, path.join(files.root, 'migrations', f)); console.log('ok') } catch (e) { console.log('FAILED: ' + sanitise(e.message)); await c.query('rollback').catch(() => {}); await c.end(); process.exit(4) } }
    await c.end()
  } else { console.error('unknown command. See the header of scripts/staging/staging.cjs'); process.exit(2) }
})().then(() => { if (cmd !== 'check') markValidated(cmd, {}) }).catch((e) => {
  // Never print connection strings, passwords or keys (NXP-027): every known secret value and any URI is replaced before printing.
  console.error('ERR', sanitise(e && e.message), e && e.code ? '(code ' + e.code + ')' : '')
  if (e && /SELF_SIGNED|UNABLE_TO_VERIFY|CERT_|certificate/i.test(String(e.code || e.message))) console.error(process.env.SUPABASE_CA_CERT_FILE ? 'Hint: the certificate chain presented by the database does not verify against the CA in SUPABASE_CA_CERT_FILE (or the host name does not match). Check that the file is the Supabase Root 2021 CA and that SUPABASE_host is the Session Pooler host shown in the dashboard. Verification stays on.' : 'Hint: SUPABASE_CA_CERT_FILE is NOT set in the file the launcher loaded (.env.staging.local; the launcher never reads .env.staging.example). Supabase poolers use the Supabase Root 2021 CA, which system trust stores do not contain. Set SUPABASE_CA_CERT_FILE in .env.staging.local to the downloaded CA file. Verification stays on.')
  if (e && /getaddrinfo|ENOTFOUND|EAI_/.test(String(e.code || e.message))) console.error('Hint: SUPABASE_host must be a bare host name (for example aws-1-REGION.pooler.supabase.com); the user must be postgres.<project-ref>.')
  process.exit(2)
})
