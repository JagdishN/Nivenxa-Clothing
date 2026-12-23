/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// RE-01 to RE-06 and RE-17 (19 Dec 2026): package 7o on REAL local PostgreSQL with the whole release stack. The calls below are what an application would send after a FAILED READ (it believes the month
// is open, the readings are complete, there are no reimbursements, the totals are zero). Each is tried before 7o (it goes through: the defect) and after it (refused, nothing written).
// LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-earlier-record-protection-test.cjs [results.json]
const fs = require('fs'), path = require('path')
const { Client } = require('pg')
const { createDb, MIGRATIONS, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL, DB = 'nivenxa_earlier_records'
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
if (manifest.verify().length) { console.error('the migration manifest does not verify: ' + manifest.verify().join('; ')); process.exit(3) }
const results = []; let fails = 0, c
const J = JSON.stringify
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: typeof detail === 'string' ? detail : J(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(typeof detail === 'string' ? detail : J(detail)).slice(0, 900))) }
const SUP = path.join(__dirname, '..', '..', 'supabase'), readRepo = (f) => fs.readFileSync(path.join(SUP, f), 'utf8').replace(/\r/g, '')
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const PRE = ['migrations/20261203100000_d1_security_containment.sql', 'migrations/20261203110000_chess_ai_usage_controls.sql', 'proposed/20261203120000_living_nxp018_authorization_fix.sql',
  'proposed/20261205100000_living_nxp020_023_authorization_hardening.sql', 'proposed/20261208100000_living_recovery_atomic_publication.sql', 'proposed/20261209100000_living_legacy_privilege_hardening.sql']
const uid = (n) => `7e000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const U = { admin: uid(1), treas: uid(2), owner: uid(3), other: uid(4) }, A = uid(100), B = uid(101)
const FL = { 101: uid(201), 102: uid(202), 103: uid(203), COMMON: uid(204), MERGED: uid(205), B1: uid(206) }
const S = async (sql, p = []) => (await c.query(sql, p)).rows
const begin = async (k, u) => { await k.query('begin'); await k.query('set local role authenticated'); await k.query(`select set_config('request.jwt.claim.sub', $1, true)`, [u]) }
/** one statement as a signed-in person, committed; returns rows or throws */
const as = async (u, sql, p = []) => { await begin(c, u); try { const r = await c.query(sql, p); await c.query('commit'); return r.rows } catch (e) { await c.query('rollback'); throw e } }
/** tries it and takes it back: 'OK <rows>' or the code and message */
const attempt = async (u, sql, p = []) => { await begin(c, u); try { const r = await c.query(sql, p); return 'OK ' + r.rowCount } catch (e) { return `${e.code} ${e.message}` } finally { await c.query('rollback') } }
const codeOf = async (u, sql, p = []) => { try { await as(u, sql, p); return 'OK' } catch (e) { return e.code } }
const TABLES = ['maintenance_months', 'flat_ledger', 'advance_transfers', 'water_readings', 'water_bill_snapshots', 'water_supply_costs', 'reimbursement_settlements', 'financial_statements', 'payments', 'expenses', 'expense_categories'].map((t) => 'living_' + t)
const fp = async () => { const h = []; for (const t of TABLES) h.push((await S(`select md5(coalesce(string_agg(x::text, '|' order by x.id), '')) h from public.${t} x`))[0].h); return J(h) }
const CLOSED = /^55000 this month is closed/
const failOn = (when, table, extra = '') => c.query(`create trigger zz_fail before ${when} on public.${table} for each row ${extra} execute function public.zz_fail()`)
const unfail = (table) => c.query(`drop trigger zz_fail on public.${table}`)

;(async () => {
  c = await createDb(BASE, DB)
  try {
    await c.query('grant select, insert, update, delete on storage.objects to anon, authenticated')
    for (const f of PRE) await c.query(readRepo(f))
    for (const m of MIGRATIONS) await c.query(readMigration(m))
    const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7o')
    rec('the manifest has package 7o right after 7n', at > 0 && pk[at - 1].key === '7n')
    for (const p of pk.slice(0, at)) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
    for (const [k, id] of Object.entries(U)) await c.query('insert into auth.users (id, email) values ($1,$2)', [id, `${k}@example.invalid`])
    for (const [id, n, u] of [[A, 'Earlier Court', U.admin], [B, 'Other', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by, opening_cash_balance) values ($1,$2,'x','x',$3,$4,1000)`, [id, n, 'J' + n.slice(0, 5), u])
    for (const [n, id] of Object.entries(FL)) await c.query('insert into public.living_flats (id, apartment_id, flat_no, sq_ft, excluded_from_billing, merged_into_flat_id) values ($1,$2,$3,1000,$4,$5)', [id, n === 'B1' ? B : A, n, n === 'COMMON', n === 'MERGED' ? FL[101] : null])
    for (const [u, ap, r, f] of [[U.admin, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner, A, 'owner', FL[101]], [U.other, B, 'admin', null]]) await c.query('insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)', [u, ap, r, f])
    // September is published and closed by a statement; October is published and open; November is a draft (the current period; its end is past, so its own month counts)
    const month = async (m, e, st) => (await S(`insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, created_by) values ($1,$2,$3,'[{"description":"Guard","amount":3000,"comment":"","category":""}]',$4,$5) returning id`, [A, m, e, st, U.admin]))[0].id
    const SEP = await month('2026-09-01', '2026-09-30', 'published'), OCT = await month('2026-10-01', '2026-10-31', 'published'), NOV = await month('2026-11-01', '2026-11-30', 'draft')
    const led = async (m, f, adv, due) => (await S('insert into public.living_flat_ledger (apartment_id, maintenance_month_id, flat_id, advance_payment, previous_due) values ($1,$2,$3,$4,$5) returning id', [A, m, f, adv, due]))[0].id
    const LSEP = await led(SEP, FL[101], 500, 0); await led(OCT, FL[101], 400, 0); await led(OCT, FL[102], 0, 250); await led(NOV, FL[101], 700, 0)
    const read = async (m, f, p, q) => (await S('insert into public.living_water_readings (apartment_id, flat_id, month, previous_reading, current_reading) values ($1,$2,$3,$4,$5) returning id', [A, f, m, p, q]))[0].id
    const RSEP = await read('2026-09-01', FL[101], 0, 4000), ROCT = await read('2026-10-01', FL[101], 4000, 9000)
    await read('2026-11-01', FL[101], 9000, 12000); await read('2026-11-01', FL[102], 0, 2000)
    const cost = async (m) => (await S('insert into public.living_water_supply_costs (apartment_id, month, small_tanker_count, majeera_amount) values ($1,$2,4,500) returning id', [A, m]))[0].id
    const CSEP = await cost('2026-09-01'); await cost('2026-10-01')
    const SSEP = (await S(`insert into public.living_water_bill_snapshots (apartment_id, flat_id, month, consumption_liters, base_rate_per_1000l, billing_method, computed_charge, manual_adjustment, final_charge) values ($1,$2,'2026-09-01',4000,30,'standard',120,0,120) returning id`, [A, FL[101]]))[0].id
    const pay = (m, f, a, d, meth = 'upi') => c.query('insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, payment_date, method, recorded_by) values ($1,$2,$3,$4,$5,$6,$7)', [A, m, f, a, d, meth, U.admin])
    await pay(SEP, FL[101], 1000, '2026-09-10'); await pay(SEP, FL[102], 900.5, '2026-09-12'); await pay(SEP, FL[101], 500, '2026-09-10', 'advance'); await pay(OCT, FL[101], 1200, '2026-10-10')
    const exp = async (m, a, x = {}) => (await S(`insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, description, amount, method, recorded_by, paid_by, resident_flat_id, source, carry_forward_months, carry_forward_remaining, category, created_at)
      values ($1,$2,'2026-09-15','thing',$3,'cash',$4,$5,$6,$7,$8,$9,$10,coalesce($11::timestamptz, now())) returning id`, [A, m, a, U.admin, x.by ?? 'association', x.flat ?? null, x.source ?? 'manual', x.n ?? null, x.rem ?? null, x.cat ?? null, x.at ?? null]))[0].id
    const ESEP = await exp(SEP, 400, { at: '2026-09-15' }), EREIMB = await exp(OCT, 600, { by: 'resident', flat: FL[101] }), ESPLIT = await exp(OCT, 900, { n: 3, rem: 2 }), EBILLED = await exp(OCT, 80, { n: 1 }), ESYNC = await exp(OCT, 70, { source: 'water_sync' }), EPLAIN = await exp(OCT, 50, { n: 1, rem: 1 })
    const set = async (m, e, t, a, note) => (await S('insert into public.living_reimbursement_settlements (apartment_id, expense_id, flat_id, settlement_type, amount, maintenance_month_id, note, settled_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id', [A, e, FL[101], t, a, m, note ?? null, U.admin]))[0].id
    const ZCASH = await set(SEP, EREIMB, 'cash', 100), ZSEP = await set(SEP, EREIMB, 'bill_adjustment', 50, '[auto-net] x'), ZOCT = await set(OCT, EREIMB, 'bill_adjustment', 60, '[auto-net]'), ZFIX = await set(OCT, EREIMB, 'bill_adjustment', 70)
    const TSEP = (await S('insert into public.living_advance_transfers (apartment_id, maintenance_month_id, from_flat_id, to_flat_id, amount, transferred_by) values ($1,$2,$3,$4,10,$5) returning id', [A, SEP, FL[101], FL[102], U.admin]))[0].id
    const CAT = (await S(`insert into public.living_expense_categories (name, apartment_id, created_by) values ('Lift',$1,$2) returning id`, [A, U.admin]))[0].id; await exp(OCT, 11, { cat: 'Lift' }); await exp(OCT, 12, { cat: 'Lift' })
    // September: opening 1,000; collections 1,900.50 (the 'advance' row is not cash); expenses 400; cash reimbursements 100; closing 2,400.50. October: 1,200 in, 1,723 out, closing 1,877.50
    const ST = 'insert into public.living_financial_statements (apartment_id, maintenance_month_id, opening_balance, collections, expenses, closing_balance, outstanding_dues, published_by) values ($1,$2,$3,$4,$5,$6,0,$7)'
    const SSTMT = (await S(ST + ' returning id', [A, SEP, 1000, 1900.5, 400, 2400.5, U.admin]))[0].id

    // ── the writes an application sends when its check could not be read ──
    const W = {
      'RE-01 change the bill lines of a closed month': [U.treas, `update public.living_maintenance_months set line_items = '[]' where id = '${SEP}'`],
      'RE-01 move the dates of a closed month': [U.treas, `update public.living_maintenance_months set month = '2026-09-02' where id = '${SEP}'`],
      'RE-01 delete a closed month': [U.treas, `delete from public.living_maintenance_months where id = '${SEP}'`],
      'RE-01 change dues and advance in a closed month': [U.treas, `update public.living_flat_ledger set advance_payment = 0 where id = '${LSEP}'`],
      'RE-01 add a ledger row to a closed month': [U.treas, `insert into public.living_flat_ledger (apartment_id, maintenance_month_id, flat_id, late_fee) values ('${A}','${SEP}','${FL[102]}',50)`],
      'RE-01 move a ledger row out of a closed month': [U.treas, `update public.living_flat_ledger set maintenance_month_id = '${NOV}', flat_id = '${FL[103]}' where id = '${LSEP}'`],
      'RE-01 log a transfer in a closed month': [U.treas, `insert into public.living_advance_transfers (apartment_id, maintenance_month_id, from_flat_id, to_flat_id, amount) values ('${A}','${SEP}','${FL[101]}','${FL[102]}',5)`],
      'RE-01 remove a transfer of a closed month': [U.treas, `delete from public.living_advance_transfers where id = '${TSEP}'`],
      'RE-01 change a reading of a closed month': [U.admin, `update public.living_water_readings set current_reading = 1 where id = '${RSEP}'`],
      'RE-01 add a reading to a closed month': [U.admin, `insert into public.living_water_readings (apartment_id, flat_id, month, previous_reading, current_reading) values ('${A}','${FL[102]}','2026-09-01',0,1)`],
      'RE-01 change the water costs of a closed month': [U.admin, `update public.living_water_supply_costs set small_tanker_count = 9 where id = '${CSEP}'`],
      'RE-01 correct the water charge of a closed month': [U.admin, `update public.living_water_bill_snapshots set manual_adjustment = -20, final_charge = 100 where id = '${SSEP}'`],
      'RE-01 adjust a reimbursement against a closed month': [U.treas, `insert into public.living_reimbursement_settlements (apartment_id, expense_id, flat_id, settlement_type, amount, maintenance_month_id, settled_by) values ('${A}','${EREIMB}','${FL[101]}','bill_adjustment',5,'${SEP}','${U.treas}')`],
      'RE-01 change an automatic bill adjustment of a closed month': [U.treas, `update public.living_reimbursement_settlements set amount = 1 where id = '${ZSEP}'`],
    }
    const STATEMENT = {
      'RE-04 publish a statement with no payments and no expenses (both reads failed)': [U.treas, ST, [A, OCT, 2400.5, 0, 0, 2400.5, U.treas]],
      'RE-04 publish a statement whose opening balance left out the earlier month': [U.treas, ST, [A, OCT, 1000, 1200, 1723, 477, U.treas]],
      'RE-04 publish a statement for a month that is still a draft': [U.treas, ST, [A, NOV, 0, 0, 0, 0, U.treas]],
      'RE-04 change a published statement': [U.treas, `update public.living_financial_statements set closing_balance = 0 where id = '${SSTMT}'`],
      'RE-04 remove a published statement (the month would open again)': [U.treas, `delete from public.living_financial_statements where id = '${SSTMT}'`],
    }
    const EXPENSE = {
      'RE-06 delete an expense that has reimbursements': [U.treas, `delete from public.living_expenses where id = '${EREIMB}'`],
      'RE-06 delete an expense with billed instalments': [U.treas, `delete from public.living_expenses where id = '${ESPLIT}'`],
      'RE-06 delete an expense already added to a bill': [U.treas, `delete from public.living_expenses where id = '${EBILLED}'`],
      'RE-06 delete an expense taken over from the water records': [U.treas, `delete from public.living_expenses where id = '${ESYNC}'`],
      'RE-06 delete an expense of a published statement': [U.treas, `delete from public.living_expenses where id = '${ESEP}'`],
      'RE-06 delete a reimbursement': [U.treas, `delete from public.living_reimbursement_settlements where id = '${ZCASH}'`],
      'RE-06 change a fixed reimbursement': [U.treas, `update public.living_reimbursement_settlements set amount = 1 where id = '${ZFIX}'`],
    }
    // 103 has no reading for November: the application would have blocked it, but believed there were no flats
    const PUB = [U.treas, `select public.living_publish_period('${NOV}')`], all = { ...W, ...STATEMENT, ...EXPENSE, 'RE-02 publish a bill while a flat has no water readings': PUB }
    const b4 = {}; for (const [k, v] of Object.entries(all)) b4[k] = await attempt(...v)
    rec(`BEFORE 7o: the database lets all ${Object.keys(all).length} of them through`, Object.values(b4).every((x) => /^OK [1-9]/.test(x)), b4)
    await begin(c, U.treas); await c.query(`delete from public.living_expenses where id = '${EREIMB}'`); await c.query('reset role')
    rec('BEFORE 7o: deleting the expense takes its 4 reimbursement records with it', (await S('select count(*)::int n from public.living_reimbursement_settlements where expense_id = $1', [EREIMB]))[0].n === 0); await c.query('rollback')

    const f0 = await fp(), pre = await S(readRepo('proposed/earlier-record-protection-pre-check.sql'))
    rec('PRE-CHECK passes', pre[0].status === 'PASS', pre.filter((x) => x.status === 'FAIL'))
    await c.query(readMigration(pk[at].file))
    const V = readRepo('proposed/earlier-record-protection-post-deploy-verification.sql'); let ver = await S(V)
    rec('VERIFICATION passes after 7o', ver[0].status === 'PASS', ver.filter((x) => x.status === 'FAIL'))
    rec('installing 7o changes no record', await fp() === f0)

    const want = (k) => (k in W ? CLOSED : k in STATEMENT ? /^55000 (a published financial|the statement does not agree|a statement needs)/ : /^55000 /)
    for (const [k, v] of Object.entries(all)) { const r = await attempt(...v); rec('AFTER 7o refused: ' + k, want(k).test(r), r) }
    const named = await attempt(...PUB); rec('RE-02 the refusal names the flats, and only the billed ones (not the common meter or the merged flat)', named.endsWith('incomplete for: 103'), named)
    rec('no refused change left anything behind', await fp() === f0)

    // ── what must keep working ──
    const OK = {
      'a late payment for a closed month': [U.treas, `insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, payment_date, method, recorded_by) values ('${A}','${SEP}','${FL[102]}',100,'2026-11-02','upi','${U.treas}')`],
      'an expense recorded while the current month is closed': [U.treas, `insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, description, amount, method, recorded_by) values ('${A}','${SEP}','2026-11-02','late bill',10,'cash','${U.treas}')`],
      'a cash reimbursement while the month is closed': [U.treas, `insert into public.living_reimbursement_settlements (apartment_id, expense_id, flat_id, settlement_type, amount, maintenance_month_id, settled_by) values ('${A}','${EREIMB}','${FL[101]}','cash',5,'${SEP}','${U.treas}')`],
      'answering a dispute about a closed month (the figures stay)': [U.admin, `update public.living_water_readings set dispute = '{"status":"resolved"}', updated_at = now() where id = '${RSEP}'`],
      'the carried water cost of a closed month is filled in once': [U.admin, `update public.living_water_supply_costs set carried_gap = 12.5 where id = '${CSEP}'`],
      'the stored copy of a closed month\'s water charge is written': [U.admin, `insert into public.living_water_bill_snapshots (apartment_id, flat_id, month, base_rate_per_1000l, billing_method, computed_charge, manual_adjustment, final_charge) values ('${A}','${FL[102]}','2026-09-01',30,'standard',0,0,0)`],
      'a reading of an open month': [U.admin, `update public.living_water_readings set current_reading = 9100 where id = '${ROCT}'`],
      'the automatic bill adjustment of an open month follows the bill': [U.treas, `update public.living_reimbursement_settlements set amount = 61 where id = '${ZOCT}'`],
      'deleting a new expense nothing refers to': [U.treas, `delete from public.living_expenses where id = '${EPLAIN}'`],
      'reversing an expense with reimbursements': [U.treas, `update public.living_expenses set voided_at = now(), voided_by = '${U.treas}', void_reason = 'x' where id = '${EREIMB}'`],
      'publishing a correct statement': [U.treas, ST, [A, OCT, 2400.5, 1200, 1723, 1877.5, U.treas]],
    }
    for (const [k, v] of Object.entries(OK)) { const r = await attempt(...v); rec('STILL WORKS: ' + k, /^OK 1/.test(r), r) }
    await begin(c, U.admin); await c.query(`update public.living_water_supply_costs set carried_gap = 12.5 where id = '${CSEP}'`); let e = null; try { await c.query(`update public.living_water_supply_costs set carried_gap = 0 where id = '${CSEP}'`) } catch (x) { e = x } await c.query('rollback')
    rec('RE-03 a carried water cost of a closed month, once stored, cannot be replaced', e?.code === '55000', e?.message)
    rec('an automatic adjustment cannot be turned into another one', /^55000/.test(await attempt(U.treas, `update public.living_reimbursement_settlements set flat_id = '${FL[102]}' where id = '${ZOCT}'`)))

    // ── one transaction each ──
    const SP = (lines, prior, l, s = '2026-12-01', en = '2026-12-31') => ['select public.living_start_period($1,$2,$3,$4::jsonb,$5,$6::jsonb) r', [A, s, en, J(lines), prior, J(l)]]
    const L3 = [{ flat: FL[101], previous_due: 0, advance: 300 }, { flat: FL[102], previous_due: 120.5, advance: 0 }, { flat: FL[103], previous_due: 0, advance: 0 }], LN = [{ description: 'Guard', amount: 3000, comment: '', category: '' }]
    let f1 = await fp(), r
    r = await attempt(U.treas, ...SP(LN, NOV, L3.slice(0, 2))); rec('RE-05 START: a list that leaves out a flat is refused and names it', /^22023 the amounts to carry forward are incomplete for: 103$/.test(r), r)
    r = await attempt(U.treas, ...SP(LN, NOV, [])); rec('RE-05 START: an empty list (nothing could be read) is refused', /^22023 .*101, 102, 103$/.test(r), r)
    r = await attempt(U.treas, ...SP(LN, null, [])); rec('RE-05 START: believing there is no earlier period (that read failed) is refused', /^55000 another billing period/.test(r), r)
    r = [await attempt(U.owner, ...SP(LN, NOV, L3)), await attempt(U.other, ...SP(LN, NOV, L3))]; rec('START: a resident and the administrator of another apartment are refused', /^42501/.test(r[0]) && /^(42501|55000)/.test(r[1]), r)
    rec('START: nothing was written by the refused attempts', await fp() === f1)
    await as(U.treas, ...SP(LN, NOV, L3))
    const DEC = (await S(`select id, created_by, recovery_consumption rc from public.living_maintenance_months where month = '2026-12-01'`))[0]
    r = await S('select flat_id f, previous_due::float d, advance_payment::float a from public.living_flat_ledger where maintenance_month_id = $1 order by flat_id', [DEC.id])
    rec('START: the period and its carried-forward amounts are there together (only amounts above zero get a row)', DEC.created_by === U.treas && DEC.rc === 'at_publication' && J(r) === J([{ f: FL[101], d: 0, a: 300 }, { f: FL[102], d: 120.5, a: 0 }]), r)
    const c2 = new Client({ connectionString: (() => { const x = new URL(BASE); x.pathname = '/' + DB; return x.toString() })() }); await c2.connect()
    await begin(c, U.treas); await c.query(...SP(LN, DEC.id, L3, '2027-01-01', '2027-01-31')); await begin(c2, U.admin)
    const second = c2.query(...SP(LN, DEC.id, L3, '2027-02-01', '2027-02-28')).then(() => 'OK', (x) => x.code); await new Promise((z) => setTimeout(z, 300)); await c.query('commit')
    rec('START: two people starting a period at once: the second waits and is refused', await second === '55000', await second); await c2.query('rollback')
    await c.query(`delete from public.living_maintenance_months where month = '2027-01-01'`)

    await c.query(`create function public.zz_fail() returns trigger language plpgsql as $x$ begin raise exception 'disk full' using errcode = '53100'; end $x$`)
    f1 = await fp(); await failOn('insert', 'living_flat_ledger')
    r = await codeOf(U.treas, ...SP(LN, DEC.id, L3, '2027-01-01', '2027-01-31')); await unfail('living_flat_ledger')
    rec('RE-05 START: when a carried-forward amount cannot be written, the period is not created either', r === '53100' && await fp() === f1, r)

    const EXP = (x = {}) => J({ expense_date: '2026-12-05', description: 'Pump', amount: 900, method: 'cash', paid_by: 'association', carry_forward_months: 3, carry_forward_remaining: 2, ...x })
    const RE = (x, amt, label, note) => ['select public.living_record_expense($1,$2,$3::jsonb,$4,$5,$6) r', [A, DEC.id, EXP(x), amt, label, note]]
    await as(U.treas, ...RE({}, 300, 'guard ', '1 of 3')); await as(U.treas, ...RE({ description: 'Paint' }, 50, 'Paint', 'n')); await as(U.treas, ...RE({ carry_forward_months: null, carry_forward_remaining: null }, null, null, null))
    const lines = (await S('select line_items l from public.living_maintenance_months where id = $1', [DEC.id]))[0].l, made = (await S('select count(*)::int n, bool_and(recorded_by = $2 and approved_by = $2) ok from public.living_expenses where maintenance_month_id = $1', [DEC.id, U.treas]))[0]
    rec('RE-17 EXPENSE: recorded and billed together: added to the matching line (any capitals) or as a new line', J(lines.map((x) => [x.description, Number(x.amount), x.comment])) === J([['Guard', 3300, '1 of 3'], ['Paint', 50, 'n']]) && made.n === 3 && made.ok, { lines, made })
    f1 = await fp(); await failOn('update', 'living_maintenance_months')
    r = await codeOf(U.treas, ...RE({}, 300, 'Guard', 'x')); await unfail('living_maintenance_months')
    rec('RE-17 EXPENSE: when the bill cannot be changed, the expense is not recorded either', r === '53100' && await fp() === f1, r)
    r = [await attempt(U.owner, ...RE({}, null, null, null)), await attempt(U.other, ...RE({}, null, null, null))]; rec('EXPENSE: a resident is refused; a period of another apartment is not found', /^42501/.test(r[0]) && /^PT404/.test(r[1]), r)

    const adv = async () => J((await S('select flat_id f, advance_payment::float a, previous_due::float d from public.living_flat_ledger where maintenance_month_id = $1 order by flat_id', [DEC.id])).map((x) => [x.a, x.d]))
    const TR = (f, t, a) => ['select public.living_transfer_advance($1,$2,$3,$4) id', [DEC.id, f, t, a]], UNDO = 'select public.living_undo_advance_transfer($1)'
    r = [await attempt(U.treas, ...TR(FL[101], FL[102], 301)), await attempt(U.treas, ...TR(FL[101], FL[101], 1)), await attempt(U.treas, ...TR(FL[101], FL[102], 0))]; rec('TRANSFER: more than the flat has, to itself, or zero is refused', /^23514/.test(r[0]) && /^22023/.test(r[1]) && /^22023/.test(r[2]), r)
    r = [await attempt(U.owner, ...TR(FL[101], FL[102], 1)), await attempt(U.treas, ...TR(FL[101], FL.B1, 1))]; rec('TRANSFER: a resident is refused; a flat of another apartment is not found', /^42501/.test(r[0]) && /^PT404/.test(r[1]), r)
    const a0 = await adv(); await failOn('insert', 'living_advance_transfers'); r = await codeOf(U.treas, ...TR(FL[101], FL[102], 100)); await unfail('living_advance_transfers')
    rec('TRANSFER: when its log line cannot be written, neither flat changes', r === '53100' && await adv() === a0, r)
    const T = (await as(U.treas, ...TR(FL[101], FL[102], 100)))[0].id
    rec('TRANSFER: 100 moved; the dues of both flats are untouched; logged with the person', await adv() === J([[200, 0], [100, 120.5]]) && (await S('select transferred_by t from public.living_advance_transfers where id = $1', [T]))[0].t === U.treas, await adv())
    await failOn('update', 'living_flat_ledger', `when (new.flat_id = '${FL[102]}')`); r = await codeOf(U.treas, UNDO, [T]); await unfail('living_flat_ledger')
    rec('UNDO: when the second flat cannot be changed, nothing changes and the log line stays', r === '53100' && await adv() === J([[200, 0], [100, 120.5]]) && (await S('select count(*)::int n from public.living_advance_transfers where id = $1', [T]))[0].n === 1, r)
    await as(U.treas, UNDO, [T])
    rec('UNDO: both flats are as before and the log line is gone; undoing again finds nothing', await adv() === J([[300, 0], [0, 120.5]]) && /^PT404/.test(await attempt(U.treas, UNDO, [T])), await adv())
    r = await attempt(U.treas, UNDO, [TSEP]); rec('UNDO in a closed month is refused', CLOSED.test(r), r)

    await failOn('update', 'living_expenses'); const RN = 'select public.living_rename_expense_category($1,$2) n'; r = await codeOf(U.treas, RN, [CAT, 'Elevator']); await unfail('living_expenses')
    rec('RE-17 RENAME: when the expenses cannot follow, the category keeps its name', r === '53100' && (await S('select name from public.living_expense_categories where id = $1', [CAT]))[0].name === 'Lift', r)
    const moved = (await as(U.treas, RN, [CAT, ' Elevator ']))[0].n; r = await attempt(U.owner, RN, [CAT, 'x'])
    rec('RE-17 RENAME: the category and its 2 expenses move together; a resident cannot rename', moved === 2 && (await S(`select count(*)::int n from public.living_expenses where category = 'Elevator'`))[0].n === 2 && /^(42501|PT404)/.test(r), [moved, r])

    // ── a statement and a change at the same moment ──
    await begin(c, U.treas); await c.query(ST, [A, OCT, 2400.5, 1200, 1723, 1877.5, U.treas]); await begin(c2, U.admin)
    const late = c2.query(`update public.living_water_readings set current_reading = 1 where id = '${ROCT}'`).then(() => 'OK', (x) => x.code + ' ' + x.message); await new Promise((z) => setTimeout(z, 300)); await c.query('commit')
    rec('CONCURRENT: a reading changed while the statement is being published waits and is then refused', CLOSED.test(await late), await late); await c2.query('rollback'); await c2.end()

    // ── recovery ──
    const f2 = await fp(), DEL = EXPENSE['RE-06 delete a reimbursement']
    for (let i = 0; i < 2; i++) await c.query(readRepo('proposed/earlier-record-protection-forward-recovery.sql'))
    r = [await attempt(...DEL), (await S(V))[0].status, await attempt(U.treas, ...TR(FL[101], FL[102], 1)), await fp() === f2]
    rec('RECOVERY (twice): the guards are off, no record changed, the five operations still exist, the verification says so', /^OK 1/.test(r[0]) && r[1] === 'FAIL' && /^OK/.test(r[2]) && r[3], r)
    for (let i = 0; i < 2; i++) await c.query(readRepo('proposed/earlier-record-protection-forward-recovery-reenable.sql'))
    ver = await S(V); rec('RE-ENABLE (twice): the verification passes and the guards refuse again', ver[0].status === 'PASS' && /^55000/.test(await attempt(...DEL)) && await fp() === f2, ver.filter((x) => x.status === 'FAIL'))
    e = null; try { await c.query(readMigration(pk[at].file)) } catch (x) { e = x; await c.query('rollback') } rec('installing it a second time is refused', /already installed/.test(e?.message), e?.message)
  } finally { await c.end().catch(() => {}) }
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch((e) => { console.error('CRASH', e.message, e.where || '', e.stack); process.exit(2) })
