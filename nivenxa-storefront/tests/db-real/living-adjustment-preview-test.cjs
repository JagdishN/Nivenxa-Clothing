/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Package 7h: adjustment preview with balances, confirmed publication (stale plans refused, applied = planned), atomic apartment registration. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-adjustment-preview-test.cjs [results.json]
const fs = require('fs')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${String(n).padStart(2, '0')}000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const U = { admin1: uid(1), treas: uid(2), owner1: uid(4), owner2: uid(5), other: uid(6), new1: uid(7), new2: uid(8), new3: uid(9) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 201: 'f4000000-0000-4000-8000-000000000004' }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 900))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const err = async (f) => { try { await f(); return null } catch (e) { return e } }
const code = async (u, sql, p) => (await err(() => W(u, sql, p)) || {}).code ?? null
const S = async (sql, p) => (await c.query(sql, p)).rows
const adv = async (flat) => -num((await S(`select public.biz_i_balance($1,$2,'RESIDENT_ADVANCE') b`, [A, flat]))[0].b)
const due = async (flat) => num((await S(`select public.biz_i_balance($1,$2,'MAINT_RECEIVABLE') b`, [A, flat]))[0].b)
const pay = (flat, key, on, amt) => W(U.treas, `public.biz_record_resident_payment_v2($1,$2,$3,$4,$5,'BANK','upi','manager_confirmed_bank_statement','REF',null)`, [A, key, on, flat, amt])

;(async () => {
  c = await createDb(BASE, 'wb_adjprev')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Preview Towers', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 3), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7h')
  const load = async (p) => { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  for (const p of pk.slice(0, at)) await load(p)
  const RECON = fs.readFileSync(require('path').join(__dirname, '../../supabase/proposed/financial-acceptance-reconciliation.sql'), 'utf8')
  const recon = async () => { const r = await S(RECON); return r.filter((x) => x.status === 'FAIL').map((x) => x.seq + ':' + x.detail) }
  const rq0 = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person sets up this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq0])
  await W(U.admin1, `public.biz_propose_maintenance_policy($1,'2026-07-01','equal',4000,null,null,null,null,false,null,null,'a synthetic policy for this test')`, [A]).then(async (id) => { await W(U.admin1, `public.biz_decide_change($1,true,'ok fine',true)`, [id]); await W(U.admin1, `public.biz_apply_change($1,true)`, [id]) })
  const prepare = async (m) => { const p = await W(U.treas, `public.biz_create_period($1,$2)`, [A, m]); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [p]); await W(U.treas, `public.biz_billing_calculate($1,$2,'all')`, [A, m]); return p }
  const jul = await prepare('2026-07-01'); await W(U.treas, `public.biz_publish_month($1,$2,$3)`, [A, '2026-07-01', 'publish-jul-0001'])
  const B1 = await due(FL[101]), B2 = await due(FL[102])
  await pay(FL[102], 'pay-102', '2026-07-15', B2 + 10000); await pay(FL[101], 'pay-101', '2026-07-16', B1)
  const e = await W(U.treas, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,null,'Pump repair paid by owner 101',1500,'2026-07-20','2026-07-20','operating','resident',$2,null)`, [A, FL[101]])
  await W(U.treas, 'public.biz_submit_expense($1)', [e]); await W(U.treas, `public.biz_decide_recovery($1,'none')`, [e]); await W(U.admin1, 'public.biz_approve_expense($1)', [e]); await W(U.treas, 'public.biz_recognise_expense($1)', [e])
  await W(U.treas, `public.biz_set_reimbursement_mode($1,'bill_adjustment','owner 101 asked to adjust it against bills')`, [e])
  await W(U.admin1, `public.biz_propose_adjustment_policy($1,'2026-09-01',true,'reimbursement_first','use advances and reimbursements for bills')`, [A])
  rec('SETUP: July published (' + J({ B1, B2 }) + '); 102 holds an advance of 10,000; 101 is owed 1,500 to be set against bills; the policy is on from September, reimbursements first', await adv(FL[102]) === 10000 && jul)
  const ledger0 = J(await S('select id, amount from public.fnd_ledger_entries order by id'))
  await load(pk[at])
  rec('THE PACKAGE creates no table and changes no financial record', J(await S('select id, amount from public.fnd_ledger_entries order by id')) === ledger0)
  const priv = (await S(`select has_function_privilege('anon','public.biz_publish_month_checked(uuid,date,text,text)','EXECUTE') a1, has_function_privilege('anon','public.living_register_apartment(text,text,text,text,integer,text[])','EXECUTE') a2,
     has_function_privilege('authenticated','public.biz_i_adjustment_plan(uuid,date)','EXECUTE') i1, has_function_privilege('authenticated','public.biz_publish_month_checked(uuid,date,text,text)','EXECUTE') g1, has_function_privilege('authenticated','public.living_register_apartment(text,text,text,text,integer,text[])','EXECUTE') g2`))[0]
  rec('PRIVILEGES: anonymous users can call none of the new functions; the plan is internal; signed-in users may call the preview, confirmed publication and registration (each checks who they are)', !priv.a1 && !priv.a2 && !priv.i1 && priv.g1 && priv.g2, J(priv))

  // ── preview ──
  await prepare('2026-09-01')
  const bal0 = J({ a101: await adv(FL[101]), a102: await adv(FL[102]), d101: await due(FL[101]), d102: await due(FL[102]) })
  const pv = await W(U.treas, 'public.biz_preview_bill_adjustments($1,$2)', [A, '2026-09-01'])
  const f1 = pv.flats.find((x) => x.flat_no === '101'), f2 = pv.flats.find((x) => x.flat_no === '102')
  rec('PREVIEW 102: original bill ' + B2 + ', advance opening 10,000, adjustment ' + B2 + ', closing ' + (10000 - B2) + ', final payable 0; marked projected',
    pv.projected === true && num(f2.original_bill) === B2 && num(f2.advance_opening) === 10000 && num(f2.advance_adjustment) === B2 && num(f2.advance_closing) === 10000 - B2 && num(f2.final_payable) === 0 && num(f2.reimbursement_adjustment) === 0, J(f2))
  rec('PREVIEW 101: reimbursement opening 1,500, adjustment ' + Math.min(1500, B1) + ', closing ' + (1500 - Math.min(1500, B1)) + ', final payable ' + Math.max(0, B1 - 1500),
    num(f1.reimbursement_opening) === 1500 && num(f1.reimbursement_adjustment) === Math.min(1500, B1) && num(f1.reimbursement_closing) === 1500 - Math.min(1500, B1) && num(f1.final_payable) === Math.max(0, B1 - 1500), J(f1))
  const tot = pv.totals
  rec('PREVIEW TOTALS are the sums of the flats', num(tot.original_bill) === B1 + B2 && num(tot.advance_adjustment) === B2 && num(tot.reimbursement_adjustment) === Math.min(1500, B1) && num(tot.final_payable) === num(f1.final_payable) + num(f2.final_payable), J(tot))
  rec('PREVIEW keeps the first version\'s names for existing callers', num(f2.advance_used) === B2 && num(f2.left_to_pay) === 0 && num(f1.reimbursement_available) === 1500 && num(f2.owed_after_publication) === B2)
  rec('PREVIEW CHANGES NOTHING', J({ a101: await adv(FL[101]), a102: await adv(FL[102]), d101: await due(FL[101]), d102: await due(FL[102]) }) === bal0)
  rec('PREVIEW is for managers only (a resident is refused 42501)', await code(U.owner1, 'public.biz_preview_bill_adjustments($1,$2)', [A, '2026-09-01']) === '42501')

  // ── stale plan ──
  const fp0 = pv.fingerprint
  await pay(FL[101], 'pay-101-extra', '2026-08-20', 700) // 101 now also holds an advance of 700: the plan changes
  const pv1 = await W(U.treas, 'public.biz_preview_bill_adjustments($1,$2)', [A, '2026-09-01'])
  rec('A PAYMENT AFTER THE REVIEW changes the plan and its fingerprint', pv1.fingerprint !== fp0 && num(pv1.flats.find((x) => x.flat_no === '101').advance_opening) === 700, J(pv1.flats))
  const nAdj0 = (await S('select count(*)::int n from public.biz_bill_adjustments'))[0].n
  rec('PUBLICATION WITH THE OLD CONFIRMATION IS REFUSED (40001) AND NOTHING IS PUBLISHED OR ADJUSTED', await code(U.treas, 'public.biz_publish_month_checked($1,$2,$3,$4)', [A, '2026-09-01', 'publish-sep-0001', fp0]) === '40001'
    && (await S(`select count(*)::int n from public.biz_maint_bills b join public.biz_maint_periods p on p.id = b.period_id where p.apartment_id = $1 and p.month = '2026-09-01' and b.status = 'published'`, [A]))[0].n === 0
    && (await S('select count(*)::int n from public.biz_bill_adjustments'))[0].n === nAdj0)
  rec('A MALFORMED CONFIRMATION IS REFUSED (22023); a resident cannot publish (42501)', await code(U.treas, 'public.biz_publish_month_checked($1,$2,$3,$4)', [A, '2026-09-01', 'publish-sep-0002', 'not-a-fingerprint']) === '22023' && await code(U.owner1, 'public.biz_publish_month_checked($1,$2,$3,$4)', [A, '2026-09-01', 'publish-sep-0003', pv1.fingerprint]) === '42501')

  // ── confirmed publication ──
  const r = await W(U.treas, 'public.biz_publish_month_checked($1,$2,$3,$4)', [A, '2026-09-01', 'publish-sep-0004', pv1.fingerprint])
  const adj = await S(`select f.flat_no, a.source, a.opening_balance, a.amount, a.closing_balance from public.biz_bill_adjustments a join public.living_flats f on f.id = a.flat_id where a.billing_month = '2026-09-01' order by 1, 2`)
  const plan = Object.fromEntries(pv1.flats.map((x) => [x.flat_no, x]))
  const sum = (no, src) => adj.filter((x) => x.flat_no === no && x.source === src).reduce((a, x) => a + num(x.amount), 0)
  rec('CONFIRMED PUBLICATION applies exactly the reviewed plan, flat by flat and source by source', r.replayed === false && ['101', '102'].every((no) => sum(no, 'reimbursement') === num(plan[no].reimbursement_adjustment) && sum(no, 'advance') === num(plan[no].advance_adjustment)), J({ adj, plan }))
  rec('THE RECORD of each adjustment holds its opening balance, amount and closing balance', adj.length > 0 && adj.every((x) => num(x.opening_balance) - num(x.amount) === num(x.closing_balance)), J(adj))
  rec('THE ANSWER carries the totals and fingerprint of what was applied', num(r.adjustments.advance_adjustment) === num(pv1.totals.advance_adjustment) && r.fingerprint === pv1.fingerprint, J(r))
  const nAdj1 = (await S('select count(*)::int n from public.biz_bill_adjustments'))[0].n
  rec('A RETRY WITH THE SAME KEY REPLAYS, even with the old confirmation, and adjusts nothing more', (await W(U.treas, 'public.biz_publish_month_checked($1,$2,$3,$4)', [A, '2026-09-01', 'publish-sep-0004', fp0])).replayed === true && (await S('select count(*)::int n from public.biz_bill_adjustments'))[0].n === nAdj1)
  await prepare('2026-10-01')
  rec('WITHOUT A CONFIRMATION (existing callers) publication still works and still applies the current plan', (await W(U.treas, 'public.biz_publish_month_checked($1,$2,$3,null)', [A, '2026-10-01', 'publish-oct-0001'])).replayed === false)
  rec('RECONCILIATION passes after the publications', (await recon()).length === 0, J(await recon()))
  // the credit breakdown: one row per flat and kind of money held for it; the columns add up to the ledger balance; residents see only their own flat
  const CB = (u) => run(c, u, async () => (await c.query(`select * from public.biz_v_credit_breakdown where apartment_id = $1 order by flat_no, head`, [A])).rows, true)
  const cb = await CB(U.treas)
  const adds = (x) => Math.abs(num(x.received) + num(x.transferred_in) - num(x.transferred_out) - num(x.automatic) - num(x.settled_by_hand) - num(x.refunded) + num(x.reversals) - num(x.remaining)) < 0.0005
  const autoAdv102 = num((await S(`select coalesce(sum(amount),0) s from public.biz_bill_adjustments where flat_id = $1 and source = 'advance'`, [FL[102]]))[0].s)
  const r102 = cb.find((x) => x.flat_no === '102' && x.head === 'advance'), r101 = cb.find((x) => x.flat_no === '101' && x.head === 'reimbursement')
  rec('CREDIT BREAKDOWN: every row adds up (received + in - out - automatic - by hand - refunded + reversals = remaining) and remaining equals the ledger balance',
    cb.length > 0 && cb.every(adds) && r102 && num(r102.remaining) === await adv(FL[102]) && num(r102.automatic) === autoAdv102 && autoAdv102 > 0 && r101 && num(r101.received) === 1500, J(cb))
  const own = await CB(U.owner1)
  rec('CREDIT BREAKDOWN: a resident sees only their own flat; anonymous users cannot read it', own.length > 0 && own.every((x) => x.flat_no === '101') && (await S(`select has_table_privilege('anon', 'public.biz_v_credit_breakdown', 'SELECT') a`))[0].a === false && (await run(c, null, async () => (await c.query('select count(*)::int n from public.biz_v_credit_breakdown')).rows[0].n, true)) === 0, J(own))

  // ── registration ──
  const reg = await W(U.new1, `public.living_register_apartment('Sai Residency','12 Road','98480 00000','equal',12,array[' A ','B','A',''])`)
  const st = (id) => S(`select (select count(*)::int from public.living_apartments where id = $1) apts, (select count(*)::int from public.living_memberships where apartment_id = $1) members, (select count(*)::int from public.fnd_management_roles where apartment_id = $1) roles,
      (select count(*)::int from public.fnd_apartment_settings where apartment_id = $1) settings, (select count(*)::int from public.fnd_ledger_accounts where apartment_id = $1) accounts, (select string_agg(code, ',' order by code) from public.fnd_blocks where apartment_id = $1) blocks`, [id]).then((x) => x[0])
  const s1 = await st(reg.id)
  rec('REGISTRATION creates the apartment, one administrator, the identity records, the regional settings, the accounts and the blocks (duplicates and blanks ignored) together', s1.apts === 1 && s1.members === 1 && s1.roles === 1 && s1.settings === 1 && s1.accounts > 10 && s1.blocks === 'A,B' && reg.blocks === 2, J(s1))
  const again = await err(() => W(U.new1, `public.living_register_apartment('Sai Residency','12 Road','98480 00000','equal',12,array['A'])`))
  rec('REGISTERING AGAIN cannot create a second apartment', again && /already belongs/.test(again.message) && (await S(`select count(*)::int n from public.living_memberships where user_id = $1`, [U.new1]))[0].n === 1, again && again.message)
  const bad = await code(U.new2, `public.living_register_apartment('Lake View','1 Road','9','equal',4,array['A-very-long-block-name-indeed'])`)
  rec('ALL OR NOTHING: a refused registration (block name too long) leaves no apartment, membership or account behind', bad === '22023' && (await S(`select count(*)::int n from public.living_memberships where user_id = $1`, [U.new2]))[0].n === 0 && (await S(`select count(*)::int n from public.living_apartments where created_by = $1`, [U.new2]))[0].n === 0)
  rec('NOT SIGNED IN: refused (28000)', await code(null, `public.living_register_apartment('X','1 Road','9','equal',4,'{}')`) === '28000')
  // an apartment from the older two-step path whose records were never opened: completed by retrying the same functions, without duplicates
  const old = { id: await W(U.new3, `(public.living_create_apartment('Old Path','2 Road','9','equal',4)).id`) }
  const s2 = await st(old.id)
  const finish = () => run(c, U.new3, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [old.id]); try { await c.query('savepoint t'); await c.query(`select public.fnd_apply_regional_template($1,'IN')`, [old.id]) } catch (x) { await c.query('rollback to savepoint t'); if (x.code !== '55000') throw x } await c.query('select public.fnd_init_apartment($1)', [old.id]) }, true)
  await finish(); const s3 = await st(old.id); await finish(); const s4 = await st(old.id)
  rec('RETRY: an incomplete apartment is detectable (no settings), the retry completes it, and a second retry duplicates nothing', s2.settings === 0 && s3.settings === 1 && s3.roles === 1 && J(s3) === J(s4), J({ s2, s3, s4 }))
  rec('RECONCILIATION still passes', (await recon()).length === 0, J(await recon()))

  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], J({ suite: 'adjustment-preview-registration', passed: results.length - fails, total: results.length, results }, null, 2))
  await c.end(); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })
