/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// CR-13 (found 19 Dec 2026, corrected by package 7p; called CR-12 in the message of commit b85fc52). Reversing a resident payment reversed its own transaction and the later moves of its held-back money (7g),
// but not the transactions its REALLOCATIONS posted (6k): the flat kept an advance nobody paid, or lacked one. The first six checks are the original ones, unchanged; with NIVENXA_UNTIL=7o they and the
// wider checks below show the behaviour before the correction. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-reversal-after-reallocation-test.cjs [results.json]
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
const tx = async (fn) => { await c.query('begin'); try { return await fn() } finally { await c.query('rollback') } }
const bal = async (flat, code) => num((await S(`select public.biz_i_balance($1,$2,$3) b`, [A, flat, code]))[0].b)
const liab = async (flat, code) => -(await bal(flat, code))
const billOpen = async (id) => num((await S('select total - public.biz_i_bill_paid(id) o from public.biz_maint_bills where id = $1', [id]))[0].o)
const PAY = (flat, key, amt, sel, rem) => `public.biz_record_resident_payment_v2('${A}','${key}','2026-08-20','${flat}',${amt},'BANK','upi','manager_confirmed_bank_statement','REF','${J(sel)}'::jsonb${rem === undefined ? '' : rem === null ? ',null' : `,array[${rem.map((x) => `'${x}'`).join(',')}]::text[]`})`

;(async () => {
  c = await createDb(BASE, 'nivenxa_reversal_realloc')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Settlement Towers', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 3), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'), recorded_on = '2026-01-01'; update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'), recorded_on = '2026-01-01'; update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)'), recorded_on = '2026-01-01'`).catch(async () => {
    await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`) })
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key))
  for (const p of pk.slice(0, process.env.NIVENXA_UNTIL ? pk.findIndex((p) => p.key === process.env.NIVENXA_UNTIL) + 1 : pk.length)) { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); if (p.key === '7p') { const pre = await S(readMigration('payment-reversal-pre-check.sql')); rec('PRE-CHECK passes before 7p', pre[0].status === 'PASS', J(pre)) } await c.query(readMigration(p.file))
    if (p.key === '7p') {
      const sql = readMigration(p.file).replace(/^begin;/m, '').replace(/commit;\s*$/, ''), again = await c.query('begin').then(() => c.query(sql)).then(() => 'installed', (e) => e.message); await c.query('rollback'); rec('7p refuses a second installation', /already installed/.test(again), again)
      const post = await S(readMigration('payment-reversal-post-deploy-verification.sql')); rec('POST-CHECK passes after 7p', post[0].status === 'PASS', J(post.filter((x) => x.status === 'FAIL')))
    } }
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
  const JUL101 = await bill('2026-07-01', 101), AUG101 = await bill('2026-08-01', 101), JUL102 = await bill('2026-07-01', 102), AUG102 = await bill('2026-08-01', 102)
  const adj = async (m, f, d, amt, k) => { await W(U.treas, `public.biz_post_adjustment($1,$2,$3,$4,$5,$6)`, [per[m], FL[f], d, amt, 'gate key replacement for this flat', k]); return (await S('select id from public.biz_maint_adjustments where idem_key = $1', [k]))[0].id }
  const ADJ1 = await adj('2026-07-01', 101, 'charge', 500, 'adj-1'), ADJ2 = await adj('2026-08-01', 101, 'charge', 300, 'adj-2'), CR1 = await adj('2026-08-01', 101, 'credit', 100, 'cr-1')
  rec('BASE: bills of 2,000 for July and August for both flats; flat 101 owes charge adjustments of 500 and 300 and has a credit of 100; the ledger receivable of 101 is 4,700; reconciliation passes',
    num((await S('select sum(total) s from public.biz_maint_bills where apartment_id = $1', [A]))[0].s) === 8000 && await bal(FL[101], 'MAINT_RECEIVABLE') === 4700 && (await recon()).length === 0, J({ r: await bal(FL[101], 'MAINT_RECEIVABLE'), f: await recon() }))


  const undo = async (id, key) => { let r = await F(U.treas, `public.biz_reverse_resident_payment($1,$2,'recorded against the wrong flat','2026-08-25')`, [id, key]); if (r && r.status === 'waiting') r = await F(U.admin1, `public.biz_decide_financial_request($1,true,'agreed after checking the bank statement')`, [r.request_id]); return r }
  const state = async () => J({ receivable: await bal(FL[102], 'MAINT_RECEIVABLE'), advance: await liab(FL[102], 'RESIDENT_ADVANCE'), bills: await billOpen(JUL102) + await billOpen(AUG102) })
  const start = await state()
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'a', 900, [{ bill: JUL102, amount: 500 }], ['advance'])); await undo(p.payment_id, 'ra')
    rec('a payment that was never reallocated is undone completely', await state() === start && (await recon()).length === 0, await state())
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'b', 900, [{ bill: JUL102, amount: 900 }]))
    await F(U.treas, `public.biz_reallocate_payment($1,'rb1',$2::jsonb,$3::jsonb,'it was meant for August')`, [p.payment_id, J([{ bill: JUL102, amount: 400 }]), J([{ bill: AUG102, amount: 400 }])]); await undo(p.payment_id, 'rb')
    rec('a reallocation from one bill to another (nothing passes through the advance) is undone completely', await state() === start && (await recon()).length === 0, await state())
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'c', 900, [{ bill: JUL102, amount: 900 }]))
    await F(U.treas, `public.biz_reallocate_payment($1,'rc1',$2::jsonb,null,'July was paid too early')`, [p.payment_id, J([{ bill: JUL102, amount: 300 }])]); rec('after the release the reconciliation passes', (await recon()).length === 0, J(await recon())); await undo(p.payment_id, 'rc')
    rec('CR-13: 300 released to the advance, then the payment reversed: nothing of it may be left', await state() === start && (await recon()).length === 0, `start ${start}; now ${await state()}; ${J(await recon())}`)
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'd', 900, [{ bill: JUL102, amount: 500 }], ['advance']))
    await F(U.treas, `public.biz_reallocate_payment($1,'rd1',null,$2::jsonb,'the advance was meant for August')`, [p.payment_id, J([{ bill: AUG102, amount: 250 }])]); await undo(p.payment_id, 'rd')
    rec('CR-13: 250 of the advance allocated to a bill, then the payment reversed: nothing of it may be left', await state() === start && (await recon()).length === 0, `start ${start}; now ${await state()}; ${J(await recon())}`)
  })

  // ── wider coverage (20 Dec 2026): the whole life of a payment ──
  const clean = async () => await state() === start && (await recon()).length === 0
  const E = async (u, sql, p) => { await c.query('savepoint e'); try { await F(u, sql, p); await c.query('release savepoint e'); return 'OK' } catch (e) { await c.query('rollback to savepoint e'); await c.query('reset role'); return e.code + ' ' + e.message } }
  const tryUndo = async (id, key) => { await c.query('savepoint u'); try { const r = await undo(id, key); await c.query('release savepoint u'); return r.status || 'OK' } catch (e) { await c.query('rollback to savepoint u'); await c.query('reset role'); return e.code + ' ' + e.message } }
  const txns = async () => num((await S('select count(*) n from public.fnd_ledger_transactions where apartment_id = $1', [A]))[0].n)
  const REALLOC = (key, rel, all) => [`public.biz_reallocate_payment($1,'${key}',$2::jsonb,$3::jsonb,'a synthetic correction')`, (id) => [id, rel ? J(rel) : null, all ? J(all) : null]]
  const move = async (id, key, rel, all) => { const [q, a] = REALLOC(key, rel, all); return F(U.treas, q, a(id)) }
  const REF = /^(23514|55000) /

  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'm', 2000, [{ bill: JUL102, amount: 1500 }], ['advance']))
    await move(p.payment_id, 'm1', [{ bill: JUL102, amount: 300 }], null); await move(p.payment_id, 'm2', null, [{ bill: AUG102, amount: 200 }]); await move(p.payment_id, 'm3', [{ bill: JUL102, amount: 400 }], [{ bill: AUG102, amount: 400 }])
    await move(p.payment_id, 'm4', [{ bill: AUG102, amount: 150 }], [{ bill: JUL102, amount: 50 }])
    const ok0 = (await recon()).length === 0, before = await txns(); await undo(p.payment_id, 'rm')
    rec('SEVERAL PARTIAL REALLOCATIONS (release, allocate, move, mixed): nothing is left; one reversal entry for the payment and one for each of the three reallocations that posted', ok0 && await clean() && await txns() === before + 4, `${await state()} ${await txns() - before} ${J(await recon())}`)
    const orig = num((await S(`select count(*) n from public.fnd_ledger_transactions t where t.source_type = 'payment_reallocation' and t.source_id = $1 and t.kind = 'transfer'`, [p.payment_id]))[0].n)
    rec('HISTORY STAYS: the three reallocation entries and every allocation event are still there, each with one linked reversal carrying the reason', orig === 3
      && num((await S(`select count(*) n from public.fnd_ledger_transactions r join public.fnd_ledger_transactions o on o.id = r.reverses_txn_id where o.source_id = $1 and o.source_type = 'payment_reallocation' and r.kind = 'reversal' and r.reversal_reason = 'recorded against the wrong flat'`, [p.payment_id]))[0].n) === 3
      && num((await S('select count(*) n from public.biz_allocation_events where payment_id = $1', [p.payment_id]))[0].n) === 7, orig)
    const lines = (await S('select sum(amount) s from public.biz_v_payment_settlements where payment_id = $1', [p.payment_id]).catch(() => [{ s: 'ERR' }]))
    await as(U.treas); const seen = (await c.query('select coalesce(sum(amount),0) s from public.biz_v_payment_settlements where payment_id = $1', [p.payment_id])).rows[0].s; await as(null)
    rec('"WHAT EACH PAYMENT PAID" still adds up to the payment after the reversal (the reversal adds no line)', num(seen) === 2000, `${J(lines)} ${seen}`)
    const n1 = await txns(); const again = await tryUndo(p.payment_id, 'rm'), other = await tryUndo(p.payment_id, 'rm-other')
    rec('REPEATED REVERSAL, with the same key and with another: no further entry', await txns() === n1 && await clean(), `${again} ${other}`)
    rec('a reversed payment cannot be reallocated', REF.test(await E(U.treas, ...((r) => [r[0], r[1](p.payment_id)])(REALLOC('m9', [{ bill: JUL102, amount: 1 }], null)))))
  })
  await tx(async () => {
    const r0 = await bal(FL[101], 'MAINT_RECEIVABLE'), a0 = await liab(FL[101], 'RESIDENT_ADVANCE')
    const p = await F(U.treas, PAY(FL[101], 'x', 900, [{ adjustment: ADJ1, amount: 500 }, { bill: JUL101, amount: 400 }]))
    await move(p.payment_id, 'x1', [{ adjustment: ADJ1, amount: 200 }], null); await move(p.payment_id, 'x2', null, [{ adjustment: ADJ2, amount: 120 }]); await undo(p.payment_id, 'rx')
    rec('CHARGE ADJUSTMENTS released and allocated: undone completely', await bal(FL[101], 'MAINT_RECEIVABLE') === r0 && await liab(FL[101], 'RESIDENT_ADVANCE') === a0 && (await recon()).length === 0, `${await bal(FL[101], 'MAINT_RECEIVABLE')} ${await liab(FL[101], 'RESIDENT_ADVANCE')} ${J(await recon())}`)
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'h', 1000, [{ bill: JUL102, amount: 200 }], ['unapplied']))
    await F(U.treas, `public.biz_apply_unapplied_money($1,'h1',$2::jsonb,150,'held money now placed')`, [p.payment_id, J([{ bill: AUG102, amount: 350 }])])
    await move(p.payment_id, 'h2', [{ bill: AUG102, amount: 100 }], null); await undo(p.payment_id, 'rh')
    rec('HELD-BACK MONEY applied, kept as advance and then reallocated: undone completely, 300 still held is gone too', await clean() && await liab(FL[102], 'RESIDENT_UNAPPLIED') === 0, `${await state()} ${J(await recon())}`)
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'u', 900, [{ bill: JUL102, amount: 400 }], ['advance'])); const ad = await F(U.treas, `public.biz_apply_advance($1,'u-app','2026-08-21',$2,200)`, [A, FL[102]])
    const st = await state(), n = await txns(); const r = await tryUndo(p.payment_id, 'ru')
    rec('ADVANCE SINCE USED for dues: the reversal is refused with the amounts, and nothing changed', REF.test(r) && /500/.test(r) && /300/.test(r) && await state() === st && await txns() === n && (await recon()).length === 0, `${r} | ${await state()}`)
    await undo(ad.payment_id, 'ru-a'); const r2 = await tryUndo(p.payment_id, 'ru2')
    rec('...after the use of the advance is reversed, the payment can be reversed completely', r2 === 'posted' && await clean(), `${r2} ${await state()} ${J(await recon())}`)
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 't', 900, [{ bill: JUL102, amount: 900 }])); await move(p.payment_id, 't1', [{ bill: JUL102, amount: 400 }], null)
    const t = await F(U.treas, `public.biz_transfer_advance($1,'transfer-key-t','2026-08-22',$2,$3,250,'both flats have one owner','email','Email of 4 Oct')`, [A, FL[102], FL[101]])
    const st = await state(), r = await tryUndo(p.payment_id, 'rt')
    rec('RELEASED ADVANCE SINCE MOVED to another flat: the reversal is refused, and nothing changed', t.status === 'posted' && REF.test(r) && await state() === st && (await recon()).length === 0, `${J(t)} ${r} | ${await state()}`)
    await F(U.treas, `public.biz_reverse_advance_transfer($1,'it was entered by mistake')`, [t.transfer_id]); const r2 = await tryUndo(p.payment_id, 'rt2')
    rec('...after the move is reversed, the payment can be reversed completely', r2 === 'posted' && await clean(), `${r2} ${await state()}`)
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'f', 900, [{ bill: JUL102, amount: 400 }], ['advance'])); let q = await F(U.treas, `public.biz_refund_advance($1,'f-r','2026-08-22',$2,500,'BANK')`, [A, FL[102]]); if (q.status === 'waiting') q = await F(U.admin1, `public.biz_decide_financial_request($1,true,'agreed')`, [q.request_id])
    const st = await state(), r = await tryUndo(p.payment_id, 'rf')
    rec('ADVANCE SINCE REFUNDED: the reversal is refused (no negative advance is created), and nothing changed', q.status === 'posted' && REF.test(r) && await state() === st && (await recon()).length === 0, `${J(q)} ${r} | ${await state()}`)
    const p2 = await F(U.treas, PAY(FL[102], 'f2', 600, [], ['advance'])); const r2 = await tryUndo(p.payment_id, 'rf2')
    rec('...when the flat holds enough other advance, it is allowed and the advance ends at 100, never below zero', p2.advance !== undefined || p2.to_advance === 600 ? r2 === 'posted' && await liab(FL[102], 'RESIDENT_ADVANCE') === 100 && (await recon()).length === 0 : false, `${J(p2)} ${r2} ${await state()} ${J(await recon())}`)
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'w', 900, [{ bill: JUL102, amount: 400 }], ['advance']))
    const t = await F(U.treas, `public.biz_transfer_advance($1,'transfer-key-w','2026-08-22',$2,$3,250,'both flats have one owner','email','Email of 4 Oct')`, [A, FL[102], FL[101]])
    await F(U.treas, `public.biz_reverse_advance_transfer($1,'it was entered by mistake')`, [t.transfer_id]); await c.query('set local session_replication_role = replica'); await c.query(`insert into public.biz_advance_transfers select (jsonb_populate_record(x, jsonb_build_object('id', gen_random_uuid(), 'status', 'waiting', 'txn_id', null, 'reversal_txn_id', null, 'reversed_at', null, 'posted_at', null, 'reversal_by', null, 'reversal_reason', null, 'reversal_date', null, 'idem_key', 'transfer-key-waits'))).* from public.biz_advance_transfers x where x.id = $1`, [t.transfer_id]); await c.query('set local session_replication_role = origin')
    const r = await tryUndo(p.payment_id, 'rw'); rec('ADVANCE PROMISED to a move that waits for approval: refused, like the move itself would be', REF.test(r), r)
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'o', 900, [{ bill: JUL102, amount: 900 }])); await move(p.payment_id, 'o1', [{ bill: JUL102, amount: 400 }], null)
    const t = (await S(`select id from public.fnd_ledger_transactions where source_type = 'payment_reallocation' and source_id = $1`, [p.payment_id]))[0].id
    await c.query('set local session_replication_role = replica'); await c.query('delete from public.fnd_ledger_entries where txn_id = $1', [t]); await c.query('delete from public.fnd_ledger_transactions where id = $1', [t]); await c.query('set local session_replication_role = origin')
    const h = (await recon()).length === 0; const r = await tryUndo(p.payment_id, 'ro')
    rec('HISTORICAL REALLOCATION (before 6k, never posted to the ledger): the payment is reversed completely, nothing is invented for the old batch, and the reconciliation has nothing to allow for', h && r === 'posted' && await state() === start && (await recon()).length === 0, `${h} ${r} ${await state()} ${J(await recon())}`)
  })
  await tx(async () => {   // a reimbursement set against bills also pays through a resident payment, and that one can be reallocated too
    const e = await F(U.treas, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,null,'Pump repair paid by owner 102',1500,'2026-08-02','2026-08-02','operating','resident',$2,null)`, [A, FL[102]])
    await F(U.treas, 'public.biz_submit_expense($1)', [e]); await F(U.treas, `public.biz_decide_recovery($1,'none')`, [e]); await F(U.admin1, 'public.biz_approve_expense($1)', [e]); await F(U.treas, 'public.biz_recognise_expense($1)', [e])
    const r0 = await state(), f0 = (await recon()).length; let g = await F(U.treas, `public.biz_apply_reimbursement_to_bill($1,'e-a','2026-08-10',700)`, [e]); if (g.status === 'waiting') g = await F(U.admin1, `public.biz_decide_financial_request($1,true,'agreed')`, [g.request_id])
    const rp = (await S(`select id from public.biz_resident_payments where method = 'reimbursement_adjustment'`))[0].id; const m = await E(U.treas, ...((r) => [r[0], r[1](rp)])(REALLOC('e1', [{ bill: JUL102, amount: 300 }], null)))
    const mid = await recon(); const ep = (await S('select id from public.biz_expense_payments where resident_payment_id = $1', [rp]))[0].id
    let x = await F(U.treas, `public.biz_reverse_expense_payment($1,'e-r','the wrong expense was used','2026-08-12')`, [ep]); if (x.status === 'waiting') x = await F(U.admin1, `public.biz_decide_financial_request($1,true,'agreed')`, [x.request_id])
    rec('REIMBURSEMENT set against a bill, then reallocated: the reconciliation stays clean after the reallocation', f0 === 0 && m === 'OK' && mid.length === 0, `${m} ${J(mid)}`)
    rec('...and reversing the reimbursement leaves nothing behind', x.status === 'posted' && await state() === r0 && (await recon()).length === 0, `${r0} ${await state()} ${J(await recon())}`)
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'v', 1000, [{ bill: JUL102, amount: 400 }], ['advance'])); const s1 = await state(); const ad = await F(U.treas, `public.biz_apply_advance($1,'v-app','2026-08-21',$2,500)`, [A, FL[102]])
    const m = await E(U.treas, ...((r) => [r[0], r[1](ad.payment_id)])(REALLOC('v1', [{ bill: JUL102, amount: 300 }], null))); const mid = await recon()
    rec('AN ADVANCE USED FOR DUES, then partly released by a reallocation: the reconciliation stays clean', m === 'OK' && mid.length === 0, `${m} ${J(mid)}`)
    const r = await tryUndo(ad.payment_id, 'rv'); rec('...and reversing that use gives exactly the advance back', r === 'posted' && await state() === s1 && (await recon()).length === 0, `${r} ${s1} ${await state()} ${J(await recon())}`)
    await undo(p.payment_id, 'rv2'); rec('...and then the payment itself', await clean(), await state())
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'd2', 900, [{ bill: JUL102, amount: 400 }], ['advance'])); await move(p.payment_id, 'd2a', null, [{ bill: AUG102, amount: 250 }]); await undo(p.payment_id, 'rd2')
    const neg = (await S(`select d::text, sum(case e.side when 'credit' then e.amount else -e.amount end) v from (select distinct txn_date d from public.fnd_ledger_transactions) x join public.fnd_ledger_transactions t on t.txn_date <= x.d join public.fnd_ledger_entries e on e.txn_id = t.id and e.flat_id = $1 join public.fnd_ledger_accounts a on a.id = e.account_id and a.code = 'RESIDENT_ADVANCE' group by d having sum(case e.side when 'credit' then e.amount else -e.amount end) < 0`, [FL[102]]))
    rec('ON NO DATE does the flat show a negative advance, although the reversal is dated before the day of the reallocation', neg.length === 0 && await clean(), J(neg))
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'z', 900, [{ bill: JUL102, amount: 900 }])); await move(p.payment_id, 'z1', [{ bill: JUL102, amount: 100 }], null); await move(p.payment_id, 'z2', [{ bill: JUL102, amount: 200 }], null)
    await c.query(`create function pg_temp.boom() returns trigger language plpgsql as $f$ begin if new.kind = 'reversal' and new.source_type = 'payment_reallocation' and (select count(*) from public.fnd_ledger_transactions where kind = 'reversal' and source_type = 'payment_reallocation') >= 1 then raise exception 'planted failure' using errcode = 'XX001'; end if; return new; end $f$`); await c.query('create trigger zz_boom before insert on public.fnd_ledger_transactions for each row execute function pg_temp.boom()')
    const st = await state(), n = await txns(), r = await tryUndo(p.payment_id, 'rz')
    rec('ATOMIC: when the second reallocation cannot be reversed, nothing is (payment still posted, no entry, no request)', /^XX001/.test(r) && await state() === st && await txns() === n && (await S('select status from public.biz_resident_payments where id = $1', [p.payment_id]))[0].status === 'posted', `${r} ${await state()}`)
  })
  {
    const src = async () => (await S(`select md5(prosrc) m from pg_proc where oid = 'public.biz_i_payment_reversal_check(uuid)'::regprocedure`).catch(() => [{ m: 'none' }]))[0].m, m0 = await src()
    if (m0 !== 'none') {
      await c.query(readMigration('payment-reversal-forward-recovery.sql')); await c.query(readMigration('payment-reversal-forward-recovery.sql'))
      await tx(async () => {
        const p = await F(U.treas, PAY(FL[102], 'sw', 900, [{ bill: JUL102, amount: 900 }])), q = await F(U.treas, PAY(FL[102], 'sw2', 100, [{ bill: AUG102, amount: 100 }])); await move(p.payment_id, 'sw1', [{ bill: JUL102, amount: 100 }], null); const st = await txns()
        const r1 = await tryUndo(p.payment_id, 'sw-r'), n = await txns(), r2 = await tryUndo(q.payment_id, 'sw-q'); rec('EMERGENCY SWITCH: a reallocated payment is refused and nothing is posted; an ordinary one is reversed as before', /^55000.*switched off/.test(r1) && n === st && r2 === 'posted' && (await recon()).length === 0, `${r1} ${r2}`)
      })
      await c.query(readMigration('payment-reversal-forward-recovery-reenable.sql')); const post = await S(readMigration('payment-reversal-post-deploy-verification.sql')); rec('RE-ENABLE puts back exactly the function of the package', await src() === m0 && post[0].status === 'PASS', J(post.filter((x) => x.status === 'FAIL')))
    }
  }
  await tx(async () => {   // a payment reversed before 7p with something left behind: listed, never changed
    const p = await F(U.treas, PAY(FL[102], 'res', 900, [{ bill: JUL102, amount: 900 }])); await move(p.payment_id, 'res1', [{ bill: JUL102, amount: 300 }], null); await undo(p.payment_id, 'res-r')
    await c.query('set local session_replication_role = replica'); await c.query(`delete from public.fnd_ledger_entries where txn_id in (select id from public.fnd_ledger_transactions where kind = 'reversal' and source_type = 'payment_reallocation')`); await c.query(`delete from public.fnd_ledger_transactions where kind = 'reversal' and source_type = 'payment_reallocation'`); await c.query('set local session_replication_role = origin')
    const ev = await S(readMigration('payment-reversal-residue-evidence.sql')), n = await txns(), r = await tryUndo(p.payment_id, 'res-again')
    rec('EARLIER LEFTOVERS are listed with their amounts (300 advance, 300 dues), still fail the reconciliation, and are not changed by asking again', ev.length === 1 && num(ev[0].advance_left) === 300 && num(ev[0].receivable_left) === 300 && await txns() === n && (await recon()).some((x) => /^30:/.test(x)), `${J(ev)} ${r}`)
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'pk', 900, [{ bill: JUL102, amount: 500 }], ['advance'])); const long = 'k'.repeat(180)
    await move(p.payment_id, 'pk1', null, [{ bill: AUG102, amount: 100 }]); const r = await tryUndo(p.payment_id, long); rec('a long request key does not stop the reversal', r === 'posted' && await clean(), r)
    rec('an outsider gets the same answer as for an unknown payment; a resident may not reverse', /^PT404/.test(await E(U.other, `public.biz_reverse_resident_payment($1,'o','a reason here','2026-08-25')`, [p.payment_id])) && /^42501/.test(await E(U.owner2, `public.biz_reverse_resident_payment($1,'o','a reason here','2026-08-25')`, [p.payment_id])))
  })

  // ── two people at once (committed, on their own connections) ──
  const { Client } = require('pg'); const url = new URL(BASE); url.pathname = '/nivenxa_reversal_realloc'
  const conn = async () => { const k = new Client({ connectionString: url.toString() }); await k.connect(); return k }
  const k1 = await conn(), k2 = await conn(); const go = (k, u, sql, p) => run(k, u, async () => (await k.query(`select ${sql} as r`, p)).rows[0].r, true).then((r) => r.status || 'OK', (e) => e.code)
  const REV = `public.biz_reverse_resident_payment($1,$2,'recorded against the wrong flat','2026-08-25')`
  // approve alone, so that both calls post at once
  const each = async (label, other, allowed) => {
    const bad = []; const seen = new Set()
    for (let i = 0; i < 12; i++) {
      const s0 = await state(); const p = await W(U.treas, PAY(FL[102], `${label}-${i}`, 900, [{ bill: JUL102, amount: 600 }], ['advance']))
      const a = go(k1, U.treas, REV, [p.payment_id, `${label}-r-${i}`]), b = other(k2, p.payment_id, i); const order = i % 2 ? await Promise.all([a, b]) : (await Promise.all([b, a])).reverse(); seen.add(order.join('/'))
      const left = (await recon()).length, adv = await liab(FL[102], 'RESIDENT_ADVANCE'); const status = (await S('select status from public.biz_resident_payments where id = $1', [p.payment_id]))[0].status
      if (left || adv < 0 || !allowed.test(order.join('/')) || (order[0] === 'posted') !== (status === 'reversed')) bad.push([i, order, left, adv, status])
      // back to the start for the next round: undo whatever the other call managed to do, then the payment
      for (const u of await S(`select id from public.biz_resident_payments where flat_id = $1 and status = 'posted' order by (method = 'advance') desc, recorded_at desc`, [FL[102]])) await W(U.treas, REV, [u.id, `${label}-back-${i}-${u.id}`]).catch((e) => bad.push(['back', e.message]))
      if (await state() !== s0) { if (label !== 'refund') bad.push(['not back', await state(), s0]); else await W(U.treas, PAY(FL[102], `fill-${i}`, 0.01, [], ['advance'])).catch(() => {}) }
    }
    rec(`AT THE SAME TIME, ${label}: 12 rounds, every result consistent, no deadlock, no negative advance`, bad.length === 0, J(bad.slice(0, 3)) + ' ' + J([...seen])); console.log('     outcomes', J([...seen]))
  }
  const single = await W(U.treas, PAY(FL[102], 'mode', 100, [{ bill: JUL102, amount: 100 }])); const mode = await go(k1, U.treas, REV, [single.payment_id, 'mode-r'])
  if (mode !== 'posted') { const w = (await S(`select id from public.biz_financial_requests where status = 'waiting'`))[0]; if (w) await W(U.admin1, `public.biz_decide_financial_request($1,true,'agreed')`, [w.id]) }
  rec('(set-up) one person may reverse alone in this synthetic apartment', mode === 'posted', mode)
  if (mode === 'posted') {
    await each('reversal and reallocation', (k, id, i) => go(k, U.admin1, `public.biz_reallocate_payment($1,'race-${i}',$2::jsonb,null,'a synthetic correction')`, [id, J([{ bill: JUL102, amount: 100 }])]), /^posted\/(OK|55000)$/)
    await each('two reversals', (k, id, i) => go(k, U.admin1, REV, [id, `second-${i}`]), /^posted\/posted$/)
    await each('reversal and use of the advance', (k, id, i) => go(k, U.admin1, `public.biz_apply_advance($1,'use-${i}','2026-08-24',$2,200)`, [A, FL[102]]), /^(posted\/23514|(23514|55000)\/OK)$/)
    await each('reversal and placing the advance on a bill', (k, id, i) => go(k, U.admin1, `public.biz_reallocate_payment($1,'place-${i}',null,$2::jsonb,'a synthetic correction')`, [id, J([{ bill: AUG102, amount: 150 }])]), /^posted\/(OK|55000)$/)
  }
  await k1.end(); await k2.end()
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch(async (e) => { console.error('CRASH', e.message, e.where || '', e.stack); try { await c?.end() } catch {} process.exit(2) })
