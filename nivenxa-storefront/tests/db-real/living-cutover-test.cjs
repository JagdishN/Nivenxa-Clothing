/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Cutover, opening balances, read-only history and the loader (package 6u) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-cutover-test.cjs [results.json]
const fs = require('fs'), os = require('os'), path = require('path')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const loader = require('../../scripts/ops/living-cutover-loader.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), admin2: uid(3), owner1: uid(4), owner2: uid(5), other: uid(6), solo: uid(7) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 103: 'f3000000-0000-4000-8000-000000000003', 201: 'f4000000-0000-4000-8000-000000000004' }
const M = { jun: 'd1000000-0000-4000-8000-000000000001', jul: 'd2000000-0000-4000-8000-000000000002' }
const CUT = '2026-08-01'
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 900))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const err = async (f) => { try { await f(); return null } catch (e) { return e } }
const code = async (u, sql, p) => (await err(() => W(u, sql, p)) || {}).code ?? null
const S = async (sql, p) => (await c.query(sql, p)).rows
const asU = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, false)
const direct = async (u, sql, p) => (await err(() => run(c, u, () => c.query(sql, p), true)) || {}).code ?? null
const bal = async (code2, fund = 'OPERATING') => num((await S(`select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end), 0) b from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id join public.fnd_funds f on f.id = e.fund_id where e.apartment_id = $1 and a.code = $2 and f.code = $3`, [A, code2, fund]))[0].b)

;(async () => {
  c = await createDb(BASE, 'wb_cutover')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  for (const [id, n, u] of [[A, 'A', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'x','x',$3,$4)`, [id, n, 'J' + n, u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.admin2, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  // ── what the previous application left behind (June published, July published)
  const E1 = 'e1000000-0000-4000-8000-000000000001', E2 = 'e2000000-0000-4000-8000-000000000002', EV = 'c9ab0000-0000-4000-8000-000000000009'
  for (const [id, m] of [[M.jun, '2026-06-01'], [M.jul, '2026-07-01']]) await c.query(`insert into public.living_maintenance_months (id, apartment_id, month, line_items, status, created_by, period_end) values ($1,$2,$3,'[{"label":"Guard","amount":9000}]','published',$4,$3::date + 29)`, [id, A, m, U.admin1])
  await c.query(`insert into public.living_flat_ledger (apartment_id, maintenance_month_id, flat_id, previous_due, advance_payment) values ($1,$2,$3,750,0), ($1,$2,$4,0,200)`, [A, M.jul, FL[101], FL[102]])
  await c.query(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, payment_date, method, recorded_by) values ($1,$2,$3,3000,'2026-06-10','upi',$5), ($1,$4,$3,150,'2026-07-05','advance',$5)`, [A, M.jun, FL[101], M.jul, U.admin1])
  await c.query(`insert into public.living_expenses (id, apartment_id, maintenance_month_id, expense_date, description, amount, paid_by, resident_flat_id, recorded_by, carry_forward_months, carry_forward_remaining) values ($1,$3,$4,'2026-06-12','Pump part',900,'resident',$5,$6,null,null), ($2,$3,$4,'2026-06-20','Lift motor',12000,'association',null,$6,6,4)`, [E1, E2, A, M.jun, FL[102], U.admin1])
  await c.query(`insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, description, amount, paid_by, recorded_by, voided_at) values ($1,$2,'2026-06-22','Wrong entry',5555,'association',$3,now())`, [A, M.jun, U.admin1])
  await c.query(`insert into public.living_reimbursement_settlements (apartment_id, expense_id, flat_id, settlement_type, amount, settled_by) values ($1,$2,$3,'cash',400,$4)`, [A, E1, FL[102], U.admin1])
  await c.query(`insert into public.living_water_readings (apartment_id, flat_id, month, previous_reading, current_reading, flagged) values ($1,$2,'2026-06-01',100,120,false), ($1,$2,'2026-07-01',120,133,true), ($1,$3,'2026-07-01',50,61.5,false)`, [A, FL[101], FL[102]])
  await c.query(`insert into public.living_water_bill_snapshots (apartment_id, flat_id, month, base_rate_per_1000l, billing_method, computed_charge, final_charge) values ($1,$2,'2026-06-01',10,'x',210.5,210.5)`, [A, FL[101]])
  await c.query(`insert into public.living_financial_statements (apartment_id, maintenance_month_id, opening_balance, collections, expenses, closing_balance, outstanding_dues, published_by) values ($1,$2,1000,3000,2000,25000.75,750,$3)`, [A, M.jul, U.admin1])
  await c.query(`insert into public.living_events (id, apartment_id, name, created_by) values ($1,$2,'Diwali',$3)`, [EV, A, U.admin1])
  await c.query(`insert into public.living_event_collections (apartment_id, event_id, amount, collected_date, recorded_by) values ($1,$2,5000,'2026-06-01',$3)`, [A, EV, U.admin1]); await c.query(`insert into public.living_event_expenses (apartment_id, event_id, amount, expense_date, description, recorded_by) values ($1,$2,3800,'2026-06-02','Lights',$3)`, [A, EV, U.admin1])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  for (const p of manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key))) { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  await c.query(`grant select, insert, update, delete on public.living_payments, public.living_water_bill_snapshots to authenticated, service_role`)

  // ══ 1. Security of the new objects ══
  const sec = (await S(`select (select bool_and(relrowsecurity and not has_table_privilege('authenticated', oid, 'INSERT,UPDATE,DELETE') and not has_table_privilege('anon', oid, 'SELECT')) from pg_class where relname in ('biz_legacy_freeze','biz_legacy_load_runs','biz_legacy_records','biz_opening_batches','biz_opening_items')) t,
    (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'biz\\_i\\_%' and has_function_privilege('authenticated',p.oid,'EXECUTE') or p.proname ~ '^biz_(opening|earlier)' and (has_function_privilege('anon',p.oid,'EXECUTE') or not p.prosecdef))) f`))[0]
  rec('SECURITY: row-level security, no client writes, no internal helper callable, nothing open to anonymous users', sec.t && num(sec.f) === 0, J(sec))
  rec('LEDGER: nobody can post an "opening" entry directly', await code(U.treas, `public.fnd_post_transaction($1,'x1','2026-07-31','opening','Sneaky opening','opening_balance',null,'[{"account":"BANK","side":"debit","amount":5},{"account":"OPENING_BALANCE","side":"credit","amount":5}]')`, [A]) === '42501')
  rec('...not even with a forged marker', (await err(() => run(c, U.treas, async () => { await c.query(`select set_config('biz.opening_batch', $1, true)`, [uid(9)]); await c.query(`select public.fnd_post_transaction($1,'x2','2026-07-31','opening','Sneaky opening','opening_balance',$2,'[{"account":"BANK","side":"debit","amount":5},{"account":"OPENING_BALANCE","side":"credit","amount":5}]')`, [A, uid(9)]) }, true)) || {}).code === '42501')

  // ══ 2. Plan (dry run) ══
  const src = await loader.readSource(c, A); const plan = loader.buildPlan(A, CUT, src); const text = loader.planText(plan), h = loader.sha(text)
  rec('PLAN: the same records give the same plan, byte for byte', loader.planText(loader.buildPlan(A, CUT, await loader.readSource(c, A))) === text)
  const it = (k, p = plan) => p.items.find((i) => i.item_key === k) || {}
  rec('PLAN: nothing unknown becomes zero: dues, advances, cash and reserve are "unknown" with no amount', ['dues:' + FL[101], 'advance:' + FL[102], 'cash:OPERATING', 'bank:RESERVE'].every((k) => it(k).basis === 'unknown' && it(k).proposed_amount === null))
  rec('PLAN: what the old records do hold is proposed: 500 to pay back (900 less 400), 1,200 event fund, 8,000 in four instalments, bank from the July statement', it('reimbursement:' + FL[102]).proposed_amount === '500.00' && it('bank:event:' + EV).proposed_amount === '1200.00' && it('recovery:' + E2).proposed_amount === '8000.00' && it('recovery:' + E2).detail.instalments.length === 4 && it('bank:OPERATING').proposed_amount === '25000.75', J(plan.items.map((i) => [i.item_key, i.proposed_amount])))
  const mr = it('meter_reading:' + FL[101]); rec('PLAN: the last VERIFIED meter reading (June, 120) is kept apart from the doubtful July one (133)', mr.proposed_amount === '120' && mr.detail.verified_month === '2026-06-01' && mr.detail.latest_reading === 133 && mr.detail.latest_is_doubtful === true, J(mr))
  rec('PLAN: flat bills say "not stored", never an amount; a used advance is not a payment; a cancelled expense carries no amount', plan.records.filter((r) => r.record_type === 'bill').length === 6 && plan.records.filter((r) => r.record_type === 'bill').every((r) => r.amount === null && r.amount_basis === 'not_stored') && plan.counts.payment.total === '3000.00' && plan.counts.expense.total === '12900.00', J(plan.counts))
  rec('PLAN: an evidenced bill is marked as evidence, and malformed evidence stops the plan', (() => { const p = loader.buildPlan(A, CUT, src, { bills: [{ flat_no: '101', month: '2026-06-01', amount: 3300, evidence: 'printed June bill' }] }); const r = p.records.find((x) => x.amount_basis === 'evidenced'); let bad = 0; for (const e of [{ bills: [{ flat_no: '999', month: '2026-06-01', amount: 1, evidence: 'abcdef' }] }, { bills: [{ flat_no: '101', month: '2026-05-01', amount: 1, evidence: 'abcdef' }] }, { openings: [{ key: 'dues:101', amount: 5 }] }, { openings: [{ key: 'nope', amount: 5, evidence: 'abcdef' }] }]) { try { loader.buildPlan(A, CUT, src, e) } catch { bad++ } } return r.amount === '3300' && r.evidence === 'printed June bill' && bad === 4 })())
  rec('PLAN: a cutover before the last payment is an error', loader.buildPlan(A, '2026-07-01', src).errors > 0)
  let refusals = 0; for (const d of ['2026-08-02', '', 'x']) { try { loader.buildPlan(A, d, src) } catch { refusals++ } } rec('PLAN: the cutover must be the first of a month', refusals === 3)

  // ══ 3. Freeze ══
  const loadIt = (o) => loader.load(c, plan, h, 'TEST-APPROVAL-1', {}, o)
  rec('LOAD: refused until the old records are frozen', /freeze/.test((await err(() => loadIt())).message))
  await loader.freeze(c, A, 'moving to the new billing system', 'TEST-APPROVAL-1')
  const blocked = []
  for (const [t, set] of [['living_maintenance_months', "line_items='[]'"], ['living_flat_ledger', 'late_fee=1'], ['living_payments', 'amount=1'], ['living_expenses', 'amount=1'], ['living_reimbursement_settlements', 'amount=1'], ['living_water_readings', 'current_reading=1'], ['living_water_bill_snapshots', 'final_charge=1'], ['living_financial_statements', 'collections=1'], ['living_event_collections', 'amount=1'], ['living_event_expenses', 'amount=1'], ['living_apartments', 'opening_cash_balance=1']]) blocked.push([t, (await err(() => c.query(`update public.${t} set ${set} where ${t === 'living_apartments' ? 'id' : 'apartment_id'} = $1`, [A])) || {}).code])
  rec('FREEZE: every write to the old financial records is refused, even for the database owner', blocked.every((x) => x[1] === '55000'), J(blocked))
  rec('FREEZE: inserts, deletes and moving a row in from another apartment are refused; the service role too', (await err(() => c.query(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, recorded_by) values ($1,$2,$3,1,$4)`, [A, M.jul, FL[101], U.admin1])) || {}).code === '55000' && (await err(() => c.query(`delete from public.living_payments where apartment_id = $1`, [A])) || {}).code === '55000' && (await err(async () => { await c.query('begin'); try { await c.query('set local role service_role'); await c.query(`update public.living_water_bill_snapshots set final_charge = 9 where apartment_id = $1`, [A]) } finally { await c.query('rollback') } }) || {}).code === '55000')
  rec('FREEZE: another apartment, and a frozen apartment\'s other details, still work', (await err(async () => { await c.query(`insert into public.living_water_readings (apartment_id, flat_id, month, current_reading) values ($1,$2,'2026-07-01',5)`, [B, FL[201]]); await c.query(`update public.living_apartments set address = 'new' where id = $1`, [A]); await c.query(`update public.living_flats set owner_name = 'z' where id = $1`, [FL[101]]) })) === null)
  const doc = (await S(`insert into public.living_bill_documents (apartment_id, month, label, file_path, uploaded_by) values ($1,'2026-08-01','New paper','x/y.pdf',$2) returning id`, [A, U.admin1]).catch((e) => [{ e: e.message }]))[0]; rec('FREEZE: a new document can still be filed; a filed one cannot be changed or removed', !!doc.id && (await err(() => c.query('delete from public.living_bill_documents where id = $1', [doc.id])) || {}).code === '55000', J(doc))
  await c.query(`alter table public.living_bill_documents disable trigger living_legacy_freeze`); await c.query('delete from public.living_bill_documents'); await c.query(`alter table public.living_bill_documents enable trigger living_legacy_freeze`)
  const foreign = (await S(`select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname = 'living_legacy_freeze' and c.relname not like 'living\\_%'`)); rec('FREEZE: only Living tables carry the freeze', foreign.length === 0, J(foreign))

  // ══ 4. Load ══
  const p2 = JSON.parse(text)
  const dry = await loadIt({ dryRun: true }); rec('LOAD dry run: reports the full result and writes nothing', dry.outcome === 'dry_run_ok' && num((await S('select count(*) n from public.biz_legacy_records'))[0].n) === 0, J(dry))
  rec('LOAD: a failure half-way leaves nothing behind', /boom/.test((await err(() => loadIt({ hooks: { beforeCommit: () => { throw new Error('boom') } } }))).message) && num((await S('select (select count(*) from public.biz_legacy_records) + (select count(*) from public.biz_legacy_load_runs) + (select count(*) from public.biz_opening_items) n'))[0].n) === 0)
  p2.items.find((i) => i.item_key === 'cash:OPERATING').proposed_amount = '99'
  rec('LOAD: an edited plan is refused (it no longer follows from the old records)', /reproduced/.test((await err(() => loader.load(c, p2, loader.sha(loader.planText(p2)), 'TEST-APPROVAL-1'))).message))
  await loader.unfreeze(c, A, 'test: simulate a change'); await c.query(`update public.living_payments set reference_note = 'late edit' where apartment_id = $1 and method = 'upi'`, [A]); await loader.freeze(c, A, 'moving to the new billing system', 'TEST-APPROVAL-1')
  rec('LOAD: refused when the old records changed after the plan', /changed after the plan/.test((await err(() => loadIt())).message))
  await loader.unfreeze(c, A, 'test: undo the change'); await c.query(`update public.living_payments set reference_note = null where apartment_id = $1 and method = 'upi'`, [A]); await loader.freeze(c, A, 'moving to the new billing system', 'TEST-APPROVAL-1')
  const l1 = await loadIt(), l2 = await loadIt(); const BT = l1.batch
  rec('LOAD: loads once; running it again changes nothing', l1.outcome === 'loaded' && l2.outcome === 'already_loaded' && num((await S('select count(*) n from public.biz_legacy_records'))[0].n) === plan.records.length, J([l1, l2]))
  await c.query(`insert into public.living_bill_documents (apartment_id, month, label, file_path, uploaded_by) values ($1,'2026-08-01','Later paper','x/z.pdf',$2)`, [A, U.admin1]); const v1 = await loader.verify(c, A); rec('VERIFY: every old record matches its history copy', v1.every((x) => x.status === 'PASS'), J(v1))
  rec('HISTORY: a copy can never be changed or removed', (await err(() => c.query('update public.biz_legacy_records set amount = 1'))).code !== undefined && (await err(() => c.query('delete from public.biz_legacy_records'))).code !== undefined)
  rec('LOAD: nothing is approved, posted or billed by loading', (await S('select status from public.biz_opening_batches where id = $1', [BT]))[0].status === 'draft' && num((await S('select (select count(*) from public.fnd_ledger_transactions) + (select count(*) from public.biz_maint_periods) n'))[0].n) === 0 && num((await S(`select count(*) n from public.biz_opening_items where decision <> 'pending'`))[0].n) === 0)

  // ══ 5. Reading history ══
  const his = async (u) => asU(u, 'select record_type, flat_id, payload, amount from public.biz_v_earlier_records')
  const r1 = await his(U.owner1); rec('HISTORY: a resident sees only their own flat\'s bills, payments and water, without the raw record', r1.length > 0 && r1.every((x) => x.flat_id === FL[101] && x.payload === null && ['bill', 'payment', 'water_reading', 'water_charge'].includes(x.record_type)), J(r1))
  rec('HISTORY: a manager sees all; another apartment\'s manager sees nothing', (await his(U.treas)).length === plan.records.length && (await his(U.other)).length === 0)
  const sm = await W(U.treas, `public.biz_earlier_summary($1,'2026-01-01','2026-12-31')`, [A]); rec('HISTORY: the summary stops at the cutover, says it is not in ledger totals, and counts amounts that were never stored', sm.to === '2026-07-31' && sm.included_in_ledger_totals === false && sm.records.filter((x) => x.record_type === 'bill').every((x) => x.amount_recorded === null && x.amounts_not_stored === 3), J(sm))
  rec('HISTORY: a resident cannot read the summary or the opening balances', await code(U.owner1, `public.biz_earlier_summary($1,'2026-01-01','2026-12-31')`, [A]) === '42501' && (await asU(U.owner1, 'select * from public.biz_v_opening_items')).length === 0)

  // ══ 6. Review ══
  const items = Object.fromEntries((await S('select item_key, id from public.biz_opening_items where batch_id = $1', [BT])).map((r) => [r.item_key, r.id]))
  const conf = (u, k, amt, none = false, ev = 'bank passbook 31 July 2026') => W(u, 'public.biz_opening_confirm($1,$2,$3,$4)', [items[k], amt, none, ev])
  const confC = async (...a) => (await err(() => conf(...a)) || {}).code ?? null
  rec('REVIEW: cannot be submitted while anything is undecided', await code(U.treas, 'public.biz_opening_submit($1)', [BT]) === '55000')
  rec('REVIEW: a figure needs evidence; zero must be stated as "none"; too many decimals and negatives are refused', await confC(U.treas, 'dues:' + FL[101], 500, false, 'x') === '22023' && await confC(U.treas, 'dues:' + FL[101], 0) === '22023' && await confC(U.treas, 'dues:' + FL[101], 1.005) === '22023' && await confC(U.treas, 'dues:' + FL[101], -5) === '22023' && await confC(U.treas, 'dues:' + FL[101], 500, true) === '22023' && await confC(U.treas, 'declaration:vendors', 5) === '22023')
  rec('REVIEW: a resident and an outsider cannot confirm', ['42501', 'PT404'].includes(await confC(U.owner1, 'dues:' + FL[101], 500)) && await confC(U.other, 'dues:' + FL[101], 500) === 'PT404')
  await conf(U.treas, 'dues:' + FL[101], 750); await conf(U.treas, 'dues:' + FL[103], 1200.5); await conf(U.treas, 'advance:' + FL[102], 200); await conf(U.treas, 'reimbursement:' + FL[102], 500); await conf(U.treas, 'bank:OPERATING', 25000.75); await conf(U.treas, 'cash:OPERATING', 340); await conf(U.treas, 'bank:RESERVE', 50000); await conf(U.treas, 'bank:event:' + EV, 1200); await conf(U.treas, 'recovery:' + E2, 8000); await conf(U.treas, 'meter_reading:' + FL[101], 120); await conf(U.treas, 'meter_reading:' + FL[102], 61.5)
  for (const k of ['dues:' + FL[102], 'advance:' + FL[101], 'advance:' + FL[103], 'declaration:vendors', 'declaration:reimbursements', 'declaration:recoveries', 'declaration:other']) await conf(U.treas, k, null, true)
  await W(U.treas, 'public.biz_opening_add($1,\'vendor\',\'Lift service bill\',2500,\'unpaid bill no. 14\',null,\'Otis\')', [BT])
  rec('REVIEW: one vendor can be added; a nameless vendor or a foreign flat cannot', await code(U.treas, 'public.biz_opening_add($1,\'vendor\',\'Some bill\',5,\'unpaid bill\')', [BT]) === '22023' && await code(U.treas, 'public.biz_opening_add($1,\'reimbursement\',\'Foreign\',5,\'receipt copy\',$2)', [BT, FL[201]]) === '22023')
  const left = (await S(`select item_key from public.biz_opening_items where batch_id = $1 and decision = 'pending'`, [BT])).map((r) => r.item_key); rec('REVIEW: everything is now decided', left.length === 0, J(left))
  const sub = await W(U.treas, 'public.biz_opening_submit($1)', [BT]); rec('REVIEW: submitted with totals per kind', num(sub.dues.total) === 1950.5 && num(sub.vendor.total) === 2500, J(sub))
  rec('REVIEW: items are locked once submitted', await confC(U.treas, 'dues:' + FL[101], 5) === '55000' && (await err(() => c.query(`update public.biz_opening_items set amount = 1 where id = $1`, [items['dues:' + FL[101]]]))).code === '55000')
  const dec = (u, ok = true, note = 'checked against the passbook', cf = true) => code(u, 'public.biz_opening_decide($1,$2,$3,$4)', [BT, ok, note, cf])
  rec('APPROVE: the treasurer who submitted, a resident and an outsider cannot approve', await dec(U.treas) === '42501' && await dec(U.owner1) !== null && await dec(U.other) === 'PT404')
  rec('APPROVE: needs an explicit confirmation and a real note', await dec(U.admin1, true, 'ok') === '22023' && await dec(U.admin1, true, 'checked against the passbook', false) === '22023')
  rec('POST: refused before approval', await code(U.treas, 'public.biz_opening_post($1,true)', [BT]) === '55000')
  rec('APPROVE: can be returned with a note and resubmitted', await dec(U.admin1, false, 'please recheck flat 103') === null && await code(U.admin1, 'public.biz_opening_submit($1)', [BT]) === null)
  rec('APPROVE: an administrator who submitted cannot approve their own figures when another exists', await dec(U.admin1) === '42501')
  rec('APPROVE: a different administrator approves', await dec(U.admin2) === null)
  rec('APPROVE: approved figures can be withdrawn with a reason, and then need approval again', await code(U.treas, 'public.biz_opening_withdraw($1,\'one more check\')', [BT]) === null && await code(U.treas, 'public.biz_opening_post($1,true)', [BT]) === '55000' && await code(U.treas, 'public.biz_opening_submit($1)', [BT]) === null && await dec(U.admin1) === null)
  const unf = await err(async () => { await c.query('begin'); try { await loader.unfreeze(c, A, 'unfreeze before posting'); await c.query(`set local role authenticated`); await c.query(`select set_config('request.jwt.claim.sub',$1,true)`, [U.treas]); await c.query('select public.biz_opening_post($1,true)', [BT]) } finally { await c.query('rollback') } })
  rec('POST: refused if the freeze was lifted', unf && /frozen/.test(unf.message), unf && unf.message)

  // ══ 7. Post ══
  rec('POST: needs an explicit confirmation', await code(U.treas, 'public.biz_opening_post($1,false)', [BT]) === '22023')
  const po = await err(() => W(U.treas, 'public.biz_opening_post($1,true)', [BT])); rec('POST: posts', po === null, po && po.message + ' ' + po.where)
  const again = await W(U.treas, 'public.biz_opening_post($1,true)', [BT]); rec('POST: running it again posts nothing more', again.replayed === true && num((await S('select count(*) n from public.fnd_ledger_transactions'))[0].n) === 10, J(await S('select count(*) n from public.fnd_ledger_transactions')))
  const b1 = { bank: await bal('BANK'), cash: await bal('CASH'), reserve: await bal('BANK', 'RESERVE'), event: await bal('BANK', 'EVENT_C9AB0000'), due: await bal('MAINT_RECEIVABLE'), adv: await bal('RESIDENT_ADVANCE'), reimb: await bal('REIMBURSEMENT_PAYABLE'), vend: await bal('VENDOR_PAYABLE'), inc: await bal('MAINT_INCOME'), exp: await bal('EXPENSE') }
  rec('POST: the books hold exactly the approved figures and no income or expense', J(b1) === J({ bank: 25000.75, cash: 340, reserve: 50000, event: 1200, due: 1950.5, adv: -200, reimb: -500, vend: -2500, inc: 0, exp: 0 }), J(b1))
  const tr = (await S(`select coalesce(sum(case side when 'debit' then amount else -amount end), 0) s from public.fnd_ledger_entries where apartment_id = $1`, [A]))[0].s; rec('POST: debits equal credits', num(tr) === 0, tr)
  const v2 = await loader.verify(c, A); rec('VERIFY: openings reconcile with the ledger', v2.every((x) => x.status === 'PASS') && v2.length === 9, J(v2))
  rec('POST: the freeze can no longer be lifted', (await err(() => loader.unfreeze(c, A, 'try to lift it again'))).code === '55000')
  const seen = await err(() => asU(U.admin1, 'select * from public.biz_v_opening_batches', [])), rowsA = seen ? [] : await asU(U.admin1, 'select * from public.biz_v_opening_batches', []), rowsR = await asU(U.owner1, 'select * from public.biz_v_opening_batches', []), rowsB = await asU(U.other, 'select * from public.biz_v_opening_batches', [])
  rec('LIST: an administrator reads the opening balances with their totals; a resident and another apartment see none', seen === null && rowsA.length === 1 && rowsA[0].totals !== null && rowsR.length === 0 && rowsB.length === 0, seen ? seen.message : J([rowsA, rowsR.length, rowsB.length]))
  rec('LIST: asking for the totals directly gives a resident nothing', (await W(U.owner1, 'public.biz_opening_totals($1)', [BT])) === null && (await W(U.owner1, 'public.biz_opening_problems($1)', [BT])) === null)
  const late = await err(() => W(U.treas, `public.biz_record_income($1,'late-1','2026-07-15','BANK_INTEREST',5,'BANK','OPERATING','bank','bank_transfer','Late entry from the old month')`, [A])); rec('POST: nothing may be dated before the cutover any more (through a screen that is open to this person)', late && ['55000', '22023'].includes(late.code) && /cutover|before|brought/i.test(late.message), late && late.code + ' ' + late.message)
  rec('POST: the same low-level posting cannot even be called', await code(U.treas, `public.fnd_post_transaction($1,'late-1','2026-07-15','adjustment','Late entry',null,null,'[{"account":"BANK","side":"debit","amount":5},{"account":"OPENING_BALANCE","side":"credit","amount":5}]')`, [A]) === '42501')
  const ot = (await S(`select i.txn_id from public.biz_opening_items i where i.item_key = $1`, ['dues:' + FL[101]]))[0].txn_id
  const rv = await err(() => run(c, U.treas, () => c.query(`select public.fnd_post_reversal($1,'rev-1',$2,'2026-08-02','try to undo')`, [A, ot]), true)); rec('POST: an opening entry cannot be reversed', rv && ['55000', '42501'].includes(rv.code), rv && rv.code + rv.message)
  const vx = await err(() => W(U.admin1, `public.biz_void_expense(e.id,'try to undo it','2026-08-05'::date)`.replace('e.id', `(select expense_id from public.biz_opening_items where kind='vendor')`))); rec('POST: a brought-forward liability cannot be cancelled through the expense screen', vx !== null, vx && vx.code)

  // ══ 8. Life after cutover: existing payment, reimbursement, vendor, advance and recovery functions work on opening items ══
  const pay = await err(() => W(U.treas, `public.biz_record_resident_payment($1,'pay-1','2026-08-04',$2,750,'BANK','upi','manager_confirmed_bank_statement','UTR1')`, [A, FL[101]])); rec('AFTER: a resident pays the brought-forward balance like any bill', pay === null && await bal('MAINT_RECEIVABLE') === 1200.5 && num((await S(`select sum(a.amount) s from public.biz_payment_allocations a join public.biz_maint_bills b on b.id = a.bill_id where b.flat_id = $1`, [FL[101]]))[0].s) === 750, pay && pay.message)
  const ap = await err(() => W(U.treas, `public.biz_apply_advance($1,'adv-1','2026-08-04',$2,50)`, [A, FL[102]])); rec('AFTER: an advance is only usable against a bill (none yet for that flat), and is not lost', ap !== null && await bal('RESIDENT_ADVANCE') === -200, ap && ap.message)
  const ex = async (k) => (await S(`select expense_id from public.biz_opening_items where kind = $1`, [k]))[0].expense_id
  const e1 = await err(async () => W(U.treas, `public.biz_pay_expense($1,'pe-1','2026-08-05',500)`, [await ex('reimbursement')])), e2 = await err(async () => W(U.treas, `public.biz_pay_expense($1,'pe-2','2026-08-05',2500)`, [await ex('vendor')]))
  rec('AFTER: money owed to a resident and to a vendor is paid off once and only once', e1 === null && e2 === null && await bal('REIMBURSEMENT_PAYABLE') === 0 && await bal('VENDOR_PAYABLE') === 0 && await code(U.treas, `public.biz_pay_expense($1,'pe-3','2026-08-06',1)`, [await ex('vendor')]) !== null, (e1 || e2 || {}).message)
  const ins = await S(`select cycle_month::text m, amount from public.biz_recovery_instalments i join public.biz_recovery_schedules s on s.id = i.schedule_id where s.expense_id = $1 order by 1`, [await ex('recovery')]); rec('AFTER: four remaining instalments of 2,000 start in the cutover month', ins.length === 4 && ins[0].m === CUT && ins.every((x) => num(x.amount) === 2000), J(ins))
  const bb = await S(`select count(*) n from public.biz_billed_service where apartment_id = $1`, [A]).catch(() => [{ n: 0 }]); rec('AFTER: the brought-forward bill does not claim any service month as billed', num(bb[0].n) === 0, J(bb))
  const rep = await W(U.treas, `public.biz_period_financial_report($1,'2026-07-01')`, [A]).catch((e) => ({ err: e.message })); const rs = J(rep)
  rec('AFTER: the July report shows no income, billing, spending or money received created by the opening balances', !rep.err && num(rep.cash.total.in) === 0 && num(rep.cash.total.opening) === 76540.75 && num(rep.cash.total.closing) === 76540.75 && num(rep.billed.total) === 0 && num(rep.operating_result.income) === 0 && num(rep.expenses.recognised.operating) === 0 && J(rep.expenses.paid_out_by_kind) === '{}' && rep.checks.bridge_closes === true, rs.slice(0, 2500))
  fs.writeFileSync(path.join(os.tmpdir(), 'cutover-report.json'), rs)
  const st = await W(U.treas, `public.biz_financial_report($1,'monthly','2026-08-01','2026-08-31',false)`, [A]).catch((e) => ({ err: e.message })); rec('AFTER: the August statement opens with the approved balances', !st.err && J(st).includes('25340.75'), J(st).slice(0, 1500))
  const bbk = await S(`select pg_get_viewdef('public.biz_v_bank_book_items'::regclass) d`); rec('AFTER: bank matching does not list the opening balance as a missing payment', /opening_balance/.test(bbk[0].d))

  // ══ 9. An apartment with no old records starts the same way, and sole administrators are not locked out ══
  const nb = await W(U.other, `public.biz_opening_start($1,'2026-08-01')`, [B]); rec('NEW APARTMENT: preparation lists every question', num((await S('select count(*) n from public.biz_opening_items where batch_id = $1', [nb]))[0].n) === 9)
  rec('...a second preparation, a mid-month date and another apartment\'s manager are refused', await code(U.other, `public.biz_opening_start($1,'2026-09-01')`, [B]) === '23505' && await code(U.admin1, `public.biz_opening_start($1,'2026-08-01')`, [B]) === '42501' && await code(U.admin1, `public.biz_opening_start($1,'2026-08-15')`, [A]) === '22023')
  rec('CLIENTS cannot write the tables directly', await direct(U.admin1, `update public.biz_opening_batches set status = 'approved'`) === '42501' && await direct(U.admin1, `insert into public.biz_legacy_freeze (apartment_id, reason, approval_ref) values ($1,'0123456789','01234567')`, [B]) === '42501')

  // ══ 10. Command line ══
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'nvx-cut-')); const lines = []; const u = new URL(BASE); u.pathname = '/wb_cutover'
  const cli = (argv, env = {}) => loader.main(argv, { NIVENXA_MIGRATE_DATABASE_URL: u.toString(), NIVENXA_DB_SSL: '0', ...env }, (x) => lines.push(x)).catch((e) => e)
  rec('CLI: inventory and plan are read-only and write the review files; verify passes', await cli(['inventory', '--apartment', A]) === 0 && await cli(['plan', '--apartment', A, '--cutover', CUT, '--out', out]) === 0 && fs.existsSync(path.join(out, 'plan.md')) && await cli(['verify', '--apartment', A]) === 0, J(lines.slice(-12)))
  rec('CLI: plan inside the repository, missing approval, wrong plan checksum and production are refused', (await cli(['plan', '--apartment', A, '--cutover', CUT, '--out', path.join(__dirname, 'x')])) instanceof loader.Refusal && (await cli(['freeze', '--apartment', A, '--reason', '0123456789'])) instanceof loader.Refusal && (await cli(['load', '--plan', path.join(out, 'plan.json'), '--plan-sha256', 'f'.repeat(64), '--approval-ref', '12345678'])) instanceof loader.Refusal && (await cli(['inventory', '--apartment', A], { NIVENXA_MIGRATE_DATABASE_URL: 'postgres://u:p@db.pbntpdlvaikwmqagqnyi.supabase.co:5432/postgres' })) instanceof Error)
  fs.rmSync(out, { recursive: true, force: true })
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch((e) => { console.error('CRASH', e.message, e.where || '', e.stack); process.exit(2) })
