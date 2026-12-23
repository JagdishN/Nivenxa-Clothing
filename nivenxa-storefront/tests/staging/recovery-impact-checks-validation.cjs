/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Proves that the read-only historical-impact checks (RC01) detect each seeded case, on SYNTHETIC rows created inside ONE staging transaction that is ROLLED BACK.
//   node scripts/ops/with-env.cjs .env.staging.local --purpose destructive -- node tests/staging/recovery-impact-checks-validation.cjs <results.json>
// Nothing persists. The checks themselves are run through the same single connection (the fixtures are uncommitted, so the runner cannot see them).
const fs = require('fs'), path = require('path')
const REPO = path.resolve(__dirname, '..', '..')
const { Client } = require(path.join(REPO, 'node_modules', 'pg'))
const { tlsOptions } = require(path.join(REPO, 'scripts', 'lib', 'conn-diagnostics.cjs'))
const { checkReadOnlyScript, sha256 } = require(path.join(REPO, 'scripts', 'lib', 'readonly-sql-guard.cjs'))
const e = process.env
if (e.NIVENXA_TARGET !== 'staging' || !String(e.SUPABASE_URL || '').includes('ynmqvpkkygbekowbodun')) { console.error('REFUSED: staging only'); process.exit(3) }
const FILE = 'D:/Nivenxa Clothing/Stage1-Reports/Living-Redesign-Assessment/RC01_recovery_historical_impact.sql'
const results = []; let pass = 0, fail = 0
const check = (n, ok, d) => { results.push({ name: n, ok: !!ok, detail: ok ? undefined : d }); ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok || d === undefined ? '' : ' :: ' + JSON.stringify(d).slice(0, 250))) }
;(async () => {
  const text = fs.readFileSync(FILE, 'utf8')
  check('RC01 passes the static read-only gate', checkReadOnlyScript(text).ok)
  const c = new Client({ host: e.SUPABASE_host, port: Number(e.SUPABASE_port), database: e.SUPABASE_database, user: e.SUPABASE_user, password: e.SUPABASE_DB_PASSWORD, ssl: tlsOptions(e, e.SUPABASE_host).ssl })
  await c.connect()
  try {
    await c.query('begin'); await c.query("set local timezone = 'UTC'")
    const uid = (await c.query('select id from auth.users limit 1')).rows[0].id
    const apt = (await c.query("insert into public.living_apartments (name, address, admin_contact, join_code, created_by) values ('RC01 synthetic', 'x', 'x', 'RC01TEST1', $1) returning id", [uid])).rows[0].id
    const mon = async (month, status, createdAt, items) => (await c.query("insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, published_at, created_by, created_at) values ($1, $2, $2::date + 27, $3::jsonb, $4, case when $4 = 'published' then $5::timestamptz end, $6, $5) returning id", [apt, month, JSON.stringify(items), status, createdAt, uid])).rows[0].id
    const m0 = await mon('2026-01-01', 'published', '2026-01-02', [])
    const exp = async (o) => (await c.query("insert into public.living_expenses (apartment_id, maintenance_month_id, description, amount, recorded_by, created_at, carry_forward_months, carry_forward_remaining, voided_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id", [apt, m0, o.d, o.amount, uid, o.at || '2026-01-05', o.n, o.rem, o.voided || null])).rows[0].id
    const line = (d, a) => ({ description: d, amount: a, comment: '', category: '' })
    // A normal: 3000 / 3, two instalments consumed, two published periods contain the line
    const A = await exp({ d: 'Alpha', amount: 3000, n: 3, rem: 1 })
    // B: recorded 10 Apr, consumed 3 of 3, but only ONE period (2 May) exists after it: two instalments went to deleted drafts or failed inserts -> F2 (2 unaccounted)
    const B = await exp({ d: 'Bravo', amount: 3000, n: 3, rem: null, at: '2026-04-10' })
    // C: voided, still open -> F1 ; and one instalment billed after void -> F1b
    const C = await exp({ d: 'Charlie', amount: 900, n: 3, rem: 2, voided: '2026-01-06' })
    // D: consumed into a superseded unpublished draft -> F3 ; E: rounding drift 20000/3
    const D = await exp({ d: 'Delta', amount: 1200, n: 2, rem: 1, at: '2026-03-05' })
    const E = await exp({ d: 'Echo', amount: 20000, n: 3, rem: 3 })
    await mon('2026-02-01', 'published', '2026-02-02', [line('Alpha', 1000), line('Charlie', 300)])
    await mon('2026-03-01', 'published', '2026-03-02', [line('Alpha', 1000), line('Bravo', 1000)])
    await mon('2026-04-01', 'draft', '2026-04-02', [line('Delta', 600)])   // superseded unpublished (a newer period exists), consumed Delta's instalment
    await mon('2026-05-01', 'draft', '2026-05-02', [])                      // latest, current draft
    const rows = (await c.query(text)).rows
    const sect = (s) => rows.filter((r) => r.section === s)
    const keys = (s) => sect(s).map((r) => r.key)
    const sum = rows.find((r) => r.section === 'summary').detail
    check('summary counts the five seeded split expenses (and no other apartment data is needed)', sum.expenses_with_recovery_split >= 5, sum)
    check('F1 detects the voided expense that is still open', keys('F1_voided_but_still_open').includes(C), keys('F1_voided_but_still_open'))
    check('F1b detects an instalment billed after the expense was voided', keys('F1b_instalment_billed_after_void').includes(C), keys('F1b_instalment_billed_after_void'))
    const f2 = sect('F2_consumed_more_than_periods_exist').find((r) => r.key === B)
    check('F2 detects B: 3 consumed, 1 period exists after it, so exactly 2 instalments (2000.00) are unaccounted', !!f2 && f2.detail.instalments_unaccounted === 2 && Number(f2.detail.unaccounted_amount_estimate) === 2000, f2)
    check('F2 does NOT flag the expenses whose consumption is fully accounted for (A, D)', !keys('F2_consumed_more_than_periods_exist').includes(A) && !keys('F2_consumed_more_than_periods_exist').includes(D))
    check('F3 detects the instalment consumed into an unpublished superseded period (D)', keys('F3_consumed_into_unpublished_superseded_period').some((k) => k.startsWith(D)), keys('F3_consumed_into_unpublished_superseded_period'))
    const f5 = sect('F5_rounding_drift').find((r) => r.key === E)
    check('F5 detects the rounding drift of 20000 / 3 (+0.01)', f5 && Number(f5.detail.drift) === 0.01, f5)
    check('F5 does not flag a clean split (3000 / 3)', !keys('F5_rounding_drift').includes(A))
    check('F4 flags B (its only later period has no matching line) and not A (its periods contain the line)', keys('F4_no_matching_line_in_period').some((k) => k.startsWith(B)) && !keys('F4_no_matching_line_in_period').some((k) => k.startsWith(A)), keys('F4_no_matching_line_in_period'))
    check('F6 reports the open expenses of the apartment for review', sect('F6_open_per_apartment').some((r) => r.key === apt), sect('F6_open_per_apartment'))
    const leak = JSON.stringify(rows)
    check('output contains no description text (Alpha, Bravo, Charlie, Delta, Echo not present)', !/Alpha|Bravo|Charlie|Delta|Echo/.test(leak))
    results.push({ info: 'F2 rows for B', value: f2 })
  } finally {
    await c.query('rollback').catch(() => {})
    const left = (await c.query("select count(*)::int n from public.living_apartments where join_code = 'RC01TEST1'")).rows[0].n
    check('ROLLBACK: no synthetic apartment persisted on staging', left === 0, left)
    await c.end().catch(() => {})
  }
  console.log(`\n${pass} passed, ${fail} failed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ date: new Date().toISOString(), file: 'RC01_recovery_historical_impact.sql', sha256: sha256(fs.readFileSync(FILE)), target: 'staging (rolled-back synthetic fixtures)', pass, fail, results }, null, 1))
  process.exit(fail ? 1 : 0)
})().catch((x) => { console.error('ERR', String(x.message).slice(0, 300)); process.exit(2) })
