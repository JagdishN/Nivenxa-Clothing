/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// The API registries against REAL local PostgreSQL with every proposed package installed: each operation names a database function that exists, every parameter it sends
// is a parameter of that function, every parameter without a default is sent, and every finance view exists and has an apartment_id column (the API filters on it).
// LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-api-registry-test.cjs [results.json]
const fs = require('fs')
const path = require('path')
const { MIGRATIONS, createDb, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 300))) }

// The registries are TypeScript; read them as text (one operation per line, fields written with f(key, type, param)).
const opsText = fs.readFileSync(path.join(__dirname, '../../../packages/validation/src/ops.ts'), 'utf8')
const ops = []
for (const line of opsText.split('\n')) {
  const m = line.match(/^ {2}'([a-z0-9/-]+)': \{ scope: '(\w+)', fn: '(\w+)', scopeParam: '(\w*)',(?: keyParam: '(\w+)',)? fields: \[(.*)$/)
  if (!m) continue
  const params = [...m[6].matchAll(/f\('[^']+', '[^']+', '([^']+)'/g)].map((x) => x[1])
  const sent = params.filter((p) => !p.startsWith('$params.'))
  if (params.length !== sent.length) sent.push('p_params')
  if (m[4]) sent.push(m[4])
  if (m[5]) sent.push(m[5])
  ops.push({ name: m[1], fn: m[3], sent })
}
const finText = fs.readFileSync(path.join(__dirname, '../../src/lib/living/api/finance.ts'), 'utf8')
const viewsBlock = finText.slice(finText.indexOf('export const FINANCE_VIEWS'), finText.indexOf('export type FinanceViewName'))
const views = [...viewsBlock.matchAll(/^\s+(\w+): '(\w+)',/gm)].map((x) => ({ key: x[1], view: x[2] }))

;(async () => {
  rec('the operation registry was read', ops.length >= 150 && opsText.split("fn: '").length - 1 === ops.length, `${ops.length} parsed of ${opsText.split("fn: '").length - 1}`)
  rec('the view registry was read', views.length >= 60, views.length)
  c = await createDb(BASE, 'wb_registry')
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const p of manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key))) {
    if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security')
    await c.query(readMigration(p.file))
  }
  const procs = (await c.query(`select p.proname, p.pronargs, p.pronargdefaults, coalesce(p.proargnames, '{}') as names, p.proargmodes as modes from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`)).rows
  const bad = []
  for (const op of ops) {
    const cands = procs.filter((p) => p.proname === op.fn)
    if (!cands.length) { bad.push(`${op.name}: ${op.fn} does not exist`); continue }
    const fits = cands.some((p) => {
      const ins = p.names.filter((_, i) => !p.modes || ['i', 'b', 'v'].includes(p.modes[i])).slice(0, p.pronargs)
      const required = ins.slice(0, p.pronargs - p.pronargdefaults)
      return op.sent.every((s) => ins.includes(s)) && required.every((r) => op.sent.includes(r))
    })
    if (!fits) bad.push(`${op.name}: sends ${op.sent.join(',')} but ${op.fn} takes ${cands.map((p) => p.names.slice(0, p.pronargs).join(',') + ` (${p.pronargdefaults} with defaults)`).join(' | ')}`)
  }
  rec(`every one of the ${ops.length} operations calls an existing function with its exact parameters`, bad.length === 0, bad.join(' ;; '))
  const newOps = ['role/grant', 'role/remove', 'member/revoke', 'governance/request-change', 'governance/decide', 'governance/request-recovery', 'governance/complete-recovery', 'governance/withdraw-recovery', 'governance/capacity', 'opening/invite-reviewer', 'opening/revoke-reviewer', 'review/accept', 'review/comment', 'review/decide', 'deposit/add-purpose', 'deposit/set-purpose-active', 'deposit/collect', 'deposit/refund', 'deposit/deduct', 'governance/object-recovery', 'governance/close-objection', 'governance/confirm-recovery', 'governance/revoke-confirmation', 'advance/transfer-preview', 'advance/transfer', 'advance/transfer-decide', 'advance/transfer-reverse']
  rec('the operations of packages 6y, 6z, 7a and 7c (with the recovery correction) are all registered', newOps.every((n) => ops.some((o) => o.name === n)), newOps.filter((n) => !ops.some((o) => o.name === n)))
  const ops7 = ['financial-request/decide', 'governance/request-recovery-exceptional', 'governance/resolve-objection', 'governance/confirm-recovery-exceptional', 'adjustment/propose-policy', 'adjustment/decide-policy', 'adjustment/reimbursement-mode', 'adjustment/exclude-flat', 'adjustment/release-transfer', 'adjustment/preview', 'late-charge/propose-policy', 'late-charge/decide-policy', 'late-charge/prepare', 'late-charge/post', 'late-charge/waive', 'late-charge/reverse', 'late-charge/corrections', 'bill/dispute', 'bill/resolve-dispute']
  rec('the operations of packages 7d, 7e and 7f are all registered', ops7.every((n) => ops.some((o) => o.name === n)), ops7.filter((n) => !ops.some((o) => o.name === n)))

  const cols = (await c.query(`select table_name, array_agg(column_name::text) as cols from information_schema.columns where table_schema = 'public' group by table_name`)).rows
  const byName = Object.fromEntries(cols.map((r) => [r.table_name, r.cols]))
  const vbad = views.filter((v) => !byName[v.view] || !byName[v.view].includes('apartment_id')).map((v) => `${v.key}=${v.view}${byName[v.view] ? ' has no apartment_id' : ' does not exist'}`)
  rec(`every one of the ${views.length} finance views exists and has an apartment_id column`, vbad.length === 0, vbad.join(' ; '))
  const grants = (await c.query(`select table_name from information_schema.role_table_grants where table_schema = 'public' and grantee = 'authenticated' and privilege_type = 'SELECT'`)).rows.map((r) => r.table_name)
  const ng = views.filter((v) => !grants.includes(v.view)).map((v) => v.view)
  rec('a signed-in person may select from every finance view (the database still decides which rows)', ng.length === 0, ng.join(', '))
  const anon = (await c.query(`select table_name from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon' and privilege_type = 'SELECT' and table_name = any($1)`, [views.map((v) => v.view)])).rows.map((r) => r.table_name)
  rec('a signed-out visitor may select from none of them', anon.length === 0, anon.join(', '))
  await c.end()
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ when: new Date().toISOString(), results }, null, 2))
  process.exit(fails ? 1 : 0)
})().catch(async (e) => { console.error('FATAL', e.message); try { await c?.end() } catch {} process.exit(2) })
