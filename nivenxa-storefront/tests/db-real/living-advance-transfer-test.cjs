/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Moving an advance from one flat to another (package 7c) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-advance-transfer-test.cjs [results.json]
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
const err = async (f) => { try { await f(); return null } catch (e) { return e } }
const code = async (u, sql, p) => (await err(() => W(u, sql, p)) || {}).code ?? null
const S = async (sql, p) => (await c.query(sql, p)).rows
const see = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, false)
const adv = async (flat) => -num((await S(`select public.biz_i_balance($1,$2,'RESIDENT_ADVANCE') b`, [flat === FL[201] ? B : A, flat]))[0].b)
const due = async (flat) => num((await S(`select public.biz_i_balance($1,$2,'MAINT_RECEIVABLE') b`, [A, flat]))[0].b)
const totalAdv = async () => -num((await S(`select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end), 0) b from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.apartment_id = $1 and a.code = 'RESIDENT_ADVANCE'`, [A]))[0].b)
const cashAndIncome = async () => J(await S(`select a.code, sum(case e.side when 'debit' then e.amount else -e.amount end) b from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.apartment_id = $1 and (a.code in ('BANK', 'CASH') or a.type in ('income', 'expense')) group by a.code order by a.code`, [A]))
const xfer = (u, key, from, to, amt, consent = 'written', ref = 'Letter from the owner of 102, 3 Oct') => W(u, `public.biz_transfer_advance($1,$2,null,$3,$4,$5,'Owner moved to the other flat',$6,$7)`, [A, key, from, to, amt, consent, ref])
const xcode = (u, key, from, to, amt, consent = 'written', ref = 'Letter from the owner of 102, 3 Oct') => code(u, `public.biz_transfer_advance($1,$2,null,$3,$4,$5,'Owner moved to the other flat',$6,$7)`, [A, key, from, to, amt, consent, ref])
const pay = (flat, key, on, amt) => W(U.treas, `public.biz_record_resident_payment_v2($1,$2,$3,$4,$5,'BANK','upi','manager_confirmed_bank_statement','REF',null)`, [A, key, on, flat, amt])

;(async () => {
  c = await createDb(BASE, 'wb_advxfer')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Transfer Towers', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 3), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7c')
  const load = async (p) => { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  for (const p of pk.slice(0, at)) await load(p)
  const rq0 = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person sets up this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq0])
  await W(U.admin1, `public.biz_propose_maintenance_policy($1,'2026-10-01','equal',4000,null,null,null,null,false,null,null,'a synthetic policy for this test')`, [A]).then(async (id) => { await W(U.admin1, `public.biz_decide_change($1,true,'ok fine',true)`, [id]); await W(U.admin1, `public.biz_apply_change($1,true)`, [id]) })
  const per = await W(U.treas, `public.biz_create_period($1,$2)`, [A, '2026-10-01']); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [per]); await W(U.treas, 'public.biz_calculate_period($1)', [per]); await W(U.treas, `public.biz_publish_period($1,$2)`, [per, 'publish-oct'])
  const bill102 = await due(FL[102])
  await pay(FL[102], 'pay-102', '2026-10-15', bill102 + 500)
  rec('SETUP: flat 102 paid its bill and 500 more, held as advance; flat 101 owes its bill', await adv(FL[102]) === 500 && await due(FL[101]) > 0, J({ a102: await adv(FL[102]), d101: await due(FL[101]) }))
  await W(U.admin1, `public.biz_set_approval_policy($1,'maker_checker',null,'two people for everything')`, [A])
  const ledger0 = J(await S('select id, amount from public.fnd_ledger_entries order by id'))
  await load(pk[at])
  rec('THE PACKAGE changes no financial record', J(await S('select id, amount from public.fnd_ledger_entries order by id')) === ledger0)
  const sec = (await S(`select (select bool_and(relrowsecurity and not has_table_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE,DELETE') and not has_table_privilege('anon', oid, 'SELECT')) from pg_class where relname in ('biz_advance_transfers', 'biz_advance_transfer_decisions')) t,
    (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'biz\\_i\\_%' and has_function_privilege('authenticated',p.oid,'EXECUTE') or (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%') and has_function_privilege('anon',p.oid,'EXECUTE'))) f`))[0]
  rec('SECURITY: no client reads or writes the tables directly; no internal helper is callable; nothing is open to anonymous users', sec.t && num(sec.f) === 0, J(sec))

  // ══ 1. Before confirming: the balances after the move ══
  const pv = await W(U.owner2, 'public.biz_preview_advance_transfer($1,$2,$3,$4)', [A, FL[102], FL[101], 200])
  rec('PREVIEW: the owner of 102 sees both flats before and after (500 → 300, 0 → 200), and is told the move does not pay 101\'s bill', pv.ok && num(pv.from_advance_before) === 500 && num(pv.from_advance_after) === 300 && num(pv.to_advance_before) === 0 && num(pv.to_advance_after) === 200 && pv.warnings.some((w) => /NOT used/.test(w)), J(pv))
  rec('PREVIEW: too much is flagged, nothing is written', (await W(U.treas, 'public.biz_preview_advance_transfer($1,$2,$3,$4)', [A, FL[102], FL[101], 900])).ok === false && (await S('select count(*)::int n from public.biz_advance_transfers'))[0].n === 0)

  // ══ 2. Who may ask, and what is refused ══
  rec('WHO: the owner of 101 cannot move 102\'s advance; another apartment\'s administrator cannot either', await xcode(U.owner1, 'k-own-1', FL[102], FL[101], 100) === '42501' && await xcode(U.other, 'k-oth-1', FL[102], FL[101], 100) === '42501')
  rec('SAME APARTMENT: a move to a flat of another apartment is refused', await xcode(U.treas, 'k-cross-1', FL[102], FL[201], 100) === '22023')
  rec('SAME FLAT and ZERO are refused', await xcode(U.treas, 'k-same-1', FL[102], FL[102], 100) === '22023' && await xcode(U.treas, 'k-zero-1', FL[102], FL[101], 0) === '22023')
  rec('PAYER: a manager must record how the payer agreed, with a reference', await xcode(U.treas, 'k-cons-1', FL[102], FL[101], 100, null, null) === '22023' && await xcode(U.treas, 'k-cons-2', FL[102], FL[101], 100, 'written', '') === '22023')
  rec('NOT MORE THAN THERE: 600 from an advance of 500 is refused', await xcode(U.treas, 'k-big-1', FL[102], FL[101], 600) === '23514')

  // ══ 3. Two people can approve and no rule says otherwise: it waits for a second person ══
  const t1 = await xfer(U.treas, 'k-move-1', FL[102], FL[101], 200)
  rec('APPROVAL: under a two-person rule the move waits; nothing is posted yet', t1.status === 'waiting' && await adv(FL[102]) === 500 && await adv(FL[101]) === 0, J(t1))
  rec('RESERVED: while it waits, 400 more cannot be moved (only 300 is free)', await xcode(U.treas, 'k-move-2', FL[102], FL[101], 400) === '23514')
  rec('REPLAY: the same key and figures replay; the same key with other figures is refused', (await xfer(U.treas, 'k-move-1', FL[102], FL[101], 200)).replayed === true && await xcode(U.treas, 'k-move-1', FL[102], FL[101], 250) === '23505')
  rec('SECOND PERSON: the person who asked cannot approve it', await code(U.treas, `public.biz_decide_advance_transfer($1,true,'mine')`, [t1.transfer_id]) === '42501')
  const tot0 = await totalAdv(), ci0 = await cashAndIncome(), d101 = await due(FL[101])
  rec('POSTED by a second person', (await W(U.admin1, `public.biz_decide_advance_transfer($1,true,'checked the letter')`, [t1.transfer_id])).status === 'posted')
  rec('LEDGER: 102 now 300, 101 now 200; the apartment\'s total advance is unchanged', await adv(FL[102]) === 300 && await adv(FL[101]) === 200 && await totalAdv() === tot0)
  rec('LEDGER: no cash, bank, income or expense moved', await cashAndIncome() === ci0)
  rec('NOT APPLIED: 101 still owes exactly what it owed; the moved advance waits as advance', await due(FL[101]) === d101)
  const tx = await S(`select a.code, e.side, e.amount, e.flat_id from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.txn_id = (select txn_id from public.biz_advance_transfers where id = $1) order by e.side`, [t1.transfer_id])
  rec('ONE TRANSACTION, two lines: Dr advance of 102, Cr advance of 101', tx.length === 2 && tx.every((l) => l.code === 'RESIDENT_ADVANCE' && num(l.amount) === 200) && tx[0].side === 'credit' && tx[0].flat_id === FL[101] && tx[1].flat_id === FL[102], J(tx))

  // ══ 4. A resident asks in the app ══
  const t2 = await xfer(U.owner2, 'k-app-1', FL[102], FL[101], 100, null, null)
  const row2 = (await S('select consent, requested_as, status from public.biz_advance_transfers where id = $1', [t2.transfer_id]))[0]
  rec('IN THE APP: the owner of 102 asks; it is recorded as their own agreement and waits for an administrator or treasurer', row2.consent === 'in_app' && row2.requested_as === 'flat_owner' && row2.status === 'waiting', J(row2))
  rec('IN THE APP: the owner cannot approve it; the owner of 101 cannot either', await code(U.owner2, `public.biz_decide_advance_transfer($1,true,'yes')`, [t2.transfer_id]) === '42501' && await code(U.owner1, `public.biz_decide_advance_transfer($1,true,'yes')`, [t2.transfer_id]) === '42501')
  rec('IN THE APP: the treasurer turns it down with a reason; nothing moves', (await W(U.treas, `public.biz_decide_advance_transfer($1,false,'please talk to the committee first')`, [t2.transfer_id])).status === 'rejected' && await adv(FL[102]) === 300)
  const t3 = await xfer(U.owner2, 'k-app-2', FL[102], FL[101], 50, null, null)
  rec('IN THE APP: the owner may withdraw their own request', (await W(U.owner2, `public.biz_decide_advance_transfer($1,false,'changed my mind')`, [t3.transfer_id])).status === 'withdrawn')

  // ══ 5. One-person rule: posted at once; two at the same moment cannot over-use ══
  const rq = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person records in this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq])
  const race = await Promise.all([1, 2].map(async (i) => { const x = new Client({ connectionString: BASE.replace(/\/[^/?]+(\?|$)/, '/wb_advxfer$1') }); await x.connect(); try { return await run(x, U.treas, async () => (await x.query(`select public.biz_transfer_advance($1,$2,null,$3,$4,200,'Two at once','email','Email of 4 Oct') r`, [A, 'race-' + i, FL[102], FL[101]])).rows[0].r.status, true) } catch (e) { return e.code } finally { await x.end() } }))
  rec('RACE: two moves of 200 from an advance of 300 at the same moment: one posted, the other refused', race.filter((x) => x === 'posted').length === 1 && race.includes('23514') && await adv(FL[102]) === 100 && await adv(FL[101]) === 400, J(race))

  // ══ 6. Reversal ══
  rec('REVERSE: needs a reason', await code(U.treas, `public.biz_reverse_advance_transfer($1,'x')`, [t1.transfer_id]) === '22023')
  rec('REVERSE: with 400 held by 101, moving 200 back is posted at once under the one-person rule', (await W(U.treas, `public.biz_reverse_advance_transfer($1,'entered against the wrong flat')`, [t1.transfer_id])).status === 'reversed' && await adv(FL[102]) === 300 && await adv(FL[101]) === 200)
  rec('REVERSE: a second reversal replays and changes nothing', (await W(U.treas, `public.biz_reverse_advance_transfer($1,'again please')`, [t1.transfer_id])).replayed === true && await adv(FL[101]) === 200)
  const raceId = (await S(`select id from public.biz_advance_transfers where status = 'posted' and idem_key like 'race-%'`))[0].id
  await W(U.treas, `public.biz_apply_advance($1,'apply-101',public.biz_apartment_today($1),$2,150)`, [A, FL[101]])
  rec('REVERSE: refused once 101 has used the moved advance for its dues (only 50 left)', await code(U.treas, `public.biz_reverse_advance_transfer($1,'too late now')`, [raceId]) === '23514' && await adv(FL[101]) === 50)

  // ══ 7. Visibility, notices, reports, reconciliation ══
  const v1 = await see(U.owner1, 'select * from public.biz_v_advance_transfers'), vo = await see(U.other, 'select * from public.biz_v_advance_transfers'), vt = await see(U.treas, 'select * from public.biz_v_advance_transfers')
  rec('VIEW: the owner of 101 sees moves into or out of 101 without the payer\'s reference; managers see all with it; another apartment sees none', v1.length > 0 && v1.every((r) => r.from_flat_id === FL[101] || r.to_flat_id === FL[101]) && v1.every((r) => r.consent_reference === null) && vt.some((r) => r.consent_reference) && vo.length === 0)
  const n1 = await see(U.owner1, `select title from public.biz_v_my_notifications where apartment_id = $1 and kind = 'advance' order by created_at`, [A]), n2 = await see(U.owner2, `select title from public.biz_v_my_notifications where apartment_id = $1 and kind = 'advance' order by created_at`, [A])
  rec('NOTICES: both flats are told in the app (moved, received, taken back)', n1.some((n) => /received from flat 102/.test(n.title)) && n1.some((n) => /taken back/.test(n.title)) && n2.some((n) => /moved to flat 101/.test(n.title)), J({ n1, n2 }))
  const st = (await S(`select public.biz_i_statement($1,'2026-10-01',public.biz_i_local_today($1)) s`, [A]))[0].s.advances
  rec('STATEMENT: advances received count only real money (500), the moves are shown on their own, and opening + received − used = closing', num(st.received) === 500 && num(st.moved_between_flats) > 0 && num(st.opening) + num(st.received) - num(st.used) === num(st.closing), J(st))
  const lines = await W(U.treas, `public.biz_financial_report_lines($1,'advances_received','2026-10-01',public.biz_apartment_today($1))`, [A])
  rec('REPORT LINES: "advances received" lists only the payment, not the moves', lines.lines.length === 1 && num(lines.lines[0].amount) === 500, J(lines))
  const recon = (await c.query(fs.readFileSync(require('path').join(__dirname, '../../supabase/proposed/financial-acceptance-reconciliation.sql'), 'utf8'))).rows
  rec('RECONCILIATION: the strict reconciliation passes, including advances per flat and the moves check', recon[0].status === 'PASS' && recon.some((r) => r.seq === 45 && r.status === 'PASS'), J(recon.filter((r) => r.status !== 'PASS')))
  await c.query('alter table public.fnd_ledger_entries disable trigger user'); await c.query(`update public.fnd_ledger_entries set amount = amount + 1 where txn_id = (select txn_id from public.biz_advance_transfers where id = $1) `, [raceId])
  const bad = (await c.query(fs.readFileSync(require('path').join(__dirname, '../../supabase/proposed/financial-acceptance-reconciliation.sql'), 'utf8'))).rows
  rec('NEGATIVE CONTROL: a tampered move (both lines raised by 1) is caught by checks 40 and 45', bad.some((r) => r.seq === 45 && r.status === 'FAIL') && bad.some((r) => r.seq === 40 && r.status === 'FAIL'), J(bad.filter((r) => r.status !== 'PASS')))
  await c.query(`update public.fnd_ledger_entries set amount = amount - 1 where txn_id = (select txn_id from public.biz_advance_transfers where id = $1)`, [raceId]); await c.query('alter table public.fnd_ledger_entries enable trigger user')
  const aud = await S(`select distinct action from public.fnd_audit_events where action like 'advance\\_transfer%' order by 1`)
  rec('AUDIT: asked, decided, posted, reversal asked and reversed are recorded', ['advance_transfer_decided', 'advance_transfer_posted', 'advance_transfer_requested', 'advance_transfer_reversal_asked', 'advance_transfer_reversed'].every((x) => aud.some((a) => a.action === x)), J(aud))
  rec('LEDGER still balances', num((await S(`select count(*) n from (select txn_id from public.fnd_ledger_entries group by txn_id having sum(case side when 'debit' then amount else -amount end) <> 0) q`))[0].n) === 0)
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch((e) => { console.error('CRASH', e.message, e.where || '', e.stack); process.exit(2) })
