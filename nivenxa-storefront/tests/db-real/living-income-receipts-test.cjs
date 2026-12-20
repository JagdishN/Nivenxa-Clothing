/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Other income, transfers, prepaid release (package 6w) and receipts (package 6x) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-income-receipts-test.cjs [results.json]
const fs = require('fs')
const { Client } = require('pg')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), admin2: uid(3), owner1: uid(4), owner2: uid(5), other: uid(6), tenant: uid(7) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 201: 'f4000000-0000-4000-8000-000000000004' }
const results = []; let fails = 0, c, k = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 700))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const err = async (f) => { try { await f(); return null } catch (e) { return e } }
const code = async (u, sql, p) => (await err(() => W(u, sql, p)) || {}).code ?? null
const S = async (sql, p) => (await c.query(sql, p)).rows
const asU = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, false)
const direct = async (u, sql, p) => (await err(() => run(c, u, () => c.query(sql, p), true)) || {}).code ?? null
const inc = (u, o) => W(u, `public.biz_record_income($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`, [o.ap ?? A, o.key ?? `income-${++k}`, o.on ?? '2026-10-10', o.cat ?? 'MISC', o.amt ?? 500, o.acc ?? 'BANK', o.fund ?? 'OPERATING', o.payer ?? 'outside', o.method ?? (o.acc === 'CASH' ? 'cash' : 'upi'), o.desc ?? 'Synthetic income', o.flat ?? null, o.name === undefined ? 'A payer' : o.name, o.ref ?? null, o.confirm ?? false, o.replaces ?? null, o.line ?? null])
const incErr = async (u, o) => (await err(() => inc(u, o))) || {}
const dec = (u, id, ok = true, note = 'checked it') => W(u, `public.biz_decide_money_entry($1,$2,$3)`, [id, ok, note])
const bal = async (acc, fund) => num((await S(`select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end), 0) b from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id join public.fnd_funds f on f.id = e.fund_id where e.apartment_id = $1 and a.code = $2 and ($3::text is null or f.code = $3)`, [A, acc, fund ?? null]))[0].b)
const rep = (m = '2026-10-01') => W(U.treas, `public.biz_period_financial_report($1,$2)`, [A, m])
const rcpt = (u, extra = '') => asU(u, `select * from public.biz_v_receipts where apartment_id = $1 ${extra} order by seq`, [A])

;(async () => {
  c = await createDb(BASE, 'wb_income')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Synthetic Towers', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n, u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.admin2, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '6w')
  const load = async (p) => { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  for (const p of pk.slice(0, at)) await load(p)
  // one payment recorded before either package, to prove receipts can be issued for it later
  const oldPay = await W(U.treas, `public.biz_record_resident_payment_v2($1,'before-packages','2026-09-10',$2,100,'BANK','upi','manager_confirmed_bank_statement','OLD',null)`, [A, FL[102]])
  const n0 = J(await S('select id, amount from public.fnd_ledger_entries order by id'))
  for (const p of pk.slice(at)) await load(p)
  rec('THE PACKAGES change no financial record and issue nothing by themselves', J(await S('select id, amount from public.fnd_ledger_entries order by id')) === n0 && num((await S('select count(*) n from public.biz_receipts'))[0].n) === 0)
  const sec = (await S(`select (select bool_and(relrowsecurity and not has_table_privilege('authenticated', oid, 'INSERT,UPDATE,DELETE') and not has_table_privilege('anon', oid, 'SELECT')) from pg_class where relname in ('biz_money_entries','biz_money_entry_decisions','biz_money_entry_documents','biz_income_categories','biz_receipts')) t,
    (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'biz\\_i\\_%' and has_function_privilege('authenticated',p.oid,'EXECUTE') or (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%') and has_function_privilege('anon',p.oid,'EXECUTE'))) f`))[0]
  rec('SECURITY: row-level security, no client writes, no internal helper callable, nothing open to anonymous users', sec.t && num(sec.f) === 0, J(sec))
  rec('SECURITY: direct writes to entries, decisions and receipts are refused', (await direct(U.admin1, `insert into public.biz_money_entries (apartment_id) values ('${A}')`)) === '42501' && (await direct(U.admin1, `update public.biz_receipts set amount = 1`)) === '42501' && (await direct(U.admin1, `insert into public.biz_money_entry_decisions (entry_id) values ('${A}')`)) === '42501')

  // Package 7n (CS-03): someone with no connection to the apartment is refused with the SAME answer as for an id that does not exist.
  const UNKNOWN = 'PT404', NOBODY = 'ffffffff-0000-4000-8000-000000000000'
  // ══ 1. Recording, with the approval rule ══
  const cats = await asU(U.owner1, `select code from public.biz_v_income_categories where apartment_id = $1 and code <> 'DEPOSIT_DEDUCTION'`, [A])   // 7a adds a deduction category that is listed but never choosable
  rec('KINDS: the seven standard kinds are listed', cats.length === 7)
  rec('WHO: a resident and another apartment\'s administrator cannot record income', (await incErr(U.owner1, {})).code === '42501' && (await incErr(U.other, {})).code === '42501')
  const i1 = await inc(U.treas, { cat: 'SCRAP', amt: 800, desc: 'Old newspapers sold', name: 'Scrap dealer' })
  rec('APPROVAL: with two or more people able to approve, recorded income waits and posts nothing', i1.status === 'waiting' && await bal('OTHER_INCOME') === 0 && (await rcpt(U.admin1)).length === 0, J(i1))
  rec('APPROVAL: the person who recorded it, a resident and an outsider cannot approve it', await code(U.treas, `public.biz_decide_money_entry($1,true,'mine')`, [i1.entry_id]) === '42501' && await code(U.owner1, `public.biz_decide_money_entry($1,true,'mine')`, [i1.entry_id]) === '42501' && await code(U.other, `public.biz_decide_money_entry($1,true,'mine')`, [i1.entry_id]) === UNKNOWN && await code(U.other, `public.biz_decide_money_entry($1,true,'mine')`, [NOBODY]) === UNKNOWN)
  await dec(U.admin1, i1.entry_id)
  rec('APPROVAL: another manager approves; bank and other income move by exactly that amount', await bal('OTHER_INCOME', 'OPERATING') === -800 && await bal('BANK', 'OPERATING') === 900)
  rec('APPROVAL: it cannot be decided again', await code(U.admin2, `public.biz_decide_money_entry($1,true,'again')`, [i1.entry_id]) === '55000')
  const i2 = await inc(U.treas, { amt: 70 }); await dec(U.admin1, i2.entry_id, false, 'not ours')
  rec('REFUSED: posts nothing, and a reason is required', await bal('OTHER_INCOME') === -800 && await code(U.admin1, `public.biz_decide_money_entry($1,false,'')`, [(await inc(U.treas, { amt: 71 })).entry_id]) === '22023')
  const before = num((await S('select count(*) n from public.biz_money_entries'))[0].n)
  const r1 = await inc(U.treas, { key: 'same-key-1', amt: 333 }), r2 = await inc(U.treas, { key: 'same-key-1', amt: 333 })
  rec('REPLAY: the same request records once; the same key with a different amount is refused', r2.replayed && r1.entry_id === r2.entry_id && num((await S('select count(*) n from public.biz_money_entries'))[0].n) === before + 1 && (await incErr(U.treas, { key: 'same-key-1', amt: 334 })).code === '23505')
  // from here the rule lets one person record and approve
  const rq = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'synthetic test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq])
  rec('RELAXED RULE: what already waited still needs a second person', await code(U.treas, `public.biz_decide_money_entry($1,true,'now alone')`, [r1.entry_id]) === '42501'); await dec(U.admin1, r1.entry_id)
  rec('SINGLE RULE: income posts at once', (await inc(U.treas, { cat: 'BANK_INTEREST', amt: 12.5, payer: 'bank', name: null, desc: 'Interest for September' })).status === 'posted')

  // ══ 2. What is NOT income ══
  await W(U.treas, `public.biz_record_resident_payment_v2($1,'p-adv-1','2026-10-01',$2,1000,'BANK','upi','manager_confirmed_bank_statement','ADV',null)`, [A, FL[102]])
  await W(U.admin1, `public.biz_propose_maintenance_policy($1,'2026-10-01','equal',2000,null,null,null,null,false,null,null,'a synthetic policy for this test')`, [A]).then(async (id) => { await W(U.admin1, `public.biz_decide_change($1,true,'ok fine',true)`, [id]); await W(U.admin1, `public.biz_apply_change($1,true)`, [id]) })
  const per = await W(U.treas, `public.biz_create_period($1,'2026-10-01')`, [A]); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [per]); await W(U.treas, 'public.biz_calculate_period($1)', [per]); await W(U.treas, `public.biz_publish_period($1,'publish-oct-01')`, [per])
  const owes = await incErr(U.treas, { payer: 'resident', flat: FL[101], amt: 1000, name: null })
  rec('DUES: money from a flat that owes bills is questioned, saying how much it owes', owes.code === '55000' && /owes 1000\.00 on/.test(owes.message), owes.message)
  rec('DUES: confirming that it is something else records it', (await inc(U.treas, { payer: 'resident', flat: FL[101], amt: 40, name: null, confirm: true, desc: 'Hall deposit forfeited' })).status === 'posted')
  if (manifest.ordered().some((p) => p.key === '6y')) {
    const a1 = await W(U.treas, `public.biz_post_adjustment($1,$2,'credit',25,'synthetic goodwill credit','adj-d-1')`, [per, FL[102]]), a2 = await W(U.treas, `public.biz_post_adjustment($1,$2,'credit',25,'synthetic goodwill credit','adj-d-1')`, [per, FL[102]])
    const a3 = await err(() => W(U.treas, `public.biz_post_adjustment($1,$2,'credit',30,'synthetic goodwill credit','adj-d-1')`, [per, FL[102]]))
    rec('ADJUSTMENT (finding D): the same adjustment sent twice records once; the same key with different figures is refused and says what was recorded', a2.replayed === true && a1.txn_id === a2.txn_id && a3?.code === '23505' && /different figures \(credit 25/.test(a3.message), a3?.message)
  }
  rec('DUES: recording it did not touch the flat\'s bill or advance', num((await S(`select public.biz_i_balance($1,$2,'MAINT_RECEIVABLE') b`, [A, FL[101]]))[0].b) === 1000)
  const bankBefore = await bal('BANK')
  const adv = await inc(U.treas, { amt: 5, desc: 'Plain income' }); const dup = await incErr(U.treas, { amt: 5, desc: 'Plain income' })
  rec('DUPLICATE: the same amount, day and payer is questioned', adv.status === 'posted' && dup.code === '55000' && /already recorded/.test(dup.message))
  const race = await Promise.all([1, 2].map(async (i) => { const x = new Client({ connectionString: BASE.replace(/\/[^/?]+(\?|$)/, '/wb_income$1') }); await x.connect(); try { return await run(x, U.treas, async () => (await x.query(`select public.biz_record_income($1,$2,'2026-10-11','MISC',77,'BANK','OPERATING','outside','upi','Same money twice') r`, [A, 'race-key-' + i])).rows[0].r.status, true) } catch (e) { return e.code } finally { await x.end() } }))
  rec('DUPLICATE: two people recording the same money at the same moment: one is accepted', race.filter((x) => x === 'posted').length === 1 && race.includes('55000'), J(race))
  rec('VALIDATION: future date, zero, third decimal, cash into the bank, unknown fund, unknown kind, resident without a flat, another apartment\'s flat', (await incErr(U.treas, { on: '2099-01-01' })).code === '22023' && (await incErr(U.treas, { amt: 0 })).code === '22023' && (await incErr(U.treas, { amt: 1.005 })).code === '22023' && (await incErr(U.treas, { method: 'cash' })).code === '23514' && (await incErr(U.treas, { fund: 'NOPE' })).code === '22023' && (await incErr(U.treas, { cat: 'NOPE' })).code === '22023' && (await incErr(U.treas, { payer: 'resident' })).code === '23514' && (await incErr(U.treas, { payer: 'resident', flat: FL[201] })).code === '22023')
  rec('...and none of those left anything behind', await bal('BANK') === bankBefore + 5 + 77)

  // ══ 3. Event funds and own kinds ══
  rec('FESTIVAL: contributions are refused outside an event fund', (await incErr(U.treas, { cat: 'FESTIVAL' })).code === '22023')
  const diw = await W(U.treas, `public.biz_add_event_fund($1,'Diwali 2026')`, [A])
  rec('FESTIVAL: a fund is added once per name, by managers only', /^EVENT_/.test(diw) && await code(U.treas, `public.biz_add_event_fund($1,'diwali 2026')`, [A]) === '55000' && await code(U.owner1, `public.biz_add_event_fund($1,'Mine now')`, [A]) === '42501')
  await inc(U.treas, { cat: 'FESTIVAL', fund: diw, acc: 'CASH', amt: 2500, payer: 'resident', flat: FL[102], name: null, confirm: true, desc: 'Diwali contribution' }); await inc(U.treas, { cat: 'SPONSORSHIP', fund: diw, amt: 4000, name: 'Local shop', desc: 'Diwali sponsor' })
  rec('FESTIVAL: event money is event income, in that fund only', await bal('EVENT_INCOME', diw) === -6500 && await bal('EVENT_INCOME', 'OPERATING') === 0 && await bal('CASH', diw) === 2500)
  rec('OWN KINDS: an apartment adds its own; a standard name is refused; a switched-off kind cannot be used', await (async () => { const id = await W(U.treas, `public.biz_add_income_category($1,'MOBILE_TOWER','Mobile tower rent')`, [A]); const ok = (await inc(U.treas, { cat: 'MOBILE_TOWER', amt: 10000, name: 'Tower company' })).status === 'posted'; const no = await code(U.treas, `public.biz_add_income_category($1,'SCRAP','x scrap')`, [A]); await W(U.treas, 'public.biz_set_income_category_active($1,false)', [id]); return ok && no === '22023' && (await incErr(U.treas, { cat: 'MOBILE_TOWER', amt: 9 })).code === '22023' })())

  // ══ 4. Transfers ══
  const move = (u, amt, fa, ff, ta, tf, key) => W(u, `public.biz_record_transfer($1,$2,'2026-10-15',$3,$4,$5,$6,$7,'Moving money')`, [A, key ?? `move-${++k}`, amt, fa, ff, ta, tf])
  const tot = async () => await bal('BANK') + await bal('CASH'); const t0 = await tot(), inc0 = await bal('OTHER_INCOME')
  await move(U.treas, 1000, 'CASH', diw, 'BANK', diw); await move(U.treas, 500, 'BANK', 'OPERATING', 'BANK', 'RESERVE')
  rec('TRANSFER: cash to bank, and one fund to another: totals do not change and nothing becomes income', await tot() === t0 && await bal('OTHER_INCOME') === inc0 && await bal('CASH', diw) === 1500 && await bal('BANK', 'RESERVE') === 500)
  rec('TRANSFER: every fund still balances on its own', (await S(`select f.code from public.fnd_ledger_entries e join public.fnd_funds f on f.id = e.fund_id group by f.code having sum(case side when 'debit' then amount else -amount end) <> 0`)).length === 0)
  rec('TRANSFER: more than the fund holds, to itself, or by a resident is refused', (await err(() => move(U.treas, 999999, 'CASH', diw, 'BANK', diw))).code === '55000' && (await err(() => move(U.treas, 1, 'BANK', diw, 'BANK', diw))).code === '23514' && (await err(() => move(U.owner1, 1, 'CASH', diw, 'BANK', diw))).code === '42501')

  // ══ 5. Prepaid release ══
  const ex = async (treat, amt) => { const id = await W(U.treas, `public.biz_create_expense($1,'SECURITY',null,'Vendor','Yearly contract',$2,'2026-10-02','2026-10-02',$3,'bank',null,'OPERATING')`, [A, amt, treat]); await W(U.treas, `public.biz_decide_recovery($1,'none')`, [id]); await W(U.treas, 'public.biz_submit_expense($1)', [id]); await W(U.admin1, 'public.biz_approve_expense($1)', [id]); await W(U.treas, 'public.biz_recognise_expense($1)', [id]); return id }
  const pre = await ex('prepaid', 1200), opx = await ex('operating', 10)
  const rel = (e, amt, on = '2026-10-31', key) => W(U.treas, `public.biz_release_prepaid($1,$2,$3,$4)`, [e, key ?? `release-${++k}`, on, amt])
  await rel(pre, 100)
  rec('PREPAID: releasing a month moves it into spending', await bal('PREPAID_EXPENSE') === 1100 && await bal('EXPENSE') === 110)
  rec('PREPAID: more than is left, before it was paid, or an ordinary expense is refused', (await err(() => rel(pre, 1101))).code === '55000' && (await err(() => rel(pre, 1, '2026-10-01'))).code === '22023' && (await err(() => rel(opx, 1))).code === '55000')
  rec('PREPAID: the expense cannot be voided while a release stands', await code(U.treas, `public.biz_void_expense($1,'cancel it')`, [pre]) === '55000')

  // ══ 6. Reversal ══
  const bad = await inc(U.treas, { cat: 'DONATION', amt: 600, name: 'A donor' }); const b0 = await bal('OTHER_INCOME')
  rec('REVERSAL: needs a reason and a date not before the entry', await code(U.treas, `public.biz_reverse_money_entry($1,'')`, [bad.entry_id]) === '22023' && await code(U.treas, `public.biz_reverse_money_entry($1,'wrong','2026-10-01')`, [bad.entry_id]) === '22023')
  await W(U.treas, `public.biz_reverse_money_entry($1,'entered twice','2026-10-12')`, [bad.entry_id]); const again = await W(U.treas, `public.biz_reverse_money_entry($1,'entered twice')`, [bad.entry_id])
  rec('REVERSAL: the ledger is put back by an opposite entry; a second reversal does nothing', await bal('OTHER_INCOME') === b0 + 600 && again.replayed === true && num((await S(`select count(*) n from public.fnd_ledger_transactions where source_type = 'money_entry' and source_id = $1`, [bad.entry_id]))[0].n) === 2)
  rec('CORRECTION: the right entry names the one it replaces', (await inc(U.treas, { cat: 'DONATION', amt: 60, name: 'A donor', replaces: bad.entry_id })).status === 'posted' && (await incErr(U.treas, { amt: 1, replaces: i1.entry_id })).code === '55000')
  await W(U.admin1, `public.biz_set_approval_policy($1,'maker_checker',null,'strict again')`, [A])
  const s1 = await W(U.treas, `public.biz_reverse_money_entry($1,'strict now','2026-10-20')`, [i1.entry_id]); const mid = await bal('OTHER_INCOME')
  rec('REVERSAL under the strict rule waits for a second person and changes nothing yet', s1.status === 'reversal_waiting' && await code(U.treas, `public.biz_decide_money_entry($1,true,'me')`, [i1.entry_id]) === '42501')
  await dec(U.admin2, i1.entry_id, false, 'keep it'); const kept = (await S('select status from public.biz_money_entries where id = $1', [i1.entry_id]))[0].status === 'posted' && await bal('OTHER_INCOME') === mid
  await W(U.treas, `public.biz_reverse_money_entry($1,'asked again','2026-10-20')`, [i1.entry_id]); await dec(U.admin2, i1.entry_id)
  rec('REVERSAL: refused keeps it; approved reverses it', kept && await bal('OTHER_INCOME') === mid + 800)
  const other = []; for (const x of [adv.entry_id, NOBODY]) other.push(await code(U.other, `public.biz_reverse_money_entry($1,'not yours')`, [x]), await code(U.other, `public.biz_add_money_document($1,'x','y','application/pdf',5)`, [x]))
  rec('CROSS-APARTMENT: another apartment\'s administrator cannot reverse, attach to or release anything here', other.every((x) => x === UNKNOWN)
    && await code(U.other, `public.biz_release_prepaid($1,'x-other-1','2026-10-31',1)`, [pre]) === UNKNOWN && await code(U.other, `public.biz_release_prepaid($1,'x-other-2','2026-10-31',1)`, [NOBODY]) === UNKNOWN)
  rec('HISTORY: the database owner cannot change or delete a recorded entry', (await err(() => c.query('update public.biz_money_entries set amount = 1'))).code === '55000' && (await err(() => c.query('delete from public.biz_money_entries where id = $1', [adv.entry_id]))).code === '55000')

  // ══ 7. Documents ══
  const path = `${A}/${adv.entry_id}/${uid(8)}-note.pdf`, sha = 'a'.repeat(64)
  const doc = await W(U.treas, `public.biz_add_money_document($1,$2,$3,'application/pdf',100)`, [adv.entry_id, path, sha])
  rec('DOCUMENTS: only managers of this apartment may read or store them', (await asU(U.treas, `select public.biz_expense_doc_access($1,false) r, public.biz_expense_doc_access($1,true) w`, [path]))[0].r === true && (await asU(U.owner1, `select public.biz_expense_doc_access($1,false) r`, [path]))[0].r === false && (await asU(U.other, `select public.biz_expense_doc_access($1,true) r`, [path]))[0].r === false)
  rec('DOCUMENTS: wrong place, wrong type and a second copy are refused', await code(U.treas, `public.biz_add_money_document($1,$2,$3,'application/pdf',100)`, [adv.entry_id, `${B}/${adv.entry_id}/${uid(8)}-x.pdf`, 'b'.repeat(64)]) === '22023' && await code(U.treas, `public.biz_add_money_document($1,$2,$3,'text/html',100)`, [adv.entry_id, path + '2', 'c'.repeat(64)]) === '22023' && await code(U.treas, `public.biz_add_money_document($1,$2,$3,'application/pdf',100)`, [adv.entry_id, path.replace('note', 'copy'), sha]) === '23505')
  await W(U.treas, `public.biz_remove_money_document($1,'wrong file')`, [doc])
  rec('DOCUMENTS: a removed one is hidden but kept', (await asU(U.treas, `select public.biz_expense_doc_access($1,false) r`, [path]))[0].r === false && num((await S('select count(*) n from public.biz_money_entry_documents'))[0].n) === 1)

  // ══ 8. Reports ══
  const r = await rep()
  rec('MONTHLY REPORT: all its own checks pass with other income in it, and the bridge to cash closes', r.all_checks_pass === true && Math.abs(num(r.checks.bridge_difference)) < 0.001, J(r.checks))
  rec('MONTHLY REPORT: other income is shown once, by kind, and equals the ledger', num(r.other_income.total) === -(await bal('OTHER_INCOME') + await bal('EVENT_INCOME')) && num(r.other_income.by_category.FESTIVAL) === 2500 && num(r.operating_result.income) === num(r.other_income.total) + 2000, J({ oi: r.other_income, inc: r.operating_result.income }))
  rec('MONTHLY REPORT: collections from residents do not include it', num(r.collections_and_balances.collected_cash) === 1000, J(r.collections_and_balances))
  const st = (await W(U.treas, `public.biz_financial_report($1,'monthly','2026-10-01','2026-10-31',false)`, [A])).periods[0].statement
  rec('STATEMENT: the same figure, inside total income and not added to it', num(st.income.other.total) === num(r.other_income.total) && num(st.income.recognised) === num(r.operating_result.income))
  const ln = await W(U.treas, `public.biz_financial_report_lines($1,'other_income','2026-10-01','2026-10-31')`, [A])
  rec('REPORT LINES: the lines behind it add up to it', num(ln.total_amount) === num(r.other_income.total), J(ln.total_amount))
  const mem = await asU(U.owner1, `select sum(amount) s from public.biz_v_other_income where apartment_id = $1`, [A])
  rec('TRANSPARENCY: a resident sees totals by month and kind, not who paid; another apartment sees nothing', num(mem[0].s) === num(r.other_income.total) && (await asU(U.owner1, `select * from public.biz_v_money_entries`)).length === 0 && (await asU(U.other, `select * from public.biz_v_other_income where apartment_id = $1`, [A])).length === 0)

  // ══ 9. Receipts ══
  const all = await rcpt(U.treas)
  rec('RECEIPTS: numbered one after another with no gap', all.every((x, i) => x.seq === i + 1) && all[0].receipt_no === 'R-000001', J(all.map((x) => x.receipt_no)))
  const entries = await S(`select id, payer_kind, payer_name, payer_flat_id, txn_id from public.biz_money_entries where kind = 'income'`)
  const want = entries.filter((e) => e.txn_id && e.payer_kind !== 'bank' && (e.payer_name || e.payer_flat_id)).map((e) => e.id).sort()
  rec('RECEIPTS: one for each posted income with a payer; none for bank interest, waiting or refused entries', J(all.filter((x) => x.entry_id).map((x) => x.entry_id).sort()) === J(want), J([all.length, want.length]))
  const p = await W(U.treas, `public.biz_record_resident_payment_v2($1,'p-rcpt-1','2026-10-16',$2,1500,'BANK','upi','manager_confirmed_bank_statement','UPI-77',null)`, [A, FL[101]])
  const one = (await rcpt(U.owner1, `and payment_id = '${p.payment_id}'`))[0]
  rec('RECEIPT: shows the apartment, flat, amount, method, reference, and what it paid: the October bill and an advance', one && one.content.apartment === 'Synthetic Towers' && one.flat_no === '101' && num(one.amount) === 1500 && one.content.reference === 'UPI-77' && one.content.lines.length === 2 && one.content.lines[0].for === 'maintenance' && num(one.content.lines[0].amount) === 1000 && one.content.lines[1].for === 'advance' && num(one.content.lines[1].amount) === 500, J(one))
  await W(U.treas, `public.biz_record_resident_payment_v2($1,'p-rcpt-1','2026-10-16',$2,1500,'BANK','upi','manager_confirmed_bank_statement','UPI-77',null)`, [A, FL[101]])
  rec('RECEIPT: sending the same payment again makes no second receipt', (await rcpt(U.treas, `and payment_id = '${p.payment_id}'`)).length === 1)
  rec('PRIVACY: a resident sees only their own flat; the neighbour, an outsider and the raw table show nothing of it', (await rcpt(U.owner1)).every((x) => x.flat_id === FL[101]) && (await rcpt(U.owner2)).every((x) => x.flat_id === FL[102]) && (await rcpt(U.other)).length === 0 && (await asU(U.owner1, 'select * from public.biz_receipts')).length === 0)
  const tm = (await S(`insert into public.fnd_memberships (user_id, apartment_id, created_by) values ($1,$2,$3) returning id`, [U.tenant, A, U.admin1]))[0].id
  await c.query(`insert into public.fnd_flat_relationships (apartment_id, flat_id, membership_id, relationship, valid_during) values ($1,$2,$3,'tenant',daterange(current_date, null, '[)'))`, [A, FL[102], tm])
  await c.query(`update public.fnd_flat_relationships set valid_during = daterange((now() at time zone 'Asia/Kolkata')::date + 1, null, '[)') where membership_id = $1`, [tm])
  rec('PRIVACY: somebody who has not moved in yet sees nothing', (await rcpt(U.tenant)).length === 0)
  const snap = J(one.content)
  const rvp = await W(U.treas, `public.biz_reverse_resident_payment($1,'rev-rcpt-1','cheque bounced','2026-10-18')`, [p.payment_id])
  // package 7d (B1): under the maker-checker rule a reversal waits for a second person, who approves it here
  if (rvp && rvp.status === 'waiting') await W(U.admin1, `public.biz_decide_financial_request($1,true,'bank confirmed the bounce')`, [rvp.request_id])
  const canc = (await rcpt(U.owner1, `and payment_id = '${p.payment_id}'`))[0]
  rec('REVERSED: the receipt keeps its number and contents and shows as cancelled, with date and reason', canc.status === 'cancelled' && canc.cancel_reason === 'cheque bounced' && J(canc.content) === snap && canc.receipt_no === one.receipt_no, J(canc))
  const dc = (await rcpt(U.treas, `and entry_id = '${bad.entry_id}'`))[0]
  rec('REVERSED: the same for other income', dc.status === 'cancelled' && dc.cancel_reason === 'entered twice')
  rec('HISTORY: the database owner cannot change or delete a receipt', (await err(() => c.query('update public.biz_receipts set amount = 1'))).code === '55000' && (await err(() => c.query('delete from public.biz_receipts'))).code === '55000')
  await W(U.treas, `public.biz_apply_advance($1,'apply-adv-1','2026-10-20',$2,10)`, [A, FL[102]]).catch(() => null)
  const n1 = (await rcpt(U.treas)).length, made = await W(U.treas, 'public.biz_issue_missing_receipts($1)', [A]), made2 = await W(U.treas, 'public.biz_issue_missing_receipts($1)', [A])
  rec('EARLIER PAYMENTS: the missing receipt is issued once, by managers only; using an advance makes none', made === 1 && made2 === 0 && (await rcpt(U.treas)).length === n1 + 1 && (await rcpt(U.owner2, `and payment_id = '${oldPay.payment_id}'`)).length === 1 && await code(U.owner1, 'public.biz_issue_missing_receipts($1)', [A]) === '42501', J([made, made2]))
  const par = await Promise.all([1, 2, 3, 4, 5].map(async (i) => { const x = new Client({ connectionString: BASE.replace(/\/[^/?]+(\?|$)/, '/wb_income$1') }); await x.connect(); try { await run(x, U.treas, () => x.query(`select public.biz_record_resident_payment_v2($1,$2,'2026-10-19',$3,$4,'BANK','upi','manager_confirmed_bank_statement',null,null)`, [A, 'par-pay-' + i, FL[102], 10 + i]), true); return 'ok' } catch (e) { return e.message } finally { await x.end() } }))
  const fin = await rcpt(U.treas)
  rec('AT ONCE: five payments together get five receipts, numbered without a gap or repeat', par.every((x) => x === 'ok') && fin.every((x, i) => x.seq === i + 1) && fin.length === n1 + 6, J(par))
  rec('FAILED: a payment that is refused leaves no receipt', await code(U.treas, `public.biz_record_resident_payment_v2($1,'bad-pay-1','2026-10-19',$2,-5,'BANK','upi','manager_confirmed_bank_statement',null,null)`, [A, FL[102]]) !== null && (await rcpt(U.treas)).length === fin.length)
  rec('LEDGER balances for every transaction', (await S(`select txn_id from public.fnd_ledger_entries group by txn_id having sum(case side when 'debit' then amount else -amount end) <> 0`)).length === 0)
  const recon = (await c.query(fs.readFileSync(require('path').join(__dirname, '../../supabase/proposed/financial-acceptance-reconciliation.sql'), 'utf8'))).rows
  rec('RECONCILIATION: the strict financial reconciliation passes after other income, transfers and reversals (cash and bank, and deposits held, agree with their own records)', recon[0].status === 'PASS', JSON.stringify(recon.filter((r) => r.status !== 'PASS')))
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch((e) => { console.error('CRASH', e.message, e.where || '', e.stack); process.exit(2) })
