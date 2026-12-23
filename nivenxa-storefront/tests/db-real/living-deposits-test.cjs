/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Refundable deposits (package 7a) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-deposits-test.cjs [results.json]
const fs = require('fs')
const { Client } = require('pg')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${String(n).padStart(2, '0')}000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const U = { admin1: uid(1), treas: uid(2), admin2: uid(3), owner1: uid(4), owner2: uid(5), other: uid(6), c1: uid(11), c2: uid(12) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', C = 'c0000000-0000-4000-8000-00000000000c'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 201: 'f4000000-0000-4000-8000-000000000004', 301: 'f5000000-0000-4000-8000-000000000005' }
const results = []; let fails = 0, c, k = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 700))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const err = async (f) => { try { await f(); return null } catch (e) { return e } }
const code = async (u, sql, p) => (await err(() => W(u, sql, p)) || {}).code ?? null
const S = async (sql, p) => (await c.query(sql, p)).rows
const see = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, false)
const bal = async (acc, apt = A, cat) => num((await S(`select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end), 0) b from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.apartment_id = $1 and a.code = $2 and ($3::text is null or e.category_code = $3)`, [apt, acc, cat ?? null]))[0].b)
const collect = (u, o = {}) => W(u, `public.biz_collect_deposit($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [o.ap ?? A, o.key ?? `deposit-${++k}`, o.on ?? '2026-11-05', o.purpose ?? 'RENOVATION', o.amt ?? 5000, o.acc ?? 'BANK', o.method ?? 'upi', o.payer ?? 'Owner of 101', o.flat === undefined ? FL[101] : o.flat, o.desc ?? 'Kitchen renovation, Nov 2026', o.ref ?? null])
const refund = (u, d, amt, o = {}) => W(u, `public.biz_refund_deposit($1,$2,$3,$4,$5,$6,$7)`, [d, o.key ?? `refund-${++k}`, o.on ?? '2026-11-20', amt, o.acc ?? 'BANK', o.method ?? 'bank_transfer', o.note ?? 'work finished, no damage'])
const deduct = (u, d, amt, why = 'lift lobby tiles cracked during the work', o = {}) => W(u, `public.biz_deduct_deposit($1,$2,$3,$4,$5)`, [d, o.key ?? `deduct-${++k}`, o.on ?? '2026-11-20', amt, why])
const dec = (u, id, ok = true) => W(u, `public.biz_decide_money_entry($1,$2,'checked it')`, [id, ok])
const dep = async (u, id) => (await see(u, 'select * from public.biz_v_deposits where deposit_id = $1', [id]))[0]

;(async () => {
  c = await createDb(BASE, 'wb_deposits')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Synthetic Towers', U.admin1], [B, 'B', U.other], [C, 'Opening Court', U.c1]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 3), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : no === '301' ? C : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.admin2, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.other, B, 'admin', null], [U.c1, C, 'admin', null], [U.c2, C, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B], [U.c1, C]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7a')
  const load = async (p) => { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  for (const p of pk.slice(0, at)) await load(p)
  const n0 = J(await S('select id, amount from public.fnd_ledger_entries order by id'))
  for (const p of pk.slice(at)) await load(p)
  rec('THE PACKAGE changes no financial record; every apartment gets a deposits-held liability account', J(await S('select id, amount from public.fnd_ledger_entries order by id')) === n0 && num((await S(`select count(*) n from public.fnd_ledger_accounts where code = 'DEPOSITS_HELD' and type = 'liability'`))[0].n) === 3)
  const sec = (await S(`select (select bool_and(relrowsecurity and not has_table_privilege('authenticated', oid, 'INSERT,UPDATE,DELETE') and not has_table_privilege('anon', oid, 'SELECT')) from pg_class where relname in ('biz_deposits','biz_deposit_purposes')) t,
    (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'biz\\_i\\_%' and has_function_privilege('authenticated',p.oid,'EXECUTE') or (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%') and has_function_privilege('anon',p.oid,'EXECUTE'))) f`))[0]
  rec('SECURITY: row-level security, no client writes, no internal helper callable, nothing open to anonymous users', sec.t && num(sec.f) === 0, J(sec))
  rec('SECURITY: a deposit cannot be written directly', (await err(() => run(c, U.admin1, () => c.query(`insert into public.biz_deposits (apartment_id, purpose_code, payer_name, description, source, created_by) values ('${A}','OTHER','x y','x y z','collected','${U.admin1}')`), true)))?.code === '42501')
  rec('PURPOSES: the six standard purposes are listed; an apartment adds its own', (await see(U.owner1, 'select code from public.biz_v_deposit_purposes where standard and apartment_id = $1', [A])).length === 6 && !!(await W(U.treas, `public.biz_add_deposit_purpose($1,'PARKING_STICKER','Parking sticker')`, [A])) && await code(U.owner1, `public.biz_add_deposit_purpose($1,'XX','Nope')`, [A]) === '42501')

  // ══ 1. Collection ══
  rec('WHO: a resident and another apartment\'s administrator cannot collect', (await err(() => collect(U.owner1)))?.code === '42501' && (await err(() => collect(U.other)))?.code === '42501')
  rec('CHECKS: a purpose, a payer and a flat of this apartment are required', (await err(() => collect(U.treas, { purpose: 'NOPE' })))?.code === '22023' && (await err(() => collect(U.treas, { payer: '' })))?.code === '22023' && (await err(() => collect(U.treas, { flat: FL[201] })))?.code === '22023')
  const d1 = await collect(U.treas, { key: 'reno-101' })
  rec('APPROVAL: with three people able to approve, the collection waits and nothing is posted', d1.status === 'waiting' && await bal('DEPOSITS_HELD') === 0 && await bal('BANK') === 0, J(d1))
  rec('APPROVAL: the person who recorded it cannot approve it', await code(U.treas, `public.biz_decide_money_entry($1,true,'mine')`, [d1.entry_id]) === '42501')
  await dec(U.admin1, d1.entry_id)
  rec('LIABILITY: bank +5000, deposits held 5000 (a liability), no income at all', await bal('BANK') === 5000 && await bal('DEPOSITS_HELD') === -5000 && await bal('OTHER_INCOME') === 0 && await bal('MAINT_INCOME') === 0)
  const rc = (await S('select receipt_no, content from public.biz_receipts where entry_id = $1', [d1.entry_id]))[0]
  rec('RECEIPT: the collection gets a numbered receipt that says it is a refundable deposit', !!rc && rc.content.kind === 'deposit' && rc.content.refundable === true && rc.content.lines[0].purpose_name === 'Renovation or interior work', J(rc))
  const r2 = await collect(U.treas, { key: 'reno-101' }), r3 = await err(() => collect(U.treas, { key: 'reno-101', amt: 5001 }))
  rec('REPLAY: the same request records once; the same key with a different amount is refused', r2.replayed === true && r2.deposit_id === d1.deposit_id && r3?.code === '23505' && num((await S('select count(*) n from public.biz_deposits'))[0].n) === 1)
  rec('NOT INCOME: the deduction category cannot be used for ordinary income', await code(U.treas, `public.biz_record_income($1,'inc-dd-1','2026-11-05','DEPOSIT_DEDUCTION',10,'BANK','OPERATING','outside','upi','not allowed here',null,'Someone',null,true)`, [A]) === '22023')
  rec('WHO SEES: the flat\'s resident sees their deposit; another flat\'s resident and another apartment do not', (await see(U.owner1, 'select * from public.biz_v_deposits')).length === 1 && (await see(U.owner2, 'select * from public.biz_v_deposits')).length === 0 && (await see(U.other, 'select * from public.biz_v_deposits')).length === 0)

  // ══ 2. Refunds and deductions never exceed what is held ══
  const f1 = await refund(U.treas, d1.deposit_id, 2000)
  rec('WAITING REFUND is reserved: another refund of 3500 is refused (only 3000 left)', f1.status === 'waiting' && (await err(() => refund(U.treas, d1.deposit_id, 3500)))?.code === '55000' && (await dep(U.admin1, d1.deposit_id)).waiting_out == 2000)
  await dec(U.admin2, f1.entry_id)
  rec('PARTIAL REFUND: bank -2000, deposits held 3000, status partly returned', await bal('BANK') === 3000 && await bal('DEPOSITS_HELD') === -3000 && (await dep(U.admin1, d1.deposit_id)).status === 'partly_returned')
  rec('DEDUCTION: a reason of at least 10 characters is required', (await err(() => deduct(U.treas, d1.deposit_id, 1000, 'damage')))?.code === '22023')
  const x1 = await deduct(U.treas, d1.deposit_id, 1000); await dec(U.admin1, x1.entry_id)
  rec('DEDUCTION: 1000 kept becomes other income (category: deduction from a deposit); deposits held 2000; bank unchanged', await bal('DEPOSITS_HELD') === -2000 && await bal('OTHER_INCOME', A, 'DEPOSIT_DEDUCTION') === -1000 && await bal('BANK') === 3000)
  rec('OVER-REFUND: more than is held is refused', (await err(() => refund(U.treas, d1.deposit_id, 2000.5)))?.code === '55000')
  rec('REVERSAL: a collection cannot be reversed while part of it was refunded or kept', await code(U.treas, `public.biz_reverse_money_entry($1,'collected by mistake','2026-11-25')`, [d1.entry_id]) === null && await code(U.admin1, `public.biz_decide_money_entry($1,true,'ok')`, [d1.entry_id]) === '55000')
  await W(U.admin1, `public.biz_decide_money_entry($1,false,'not this one')`, [d1.entry_id])
  const rv = await W(U.treas, `public.biz_reverse_money_entry($1,'paid to the wrong flat','2026-11-25')`, [x1.entry_id]); await dec(U.admin2, x1.entry_id)
  rec('REVERSAL: a deduction is reversed through the approval rule; the money is held again; income goes back', rv.status === 'reversal_waiting' && await bal('DEPOSITS_HELD') === -3000 && await bal('OTHER_INCOME', A, 'DEPOSIT_DEDUCTION') === 0)
  const f2 = await refund(U.treas, d1.deposit_id, 3000); await dec(U.admin1, f2.entry_id)
  rec('FULL REFUND: the deposit is closed and holds nothing', (await dep(U.admin1, d1.deposit_id)).status === 'closed' && num((await dep(U.admin1, d1.deposit_id)).held) === 0 && await bal('DEPOSITS_HELD') === 0)

  // ══ 3. Two refunds at once ══
  const rq = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person may record from now on')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq])
  const d2 = await collect(U.treas, { key: 'card-102', purpose: 'ACCESS_CARD', amt: 2000, flat: FL[102], payer: 'Tenant of 102', desc: 'Two access cards' })
  rec('SINGLE RULE: the collection posts at once', d2.status === 'posted')
  const race = await Promise.all([1, 2].map(async (i) => { const x = new Client({ connectionString: BASE.replace(/\/[^/?]+(\?|$)/, '/wb_deposits$1') }); await x.connect(); try { return await run(x, U.treas, async () => (await x.query(`select public.biz_refund_deposit($1,$2,'2026-11-21',1500,'BANK','upi','returned the cards') r`, [d2.deposit_id, 'race-' + i])).rows[0].r.status, true) } catch (e) { return e.code } finally { await x.end() } }))
  rec('RACE: two refunds of 1500 from 2000 at the same moment: one is posted, the other refused', race.filter((x) => x === 'posted').length === 1 && race.includes('55000') && num((await dep(U.admin1, d2.deposit_id)).held) === 500, J(race))
  const d3 = await collect(U.treas, { key: 'hall-out', purpose: 'FACILITY_BOOKING', amt: 1000, flat: null, payer: 'Visitor family', desc: 'Clubhouse booking 30 Nov' })
  rec('OUTSIDE PAYER: a deposit without a flat is recorded; no resident sees it', d3.status === 'posted' && (await see(U.owner1, 'select * from public.biz_v_deposits where deposit_id = $1', [d3.deposit_id])).length === 0)
  await W(U.treas, `public.biz_reverse_money_entry($1,'booking cancelled before payment cleared','2026-11-06')`, [d3.entry_id])
  rec('CORRECTION: an untouched collection is reversed; its receipt shows as cancelled', (await see(U.admin1, `select status from public.biz_v_receipts where entry_id = $1`, [d3.entry_id]))[0].status === 'cancelled' && (await dep(U.admin1, d3.deposit_id)).status === 'not_collected')

  // ══ 4. Reports ══
  const rep = await W(U.treas, `public.biz_period_financial_report($1,'2026-11-01')`, [A])
  rec('REPORT: the bridge to cash closes with deposits counted; the closing balance of deposits held is shown; the deduction was income', rep.checks?.bridge_closes === true && num(rep.balances?.refundable_deposits_closing ?? rep.closing?.refundable_deposits_closing ?? J(rep).match(/"refundable_deposits_closing":\s*([\d.-]+)/)?.[1]) === 500, J({ checks: rep.checks, bridge: rep.result?.bridge_to_cash }))
  rec('LEDGER balances for every transaction', num((await S(`select count(*) n from (select txn_id from public.fnd_ledger_entries group by txn_id having sum(case side when 'debit' then amount else -amount end) <> 0) q`))[0].n) === 0)
  rec('RECONCILIATION: deposits held in the ledger equal the sum of what every deposit holds', -(await bal('DEPOSITS_HELD')) === num((await S('select sum(public.biz_i_deposit_held(id)) s from public.biz_deposits where apartment_id = $1', [A]))[0].s))

  // ══ 5. Deposits held at cutover come in with the opening balances ══
  const b = await W(U.c1, `public.biz_opening_start($1,'2026-11-01')`, [C])
  rec('OPENING: every preparation asks about refundable deposits', (await S(`select label from public.biz_opening_items where batch_id = $1 and item_key = 'declaration:deposits'`, [b])).length === 1)
  rec('OPENING: a deposit needs its payer and purpose', await code(U.c1, `public.biz_opening_add($1,'deposit','Renovation deposit of 301',3000,'register page 14',$2,null,'OPERATING','operating',$3)`, [b, FL[301], { purpose: 'RENOVATION' }]) === '22023')
  await W(U.c1, `public.biz_opening_add($1,'deposit','Renovation deposit of 301',3000,'register page 14',$2,'Owner of 301','OPERATING','operating',$3)`, [b, FL[301], { purpose: 'RENOVATION' }])
  for (const i of await S(`select id from public.biz_opening_items where batch_id = $1 and decision = 'pending'`, [b])) await W(U.c1, `public.biz_opening_confirm($1,null,true,'checked the old register')`, [i.id])
  await W(U.c1, 'public.biz_opening_submit($1)', [b]); await W(U.c2, `public.biz_opening_decide($1,true,'checked against the register',true)`, [b]); await W(U.c1, 'public.biz_opening_post($1,true)', [b])
  const od = (await see(U.c1, 'select * from public.biz_v_deposits where apartment_id = $1', [C]))[0]
  rec('OPENING: posting creates the deposit with 3000 held, as a liability against the opening balance', od?.source === 'opening' && num(od.held) === 3000 && await bal('DEPOSITS_HELD', C) === -3000 && await bal('OPENING_BALANCE', C) === 3000, J(od))
  if (manifest.ordered().some((p) => p.key === '7k')) {   // package 7k: ordinary work waits for the genuine activation by an administrator
    rec('ACTIVATION (7k): before activation, the opening deposit cannot be refunded', await code(U.c1, `public.biz_refund_deposit($1,'open-ref-0','2026-11-15',1,'BANK','upi','returned after inspection')`, [od.deposit_id]) === '55000')
    const act = await err(() => W(U.c1, `public.biz_activate_apartment($1,'deposits held at cutover verified; checks for C pass',true)`, [C])); rec('ACTIVATION (7k): C is activated by its administrator', act === null, act && act.message)
  }
  const f3 = await W(U.c1, `public.biz_refund_deposit($1,'open-ref-1','2026-11-15',3000,'BANK','upi','returned after inspection')`, [od.deposit_id])
  rec('OPENING: it is refunded like any deposit (it waits for the other administrator)', f3.status === 'waiting' && (await dec(U.c2, f3.entry_id)).status === 'posted' && await bal('DEPOSITS_HELD', C) === 0)
  const aud = await S(`select distinct action from public.fnd_audit_events where action in ('deposit_opened','money_entry_recorded','money_entry_posted','money_entry_reversed','receipt_issued','deposit_purpose_added')`)
  rec('AUDIT: opened, recorded, posted, reversed, receipt and purpose are recorded', aud.length === 6, J(aud))
  const ch = await see(U.owner1, `select code, choosable from public.biz_v_income_categories where apartment_id = $1 and code = 'DEPOSIT_DEDUCTION'`, [A])
  rec('INCOME KINDS: the deduction category is listed for reports but cannot be chosen for ordinary income', ch.length === 1 && ch[0].choosable === false, J(ch))
  const recon = (await c.query(fs.readFileSync(require('path').join(__dirname, '../../supabase/proposed/financial-acceptance-reconciliation.sql'), 'utf8'))).rows
  rec('RECONCILIATION: the strict financial reconciliation passes after deposits collected, refunded, deducted and reversed (cash and bank, and deposits held, agree with their own records)', recon[0].status === 'PASS', JSON.stringify(recon.filter((r) => r.status !== 'PASS')))
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch((e) => { console.error('CRASH', e.message, e.where || '', e.stack); process.exit(2) })
