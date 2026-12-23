/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Reads the schema catalogue (structure only) of the database named by the SUPABASE_* settings and writes it to a JSON file.
// Usage: node scripts/staging/extract-catalogue.cjs <out.json> [--envfile <file>]
// Read-only. For production it needs NIVENXA_ALLOW_PRODUCTION_READ=1 (see scripts/lib/target-guard.cjs).
const fs = require('fs')
const { Client } = require('pg')
const { assertSafeScriptTarget } = require('../lib/target-guard.cjs')
const { extractCatalogue } = require('./catalogue.cjs')
const args = process.argv.slice(2)
const out = args[0]
const envFile = args.includes('--envfile') ? args[args.indexOf('--envfile') + 1] : '.env.local'
for (const l of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '') }
assertSafeScriptTarget({ purpose: 'read', script: 'extract-catalogue' })
;(async () => {
  const c = new Client({ host: process.env.SUPABASE_host, port: Number(process.env.SUPABASE_port), database: process.env.SUPABASE_database, user: process.env.SUPABASE_user, password: process.env.SUPABASE_DB_PASSWORD, ssl: { rejectUnauthorized: false } })
  await c.connect()
  await c.query('BEGIN READ ONLY')
  const cat = await extractCatalogue(c)
  await c.query('ROLLBACK'); await c.end()
  fs.writeFileSync(out, JSON.stringify({ extracted_at: new Date().toISOString(), note: 'Structure only: no row data, no credentials.', catalogue: cat }, null, 1))
  console.log('written', out, Object.fromEntries(Object.entries(cat).map(([k, v]) => [k, Array.isArray(v) ? v.length : 'ERR'])))
})().catch((e) => { console.error('ERR', require('../lib/conn-diagnostics.cjs').sanitise(e && e.message)); process.exit(2) })
