/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Version-aware cumulative verification (supabase/proposed/cumulative-verification.sql) on REAL local PostgreSQL, synthetic: it must PASS after each of the five packages applied in order, detect the right level,
// and FAIL when the schema is tampered with. It also shows WHY package 3's own verification cannot be reused after package 4. LOCAL ONLY.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/cumulative-verification-test.cjs [results.json]
const fs = require('fs'), path = require('path')
const { APPROVAL, ENTRY, WATER6, CYCLE, POLICY, REPORT, FACILITIES, TIMING, RESPONSIBILITY, COMPLETION, LIFECYCLE, createDb, MIGRATIONS, readMigration, repo } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const sql = (f) => fs.readFileSync(path.join(repo, 'supabase', 'proposed', f), 'utf8')
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 300))) }
const overall = (rows) => rows.find((r) => r.seq === 0).status
const failing = (rows) => rows.filter((r) => r.status === 'FAIL').map((r) => r.seq + ':' + r.detail).join(' | ')
;(async () => {
  const cum = sql('cumulative-verification.sql'); let last = null
  for (let n = 1; n <= 5; n++) {
    const c = await createDb(BASE, 'cumv' + n)
    await c.query(`insert into auth.users (id, email) values ('10000000-0000-4000-8000-000000000001','a@x.invalid')`)
    await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ('a0000000-0000-4000-8000-00000000000a','A','x','x','J1','10000000-0000-4000-8000-000000000001')`)
    await c.query(`insert into public.living_flats (id, apartment_id, flat_no) values ('f1000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-00000000000a','1')`)
    for (let i = 0; i < n; i++) await c.query(readMigration(MIGRATIONS[i]))
    const rows = (await c.query(cum)).rows
    rec(`LEVEL ${n}: cumulative verification passes and detects level ${n}`, overall(rows) === 'PASS' && /level=/.test(rows.find((r) => r.seq === 10).detail) && rows.find((r) => r.seq === 10).detail === 'level=' + n, failing(rows))
    if (n === 3) {
      const own = (await c.query(sql('business-post-deploy-verification.sql'))).rows
      rec('LEVEL 3: package 3\'s own verification passes at its own level', overall(own) === 'PASS', failing(own))
    }
    if (n === 4) {
      const own = (await c.query(sql('business-post-deploy-verification.sql'))).rows
      rec('LEVEL 4: package 3\'s own verification NO LONGER passes after package 4 (so it must not be reused; the cumulative verification replaces it)', overall(own) === 'FAIL', JSON.stringify(own.map((r) => r.status)))
      const pw = (await c.query(sql('payments-water-post-deploy-verification.sql'))).rows
      rec('LEVEL 4: package 4\'s own verification passes', overall(pw) === 'PASS', failing(pw))
    }
    if (n === 5) {
      const own6 = (await c.query(readMigration(APPROVAL)).then(() => 'applied'))
      const rows6 = (await c.query(cum)).rows
      rec('LEVEL 5 + package 6a: cumulative verification passes with the approval policy package installed (counts adjust by its 3 tables, 2 views, 3 functions, 6 triggers, 3 policies)', own6 === 'applied' && overall(rows6) === 'PASS', failing(rows6))
      await c.query(readMigration(ENTRY))
      const rows7 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a and 6b: cumulative verification passes with the expense entry package installed (counts adjust by its 3 tables, 3 views, 6 functions, 3 triggers, 3 policies; check 100 passes)', overall(rows7) === 'PASS' && rows7.find((r) => r.seq === 100).status === 'PASS', failing(rows7))
      await c.query(readMigration(WATER6))
      const rows8 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a, 6b and 6: cumulative verification passes with the water extensions package installed (counts adjust by its 8 tables, 9 views, 31 functions, 8 triggers, 8 policies; check 110 passes)', overall(rows8) === 'PASS' && rows8.find((r) => r.seq === 110).status === 'PASS', failing(rows8))
      await c.query(readMigration(CYCLE))
      const rows9 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a, 6b, 6 and 6c: cumulative verification passes with the cycle selection package installed (2 more functions; check 120 passes)', overall(rows9) === 'PASS' && rows9.find((r) => r.seq === 120).status === 'PASS', failing(rows9))
      await c.query(readMigration(POLICY))
      const rows10 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a, 6b, 6, 6c and 6d: cumulative verification passes with the maintenance policies package installed (2 tables, 3 views, 12 functions, 4 triggers, 2 policies more; check 130 passes)', overall(rows10) === 'PASS' && rows10.find((r) => r.seq === 130).status === 'PASS', failing(rows10))
      await c.query(readMigration(REPORT))
      const rows11 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a, 6b, 6, 6c, 6d and 6e: cumulative verification passes with the period report package installed (1 view and 4 functions more; check 140 passes)', overall(rows11) === 'PASS' && rows11.find((r) => r.seq === 140).status === 'PASS', failing(rows11))
      await c.query(readMigration(FACILITIES))
      const rows12 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6f: cumulative verification passes with the facilities and services package installed (2 tables, 2 views, 5 functions, 2 triggers, 2 policies more; check 150 passes)', overall(rows12) === 'PASS' && rows12.find((r) => r.seq === 150).status === 'PASS', failing(rows12))
      await c.query(readMigration(TIMING)); await c.query(readMigration(RESPONSIBILITY))
      const rows13 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6h: cumulative verification passes with the billing timing package (3 tables, 5 views, 9 functions, 5 triggers, 3 policies) and the responsibility and funding package (6 tables, 4 views, 12 functions, 6 triggers, 6 policies) installed; checks 160 and 170 pass', overall(rows13) === 'PASS' && rows13.find((r) => r.seq === 160).status === 'PASS' && rows13.find((r) => r.seq === 170).status === 'PASS', failing(rows13))
      await c.query(readMigration(COMPLETION))
      const rows14 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6i: cumulative verification passes with the billing timing completion package (6 tables, 5 views, 17 functions, 8 triggers, 6 policies more) installed; check 180 passes', overall(rows14) === 'PASS' && rows14.find((r) => r.seq === 180).status === 'PASS', failing(rows14))
      await c.query(readMigration(LIFECYCLE))
      const rows15 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6j: cumulative verification passes with the approval lifecycle package (14 tables, 2 views, 20 functions, 14 triggers, 14 policies) installed; check 190 passes', overall(rows15) === 'PASS' && rows15.find((r) => r.seq === 190).status === 'PASS', failing(rows15))
      await c.query(readMigration(require('./lib/pg-caller-client.cjs').BUDGET))
      const rows16 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6l: cumulative verification passes with the budget maintenance package (8 tables, 4 views, 13 functions, 9 triggers, 8 policies) installed; check 210 passes', overall(rows16) === 'PASS' && rows16.find((r) => r.seq === 210).status === 'PASS', failing(rows16))
      await c.query(readMigration(require('./lib/pg-caller-client.cjs').WATERCFG))
      const rows17 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6m: cumulative verification passes with the water configuration impact package (1 table, 1 view, 2 functions, 1 trigger, 1 policy) installed; check 220 passes', overall(rows17) === 'PASS' && rows17.find((r) => r.seq === 220).status === 'PASS', failing(rows17))
      const pkf = (k) => require('../../scripts/lib/migration-manifest.cjs').load().packages.find((p) => p.key === k).file
      await c.query(readMigration(pkf('6n')))
      const rows18 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6n: cumulative verification passes with the reading evidence package (4 tables, 5 views, 10 functions, 3 triggers, 4 policies) installed; check 230 passes', overall(rows18) === 'PASS' && rows18.find((r) => r.seq === 230).status === 'PASS', failing(rows18))
      await c.query(readMigration(pkf('6o')))
      const rows19 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6o: cumulative verification passes with the broken-meter lifecycle package (6 tables, 8 views, 19 functions, 6 triggers, 6 policies) installed; check 240 passes', overall(rows19) === 'PASS' && rows19.find((r) => r.seq === 240).status === 'PASS', failing(rows19))
      await c.query(readMigration(pkf('6p')))
      const rows20 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6p: cumulative verification passes with the monthly billing workspace package (7 tables, 6 views, 12 functions, 3 triggers, 0 policies) installed; check 250 passes', overall(rows20) === 'PASS' && rows20.find((r) => r.seq === 250).status === 'PASS', failing(rows20))
      await c.query(readMigration(pkf('6q')))
      const rows21 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6q: cumulative verification passes with the flat configuration and onboarding package (5 tables, 8 views, 10 functions) installed; check 260 passes', overall(rows21) === 'PASS' && rows21.find((r) => r.seq === 260).status === 'PASS', failing(rows21))
      await c.query(readMigration(pkf('6r')))
      const rows22 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6r: cumulative verification passes with the bank reconciliation package (5 tables, 7 views, 18 functions) installed; check 270 passes', overall(rows22) === 'PASS' && rows22.find((r) => r.seq === 270).status === 'PASS', failing(rows22))
      await c.query(readMigration(pkf('6s')))
      const rows23 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6s: cumulative verification passes with the historical reporting package (3 views, 6 functions) installed; check 280 passes', overall(rows23) === 'PASS' && rows23.find((r) => r.seq === 280).status === 'PASS', failing(rows23))
      await c.query(readMigration(pkf('6t')))
      const rows24 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6t: cumulative verification passes with the flat and water configuration approval package installed; check 290 passes', overall(rows24) === 'PASS' && rows24.find((r) => r.seq === 290).status === 'PASS', failing(rows24))
      await c.query(readMigration(pkf('6u')))
      const rows25 = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6u: cumulative verification passes with the cutover, opening balances and history package installed; check 300 passes', overall(rows25) === 'PASS' && rows25.find((r) => r.seq === 300).status === 'PASS', failing(rows25))
      await c.query(readMigration(pkf('6v')))
      const rows_6v = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6v: cumulative verification passes with the posting permissions package installed; check 310 passes', overall(rows_6v) === 'PASS' && rows_6v.find((r) => r.seq === 310).status === 'PASS', failing(rows_6v))
      await c.query(readMigration(pkf('6w')))
      const rows_6w = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6w: cumulative verification passes with the other income and transfers package installed; check 320 passes', overall(rows_6w) === 'PASS' && rows_6w.find((r) => r.seq === 320).status === 'PASS', failing(rows_6w))
      await c.query(readMigration(pkf('6x')))
      const rows_6x = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6x: cumulative verification passes with the receipts package installed; check 330 passes', overall(rows_6x) === 'PASS' && rows_6x.find((r) => r.seq === 330).status === 'PASS', failing(rows_6x))
      await c.query(readMigration(pkf('6y')))
      const rows_6y = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6y: cumulative verification passes with the approval governance package installed; check 350 passes', overall(rows_6y) === 'PASS' && rows_6y.find((r) => r.seq === 350).status === 'PASS', failing(rows_6y))
      await c.query(readMigration(pkf('6z')))
      const rows_6z = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 6z: cumulative verification passes with the independent opening-balance reviewer package installed; check 360 passes', overall(rows_6z) === 'PASS' && rows_6z.find((r) => r.seq === 360).status === 'PASS', failing(rows_6z))
      await c.query(readMigration(pkf('7a')))
      const rows_7a = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7a: cumulative verification passes with the refundable deposits package installed; check 370 passes', overall(rows_7a) === 'PASS' && rows_7a.find((r) => r.seq === 370).status === 'PASS', failing(rows_7a))
      await c.query(readMigration(pkf('7b')))
      const rows_7b = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7b: cumulative verification passes with the flat money summary package installed; check 380 passes', overall(rows_7b) === 'PASS' && rows_7b.find((r) => r.seq === 380).status === 'PASS', failing(rows_7b))
      await c.query(readMigration(pkf('7c')))
      const rows_7c = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7c: cumulative verification passes with the advance transfer between flats package installed; check 390 passes', overall(rows_7c) === 'PASS' && rows_7c.find((r) => r.seq === 390).status === 'PASS', failing(rows_7c))
      await c.query(readMigration(pkf('7d')))
      const rows_7d = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7d: cumulative verification passes with the financial controls package installed; check 400 passes', overall(rows_7d) === 'PASS' && rows_7d.find((r) => r.seq === 400).status === 'PASS', failing(rows_7d))
      await c.query(readMigration(pkf('7e')))
      const rows_7e = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7e: cumulative verification passes with the automatic bill adjustment package installed; check 410 passes', overall(rows_7e) === 'PASS' && rows_7e.find((r) => r.seq === 410).status === 'PASS', failing(rows_7e))
      await c.query(readMigration(pkf('7f')))
      const rows_7f = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7f: cumulative verification passes with the late payment charges package installed; check 420 passes', overall(rows_7f) === 'PASS' && rows_7f.find((r) => r.seq === 420).status === 'PASS', failing(rows_7f))
      await c.query(readMigration(pkf('7g')))
      const rows_7g = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7g: cumulative verification passes with the payment settlement package installed; check 430 passes', overall(rows_7g) === 'PASS' && rows_7g.find((r) => r.seq === 430).status === 'PASS', failing(rows_7g))
      await c.query(readMigration(pkf('7h')))
      const rows_7h = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7h: cumulative verification passes with the adjustment preview and registration package installed; check 440 passes', overall(rows_7h) === 'PASS' && rows_7h.find((r) => r.seq === 440).status === 'PASS', failing(rows_7h))
      for (const k of ['7i', '7j', '7k', '7l', '7m']) await c.query(readMigration(pkf(k)))
      const rows_7m = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7m: cumulative verification passes; check 490 (role times) passes', overall(rows_7m) === 'PASS' && rows_7m.find((r) => r.seq === 490).status === 'PASS', failing(rows_7m))
      await c.query(readMigration(pkf('7n')))
      const rows_7n = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7n: cumulative verification passes; check 500 (payment lines and existence answers) passes', overall(rows_7n) === 'PASS' && rows_7n.find((r) => r.seq === 500).status === 'PASS', failing(rows_7n))
      await c.query(readMigration(pkf('7o')))
      const rows_7o = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7o: cumulative verification passes; check 510 (earlier-record protection) passes', overall(rows_7o) === 'PASS' && rows_7o.find((r) => r.seq === 510).status === 'PASS', failing(rows_7o))
      await c.query(readMigration(pkf('7p')))
      const rows_7p = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7p: cumulative verification passes; check 520 (payment reversal) passes', overall(rows_7p) === 'PASS' && rows_7p.find((r) => r.seq === 520).status === 'PASS', failing(rows_7p))
      await c.query(readMigration(pkf('7q')))
      const rows_7q = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7q: cumulative verification passes; check 530 (apartment-local dates) passes', overall(rows_7q) === 'PASS' && rows_7q.find((r) => r.seq === 530).status === 'PASS', failing(rows_7q))
      await c.query(readMigration(pkf('7r')))
      const rows_7r = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7r: cumulative verification passes; check 540 (consent history) passes', overall(rows_7r) === 'PASS' && rows_7r.find((r) => r.seq === 540).status === 'PASS', failing(rows_7r))
      await c.query(readMigration(pkf('7s')))
      const rows_7s = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7s: cumulative verification passes; check 550 (bill basis and tanker rates) passes', overall(rows_7s) === 'PASS' && rows_7s.find((r) => r.seq === 550).status === 'PASS', failing(rows_7s))
      await c.query(readMigration(pkf('7t')))
      const rows_7t = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7t: cumulative verification passes; check 560 (whole months, safe undo, receipt numbers, water settings) passes', overall(rows_7t) === 'PASS' && rows_7t.find((r) => r.seq === 560).status === 'PASS', failing(rows_7t))
      await c.query(readMigration(pkf('7u')))
      const rows_7u = (await c.query(cum)).rows
      rec('LEVEL 5 + packages 6a to 7u: cumulative verification passes; check 570 (statement cash basis) passes', overall(rows_7u) === 'PASS' && rows_7u.find((r) => r.seq === 570).status === 'PASS', failing(rows_7u))
      last = c
    } else await c.end()
  }
  // tampering must be detected
  const t = async (label, stmt) => { await last.query('begin'); try { await last.query(stmt); rec(`TAMPER: ${label} is detected`, overall((await last.query(cum)).rows) === 'FAIL', 'not detected') } catch (e) { rec(`TAMPER: ${label} (statement failed: ${e.message.slice(0, 60)})`, false, e.message) } await last.query('rollback') }
  await t('a payment reversal that forgets the reallocations', `do $x$ declare d text := pg_get_functiondef('public.biz_i_reverse_resident_payment_exec(uuid,text,text,date)'::regprocedure); begin execute replace(d, 'v_moves := public.biz_i_reverse_payment_moves(p.id, p_date, p_reason);', 'v_moves := 0;'); end $x$`)
  await t('a client-callable reversal helper', 'grant execute on function public.biz_i_reverse_payment_moves(uuid, date, text) to authenticated')
  await t('a function that reads the UTC day again', `do $x$ declare d text := pg_get_functiondef('public.biz_water_bulk_readings(uuid,date,jsonb,boolean,boolean)'::regprocedure); begin execute replace(d, 'public.fnd_local_today(p_apartment)', 'current_date'); end $x$`)
  await t('a clock that is not the real one', `create or replace function public.fnd_now() returns timestamptz language sql stable as $x$ select '2026-01-01 00:00+00'::timestamptz $x$`)
  await t('the emergency switch of the consent history left on', readMigration('consent-history-forward-recovery.sql').replace(/^begin;/m, '').replace(/commit;\s*$/, ''))
  await t('the protection of recorded consents switched off', 'alter table public.living_consents disable trigger living_consents_immutable')
  await t('the emergency switch of package 7t left on', readMigration('whole-months-safe-undo-forward-recovery.sql').replace(/^begin;/m, '').replace(/commit;\s*$/, ''))
  await t('the emergency switch of package 7u left on', readMigration('statement-cash-basis-forward-recovery.sql').replace(/^begin;/m, '').replace(/commit;\s*$/, ''))
  await t('a hold on earlier statements that can be avoided', 'alter table public.living_apartments disable trigger living_opening_cash_hold')
  await t('a repayment without its limit', 'alter table public.living_reimbursement_settlements disable trigger living_repayment_limit')
  await t('a write right on the details of statements', 'grant update on public.living_statement_details to authenticated')
  await t('a billing period that may start on any day again', 'alter table public.living_maintenance_months disable trigger living_records_period')
  await t('an advance that may become negative again', 'alter table public.living_flat_ledger disable trigger living_records_negative')
  await t('receipt numbers given by the caller again', 'alter table public.living_payments disable trigger living_receipt_number')
  await t('a write right on the receipt counters', 'grant update on public.living_receipt_counters to authenticated')
  await t('the emergency switch of the tanker rates left on', readMigration('bill-basis-tanker-rates-forward-recovery.sql').replace(/^begin;/m, '').replace(/commit;\s*$/, ''))
  await t('a write right on the kept divisions of past months', 'grant update on public.living_period_bill_basis to authenticated')
  await t('a publication that no longer needs the tanker rates', 'alter table public.living_maintenance_months disable trigger living_records_rates')
  await t('a write right on the consent history', 'grant insert on public.living_consents to authenticated')
  await t('a changed checksum of a legal text', `alter table public.living_legal_documents disable trigger user; update public.living_legal_documents set sha256 = repeat('0', 64) where document = 'terms_of_use'; alter table public.living_legal_documents enable trigger user`)
  await t('the consent columns of a membership no longer guarded', 'drop trigger living_memberships_consent on public.living_memberships')
  await t('everyone can read every consent', 'alter table public.living_consents disable row level security')
  await t('the emergency switch to the UTC day left on', readMigration('local-dates-forward-recovery.sql').replace(/^begin;/m, '').replace(/commit;\s*$/, ''))
  await t('a client-callable fnd_local_today', 'grant execute on function public.fnd_local_today(uuid) to authenticated')
  await t('a membership without the day trigger', 'alter table public.fnd_memberships disable trigger a_fnd_local_day')
  await t('a missing guard on the published statements', 'drop trigger living_records_guard on public.living_financial_statements')
  await t('a switched-off guard on the expenses', 'alter table public.living_expenses disable trigger living_records_guard')
  await t('the one-answer rule switched off', 'create or replace function public.fnd_i_known(p_apartment uuid) returns void language plpgsql stable security definer set search_path = \'\' as $x$ begin return; end $x$')
  await t('the payment list put back to the version without the advance', fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', 'proposed', 'payment-lines-forward-recovery.sql'), 'utf8').match(/create or replace view[\s\S]*?fnd_my_flat_ids\(rp\.apartment_id\)\);/)[0])
  await t('a table without row-level security', 'alter table public.biz_expenses disable row level security')
  await t('a client write privilege', 'grant insert on public.biz_expenses to authenticated')
  await t('anon access to a view', 'grant select on public.biz_v_common_expenditure to anon')
  await t('a client-callable internal helper', 'grant execute on function public.biz_i_bill_paid(uuid) to authenticated')
  await t('a client write privilege on the flat configuration history', 'grant insert on public.biz_flat_config to authenticated')
  await t('a client-callable bank matching helper', 'grant execute on function public.biz_i_bank_reconcile(uuid, uuid, date, numeric) to authenticated')
  await t('a missing bank sign-off function', 'drop function public.biz_bank_signoff(uuid, uuid, date, text, numeric, text, boolean)')
  await t('anon access to the bank lines view', 'grant select on public.biz_v_bank_lines to anon')
  await t('a missing approval policy function', 'drop function public.biz_set_approval_policy(uuid, text, numeric, text)')
  await t('a missing readiness function', 'drop function public.biz_maintenance_readiness(uuid, date)')
  await t('a missing expense entry function', 'drop function public.biz_correct_expense(uuid, text, numeric, text, text, date)')
  await t('a missing water extensions function', 'drop function public.biz_water_map_meter(uuid, date, uuid, text)')
  await t('a client-callable legacy water preparation', 'grant execute on function public.biz_i_water_prepare_legacy(uuid) to authenticated')
  await t('a missing cycle selection function', 'drop function public.biz_expense_cycle_for(uuid, date)')
  await t('an unguarded billing field on flats', 'drop trigger living_flats_billing_guard on public.living_flats')
  await t('a missing legacy freeze', 'drop trigger living_legacy_freeze on public.living_payments')
  await t('a disabled opening-balance ledger guard', 'alter table public.fnd_ledger_transactions disable trigger biz_opening_ledger_guard')
  await t('a client-callable opening seed', 'grant execute on function public.biz_i_opening_seed(uuid) to authenticated')
  await t('a low-level posting function given back to clients', 'grant execute on function public.fnd_post_reversal(uuid,text,uuid,date,text) to authenticated')
  await t('a role check that reads the UTC date again', "create or replace function public.fnd_has_role(p_apartment uuid, p_roles text[]) returns boolean language sql stable security definer set search_path = '' as 'select exists (select 1 from public.fnd_management_roles r where r.valid_during @> current_date)'")
  await t('a missing role period trigger', 'alter table public.fnd_management_roles disable trigger fnd_management_roles_period')
  await t('a client-callable income poster', 'grant execute on function public.biz_i_money_post(uuid) to authenticated')
  await t('a missing receipt guard', 'drop trigger biz_receipts_immutable on public.biz_receipts')
  await t('a disabled entry guard', 'alter table public.biz_money_entries disable trigger biz_money_entries_guard')
  await t('a client-callable configuration installer', 'grant execute on function public.biz_i_config_install(uuid) to authenticated')
  await t('a missing facilities function', 'drop function public.biz_add_custom_facility(uuid, text, text, text)')
  await t('a client write privilege on the facility register', 'grant insert on public.biz_facilities to authenticated')
  await t('a facility table gaining a reference to a money table', 'alter table public.biz_facilities add column expense_id uuid references public.biz_expenses (id)')
  await t('a missing due-date extension function', 'drop function public.biz_extend_due_date(uuid, date, text) cascade')
  await t('a dropped publication trigger', 'drop trigger biz_timing_published_effects on public.biz_maint_periods')
  await t('a client write privilege on the billed-service register', 'grant insert on public.biz_billed_service to authenticated')
  await t('a missing responsibility function', 'drop function public.biz_set_expense_responsibility(uuid, text, uuid[], uuid[], text)')
  await t('a dropped water-link guard', 'drop trigger biz_water_link_pool_guard on public.biz_water_expense_links')
  await t('a missing period report function', 'drop function public.biz_period_financial_report(uuid, date) cascade')
  await t('a client-callable internal report function', 'grant execute on function public.biz_i_period_financial_report(uuid, date) to authenticated')
  await t('a missing maintenance policy function', 'drop function public.biz_set_maintenance_policy(uuid, date, text, numeric, numeric, jsonb, numeric, text, boolean, integer, text)')
  await t('a client-callable policy arithmetic helper', 'grant execute on function public.biz_i_charge_amounts(text, numeric, jsonb, text, uuid[], numeric[], text[], integer) to authenticated')
  await t('a client write privilege on the policy table', 'grant insert on public.biz_maintenance_policies to authenticated')
  await t('a loosened document storage policy (an update policy added)', "create policy biz_expense_documents_update on storage.objects for update to authenticated using (bucket_id = 'expense-documents')")
  await t('a dropped view', 'drop view public.biz_v_period_bill_preview')
  await t('a loosened function search_path', 'alter function public.biz_pay_expense(uuid, text, date, numeric, text) reset search_path')
  await t('anon execute on a function', 'grant execute on function public.biz_water_readiness(uuid, date) to anon')
  await last.end()
  const a = new (require('pg').Client)({ connectionString: BASE }); await a.connect(); for (let n = 1; n <= 5; n++) await a.query(`drop database if exists cumv${n} with (force)`); await a.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
