/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// OPEN DEFECT CR-13 (called CR-12 in the message of commit b85fc52, a number already taken; found 19 Dec 2026 while testing CR-11; NOT caused by package 7n: NIVENXA_UNTIL=7m gives the same result). Reversing a resident payment posts the mirror image of the payment's own
// transaction and of the later moves of its held-back money (7g), but not of the transactions its REALLOCATIONS posted (6k). What a reallocation had moved between the receivable and the advance
// stays there after the reversal: the flat keeps an advance nobody paid (or lacks one). The reconciliation (checks 30 and 40) reports it. The correction changes a financial posting function and waits for
// the owner's decision; until then the checks marked CR-13 fail on purpose and must not be removed or relaxed. LOCAL ONLY; NOT Supabase.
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
  for (const p of pk.slice(0, process.env.NIVENXA_UNTIL ? pk.findIndex((p) => p.key === process.env.NIVENXA_UNTIL) + 1 : pk.length)) { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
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
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch(async (e) => { console.error('CRASH', e.message, e.where || '', e.stack); try { await c?.end() } catch {} process.exit(2) })
