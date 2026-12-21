/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Fresh installation versus incremental upgrade, dependency order and package pre/post checks, on REAL local PostgreSQL with synthetic data. LOCAL ONLY. Nothing here weakens the runner's checksum validation (that is
// tested by migration-runner-test.cjs); this test proves that (1) the manifest order and `requires` are consistent, (2) a database upgraded package by package from the 6o level ends with the SAME catalogue
// (functions, columns, indexes, triggers, policies, privileges) as a fresh installation of everything, (3) each pre-check passes at its level and fails when a prerequisite is missing or the package is already installed,
// (4) the data present before the upgrade is untouched and no flat is given a configuration row it never had history for.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/upgrade-equivalence-test.cjs [results.json]
const fs = require('fs'), path = require('path')
const { createDb, readMigration, repo } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const sql = (f) => fs.readFileSync(path.join(repo, 'supabase', 'proposed', f), 'utf8')
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 400))) }
const verdict = (rows) => (rows.some((r) => r.status === 'FAIL') ? 'FAIL' : 'PASS')
const failing = (rows) => rows.filter((r) => r.status === 'FAIL').map((r) => r.seq + ':' + r.name).join(' | ')
const FINGERPRINT = `
  select 'fn' k, p.oid::regprocedure::text n, md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') v from pg_proc p where p.pronamespace = 'public'::regnamespace
  union all select 'rel', c.relname || ':' || c.relkind::text, coalesce(c.relacl::text, '') || ':' || c.relrowsecurity::text from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v','m','S')
  union all select 'col', c.relname || '.' || a.attname, format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text || ':' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') from pg_attribute a join pg_class c on c.oid = a.attrelid left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v') and a.attnum > 0 and not a.attisdropped
  union all select 'idx', i.indexrelid::regclass::text, pg_get_indexdef(i.indexrelid) from pg_index i join pg_class c on c.oid = i.indrelid where c.relnamespace = 'public'::regnamespace
  union all select 'trg', t.tgrelid::regclass::text || '.' || t.tgname, md5(pg_get_triggerdef(t.oid)) from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
  union all select 'pol', p.tablename || '.' || p.policyname, md5(coalesce(p.qual, '') || '|' || coalesce(p.with_check, '') || '|' || p.cmd || '|' || p.roles::text) from pg_policies p where p.schemaname = 'public'
  union all select 'con', c.conrelid::regclass::text || '.' || c.conname, md5(pg_get_constraintdef(c.oid)) from pg_constraint c where c.connamespace = 'public'::regnamespace
  order by 1, 2`
;(async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'supabase', 'proposed', 'migration-manifest.json'), 'utf8'))
  const pk = manifest.packages || manifest
  const files = pk.map((x) => x.file)
  rec('THE MANIFEST IS IN STRICT TIMESTAMP ORDER, EVERY FILE EXISTS, AND EVERY `requires` NAMES A PACKAGE THAT COMES EARLIER', files.every((f, i) => i === 0 || f > files[i - 1]) && files.every((f) => fs.existsSync(path.join(repo, 'supabase', 'proposed', f)))
    && pk.every((x, i) => (x.requires || []).every((r) => pk.findIndex((y) => y.key === r) >= 0 && pk.findIndex((y) => y.key === r) < i)), JSON.stringify(pk.slice(-4).map((x) => [x.key, x.requires])))
  rec('NO PACKAGE IS MARKED RELEASED (all remain revisable until released)', pk.every((x) => x.released === false))
  const i6p = files.indexOf('20261230100000_living_billing_workspace_ledgers_notifications.sql'), n = files.length
  const seed = async (c) => {
    await c.query(`insert into auth.users (id, email) values ('10000000-0000-4000-8000-000000000001','a@x.invalid')`)
    await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ('a0000000-0000-4000-8000-00000000000a','Upgrade Court','x','x','JUP1','10000000-0000-4000-8000-000000000001')`)
    await c.query(`insert into public.living_flats (id, apartment_id, flat_no) values ('f1000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-00000000000a','1'),('f1000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-00000000000a','2')`)
  }
  // fresh installation of every package
  const F = await createDb(BASE, 'upg_fresh'); await seed(F); for (const f of files) await F.query(readMigration(f))
  rec('A FRESH INSTALLATION OF ALL ' + n + ' PACKAGES PASSES THE CUMULATIVE VERIFICATION', verdict((await F.query(sql('cumulative-verification.sql'))).rows) === 'PASS', failing((await F.query(sql('cumulative-verification.sql'))).rows))
  // incremental: every package up to 6p, then 6q, 6r, 6s one by one with their own pre-check and post-deploy verification
  const U = await createDb(BASE, 'upg_incr'); await seed(U); for (let i = 0; i <= i6p; i++) await U.query(readMigration(files[i]))
  const STEPS = [['20261231100000_living_flat_configuration_onboarding.sql', 'flat-configuration-onboarding'], ['20261231200000_living_bank_reconciliation.sql', 'bank-reconciliation'], ['20261231300000_living_historical_reporting.sql', 'historical-reporting'], ['20261231400000_living_flat_and_water_configuration_approval.sql', 'configuration-approval'], ['20261231500000_living_cutover_opening_balances_history.sql', 'cutover-opening-balances'], ['20261231600000_living_posting_permissions.sql', 'posting-permissions'], ['20261231700000_living_other_income_transfers.sql', 'other-income'], ['20261231800000_living_receipts.sql', 'receipts'], ['20261231900000_living_approval_governance.sql', 'approval-governance'], ['20261231910000_living_opening_balance_reviewer.sql', 'opening-reviewer'], ['20261231920000_living_refundable_deposits.sql', 'refundable-deposits'], ['20261231930000_living_resident_money_summary.sql', 'money-summary'], ['20261231940000_living_advance_transfers.sql', 'advance-transfers'], ['20261231950000_living_financial_controls.sql', 'financial-controls'], ['20261231960000_living_automatic_bill_adjustments.sql', 'bill-adjustments'], ['20261231970000_living_late_charges.sql', 'late-charges'], ['20261231980000_living_payment_settlement.sql', 'payment-settlement'], ['20261231990000_living_adjustment_preview_registration.sql', 'adjustment-preview-registration'], ['20261231995000_living_reporting_views.sql', 'reporting-views'], ['20261231997000_living_report_filters_sources_budget.sql', 'report-filters'], ['20261231999500_living_initial_settings_and_activation.sql', 'lifecycle-activation'], ['20261231999700_living_resident_expense_claims.sql', 'resident-claims'], ['20261231999800_living_role_expiry_apartment_time.sql', 'role-expiry'], ['20261231999850_living_payment_lines_and_existence_answers.sql', 'payment-lines'], ['20261231999900_living_earlier_record_protection.sql', 'earlier-record-protection'], ['20261231999910_living_payment_reversal.sql', 'payment-reversal'], ['20261231999920_living_apartment_local_dates.sql', 'local-dates'], ['20261231999930_living_consent_history.sql', 'consent-history'], ['20261231999940_living_bill_basis_and_tanker_rates.sql', 'bill-basis-tanker-rates'], ['20261231999950_living_whole_months_and_safe_undo.sql', 'whole-months-safe-undo'], ['20261231999960_living_statement_cash_basis.sql', 'statement-cash-basis']]
  rec('THE STEPS OF THIS TEST REACH THE LAST PACKAGE OF THE MANIFEST', STEPS.map(([f]) => f).join() === files.slice(i6p + 1).join(), files.slice(i6p + 1).filter((f) => !STEPS.some(([x]) => x === f)).join())
  const before = (await U.query(`select (select count(*) from public.living_flats) f, (select count(*) from public.living_apartments) a`)).rows[0]
  // negative pre-checks at the 6p level: 6r and 6s need their predecessors
  const pre6r = (await U.query(sql('bank-reconciliation-pre-check.sql'))).rows, pre6s = (await U.query(sql('historical-reporting-pre-check.sql'))).rows
  rec('DEPENDENCY ORDER IS ENFORCED BY THE PRE-CHECKS: at the 6p level the 6q pre-check passes, but the 6r and 6s pre-checks FAIL (their predecessors are missing)', verdict((await U.query(sql('flat-configuration-onboarding-pre-check.sql'))).rows) === 'PASS' && verdict(pre6r) === 'FAIL' && verdict(pre6s) === 'FAIL', failing(pre6r) + ' // ' + failing(pre6s))
  const O = await createDb(BASE, 'upg_old'); await seed(O); for (let i = 0; i < i6p; i++) await O.query(readMigration(files[i]))
  rec('...and without 6p even the 6q pre-check FAILS', verdict((await O.query(sql('flat-configuration-onboarding-pre-check.sql'))).rows) === 'FAIL'); await O.end()
  for (const [f, slug] of STEPS) {
    const pre = (await U.query(sql(slug + '-pre-check.sql'))).rows
    await U.query(readMigration(f))
    const post = (await U.query(sql(slug + '-post-deploy-verification.sql'))).rows
    const again = (await U.query(sql(slug + '-pre-check.sql'))).rows
    rec(`UPGRADE STEP ${slug}: the pre-check passes, the package applies, its post-deploy verification passes, and the pre-check then FAILS (the package is already installed: no silent re-run)`, verdict(pre) === 'PASS' && verdict(post) === 'PASS' && verdict(again) === 'FAIL', failing(pre) + ' // ' + failing(post))
  }
  rec('AFTER THE INCREMENTAL UPGRADE THE CUMULATIVE VERIFICATION PASSES', verdict((await U.query(sql('cumulative-verification.sql'))).rows) === 'PASS', failing((await U.query(sql('cumulative-verification.sql'))).rows))
  const fa = (await F.query(FINGERPRINT)).rows, fb = (await U.query(FINGERPRINT)).rows
  const diff = []; const mb = new Map(fb.map((r) => [r.k + '|' + r.n, r.v])); for (const r of fa) { const key = r.k + '|' + r.n; if (!mb.has(key)) diff.push('only fresh: ' + key); else if (mb.get(key) !== r.v) diff.push('differs: ' + key); mb.delete(key) } for (const k of mb.keys()) diff.push('only upgraded: ' + k)
  rec(`THE UPGRADED DATABASE AND THE FRESH INSTALLATION HAVE THE SAME CATALOGUE (${fa.length} functions, relations, columns, indexes, triggers, policies, constraints and privileges compared)`, diff.length === 0 && fa.length > 500, diff.slice(0, 5).join(' ; ') + ' (' + diff.length + ')')
  await U.query('alter table public.biz_flat_config add column zz_tamper int'); await U.query(`grant execute on function public.biz_i_flat_basis(uuid, date) to authenticated`)
  const fc = (await U.query(FINGERPRINT)).rows; const m2 = new Map(fa.map((r) => [r.k + '|' + r.n, r.v])); let d2 = 0; for (const r of fc) { if (m2.get(r.k + '|' + r.n) !== r.v) d2++ }
  rec('THE COMPARISON CAN FAIL: an extra column and a client privilege on an internal helper in the upgraded database are both detected', d2 >= 2, 'differences found: ' + d2)
  await U.query('alter table public.biz_flat_config drop column zz_tamper'); await U.query(`revoke execute on function public.biz_i_flat_basis(uuid, date) from authenticated`)
  const after = (await U.query(`select (select count(*) from public.living_flats) f, (select count(*) from public.living_apartments) a, (select count(*) from public.biz_flat_config) cfg`)).rows[0]
  rec('DATA PRESENT BEFORE THE UPGRADE IS UNTOUCHED, and flats that were never billed get NO configuration row (nothing is inferred from the current area or the creation date)', before.f === after.f && before.a === after.a && Number(after.cfg) === 0, JSON.stringify({ before, after }))
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), passed: results.length - fails, total: results.length, results }, null, 2))
  await F.end(); await U.end(); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('FATAL', e); process.exit(2) })
