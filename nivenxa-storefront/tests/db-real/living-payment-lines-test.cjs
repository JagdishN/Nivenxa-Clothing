/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// CR-11 (19 Dec 2026): package 7n part A, "What each payment paid", on REAL local PostgreSQL. Every payment's lines must add up to the payment, including what was kept as an advance.
// The payments of the first half are recorded BEFORE 7n is installed (historical records); the rest after it. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-payment-lines-test.cjs [results.json]
const fs = require('fs')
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
// inside one rolled-back transaction: as(u) signs in u, as(null) is the test itself; F calls as u; E returns the error code (or 'OK') without spoiling the transaction
const as = async (u) => { await c.query('reset role'); if (u) { await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [u]) } }
const F = async (u, sql, p) => { await as(u); const r = (await c.query(`select ${sql} as r`, p)).rows[0].r; await as(null); return r }
const bal = async (flat, code) => num((await S(`select public.biz_i_balance($1,$2,$3) b`, [A, flat, code]))[0].b)
const liab = async (flat, code) => -(await bal(flat, code))
const PAY = (flat, key, amt, sel, rem) => `public.biz_record_resident_payment_v2('${A}','${key}','2026-08-20','${flat}',${amt},'BANK','upi','manager_confirmed_bank_statement','REF','${J(sel)}'::jsonb${rem === undefined ? '' : rem === null ? ',null' : `,array[${rem.map((x) => `'${x}'`).join(',')}]::text[]`})`

;(async () => {
  c = await createDb(BASE, 'nivenxa_payment_lines')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Settlement Towers', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 3), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'), recorded_on = '2026-01-01'; update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'), recorded_on = '2026-01-01'; update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)'), recorded_on = '2026-01-01'`).catch(async () => {
    await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`) })
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7n')
  for (const p of pk.slice(0, at)) { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  const RECON = fs.readFileSync(require('path').join(__dirname, '../../supabase/proposed/financial-acceptance-reconciliation.sql'), 'utf8')
  const PW = fs.readFileSync(require('path').join(__dirname, '../../supabase/proposed/payments-water-reconciliation.sql'), 'utf8')
  const recon = async () => [...(await S(RECON)), ...(await S(PW)).map((x) => ({ ...x, seq: 'pw' + x.seq }))].filter((x) => x.status === 'FAIL').map((x) => x.seq + ':' + x.detail)

  // ── base ──
  const rq0 = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person sets up this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq0])
  await W(U.admin1, `public.biz_propose_maintenance_policy($1,'2026-07-01','equal',4000,null,null,null,null,false,null,null,'a synthetic policy for this test')`, [A]).then(async (id) => { await W(U.admin1, `public.biz_decide_change($1,true,'ok fine',true)`, [id]); await W(U.admin1, `public.biz_apply_change($1,true)`, [id]) })
  const per = {}
  for (const m of ['2026-07-01', '2026-08-01']) { const p = await W(U.treas, `public.biz_create_period($1,$2)`, [A, m]); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [p]); await W(U.treas, 'public.biz_calculate_period($1)', [p]); await W(U.treas, `public.biz_publish_period($1,$2)`, [p, 'pub-' + m]); per[m] = p }
  await c.query(`update public.biz_maint_periods set publication_date = month, due_date = month + 9 where apartment_id = $1`, [A])
  const bill = async (m, f) => (await S('select id from public.biz_maint_bills where period_id = $1 and flat_id = $2', [per[m], FL[f]]))[0].id
  const JUL102 = await bill('2026-07-01', 102), AUG102 = await bill('2026-08-01', 102)
  const adj = async (m, f, d, amt, k) => { await W(U.treas, `public.biz_post_adjustment($1,$2,$3,$4,$5,$6)`, [per[m], FL[f], d, amt, 'gate key replacement for this flat', k]); return (await S('select id from public.biz_maint_adjustments where idem_key = $1', [k]))[0].id }
  const ADJ1 = await adj('2026-07-01', 101, 'charge', 500, 'adj-1'), ADJ2 = await adj('2026-08-01', 101, 'charge', 300, 'adj-2'), CR1 = await adj('2026-08-01', 101, 'credit', 100, 'cr-1')
  rec('BASE: bills of 2,000 for July and August for both flats; flat 101 owes charge adjustments of 500 and 300 and has a credit of 100; the ledger receivable of 101 is 4,700; reconciliation passes',
    num((await S('select sum(total) s from public.biz_maint_bills where apartment_id = $1', [A]))[0].s) === 8000 && await bal(FL[101], 'MAINT_RECEIVABLE') === 4700 && (await recon()).length === 0, J({ r: await bal(FL[101], 'MAINT_RECEIVABLE'), f: await recon() }))


  const SUP = require('path').join(__dirname, '../../supabase/proposed/'), file = (f) => fs.readFileSync(SUP + f, 'utf8')
  const lines = async (u, id) => (await run(c, u, async () => (await c.query(`select target_kind k, target_id t, amount::numeric a, mode m, payment_amount::numeric p from public.biz_v_payment_settlements where payment_id = $1 order by at nulls first, target_kind, a`, [id])).rows, false)).map((x) => ({ ...x, a: num(x.a), p: num(x.p) }))
  const sum = (l, k) => l.filter((x) => !k || x.k === k).reduce((t, x) => t + x.a, 0)
  const ids = async () => (await S('select id, amount::numeric a, method, status from public.biz_resident_payments order by recorded_at, id')).map((x) => ({ ...x, a: num(x.a) }))
  const PAID = {}
  const pay = async (key, flat, amt, sel, rem) => { const r = await W(U.treas, PAY(FL[flat], key, amt, sel, rem)); PAID[key] = r.payment_id; return r.payment_id }
  const auto = async (key, flat, amt) => { const r = await W(U.treas, `public.biz_record_resident_payment($1,$2,'2026-08-20',$3,$4,'BANK','upi','manager_confirmed_bank_statement','REF')`, [A, key, FL[flat], amt]); PAID[key] = r.payment_id; return r.payment_id }
  const undo = async (id, key) => { let r = await W(U.treas, `public.biz_reverse_resident_payment($1,$2,'recorded against the wrong flat','2026-08-25')`, [id, key]); if (r && r.status === 'waiting') r = await W(U.admin1, `public.biz_decide_financial_request($1,true,'agreed after checking the bank statement')`, [r.request_id]); return r }
  const fp = async () => J(await S(`select (select md5(string_agg(x::text, '|' order by x.id)) from public.fnd_ledger_transactions x) t, (select md5(string_agg(x::text, '|' order by x.id)) from public.fnd_ledger_entries x) e, (select md5(string_agg(x::text, '|' order by x.id)) from public.biz_resident_payments x) p,
    (select md5(string_agg(x::text, '|' order by x.id)) from public.biz_payment_remainders x) r, (select md5(string_agg(x::text, '|')) from (select * from public.biz_payment_allocations order by 1, 2, 3) x) a`))

  // ── historical: recorded before 7n ──
  await pay('h-partial', 102, 700, [{ bill: JUL102, amount: 700 }])                                         // partial payment, nothing left over
  await pay('h-advance', 102, 1000, [{ bill: JUL102, amount: 600 }], ['advance'])                            // partial, the rest kept as advance
  await pay('h-unapplied', 102, 900, [{ bill: JUL102, amount: 100 }], ['unapplied'])                         // 800 held back
  await W(U.treas, `public.biz_apply_unapplied_money($1,'h-ap',$2::jsonb,200,'300 to August and 200 kept as advance')`, [PAID['h-unapplied'], J([{ bill: AUG102, amount: 300 }])])   // 300 bill, 200 advance, 300 still held
  await auto('h-over', 101, 4900)                                                                             // everything owed and 200 (incl. the credit) kept as advance, automatically
  await W(U.treas, `public.biz_apply_advance($1,'h-use','2026-08-21',$2,150)`, [A, FL[102]]).then((r) => { PAID['h-use'] = r.payment_id })   // paid FROM the advance
  await pay('h-undone', 102, 500, [{ bill: AUG102, amount: 100 }], ['advance']); await undo(PAID['h-undone'], 'h-undo')
  const before = {}; for (const [k, id] of Object.entries(PAID)) before[k] = await lines(U.treas, id)
  rec('BEFORE 7n: the lines of the payments with a part kept as an advance fall short of the payment (the defect is real)', sum(before['h-advance']) === 600 && sum(before['h-unapplied']) === 700 && sum(before['h-over']) === 4700 && sum(before['h-undone']) === 100 && sum(before['h-partial']) === 700, J(before))
  const fp0 = await fp(), bal0 = J([await liab(FL[101], 'RESIDENT_ADVANCE'), await liab(FL[102], 'RESIDENT_ADVANCE'), await bal(FL[102], 'MAINT_RECEIVABLE')]), rc0 = await recon()
  rec('PRE-CHECK passes; it counts the payments that gain lines', (await S(file('payment-lines-pre-check.sql')))[0].status === 'PASS')
  await c.query(readMigration(pk[at].file))
  const ver = await S(file('payment-lines-post-deploy-verification.sql'))
  rec('VERIFICATION passes after 7n and lists no payment whose parts do not add up', ver[0].status === 'PASS' && / \/ 0$/.test(ver.find((x) => x.seq === 40).detail), J(ver.filter((x) => x.status !== 'PASS')))
  rec('7n writes nothing: every transaction, ledger entry, payment, remainder and allocation is byte for byte what it was; balances and reconciliation are unchanged', await fp() === fp0 && J([await liab(FL[101], 'RESIDENT_ADVANCE'), await liab(FL[102], 'RESIDENT_ADVANCE'), await bal(FL[102], 'MAINT_RECEIVABLE')]) === bal0 && J(await recon()) === J(rc0) && rc0.length === 0, J(await recon()))
  const L = {}; for (const [k, id] of Object.entries(PAID)) L[k] = await lines(U.treas, id)
  rec('HISTORICAL partial payment: one line of 700, no advance line', J(L['h-partial'].map((x) => [x.k, x.a])) === '[["bill",700]]', J(L['h-partial']))
  rec('HISTORICAL partial payment with the rest kept as advance: 600 + 400 advance (explicit) = 1,000', sum(L['h-advance'], 'bill') === 600 && sum(L['h-advance'], 'advance') === 400 && L['h-advance'].find((x) => x.k === 'advance').m === 'explicit' && sum(L['h-advance']) === 1000, J(L['h-advance']))
  rec('HISTORICAL held-back money applied later: bills 400, advance 200 (to_advance), still held 300 = 900', sum(L['h-unapplied'], 'bill') === 400 && sum(L['h-unapplied'], 'advance') === 200 && L['h-unapplied'].find((x) => x.k === 'advance').m === 'to_advance' && sum(L['h-unapplied'], 'unapplied') === 300, J(L['h-unapplied']))
  rec('HISTORICAL automatic payment of more than is owed: bills 4,000, adjustments 700, advance 200 = 4,900', sum(L['h-over'], 'bill') === 4000 && sum(L['h-over'], 'adjustment') === 700 && sum(L['h-over'], 'advance') === 200 && L['h-over'].find((x) => x.k === 'advance').m === 'automatic', J(L['h-over']))
  rec('HISTORICAL payment taken FROM an advance: its lines are the dues it paid (150); no advance line, because the advance is where the money came from', sum(L['h-use']) === 150 && !L['h-use'].some((x) => x.k === 'advance'), J(L['h-use']))
  rec('HISTORICAL reversed payment: still shows all its parts (100 + 400 advance) and stays marked reversed; the reversal adds no line', sum(L['h-undone'], 'advance') === 400 && sum(L['h-undone']) === 500 && (await S(`select distinct payment_status s from public.biz_resident_payments p, lateral (select p.status payment_status) z where id = $1`, [PAID['h-undone']]))[0].s === 'reversed', J(L['h-undone']))
  rec('every line that existed before is still there, unchanged', Object.keys(before).every((k) => before[k].every((x) => L[k].some((y) => y.k === x.k && y.t === x.t && y.a === x.a && y.m === x.m)) && L[k].filter((x) => x.k !== 'advance').length === before[k].length))

  // ── recorded after 7n ──
  await pay('n-many', 102, 1500, [{ bill: JUL102, amount: 200 }, { bill: AUG102, amount: 900 }], ['advance'])
  let l = await lines(U.treas, PAID['n-many']); rec('several allocations and an advance: 200 + 900 + 400 = 1,500', l.filter((x) => x.k === 'bill').length === 2 && sum(l, 'advance') === 400 && sum(l) === 1500, J(l))
  // reallocation: 300 released from August goes to the advance, later 250 of it back to the bill
  await W(U.treas, `public.biz_reallocate_payment($1,'n-rl1',$2::jsonb,null,'August was paid too early')`, [PAID['n-many'], J([{ bill: AUG102, amount: 300 }])])
  l = await lines(U.treas, PAID['n-many']); rec('REALLOCATION: 300 released to the advance is listed as released (-300 from the bill, +300 advance); still 1,500 in all', sum(l, 'advance') === 700 && sum(l, 'bill') === 800 && l.some((x) => x.k === 'advance' && x.m === 'release' && x.a === 300) && sum(l) === 1500, J(l))
  await W(U.treas, `public.biz_reallocate_payment($1,'n-rl2',null,$2::jsonb,'the owner wants August paid after all')`, [PAID['n-many'], J([{ bill: AUG102, amount: 250 }])])
  l = await lines(U.treas, PAID['n-many']); rec('REALLOCATION back: 250 taken out of the advance to the bill; still 1,500 in all', sum(l, 'advance') === 450 && sum(l, 'bill') === 1050 && l.some((x) => x.k === 'advance' && x.m === 'reallocation' && x.a === -250) && sum(l) === 1500, J(l))
  await pay('n-held', 102, 80, [], ['unapplied']).catch((e) => rec('held payment recorded', false, e.message))
  l = await lines(U.treas, PAID['n-held'] ?? PAID['n-many']); rec('UNAPPLIED only: 80 held, no advance line', sum(l, 'unapplied') === 80 && sum(l) === 80, J(l))
  await pay('n-undone', 102, 120, [{ bill: JUL102, amount: 20 }], ['advance']); await undo(PAID['n-undone'], 'n-undo'); l = await lines(U.treas, PAID['n-undone'])
  rec('REVERSAL after 7n: all parts stay listed (20 + 100 advance) and the reversal adds nothing', sum(l) === 120 && sum(l, 'advance') === 100, J(l))
  const all = await ids(), off = []
  for (const p of all) { const s = sum(await lines(U.treas, p.id)); if (Math.abs(s - p.a) > 0.005) off.push([p.id, p.method, p.a, s]) }
  rec(`EVERY payment (${all.length}, before and after 7n, posted and reversed): the parts add up to the payment`, off.length === 0 && all.length === 9, J(off))
  const advL = num((await S(`select -coalesce(sum(case l.side when 'debit' then l.amount else -l.amount end), 0) b from public.fnd_ledger_entries l join public.fnd_ledger_accounts a on a.id = l.account_id where a.code = 'RESIDENT_ADVANCE' and l.apartment_id = $1`, [A]).catch(() => [{ b: NaN }]))[0].b)
  let parts = 0; for (const p of all) if (p.status === 'posted') { const x = await lines(U.treas, p.id); parts += p.method === 'advance' ? -p.a : sum(x, 'advance') }
  rec('the advance lines of the posted payments, less what was paid from advances, equal the advance balance in the ledger', Math.abs(parts - advL) < 0.005, J({ parts, advL }))

  // ── who sees what ──
  const seen = async (u) => (await run(c, u, async () => (await c.query('select distinct flat_id f from public.biz_v_payment_settlements')).rows, false)).map((x) => x.f).sort()
  rec('PERMISSIONS: the owner of 102 sees only the payments of 102 (with their advance lines); the owner of 101 only 101; a manager both; the administrator of another apartment none', J(await seen(U.owner2)) === J([FL[102]]) && J(await seen(U.owner1)) === J([FL[101]]) && (await seen(U.treas)).length === 2 && (await seen(U.other)).length === 0)
  rec('PERMISSIONS: a resident gets the same lines for the own payment as the treasurer', J(await lines(U.owner2, PAID['h-advance'])) === J(L['h-advance']) && (await lines(U.owner1, PAID['h-advance'])).length === 0)
  let e = null; try { await run(c, null, async () => { await c.query('set local role anon'); await c.query('select 1 from public.biz_v_payment_settlements') }, false) } catch (x) { e = x }
  rec('PERMISSIONS: a signed-out visitor is refused', e?.code === '42501', e?.message)
  rec('RECONCILIATION passes at the end', (await recon()).length === 0, J(await recon()))

  // ── recovery ──
  const fp1 = await fp()
  await c.query(file('payment-lines-forward-recovery.sql')); await c.query(file('payment-lines-forward-recovery.sql'))
  rec('RECOVERY (twice): the list is as 7g defined it again; no record changed, including those recorded after 7n', sum(await lines(U.treas, PAID['h-advance'])) === 600 && await fp() === fp1)
  await pay('r-adv', 102, 60, [{ bill: JUL102, amount: 10 }], ['advance'])
  await c.query(file('payment-lines-forward-recovery-reenable.sql')); await c.query(file('payment-lines-forward-recovery-reenable.sql'))
  const v2 = await S(file('payment-lines-post-deploy-verification.sql'))
  rec('RE-ENABLE (twice): the verification passes and a payment recorded in between shows its advance too', v2[0].status === 'PASS' && sum(await lines(U.treas, PAID['r-adv'])) === 60, J(v2.filter((x) => x.status !== 'PASS')))
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch(async (e) => { console.error('CRASH', e.message, e.where || '', e.stack); try { await c?.end() } catch {} process.exit(2) })
