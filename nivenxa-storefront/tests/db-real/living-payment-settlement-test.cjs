/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Payment settlement (package 7g): payments that settle manual charge adjustments, and the remainder of a payment allocated by hand. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-payment-settlement-test.cjs [results.json]
// Base (committed): two flats each owe July 2,000 and August 2,000; flat 101 also owes a charge adjustment of 500 (July) and one of 300 (August), and has a credit of 100.
// Each scenario runs in its own rolled-back transaction from that base, then the reconciliation is run inside it.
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
// inside one rolled-back transaction: as(u) signs in u, as(null) is the test itself; F calls as u; E returns the error code (or 'OK') without spoiling the transaction
const as = async (u) => { await c.query('reset role'); if (u) { await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [u]) } }
const F = async (u, sql, p) => { await as(u); const r = (await c.query(`select ${sql} as r`, p)).rows[0].r; await as(null); return r }
const E = async (u, sql, p) => { await c.query('savepoint e'); try { await F(u, sql, p); await c.query('release savepoint e'); return 'OK' } catch (e) { await c.query('rollback to savepoint e'); await as(null); return e.code + ' ' + e.message } }
const V = async (u, sql, p) => { await as(u); const r = (await c.query(sql, p)).rows; await as(null); return r }
const tx = async (fn) => { await c.query('begin'); try { return await fn() } finally { await c.query('rollback') } }
const bal = async (flat, code) => num((await S(`select public.biz_i_balance($1,$2,$3) b`, [A, flat, code]))[0].b)
const liab = async (flat, code) => -(await bal(flat, code))
const open = async (sql, id) => num((await S(`select ${sql}($1) o`, [id]))[0].o)
const billOpen = async (id) => num((await S('select total - public.biz_i_bill_paid(id) o from public.biz_maint_bills where id = $1', [id]))[0].o)
const PAY = (flat, key, amt, sel, rem) => `public.biz_record_resident_payment_v2('${A}','${key}','2026-08-20','${flat}',${amt},'BANK','upi','manager_confirmed_bank_statement','REF','${J(sel)}'::jsonb${rem === undefined ? '' : rem === null ? ',null' : `,array[${rem.map((x) => `'${x}'`).join(',')}]::text[]`})`

;(async () => {
  c = await createDb(BASE, 'wb_settle')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Settlement Towers', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 3), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'), recorded_on = '2026-01-01'; update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'), recorded_on = '2026-01-01'; update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)'), recorded_on = '2026-01-01'`).catch(async () => {
    await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`) })
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7g')
  for (const p of pk.slice(0, at + 1)) { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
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

  // ── GAP 4: payments settling manual charge adjustments ──
  await tx(async () => {
    const r = await F(U.treas, `public.biz_record_resident_payment($1,'auto-1','2026-08-20',$2,4600,'BANK','upi','manager_confirmed_bank_statement','REF')`, [A, FL[101]])
    rec('AUTOMATIC: 4,600 settles both bills (4,000), then the July adjustment (500), then 100 of the August adjustment (oldest first)', await billOpen(JUL101) === 0 && await billOpen(AUG101) === 0 && await open('public.biz_i_adj_open', ADJ1) === 0 && await open('public.biz_i_adj_open', ADJ2) === 200, J(r))
    const st = await V(U.treas, `select target_kind, target_id, amount::numeric a, mode from public.biz_v_payment_settlements where payment_id = $1 order by target_kind, a`, [r.payment_id ?? r.r ?? (await S(`select id from public.biz_resident_payments where idem_key = 'auto-1'`))[0].id])
    rec('AUTOMATIC: the settlement list names each bill and each adjustment the payment settled, with the amount', st.filter((x) => x.target_kind === 'adjustment').map((x) => num(x.a)).sort((a, b) => a - b).join() === '100,500' && st.filter((x) => x.target_kind === 'bill').length === 2, J(st))
    rec('AUTOMATIC: the ledger receivable (4,700 - 4,600 = 100) equals what the bills and adjustments still owe minus the credit; reconciliation passes', await bal(FL[101], 'MAINT_RECEIVABLE') === 100 && (await recon()).length === 0, J(await recon()))
  })
  await tx(async () => {
    const p1 = await F(U.treas, PAY(FL[101], 'ex-1', 200, [{ adjustment: ADJ1, amount: 200 }]))
    const p2 = await F(U.treas, PAY(FL[101], 'ex-2', 300, [{ adjustment: ADJ1, amount: 300 }]))
    rec('PARTIAL AND MANY-TO-ONE: two payments of 200 and 300 settle the July adjustment of 500; the remaining balance is shown after each', num(p1.allocated) === 200 && await open('public.biz_i_adj_open', ADJ1) === 0 && num(p2.unallocated) === 0, J({ p1, p2 }))
    const ov = await E(U.treas, PAY(FL[101], 'ex-3', 1, [{ adjustment: ADJ1, amount: 1 }])); rec('OVER-ALLOCATION is refused: the adjustment owes nothing more', /^23514/.test(ov), ov)
    const m = await V(U.owner1, `select adjustment_id, direction, amount::numeric a, settled::numeric s, outstanding::numeric o from public.biz_v_manual_adjustments order by created_at`)
    rec('STATEMENT: the resident sees each of their adjustments with what was settled and what is left (credits are not settled by payments)', m.length === 3 && num(m[0].s) === 500 && num(m[0].o) === 0 && num(m[1].o) === 300 && m[2].direction === 'credit' && num(m[2].o) === 0, J(m))
    rec('RECONCILIATION passes after explicit settlement of an adjustment', (await recon()).length === 0, J(await recon()))
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[101], 'ex-many', 800, [{ adjustment: ADJ1, amount: 500 }, { adjustment: ADJ2, amount: 300 }]))
    rec('ONE-TO-MANY: one payment of 800 settles both adjustments', await open('public.biz_i_adj_open', ADJ1) === 0 && await open('public.biz_i_adj_open', ADJ2) === 0 && num(p.allocated) === 800, J(p))
    const rp = await F(U.treas, PAY(FL[101], 'ex-many', 800, [{ adjustment: ADJ1, amount: 500 }, { adjustment: ADJ2, amount: 300 }]))
    rec('DUPLICATE: the same request again is a replay; nothing is settled twice', rp.replayed === true && rp.payment_id === p.payment_id && num((await S(`select count(*) n from public.biz_adjustment_allocations where payment_id = $1`, [p.payment_id]))[0].n) === 2, J(rp))
    rec('DUPLICATE: the same key with a different selection is refused', /^23505/.test(await E(U.treas, PAY(FL[101], 'ex-many', 800, [{ adjustment: ADJ1, amount: 400 }, { adjustment: ADJ2, amount: 300 }], ['advance']))))
    // reallocation: release from an adjustment and allocate to a bill
    const rl = await F(U.treas, `public.biz_reallocate_payment($1,'rl-1',$2::jsonb,$3::jsonb,'the July bill should have been paid first')`, [p.payment_id, J([{ adjustment: ADJ1, amount: 500 }]), J([{ bill: JUL101, amount: 500 }])])
    rec('REALLOCATION: 500 released from the July adjustment and allocated to the July bill; the adjustment owes 500 again; the ledger does not move (receivable to receivable)', num(rl.released) === 500 && await open('public.biz_i_adj_open', ADJ1) === 500 && await billOpen(JUL101) === 1500, J(rl))
    rec('REALLOCATION: releasing more than the payment holds against the adjustment is refused', /^23514/.test(await E(U.treas, `public.biz_reallocate_payment($1,'rl-2',$2::jsonb,null,'try to release more')`, [p.payment_id, J([{ adjustment: ADJ2, amount: 301 }])])))
    rec('RECONCILIATION passes after reallocation between an adjustment and a bill', (await recon()).length === 0, J(await recon()))
  })
  await tx(async () => {
    rec('REFUSED: a credit adjustment cannot receive a payment', /^22023/.test(await E(U.treas, PAY(FL[101], 'bad-1', 100, [{ adjustment: CR1, amount: 100 }]))))
    rec('REFUSED: another flat\'s adjustment cannot be settled by this flat\'s payment', /^22023/.test(await E(U.treas, PAY(FL[102], 'bad-2', 500, [{ adjustment: ADJ1, amount: 500 }]))))
    rec('REFUSED: the admin of another apartment cannot record a payment here', /^42501/.test(await E(U.other, PAY(FL[101], 'bad-3', 500, [{ adjustment: ADJ1, amount: 500 }]))))
    rec('REFUSED: a resident cannot record a payment', /^42501/.test(await E(U.owner1, PAY(FL[101], 'bad-4', 500, [{ adjustment: ADJ1, amount: 500 }]))))
    rec('REFUSED: an item naming both a bill and an adjustment', /^22023/.test(await E(U.treas, PAY(FL[101], 'bad-5', 500, [{ adjustment: ADJ1, bill: JUL101, amount: 500 }]))))
    rec('VIEWS: flat 102\'s owner sees none of flat 101\'s adjustments or settlements; the other apartment\'s admin sees none', (await V(U.owner2, 'select count(*)::int n from public.biz_v_manual_adjustments'))[0].n === 0 && (await V(U.other, 'select count(*)::int n from public.biz_v_manual_adjustments'))[0].n === 0 && (await V(U.other, 'select count(*)::int n from public.biz_v_payment_settlements'))[0].n === 0)
  })

  // ── GAP 5: the remainder of a payment allocated by hand ──
  await tx(async () => {
    const e0 = await E(U.treas, PAY(FL[102], 'rem-0', 2500, [{ bill: JUL102, amount: 2000 }]))
    rec('NO SILENT REMAINDER: 2,500 against the July bill of 2,000 without a choice for the 500 is refused, and says what to do', /^22023 .*choose what happens to the remainder/.test(e0), e0)
    const pv = await F(U.treas, `public.biz_preview_payment_remainder($1,$2,2500,$3::jsonb)`, [A, FL[102], J([{ bill: JUL102, amount: 2000 }])])
    rec('PREVIEW: remainder 500; other dues 2,000 open; recommended: other dues; each option shows its result; nothing is written', num(pv.remainder) === 500 && num(pv.other_dues_open) === 2000 && J(pv.recommended) === '["other_dues"]' && num(pv.options.other_dues.other_dues) === 500 && num(pv.options.advance.advance) === 500 && num(pv.options.unapplied.unapplied) === 500
      && num((await S(`select count(*) n from public.biz_resident_payments where apartment_id = $1`, [A]))[0].n) === 0, J(pv))
    const p = await F(U.treas, PAY(FL[102], 'rem-1', 2500, [{ bill: JUL102, amount: 2000 }], ['other_dues']))
    rec('OTHER DUES: the 500 goes to August (oldest unpaid); the ledger receivable equals what the bills still owe (1,500); nothing goes to the advance', num(p.to_other_dues) === 500 && await billOpen(AUG102) === 1500 && await bal(FL[102], 'MAINT_RECEIVABLE') === 1500 && await liab(FL[102], 'RESIDENT_ADVANCE') === 0, J(p))
    rec('RECONCILIATION passes (receivable and advance per flat) with the remainder applied to other dues', (await recon()).length === 0, J(await recon()))
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'rem-2', 2500, [{ bill: JUL102, amount: 2000 }], ['advance']))
    rec('ADVANCE (chosen): the 500 is kept as advance; August still owes 2,000; the ledger agrees', num(p.to_advance) === 500 && await liab(FL[102], 'RESIDENT_ADVANCE') === 500 && await bal(FL[102], 'MAINT_RECEIVABLE') === 2000 && await billOpen(AUG102) === 2000, J(p))
    rec('RECONCILIATION passes with the remainder kept as advance', (await recon()).length === 0, J(await recon()))
    rec('ORDER: advance takes everything left, so it must be the last choice', /^22023/.test(await E(U.treas, PAY(FL[102], 'rem-3', 2500, [{ bill: AUG102, amount: 0.5 }], ['advance', 'other_dues']))))
  })
  await tx(async () => {
    const p = await F(U.treas, PAY(FL[102], 'rem-4', 2500, [{ bill: JUL102, amount: 2000 }], ['unapplied']))
    rec('UNAPPLIED: the 500 is held as money received but not yet applied, in its own liability; August still owes 2,000', num(p.unapplied) === 500 && await liab(FL[102], 'RESIDENT_UNAPPLIED') === 500 && await liab(FL[102], 'RESIDENT_ADVANCE') === 0 && await billOpen(AUG102) === 2000, J(p))
    rec('RECONCILIATION passes with unapplied money held', (await recon()).length === 0, J(await recon()))
    const sm = (await V(U.owner2, 'select unapplied_money::numeric u, total_outstanding::numeric t from public.biz_v_flat_money_summary'))[0]
    rec('STATEMENT: the resident\'s money summary shows 500 not yet applied and 2,000 outstanding', sm && num(sm.u) === 500 && num(sm.t) === 2000, J(sm))
    rec('APPLY LATER: more than is held is refused', /^23514/.test(await E(U.treas, `public.biz_apply_unapplied_money($1,'ap-0',$2::jsonb,0,'apply to August')`, [p.payment_id, J([{ bill: AUG102, amount: 501 }])])))
    const ap = await F(U.treas, `public.biz_apply_unapplied_money($1,'ap-1',$2::jsonb,200,'300 to August and 200 kept as advance as the owner asked')`, [p.payment_id, J([{ bill: AUG102, amount: 300 }])])
    rec('APPLY LATER: 300 to August and 200 to the advance; nothing left unapplied; each move is recorded', num(ap.unapplied_left) === 0 && await billOpen(AUG102) === 1700 && await liab(FL[102], 'RESIDENT_ADVANCE') === 200 && await liab(FL[102], 'RESIDENT_UNAPPLIED') === 0
      && J((await S(`select kind, amount::numeric a from public.biz_payment_remainders where payment_id = $1 order by id`, [p.payment_id])).map((x) => x.kind + num(x.a))) === '["hold500","apply300","to_advance200"]', J(ap))
    const again = await F(U.treas, `public.biz_apply_unapplied_money($1,'ap-1',$2::jsonb,200,'300 to August and 200 kept as advance as the owner asked')`, [p.payment_id, J([{ bill: AUG102, amount: 300 }])])
    rec('APPLY LATER: the same key again is a replay', again.replayed === true && await billOpen(AUG102) === 1700)
    rec('RECONCILIATION passes after applying unapplied money', (await recon()).length === 0, J(await recon()))
    let rv = await F(U.treas, `public.biz_reverse_resident_payment($1,'rv-1','recorded against the wrong flat','2026-08-25')`, [p.payment_id])
    if (rv && rv.status === 'waiting') rv = await F(U.admin1, `public.biz_decide_financial_request($1,true,'agreed after checking the bank statement')`, [rv.request_id])
    rec('REVERSAL: the payment and every later move of its unapplied money are undone; both bills owe 2,000 again; no advance or unapplied money is left', (await S('select status from public.biz_resident_payments where id = $1', [p.payment_id]))[0].status === 'reversed'
      && await billOpen(JUL102) === 2000 && await billOpen(AUG102) === 2000 && await bal(FL[102], 'MAINT_RECEIVABLE') === 4000 && await liab(FL[102], 'RESIDENT_ADVANCE') === 0 && await liab(FL[102], 'RESIDENT_UNAPPLIED') === 0, J(rv))
    rec('RECONCILIATION passes after the reversal', (await recon()).length === 0, J(await recon()))
  })
  await tx(async () => {
    rec('LEFT OVER after the choices is refused: other dues (2,000) cannot take 3,000; end with advance or unapplied', /^23514/.test(await E(U.treas, PAY(FL[102], 'rem-5', 5000, [{ bill: JUL102, amount: 2000 }], ['other_dues']))))
    const p = await F(U.treas, PAY(FL[102], 'rem-6', 5000, [{ bill: JUL102, amount: 2000 }], ['other_dues', 'unapplied']))
    rec('OTHER DUES THEN UNAPPLIED: August is paid (2,000) and 1,000 is held unapplied; the audit records the choices', num(p.to_other_dues) === 2000 && num(p.unapplied) === 1000 && await billOpen(AUG102) === 0
      && J((await S(`select detail->'remainder_choices' c from public.fnd_audit_events where object_id = $1 and action = 'resident_payment_recorded'`, [p.payment_id]))[0].c) === '["other_dues","unapplied"]', J(p))
    rec('RECONCILIATION passes', (await recon()).length === 0, J(await recon()))
  })

  // ── late charges as a remainder choice (a policy approved in June, as setup; July is assessed on 15 July) ──
  await tx(async () => {
    await c.query(`insert into public.biz_late_charge_policies (apartment_id, effective_from, enabled, charge_type, rate, frequency, grace_days, cap, include_water, include_instalments, reason, status, proposed_by, decided_by, decided_at, self_approved)
      values ($1,'2026-07-01',true,'percentage',2,'one_time',5,null,false,false,'test setup: approved in June','active',$2,$2,now(),true)`, [A, U.admin1])
    const b = await F(U.treas, `public.biz_prepare_late_charges($1,'2026-07-20')`, [A]); await F(U.treas, 'public.biz_post_late_charges($1,null)', [b.batch_id])
    const lc = (await S(`select id, amount::numeric a from public.biz_late_charges where flat_id = $1`, [FL[102]]))[0]
    const pv = await F(U.treas, `public.biz_preview_payment_remainder($1,$2,4100,$3::jsonb)`, [A, FL[102], J([{ bill: JUL102, amount: 2000 }])])
    rec('PREVIEW WITH LATE CHARGES: principal first, then late charges (the policy is on), then the rest per the apartment (no automatic adjustment policy, so unapplied)', J(pv.recommended) === '["other_dues","late_charges","unapplied"]' && num(pv.options.recommended.late_charges) === num(lc.a), J(pv))
    const p = await F(U.treas, PAY(FL[102], 'rem-late', 2100, [{ bill: JUL102, amount: 2000 }], ['late_charges', 'advance']))
    rec('LATE CHARGES (chosen explicitly): the 40 late charge is paid and 60 kept as advance; August is untouched', num(p.to_late_charges) === 40 && num(lc.a) === 40 && await open('public.biz_i_late_open', lc.id) === 0 && num(p.to_advance) === 60 && await billOpen(AUG102) === 2000, J(p))
    rec('RECONCILIATION passes with late charges paid from a remainder (incl. the late-charge check)', (await recon()).length === 0, J(await recon()))
    rec('REALLOCATION does not pay late charges', /^22023/.test(await E(U.treas, `public.biz_reallocate_payment($1,'rl-late',null,$2::jsonb,'try to pay a late charge')`, [p.payment_id, J([{ late_charge: lc.id, amount: 1 }])])))
  })

  // ── a credit adjustment lowers what the flat owes: an automatic payment of everything allocates only the net due and keeps the rest as advance ──
  await tx(async () => {
    const r = await F(U.treas, `public.biz_record_resident_payment($1,'auto-all','2026-08-20',$2,4800,'BANK','upi','manager_confirmed_bank_statement','REF')`, [A, FL[101]])
    rec('CREDIT ADJUSTMENT: 4,800 against a net due of 4,700 (credit of 100) allocates 4,700 (bills, then 500 and 200 of the adjustments) and keeps 100 as advance; the ledger agrees', num(r.unallocated) === 100 && await liab(FL[101], 'RESIDENT_ADVANCE') === 100 && await bal(FL[101], 'MAINT_RECEIVABLE') === 0 && await open('public.biz_i_adj_open', ADJ2) === 100, J(r))
    rec('RECONCILIATION passes when a flat with a credit adjustment pays everything', (await recon()).length === 0, J(await recon()))
  })

  // ── concurrency: two people settle the same adjustment at once ──
  {
    const c2 = new Client({ connectionString: BASE.replace(/\/[^/]*$/, '/wb_settle') }); await c2.connect()
    const call = async (cl, key) => { await cl.query('begin'); await cl.query('set local role authenticated'); await cl.query(`select set_config('request.jwt.claim.sub', $1, true)`, [U.treas]); return cl.query(`select ${PAY(FL[101], key, 500, [{ adjustment: ADJ1, amount: 500 }])} r`) }
    await call(c, 'cc-1')
    const second = call(c2, 'cc-2').then(() => 'OK', (e) => e.code)
    await new Promise((r) => setTimeout(r, 400)); await c.query('commit')
    const r2 = await second; await c2.query('rollback').catch(() => {})
    rec('CONCURRENT: the second settlement of the same adjustment waits for the first, then is refused; the adjustment is settled once', r2 === '23514' && await open('public.biz_i_adj_open', ADJ1) === 0 && num((await S(`select count(*) n from public.biz_adjustment_allocations where adjustment_id = $1`, [ADJ1]))[0].n) === 1, r2)
    await c2.end()
    rec('RECONCILIATION passes after the concurrent attempt', (await recon()).length === 0, J(await recon()))
  }
  rec('VIEW RIGHTS: clients may only read the three new views; signed-out visitors nothing', (await S(`select bool_and(has_table_privilege('authenticated', c.oid, 'SELECT') and not has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') and not has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')) ok
    from pg_class c where c.relname in ('biz_v_manual_adjustments', 'biz_v_payment_settlements', 'biz_v_unapplied_money') and c.relnamespace = 'public'::regnamespace`))[0].ok === true)
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch(async (e) => { console.error('CRASH', e.message, e.where || '', e.stack); try { await c?.end() } catch {} process.exit(2) })
