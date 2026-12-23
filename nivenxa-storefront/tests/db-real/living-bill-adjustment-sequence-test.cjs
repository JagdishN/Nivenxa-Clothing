/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Automatic bill adjustment (package 7e) month after month: an advance of 10,000 against bills of 2,000 (8,000, 6,000, 4,000, 2,000, 0, then the bill is owed),
// an advance and a reimbursement held together under each priority, and two people publishing the same month at once. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-bill-adjustment-sequence-test.cjs [results.json]
const fs = require('fs')
const { Client } = require('pg')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${String(n).padStart(2, '0')}000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const U = { admin1: uid(1), treas: uid(2), owner1: uid(4), owner2: uid(5), other: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 201: 'f4000000-0000-4000-8000-000000000004' }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 900))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const S = async (sql, p) => (await c.query(sql, p)).rows
const see = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, false)
const adv = async (flat) => -num((await S(`select public.biz_i_balance($1,$2,'RESIDENT_ADVANCE') b`, [A, flat]))[0].b)
const due = async (flat) => num((await S(`select public.biz_i_balance($1,$2,'MAINT_RECEIVABLE') b`, [A, flat]))[0].b)
const pay = (flat, key, on, amt) => W(U.treas, `public.biz_record_resident_payment_v2($1,$2,$3,$4,$5,'BANK','upi','manager_confirmed_bank_statement','REF',null)`, [A, key, on, flat, amt])
const money = async () => J(await S(`select a.code, sum(case e.side when 'debit' then e.amount else -e.amount end)::numeric(20,2) b from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.apartment_id = $1 and a.code in ('BANK', 'CASH', 'OTHER_INCOME') or (e.apartment_id = $1 and a.type = 'expense') group by 1 order by 1`, [A]))

;(async () => {
  c = await createDb(BASE, 'wb_adjseq')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Sequence Towers', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 3), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7e')
  for (const p of pk.slice(0, at + 1)) { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  const RECON = fs.readFileSync(require('path').join(__dirname, '../../supabase/proposed/financial-acceptance-reconciliation.sql'), 'utf8')
  const recon = async () => (await S(RECON)).filter((x) => x.status === 'FAIL').map((x) => x.seq + ':' + x.detail)
  const rq0 = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person sets up this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq0])
  await W(U.admin1, `public.biz_propose_maintenance_policy($1,'2026-07-01','equal',4000,null,null,null,null,false,null,null,'a synthetic policy for this test')`, [A]).then(async (id) => { await W(U.admin1, `public.biz_decide_change($1,true,'ok fine',true)`, [id]); await W(U.admin1, `public.biz_apply_change($1,true)`, [id]) })
  const mkPer = async (m) => { const p = await W(U.treas, `public.biz_create_period($1,$2)`, [A, m]); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [p]); await W(U.treas, 'public.biz_calculate_period($1)', [p]); return p }

  // ── opening position: 101 pays 10,000 in advance; 102 pays 1,000 in advance and is owed a reimbursement of 1,500 it asked to have set against bills ──
  await pay(FL[101], 'adv-101', '2026-06-15', 10000); await pay(FL[102], 'adv-102', '2026-06-15', 1000)
  const e = await W(U.treas, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,null,'Gate motor repair paid by owner 102',1500,'2026-06-20','2026-06-20','operating','resident',$2,null)`, [A, FL[102]])
  await W(U.treas, 'public.biz_submit_expense($1)', [e]); await W(U.treas, `public.biz_decide_recovery($1,'none')`, [e]); await W(U.admin1, 'public.biz_approve_expense($1)', [e]); await W(U.treas, 'public.biz_recognise_expense($1)', [e])
  await W(U.treas, `public.biz_set_reimbursement_mode($1,'bill_adjustment','owner 102 asked to adjust it against bills')`, [e])
  const pol = await W(U.admin1, `public.biz_propose_adjustment_policy($1,'2026-07-01',true,'reimbursement_first','use advances and reimbursements for bills')`, [A])
  rec('OPENING: flat 101 holds an advance of 10,000; flat 102 holds 1,000 and is owed 1,500; the policy (reimbursement first) is active from July', await adv(FL[101]) === 10000 && await adv(FL[102]) === 1000 && pol.status === 'active', J({ a101: await adv(FL[101]), a102: await adv(FL[102]), pol }))

  // ── priority: preview July under each order (the advance-first preview is rolled back) ──
  const jul = await mkPer('2026-07-01')
  const pv = async () => (await W(U.treas, 'public.biz_preview_bill_adjustments($1,$2)', [A, '2026-07-01'])).flats.find((x) => x.flat_no === '102')
  const rf = await pv()
  await c.query('begin'); await c.query(`update public.biz_adjustment_policies set priority = 'advance_first' where id = $1`, [pol.policy_id ?? pol.id]); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [U.treas])
  const af = (await c.query('select public.biz_preview_bill_adjustments($1,$2) r', [A, '2026-07-01'])).rows[0].r.flats.find((x) => x.flat_no === '102'); await c.query('rollback')
  rec('PRIORITY, REIMBURSEMENT FIRST (the recommended order): 102\'s bill of 2,000 takes 1,500 of the reimbursement, then 500 of the advance', num(rf.reimbursement_used) === 1500 && num(rf.advance_used) === 500 && num(rf.left_to_pay) === 0, J(rf))
  rec('PRIORITY, ADVANCE FIRST (when the apartment approves it): the same bill takes the 1,000 advance, then 1,000 of the reimbursement', num(af.advance_used) === 1000 && num(af.reimbursement_used) === 1000 && num(af.left_to_pay) === 0, J(af))

  // ── month after month ──
  const money0 = await money()
  const months = ['07', '08', '09', '10', '11', '12'], seen = []
  for (const m of months) {
    const per = m === '07' ? jul : await mkPer(`2026-${m}-01`)
    await W(U.treas, `public.biz_publish_period($1,$2)`, [per, 'publish-' + m])
    const a = (await S(`select coalesce(sum(amount), 0) used, max(opening_balance) o, min(closing_balance) cl from public.biz_bill_adjustments where period_id = $1 and flat_id = $2 and source = 'advance'`, [per, FL[101]]))[0]
    seen.push({ m, used: num(a.used), opening: a.o === null ? null : num(a.o), closing: a.cl === null ? null : num(a.cl), advance: await adv(FL[101]), owes: await due(FL[101]) })
  }
  const exp = [[10000, 8000], [8000, 6000], [6000, 4000], [4000, 2000], [2000, 0]]
  rec('CONSECUTIVE MONTHS: an advance of 10,000 against bills of 2,000 leaves 8,000, 6,000, 4,000, 2,000 and 0; each month records the balance before and after', exp.every(([o, cl], i) => seen[i].used === 2000 && seen[i].opening === o && seen[i].closing === cl && seen[i].advance === cl && seen[i].owes === 0), J(seen))
  rec('...AND THEN the sixth bill (December) finds no advance: nothing is adjusted and 2,000 is owed', seen[5].used === 0 && seen[5].opening === null && seen[5].advance === 0 && seen[5].owes === 2000, J(seen[5]))
  const s102 = { a: await adv(FL[102]), d: await due(FL[102]), r: (await S(`select source, sum(amount)::numeric a from public.biz_bill_adjustments where flat_id = $1 group by 1 order by 1`, [FL[102]])).map((x) => x.source + ':' + num(x.a)).join(',') }
  rec('ADVANCE AND REIMBURSEMENT TOGETHER (reimbursement first): July uses 1,500 + 500, August the remaining 500, then 102 owes the rest of August and every later bill: 1,500 + 4 x 2,000 = 9,500', s102.a === 0 && s102.d === 9500 && s102.r === 'advance:1000,reimbursement:1500', J(s102))
  rec('NOT CASH, NOT INCOME, NOT A SECOND EXPENSE: six publications with adjustments leave bank, cash, other income and every expense account exactly as they were', (await money()) === money0, J({ money0, now: await money() }))
  const pays = await S(`select count(*)::int n from public.biz_resident_payments where apartment_id = $1 and method = 'bank_transfer' or (apartment_id = $1 and method = 'upi')`, [A])
  rec('NOT NEW RECEIPTS: the only money received from residents is the two advances and the reimbursement is not counted as money received', pays[0].n === 2, J(pays))
  const links = await S(`select a.source, a.expense_id, a.bill_id, a.payment_id, a.txn_id, (select count(*)::int from public.fnd_ledger_entries le where le.txn_id = a.txn_id) lines, (select status from public.biz_maint_bills b where b.id = a.bill_id) bs from public.biz_bill_adjustments a where a.apartment_id = $1`, [A])
  rec('LINKS: every automatic adjustment names its published bill, its source (the reimbursement\'s expense, or the flat\'s advance), its own payment record and a balanced ledger entry', links.length === 8 && links.every((x) => x.bill_id && x.payment_id && x.txn_id && x.lines >= 2 && x.bs === 'published' && (x.source === 'reimbursement') === !!x.expense_id) && links.filter((x) => x.expense_id === e).length === 1, J(links))
  const hist = await see(U.owner1, `select billing_month, amount, closing_balance from public.biz_v_bill_adjustments order by billing_month`)
  rec('HISTORY: the resident of 101 sees each month\'s adjustment and the balance left; the resident of 102 sees none of 101\'s', hist.length === 5 && num(hist[4].closing_balance) === 0 && (await see(U.owner2, `select 1 from public.biz_v_bill_adjustments where flat_id = $1`, [FL[101]])).length === 0, J(hist))
  rec('RECONCILIATION after six months: strict reconciliation passes', (await recon()).length === 0, J(await recon()))

  // ── two people publish the same month at once ──
  await pay(FL[101], 'adv-101-b', '2026-12-20', 2000 + 3000)   // pays December, leaves 3,000 in advance
  const jan = await mkPer('2027-01-01')
  const dbUrl = (() => { const u = new URL(BASE); u.pathname = '/wb_adjseq'; return u.toString() })()
  const s1 = new Client({ connectionString: dbUrl }), s2 = new Client({ connectionString: dbUrl }); await s1.connect(); await s2.connect()
  const begin = async (s, u) => { await s.query('begin'); await s.query('set local role authenticated'); await s.query(`select set_config('request.jwt.claim.sub', $1, true)`, [u]); await s.query(`set local lock_timeout = '3s'`) }
  await begin(s1, U.treas); await begin(s2, U.admin1)
  const r1 = await s1.query(`select public.biz_publish_period($1,'publish-jan-a') r`, [jan]).then((x) => x.rows[0].r)
  const r2p = s2.query(`select public.biz_publish_period($1,'publish-jan-b') r`, [jan]).then((x) => ({ ok: x.rows[0].r })).catch((x) => ({ code: x.code, message: x.message }))
  await new Promise((res) => setTimeout(res, 500)); await s1.query('commit')
  const r2 = await r2p; await s2.query('rollback').catch(() => {})
  await s1.end(); await s2.end()
  const janAdj = await S(`select count(*)::int n, coalesce(sum(amount), 0)::numeric s from public.biz_bill_adjustments where period_id = $1`, [jan])
  rec('CONCURRENT PUBLICATION: the second person waits for the first and is then refused (the month is already published); the advance is used once (2,000 of 3,000)', !!r1 && !r2.ok && ['55000', '55P03', '40001'].includes(r2.code) && janAdj[0].n === 1 && num(janAdj[0].s) === 2000 && await adv(FL[101]) === 1000, J({ r1, r2, janAdj }))
  rec('RECONCILIATION after the concurrent attempt: passes', (await recon()).length === 0, J(await recon()))
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch(async (e) => { console.error('CRASH', e.message, e.where || '', e.stack); try { await c?.end() } catch {} process.exit(2) })
