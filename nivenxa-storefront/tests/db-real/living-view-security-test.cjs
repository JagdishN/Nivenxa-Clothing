/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Every foundation and business VIEW, with every proposed package installed: the release rule for views, present and future (including the reporting views of the
// visual reporting milestone). LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-view-security-test.cjs [results.json]
// The rule: (1) signed-out visitors (anon) hold nothing on any view; (2) signed-in users hold SELECT only, never INSERT, UPDATE, DELETE or TRUNCATE; (3) a view either runs as
// the caller (security_invoker, so the tables' row-level security applies) or runs as its owner behind security_barrier AND filters rows by who is asking (a manager,
// member or own-flat check, or auth.uid()), or reads only views that do; (4) an internal view (biz_i_*) is not readable by clients at all.
// The base tables grant clients nothing, so owner-run views are how clients read; their filter is the enforcement. Cross-apartment and cross-flat reading is tested with data in
// the suites of each package (late charges, bill adjustment, financial controls, advance transfer, money summary, deposits).
const fs = require('fs')
const { MIGRATIONS, createDb, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 900))) }
const FILTER = /(fnd_is_|fnd_can_|fnd_my_|auth\.uid|fnd_has_)/i

;(async () => {
  c = await createDb(BASE, 'wb_viewsec')
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const p of manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key))) { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  const v = (await c.query(`select c.relname n, c.oid, coalesce(array_to_string(c.reloptions, ','), '') o, pg_get_viewdef(c.oid) d,
      has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') anon, has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') w, has_table_privilege('authenticated', c.oid, 'SELECT') s
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v' and (c.relname like 'fnd\\_%' or c.relname like 'biz\\_%') order by 1`)).rows
  rec(`the views were found (${v.length})`, v.length >= 130, v.length)
  rec('(1) no foundation or business view grants anything to signed-out visitors', v.every((x) => !x.anon), v.filter((x) => x.anon).map((x) => x.n).join(', '))
  rec('(2) no view lets a signed-in user insert, update, delete or truncate', v.every((x) => !x.w), v.filter((x) => x.w).map((x) => x.n).join(', '))
  const internal = v.filter((x) => x.n.startsWith('biz_i_') || x.n.startsWith('fnd_i_'))
  rec('(4) internal views are not readable by clients', internal.every((x) => !x.s), internal.filter((x) => x.s).map((x) => x.n).join(', '))
  const pub = v.filter((x) => x.s), byName = Object.fromEntries(v.map((x) => [x.n, x]))
  const runsAsCaller = (x) => /security_invoker=(true|on)/.test(x.o)
  const filtered = (x, seen = new Set()) => {
    if (runsAsCaller(x) || FILTER.test(x.d)) return true
    if (seen.has(x.n)) return false; seen.add(x.n)
    // otherwise every relation it reads must be a view that is itself filtered (a derived view adds no rows of its own), or a table of reference data only
    const refs = [...new Set([...x.d.matchAll(/\b(?:public\.)?((?:biz|fnd|living)_[a-z0-9_]+)\b/g)].map((m) => m[1]))].filter((r) => r !== x.n)
    const views = refs.filter((r) => byName[r]), driving = views.filter((r) => filtered(byName[r], seen))
    return views.length > 0 && driving.length > 0
  }
  const bad3 = pub.filter((x) => !(runsAsCaller(x) || (/security_barrier=(true|on)/.test(x.o) && filtered(x))))
  rec('(3) every readable view runs as the caller, or runs behind security_barrier and filters by who is asking (directly or through the views it reads)', bad3.length === 0, bad3.map((x) => x.n + '[' + x.o + ']').join(', '))
  const derived = pub.filter((x) => !runsAsCaller(x) && !FILTER.test(x.d)).map((x) => x.n)
  rec('(3) the views that filter only through other views are the known derived ones (a new one must be reviewed and added here)', derived.every((n) => ['biz_v_expense_exceptions', 'biz_v_bill_dues', 'biz_v_flat_money_summary'].includes(n)), derived.join(', '))
  const cum = fs.readFileSync(require('path').join(__dirname, '../../supabase/proposed/cumulative-verification.sql'), 'utf8')
  const c900 = (await c.query(cum)).rows.find((r) => Number(r.seq) === 900)
  rec('the cumulative verification (check 900) passes on the full install', c900 && c900.status === 'PASS', JSON.stringify(c900))
  await c.query(`grant insert on public.biz_v_late_charges to authenticated`)
  const c900b = (await c.query(cum)).rows.find((r) => Number(r.seq) === 900)
  rec('NEGATIVE: check 900 FAILS when a client is given a write right on a view, naming it', c900b.status === 'FAIL' && /biz_v_late_charges/.test(c900b.detail), JSON.stringify(c900b))
  await c.query(`revoke insert on public.biz_v_late_charges from authenticated`)
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch(async (e) => { console.error('CRASH', e.message, e.where || '', e.stack); try { await c?.end() } catch {} process.exit(2) })
