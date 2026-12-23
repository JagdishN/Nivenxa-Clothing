/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DRESS REHEARSAL of the optional packages 6a (approval policy), 6b (expense entry), 6 (water extensions), 6c (cycle selection) and 6d (maintenance policies) on a LOCAL PostgreSQL copy of the production-state baseline (synthetic data): each is applied through the real migration
// runner (scripts/ops/migrate.cjs) with its read-only pre-check and post-verification inside the transaction; duplicate execution is refused; the package-scoped forward-recovery switch is exercised and reversed; the pre-checks and verifications
// are shown to catch a missing prerequisite and a weakened database. NOT Supabase; NOT staging; NOT production.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/release-rehearsal-extensions.cjs [results.json]
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), { spawnSync } = require('child_process')
const { Client } = require('pg')
const { MIGRATIONS, readMigration, APPROVAL, ENTRY, WATER6, CYCLE, POLICY, REPORT, FACILITIES, TIMING, RESPONSIBILITY, COMPLETION, LIFECYCLE, REALLOC, BUDGET, WATERCFG } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const repo = path.resolve(__dirname, '..', '..'), P = (f) => path.join(repo, 'supabase', 'proposed', f)
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const out = process.argv[2], results = []; let fails = 0
const rec = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail || '') }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '   -> ' + String(detail).slice(0, 500))) }
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(P(f))).digest('hex')
const DB = 'release_rehearsal_ext', url = (() => { const u = new URL(BASE); u.pathname = '/' + DB; return u.toString() })()
const audit = fs.mkdtempSync(path.join(os.tmpdir(), 'nxrehearsal-ext-'))
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const PK = [
  { k: '6a', slug: 'approval-policy', file: APPROVAL },
  { k: '6b', slug: 'expense-entry', file: ENTRY, before: STUB },
  { k: '6', slug: 'water-extensions', file: WATER6 },
  { k: '6c', slug: 'cycle-selection', file: CYCLE },
  { k: '6d', slug: 'maintenance-policies', file: POLICY },
  { k: '6e', slug: 'period-report', file: REPORT },
  { k: '6f', slug: 'facilities-services', file: FACILITIES },
  { k: '6g', slug: 'billing-timing', file: TIMING },
  { k: '6h', slug: 'responsibility-funding', file: RESPONSIBILITY },
  { k: '6i', slug: 'billing-timing-completion', file: COMPLETION },
  { k: '6j', slug: 'approval-lifecycle', file: LIFECYCLE },
  { k: '6k', slug: 'reallocation-ledger', file: REALLOC },
  { k: '6l', slug: 'budget-maintenance', file: BUDGET },
  { k: '6m', slug: 'water-configuration-impact', file: WATERCFG },
  { k: '6n', slug: 'reading-evidence-drafts', file: '20261228100000_living_reading_evidence_drafts.sql' },
  { k: '6o', slug: 'meter-faults', file: '20261229100000_living_meter_faults.sql' },
  { k: '6p', slug: 'billing-workspace-ledgers-notifications', file: '20261230100000_living_billing_workspace_ledgers_notifications.sql' },
  { k: '6q', slug: 'flat-configuration-onboarding', file: '20261231100000_living_flat_configuration_onboarding.sql' },
  { k: '6r', slug: 'bank-reconciliation', file: '20261231200000_living_bank_reconciliation.sql' },
  { k: '6s', slug: 'historical-reporting', file: '20261231300000_living_historical_reporting.sql' },
  { k: '6t', slug: 'configuration-approval', file: '20261231400000_living_flat_and_water_configuration_approval.sql' },
  { k: '6u', slug: 'cutover-opening-balances', file: '20261231500000_living_cutover_opening_balances_history.sql' },
  { k: '6v', slug: 'posting-permissions', file: '20261231600000_living_posting_permissions.sql' },
  { k: '6w', slug: 'other-income', file: '20261231700000_living_other_income_transfers.sql' },
  { k: '6x', slug: 'receipts', file: '20261231800000_living_receipts.sql' },
  { k: '6y', slug: 'approval-governance', file: '20261231900000_living_approval_governance.sql' },
  { k: '6z', slug: 'opening-reviewer', file: '20261231910000_living_opening_balance_reviewer.sql' },
  { k: '7a', slug: 'refundable-deposits', file: '20261231920000_living_refundable_deposits.sql' },
  { k: '7b', slug: 'money-summary', file: '20261231930000_living_resident_money_summary.sql' },
  { k: '7c', slug: 'advance-transfers', file: '20261231940000_living_advance_transfers.sql' },
  { k: '7d', slug: 'financial-controls', file: '20261231950000_living_financial_controls.sql' },
  { k: '7e', slug: 'bill-adjustments', file: '20261231960000_living_automatic_bill_adjustments.sql' },
  { k: '7f', slug: 'late-charges', file: '20261231970000_living_late_charges.sql' },
  { k: '7g', slug: 'payment-settlement', file: '20261231980000_living_payment_settlement.sql' },
  { k: '7h', slug: 'adjustment-preview-registration', file: '20261231990000_living_adjustment_preview_registration.sql' },
  { k: '7i', slug: 'reporting-views', file: '20261231995000_living_reporting_views.sql' },
]
function runner(file, pre, post, expectPre = 'PASS') {
  const args = [path.join(repo, 'scripts', 'ops', 'migrate.cjs'), '--file', P(file), '--sha256', sha(file), '--approval-ref', 'LOCAL-REHEARSAL', '--audit-dir', audit, '--no-history', '--pre-verify', P(pre), '--pre-verify-sha256', sha(pre), '--pre-expect', expectPre, '--post-verify', P(post), '--post-verify-sha256', sha(post)]
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, NIVENXA_MIGRATE_DATABASE_URL: url, NIVENXA_DB_SSL: '0' } })
  return { status: r.status, out: (r.stdout || '') + (r.stderr || '') }
}
async function verdict(c, file) { const rows = (await c.query(fs.readFileSync(P(file), 'utf8'))).rows; return { overall: rows.find((x) => Number(x.seq) === 0).status, rows } }
const exec = (c, file) => c.query(fs.readFileSync(P(file), 'utf8'))
const failing = (v) => v.rows.filter((x) => x.status === 'FAIL').map((x) => x.seq + ':' + String(x.check_name).slice(0, 60)).join(' | ')

;(async () => {
  console.log('== Release dress rehearsal of packages 6a, 6b, 6, 6c, 6d, 6e, 6f, 6g, 6h, 6i, 6j, 6k, 6l and 6m (local PostgreSQL, synthetic data) ==')
  const adm = new Client({ connectionString: BASE }); await adm.connect()
  await adm.query(`drop database if exists ${DB} with (force)`); await adm.query(`create database ${DB} template nivenxa_baseline_production encoding 'UTF8'`); await adm.end()
  const c = new Client({ connectionString: url }); await c.connect()
  for (const m of MIGRATIONS) await c.query(readMigration(m))

  // a missing prerequisite is caught BEFORE anything changes: 6c needs 6b
  let v = await verdict(c, 'cycle-selection-pre-check.sql')
  rec('PRE-CHECK catches a missing prerequisite: the cycle selection pre-check FAILS before the expense entry package exists', v.overall === 'FAIL' && v.rows.some((x) => Number(x.seq) === 10 && x.status === 'FAIL'), failing(v))
  const refused = runner(CYCLE, 'cycle-selection-pre-check.sql', 'cycle-selection-post-deploy-verification.sql')
  rec('THE RUNNER REFUSES to apply it (pre-check not met) and changes nothing', refused.status !== 0 && (await c.query(`select to_regprocedure('public.biz_expense_cycle_for(uuid,date)') as f`)).rows[0].f === null, 'exit ' + refused.status + ' ' + refused.out.slice(-300))

  v = await verdict(c, 'maintenance-policies-pre-check.sql')
  rec('PRE-CHECK catches a missing prerequisite: the maintenance policies pre-check FAILS before the water extensions package (6) exists', v.overall === 'FAIL', failing(v))
  for (const p of PK) {
    if (p.before) await c.query(p.before)
    v = await verdict(c, `${p.slug}-pre-check.sql`)
    rec(`${p.k} pre-check on the prior state: PASS`, v.overall === 'PASS', failing(v))
    let r = runner(p.file, `${p.slug}-pre-check.sql`, `${p.slug}-post-deploy-verification.sql`)
    rec(`${p.k} applied through the runner (pre-check PASS, one transaction, post-verification PASS inside it, commit)`, r.status === 0, r.out.slice(-700))
    r = runner(p.file, `${p.slug}-pre-check.sql`, `${p.slug}-post-deploy-verification.sql`)
    rec(`${p.k} DUPLICATE EXECUTION is refused by the pre-check (exit 3) and changes nothing`, r.status === 3, 'exit ' + r.status + ' ' + r.out.slice(-300))
    v = await verdict(c, `${p.slug}-post-deploy-verification.sql`)
    rec(`${p.k} post-verification run on its own: PASS`, v.overall === 'PASS', failing(v))
  }

  // package-scoped forward recovery: switch off ONE package, the others keep working, then re-enable and compare the exact privilege state
  const priv = async () => (await c.query(`select md5(string_agg(x, '|' order by x)) m, count(*)::int n from (
      select 'f:' || p.oid::regprocedure::text || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') x from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%')
      union all select 't:' || c.relname || ':' || has_table_privilege('authenticated', c.oid, 'SELECT') || has_table_privilege('authenticated', c.oid, 'INSERT') from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v') and (c.relname like 'biz\\_%' or c.relname like 'fnd\\_%')) q`)).rows[0]
  const before = await priv()
  const items = async () => (await c.query(`select x from (select 'f:' || p.oid::regprocedure::text || ':' || has_function_privilege('authenticated', p.oid, 'EXECUTE') x from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%') union all select 't:' || c.relname || ':' || has_table_privilege('authenticated', c.oid, 'SELECT') || has_table_privilege('authenticated', c.oid, 'INSERT') from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v') and (c.relname like 'biz\\_%' or c.relname like 'fnd\\_%')) q`)).rows.map((r) => r.x)
  const items0 = process.env.DBG ? await items() : []
  const callable = async (sig) => (await c.query(`select has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') as ok`, [sig])).rows[0].ok
  await exec(c, 'water-extensions-forward-recovery.sql')
  rec('FORWARD RECOVERY of package 6: its client functions and tables are switched off for signed-in users (tariff preparation and legacy preparation both stop)', !(await callable('public.biz_water_prepare_period(uuid)')) && !(await callable('public.biz_water_set_tariff(uuid,date,text,text,numeric,text,jsonb,text,text,numeric,numeric,text,numeric,text,text,numeric,text,jsonb,text)')) && !(await c.query(`select has_table_privilege('authenticated','public.biz_water_tariffs','SELECT') as ok`)).rows[0].ok)
  rec('FORWARD RECOVERY is scoped: the other packages and the earlier water functions stay callable (expense entry, approval policy, cycle selection, water readings)', (await callable('public.biz_plan_expense_recovery(uuid,date,integer,boolean)')) && (await callable('public.biz_expense_cycle_for(uuid,date)')) && (await callable('public.biz_set_approval_policy(uuid,text,numeric,text)')) && (await callable('public.biz_water_enter_reading(uuid,date,numeric,date,numeric,boolean,text)')))
  await exec(c, 'water-extensions-forward-recovery.sql'); rec('FORWARD RECOVERY is idempotent (a second run succeeds)', true)
  await exec(c, 'water-extensions-forward-recovery-reenable.sql')
  const after = await priv()
  rec('RE-ENABLE restores exactly the original privileges of every function, table and view (identical fingerprint)', after.m === before.m && after.n === before.n, JSON.stringify({ before, after }))
  for (const s of ['approval-policy', 'expense-entry', 'cycle-selection', 'maintenance-policies', 'period-report', 'facilities-services', 'billing-timing', 'responsibility-funding', 'billing-timing-completion', 'approval-lifecycle', 'reallocation-ledger']) { await exec(c, `${s}-forward-recovery.sql`); await exec(c, `${s}-forward-recovery-reenable.sql`) }
  rec('THE OTHER EIGHT PACKAGE SWITCHES also run and reverse to the identical privilege state', (await priv()).m === before.m)
  await exec(c, 'maintenance-policies-forward-recovery.sql')
  rec('FORWARD RECOVERY of package 6d is scoped: the policy configuration, preview and application stop, while the period calculation and the water functions stay callable', !(await callable('public.biz_set_maintenance_policy(uuid,date,text,numeric,numeric,jsonb,numeric,text,boolean,integer,text)')) && !(await callable('public.biz_apply_maintenance_policy(uuid)')) && (await callable('public.biz_calculate_period(uuid)')) && (await callable('public.biz_water_prepare_period(uuid)')))
  await exec(c, 'maintenance-policies-forward-recovery-reenable.sql')
  rec('...and its re-enable restores the identical privilege state', (await priv()).m === before.m)
  for (const s of ['billing-workspace-ledgers-notifications', 'flat-configuration-onboarding', 'bank-reconciliation', 'historical-reporting', 'configuration-approval', 'cutover-opening-balances', 'posting-permissions', 'other-income', 'receipts', 'approval-governance', 'opening-reviewer', 'refundable-deposits', 'money-summary', 'advance-transfers', 'financial-controls', 'bill-adjustments', 'late-charges', 'payment-settlement', 'adjustment-preview-registration', 'reporting-views']) { await exec(c, s + '-forward-recovery.sql'); await exec(c, s + '-forward-recovery.sql'); await exec(c, s + '-forward-recovery-reenable.sql'); if (process.env.DBG) { const now = await items(); console.log(s, 'DIFF', now.filter((x) => !items0.includes(x)).join(' ; ')) } }
  rec('THE SWITCHES OF 6p, 6q, 6r, 6s, 6t, 7g, 7h AND 7i run twice (idempotent) and reverse to the identical privilege state', (await priv()).m === before.m)
  // the re-enable refuses a weakened database
  await c.query('alter table public.biz_water_tariffs disable row level security')
  const weak = await exec(c, 'water-extensions-forward-recovery-reenable.sql').then(() => 'ran', (e) => e.message); await c.query('rollback').catch(() => {})
  await c.query('alter table public.biz_water_tariffs enable row level security')
  rec('RE-ENABLE REFUSES a weakened database (row-level security off on a package table)', /do not re-enable/.test(weak), weak)
  // the post-verification catches a weakened database
  await c.query('grant insert on public.biz_water_tariffs to authenticated')
  v = await verdict(c, 'water-extensions-post-deploy-verification.sql')
  rec('POST-VERIFICATION catches a client write privilege on a package table', v.overall === 'FAIL', failing(v))
  await c.query('revoke insert on public.biz_water_tariffs from authenticated')
  await c.query('grant execute on function public.biz_i_water_prepare_legacy(uuid) to authenticated')
  v = await verdict(c, 'water-extensions-post-deploy-verification.sql')
  rec('POST-VERIFICATION catches an internal helper callable by clients', v.overall === 'FAIL', failing(v))
  await c.query('revoke execute on function public.biz_i_water_prepare_legacy(uuid) from authenticated')
  v = await verdict(c, 'water-extensions-post-deploy-verification.sql'); rec('...and passes again once restored', v.overall === 'PASS', failing(v))
  // reconciliation scripts run on a clean install (nothing to reconcile yet)
  for (const s of ['water-extensions-reconciliation.sql', 'expense-entry-reconciliation.sql', 'maintenance-policies-reconciliation.sql', 'period-report-reconciliation.sql', 'billing-timing-reconciliation.sql']) { v = await verdict(c, s); rec(`${s} runs read-only on a fresh install: PASS`, v.overall === 'PASS', failing(v)) }
  await c.end()
  if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
