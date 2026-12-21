/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// LOCAL ONLY. Builds the database of the owner's UI/UX review (nivenxa_synthetic_review): the four apartments of synthetic-acceptance-seed.cjs with every proposed package, and on top of them
//   Maple Residency   the EARLIER screens: three billed months, a current draft, meter readings, expenses paid by a resident, a dispute
//   Banyan Court      the EARLIER screens with an old statement that took a resident-paid expense off twice (RV-19): the note under it and the hold on the next statement
//   Cedar Grove       on its way from the earlier records to the new screens: opening balances submitted, an independent reviewer invited
// and community pages, deposits, other income, disputes, claims, late charges and notifications. Synthetic data only. It refuses to replace an existing database unless REVIEW_FORCE_RESEED=1.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:54335/postgres node scripts/dev/owner-review-seed.cjs <folder for sample files>
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process'), { Client } = require('pg')
const { run } = require('../../tests/db-real/lib/pg-caller-client.cjs')
const loader = require('../ops/living-cutover-loader.cjs')
const DB = 'nivenxa_synthetic_review', base = new URL(process.env.NIVENXA_TEST_DATABASE_URL || 'postgres://missing/x')
if (!/^(localhost|127\.0\.0\.1)$/.test(base.hostname) || base.port !== '54335') { console.error('Only the review cluster (localhost:54335).'); process.exit(3) }
if (process.env.REVIEW_EXTRAS_ONLY !== '1') {   // (1: only the second part, on a database that holds the first)
  const seed = spawnSync(process.execPath, [path.join(__dirname, 'synthetic-acceptance-seed.cjs'), process.argv[2]], { env: { ...process.env, SYNTH_DB_NAME: DB, ACCEPT_FORCE_RESEED: process.env.REVIEW_FORCE_RESEED || '' }, encoding: 'utf8' })
  process.stdout.write(seed.stdout); if (seed.status !== 0) { console.error(seed.stderr); process.exit(1) }
}
base.pathname = '/' + DB
const now = new Date(), day = (off, d) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + off, d)).toISOString().slice(0, 10), last = (off) => day(off + 1, 0), today = now.toISOString().slice(0, 10), past = (d) => (d > today ? today : d)
const id = (p, n) => `${p}000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const LK = 'a2000000-0000-4000-8000-000000000001', GH = 'a3000000-0000-4000-8000-000000000001', LF = (n) => id('b2', n)
// sign-in addresses, one per person
const PEOPLE = { 'c1000000-0000-4000-8000-0000000000c1': ['rosewood.admin', 'Asha Rao'], 'c2000000-0000-4000-8000-0000000000c2': ['rosewood.treasurer', 'Bala Iyer'], 'c3000000-0000-4000-8000-0000000000c3': ['rosewood.resident', 'Chitra Nair'],
  'd1000000-0000-4000-8000-0000000000d1': ['lakeside.admin', 'Deepa Menon'], 'd2000000-0000-4000-8000-0000000000d2': ['lakeside.treasurer', 'Eshan Gupta'], 'd3000000-0000-4000-8000-0000000000d3': ['lakeside.resident', 'Farah Khan'], 'd4000000-0000-4000-8000-0000000000d4': ['lakeside.resident2', 'Gopal Reddy'],
  'e1000000-0000-4000-8000-0000000000e1': ['horizon.admin', 'Harini Das'], 'e2000000-0000-4000-8000-0000000000e2': ['horizon.treasurer', 'Imran Ali'], 'e3000000-0000-4000-8000-0000000000e3': ['horizon.resident', 'Jaya Pillai'], 'f1000000-0000-4000-8000-0000000000f1': ['cleanslate.admin', 'Kiran Shah'] }
const LKA = 'd1000000-0000-4000-8000-0000000000d1', LKT = 'd2000000-0000-4000-8000-0000000000d2', LKR = 'd3000000-0000-4000-8000-0000000000d3', RWT = 'c2000000-0000-4000-8000-0000000000c2'
const M = { apt: id('a5', 1), admin: id('15', 1), treas: id('15', 2), res: id('15', 3), res2: id('15', 4), flats: [1, 2, 3, 4, 5, 6].map((n) => id('b5', n)) }
const B = { apt: id('a6', 1), admin: id('16', 1), res: id('16', 2), flats: [1, 2, 3, 4].map((n) => id('b6', n)) }
const C = { apt: id('a7', 1), admin: id('17', 1), treas: id('17', 2), reviewer: id('17', 3), res: id('17', 4), flats: [1, 2, 3, 4].map((n) => id('b7', n)) }
const JOIN = id('18', 1)
Object.assign(PEOPLE, { [M.admin]: ['maple.admin', 'Lata Joshi'], [M.treas]: ['maple.treasurer', 'Mohan Kumar'], [M.res]: ['maple.resident', 'Nisha Paul'], [M.res2]: ['maple.resident2', 'Omar Sheikh'], [B.admin]: ['banyan.admin', 'Priya Bose'], [B.res]: ['banyan.resident', 'Qasim Rafi'],
  [C.admin]: ['cedar.admin', 'Ravi Teja'], [C.treas]: ['cedar.treasurer', 'Sita Ram'], [C.res]: ['cedar.resident', 'Tara Singh'], [C.reviewer]: ['reviewer', 'Uma Accountant'], [JOIN]: ['wants.to.join', 'Vikram Jain'] })

;(async () => {
  const c = new Client({ connectionString: base.toString(), ssl: false }); await c.connect(); await c.query("set timezone = 'UTC'")
  const q = async (s, p) => (await c.query(s, p)).rows, as = (u, s, p) => run(c, u, async () => (await c.query(s, p)).rows, true), W = async (u, s, p) => { try { return Object.values((await as(u, `select ${s} as r`, p))[0])[0] } catch (e) { e.message += '   in ' + s.slice(0, 120); throw e } }
  const insert = (u, table, o) => { const k = Object.keys(o); return as(u, `insert into public.${table} (${k.join(',')}) values (${k.map((_, i) => '$' + (i + 1)).join(',')}) returning *`, Object.values(o).map((v) => (v && typeof v === 'object' ? JSON.stringify(v) : v))).then((r) => r[0]).catch((e) => { e.message += '   in ' + table; throw e }) }
  const ver = (await q('select consent_policy_version v from public.living_memberships where consent_policy_version is not null limit 1'))[0].v
  for (const [u, [mail]] of Object.entries(PEOPLE)) await q('insert into auth.users (id, email) values ($1,$2) on conflict (id) do update set email = excluded.email', [u, mail + '@review.example'])
  const apartment = async (o, name, code, opening, members, area = 1000) => {
    await q(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by, opening_cash_balance, payment_instructions) values ($1,$2,'Synthetic Lane, Synthetic City','office@review.example',$3,$4,$5,'UPI: ${code.toLowerCase()}@synthetic. Write your flat number in the note.')`, [o.apt, name, code, o.admin, opening])
    for (let i = 0; i < o.flats.length; i++) await q('insert into public.living_flats (id, apartment_id, flat_no, sq_ft, owner_name, owner_contact) values ($1,$2,$3,$4,$5,$6)', [o.flats[i], o.apt, String(101 + i), area, ['Nisha Paul', 'Omar Sheikh', 'Anil Verma', 'Bina Shetty', 'Chetan Lal', 'Divya Murthy'][i], '+91 90000 0000' + i])
    for (const [u, role, flat] of members) await q('insert into public.living_memberships (user_id, apartment_id, role, flat_id, consent_at, consent_policy_version) values ($1,$2,$3,$4,now(),$5)', [u, o.apt, role, flat, ver])
  }
  const link = (o) => W(o.admin, 'public.fnd_backfill_from_legacy($1)', [o.apt])   // the installation step that links the members to the new identity records
  const lines = (list) => list.map(([description, amount, category]) => ({ description, amount, comment: '', category: category || '' }))

  // ═══ Maple Residency: the earlier screens ═══
  await apartment(M, 'Maple Residency', 'MAPLE1', 20000, [[M.admin, 'admin', null], [M.treas, 'treasurer', null], [M.res, 'owner', M.flats[0]], [M.res2, 'owner', M.flats[1]]]); await link(M)
  await W(M.admin, 'public.living_save_water_settings($1,$2,$3,$4)', [M.apt, day(-4, 1), 'standard', JSON.stringify({ base_rate_per_1000l: 60 })]).catch(async () => { await q('insert into public.living_slab_configs (apartment_id, effective_from, base_rate_per_1000l) values ($1,$2,60)', [M.apt, day(-4, 1)]) })
  await q('insert into public.living_tanker_rates (apartment_id, effective_from, rate_small_5000l, rate_large_10000l, rate_xlarge_25000l, rate_govt_small_5000l, rate_govt_large_10000l) values ($1,$2,700,1300,3000,450,850)', [M.apt, day(-4, 1)])
  const use = [9000, 12000, 8000, 15000, 7000, 11000]; const months = {}
  for (const off of [-3, -2, -1, 0]) {
    const k = off + 3
    for (let i = 0; i < 6; i++) if (off < 0 || i < 4) await insert(M.admin, 'living_water_readings', { apartment_id: M.apt, flat_id: M.flats[i], month: day(off, 1), previous_reading: 50000 + k * use[i], current_reading: 50000 + (k + 1) * use[i] })
    await insert(M.admin, 'living_water_supply_costs', { apartment_id: M.apt, month: day(off, 1), small_tanker_count: 2, large_tanker_count: 1, majeera_connection_count: 1, majeera_amount: 1200 })
    const p = (await q(`insert into public.living_maintenance_months (apartment_id, month, period_end, due_date, line_items, status, created_by) values ($1,$2,$3,$4,$5,'draft',$6) returning id`, [M.apt, day(off, 1), last(off), day(off + 1, 10), JSON.stringify(lines([['Security guard', 9000, 'Security'], ['Housekeeping', 6000, 'Housekeeping'], ['Common electricity', 3000 + 150 * k, 'Electricity']])), M.admin]))[0].id
    months[off] = p
    const exp = (d, amount, on, extra = {}) => insert(M.treas, 'living_expenses', { apartment_id: M.apt, maintenance_month_id: p, expense_date: past(day(off, on)), description: d, amount, category: 'Repairs', method: 'upi', paid_by: 'association', source: 'manual', recorded_by: M.treas, ...extra })
    await exp('Security guard', 9000, 2, { category: 'Security' }); await exp('Housekeeping', 6000, 3, { category: 'Housekeeping' })
    if (off === -3) months.repair = (await exp('Pump repair, paid by the owner of 102', 1800, 12, { paid_by: 'resident', resident_flat_id: M.flats[1], method: 'cash' })).id
    if (off === -1) await exp('Lift bulb and wiring, paid by the owner of 101', 650, 9, { paid_by: 'resident', resident_flat_id: M.flats[0], method: 'cash' })
    if (off === 0) continue
    await as(M.admin, `update public.living_maintenance_months set status = 'published', published_at = now() where id = $1`, [p])
    for (let i = 0; i < 6; i++) { const due = 3000 + 25 * k + Math.round(use[i] * 0.06), pay = i === 3 && off === -1 ? 0 : i === 4 && off >= -2 ? Math.round(due / 2) : due; if (pay) await insert(M.treas, 'living_payments', { apartment_id: M.apt, maintenance_month_id: p, flat_id: M.flats[i], amount: pay, method: ['upi', 'bank_transfer', 'cash'][i % 3], payment_date: past(day(off + 1, 4 + i)), recorded_by: M.treas }) }
  }
  await insert(M.treas, 'living_reimbursement_settlements', { apartment_id: M.apt, expense_id: months.repair, flat_id: M.flats[1], maintenance_month_id: months[0], settlement_type: 'cash', amount: 1000, settled_by: M.treas, note: 'First part, in cash' })
  const reading = (await q('select id from public.living_water_readings where apartment_id = $1 and flat_id = $2 and month = $3', [M.apt, M.flats[0], day(-1, 1)]))[0].id
  await W(M.res, 'public.living_raise_dispute($1,$2)', [reading, 'I was away for ten days; please check the reading.'])

  // ═══ Banyan Court: an old statement from before the correction (as the old program stored it) ═══
  await apartment(B, 'Banyan Court', 'BANYAN', 1000, [[B.admin, 'admin', null], [B.res, 'owner', B.flats[0]]]); await link(B)
  await q('set session_replication_role = replica')
  const old = {}; for (const off of [-3, -2, -1]) old[off] = (await q(`insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, created_by, published_at) values ($1,$2,$3,$4,'published',$5,now()) returning id`, [B.apt, day(off, 1), last(off), JSON.stringify(lines([['Guard', 6000, 'Security']])), B.admin]))[0].id
  const old3 = async (off, paid, own, resident) => { await q(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, method, payment_date, recorded_by, receipt_no, created_at) values ($1,$2,$3,$4,'upi',$5,$6,$7,$5::date)`, [B.apt, old[off], B.flats[0], paid, day(off, 20), B.admin, 'OLD-' + (off + 4)])
    await q(`insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, description, amount, paid_by, source, recorded_by, created_at) values ($1,$2,$3,'Guard and cleaning',$4,'association','manual',$5,$3::date)`, [B.apt, old[off], day(off, 5), own, B.admin])
    if (resident) return (await q(`insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, description, amount, paid_by, resident_flat_id, source, recorded_by, created_at) values ($1,$2,$3,'Gate repair, paid by the owner of 102',$4,'resident',$5,'manual',$6,$3::date) returning id`, [B.apt, old[off], day(off, 8), resident, B.flats[1], B.admin]))[0].id }
  const gate = await old3(-3, 5000, 1000, 600); await old3(-2, 2000, 500); await old3(-1, 2500, 700)
  await q(`insert into public.living_reimbursement_settlements (apartment_id, expense_id, flat_id, maintenance_month_id, settlement_type, amount, settled_by, created_at) values ($1,$2,$3,$4,'cash',600,$5,$6)`, [B.apt, gate, B.flats[1], old[-2], B.admin, day(-2, 25)])
  await q(`insert into public.living_financial_statements (apartment_id, maintenance_month_id, opening_balance, collections, expenses, closing_balance, outstanding_dues, published_by, published_at) values ($1,$2,1000,5000,1600,4400,1000,$4,$5), ($1,$3,4400,2000,1100,5300,5000,$4,$6)`, [B.apt, old[-3], old[-2], B.admin, day(-2, 5), day(-1, 5)])
  await q('set session_replication_role = origin')
  if ((await q('select * from public.living_i_statements_in_review($1)', [B.apt])).length === 0) throw new Error('Banyan Court: the old statements must be found as affected')

  // ═══ Cedar Grove: moving to the new screens ═══
  await apartment(C, 'Cedar Grove', 'CEDAR1', 15000, [[C.admin, 'admin', null], [C.treas, 'treasurer', null], [C.res, 'owner', C.flats[0]]]); await link(C)
  await q('insert into public.living_slab_configs (apartment_id, effective_from, base_rate_per_1000l) values ($1,$2,60)', [C.apt, day(-3, 1)])
  for (let i = 0; i < 4; i++) await insert(C.admin, 'living_water_readings', { apartment_id: C.apt, flat_id: C.flats[i], month: day(-1, 1), previous_reading: 20000, current_reading: 28000 + i * 1000 })
  await insert(C.admin, 'living_water_supply_costs', { apartment_id: C.apt, month: day(-1, 1), majeera_connection_count: 1, majeera_amount: 900 })
  const cp = (await q(`insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, created_by, published_at) values ($1,$2,$3,$4,'published',$5,now()) returning id`, [C.apt, day(-1, 1), last(-1), JSON.stringify(lines([['Guard', 8000, 'Security']])), C.admin]))[0].id
  for (const i of [0, 1, 2]) await insert(C.treas, 'living_payments', { apartment_id: C.apt, maintenance_month_id: cp, flat_id: C.flats[i], amount: i === 2 ? 1200 : 2000, method: 'upi', payment_date: day(-1, 20), recorded_by: C.treas })
  await W(C.admin, `public.fnd_apply_regional_template($1,'IN',$2)`, [C.apt, day(-3, 1)]); await W(C.admin, 'public.fnd_init_apartment($1)', [C.apt])
  await loader.freeze(c, C.apt, 'moving to the new billing screens', 'OWNER-REVIEW-LOCAL')
  const plan = loader.buildPlan(C.apt, day(0, 1), await loader.readSource(c, C.apt)), batch = (await loader.load(c, plan, loader.sha(loader.planText(plan)), 'OWNER-REVIEW-LOCAL', {})).batch
  for (const x of await q('select id, kind, label, proposed_amount p from public.biz_opening_items where batch_id = $1 and decision = $2', [batch, 'pending'])) {
    const n = { 'Money in the bank for running costs': 22100, 'Reserve fund in the bank': 60000, 'Cash in hand for running costs': 1200, 'Unpaid dues of flat 102': 540, 'Unpaid dues of flat 103': 1400, 'Unpaid dues of flat 104': 2660 }[x.label] ?? Number(x.p); await W(C.admin, 'public.biz_opening_confirm($1,$2,$3,$4)', [x.id, n ? n : null, !n, `Checked against the bank statement and the register of ${last(-1)}`]) }
  await W(C.admin, 'public.biz_opening_submit($1)', [batch])
  const inv = await W(C.admin, 'public.biz_opening_invite_reviewer($1,$2,$3,$4,$5,$6,$7)', [batch, 'Uma Accountant', 'accountant', 'reviewer@review.example', 30, 'Committee resolution of ' + day(0, 2), true]); await W(C.reviewer, 'public.biz_opening_accept_review($1)', [inv.token])

  // ═══ Community, operations: on the new and on the earlier screens ═══
  for (const [apt, adm, res, flat, on] of [[LK, LKA, LKR, LF(1), 'Lakeside'], [M.apt, M.admin, M.res, M.flats[0], 'Maple']]) {
    const own = { apartment_id: apt, created_by: adm }
    await insert(adm, 'living_notices', { ...own, title: 'Water tank cleaning on Saturday', body: 'The overhead tanks are cleaned on Saturday from 9 am to 1 pm. Please store some water before.' })
    await insert(adm, 'living_notices', { ...own, title: 'Lift service', body: 'The lift is out of use on Tuesday between 11 am and 12 noon.' })
    await insert(adm, 'living_meetings', { ...own, title: 'Yearly general meeting', meeting_date: day(-1, 15), agenda: '1. Accounts of the year\n2. Repainting\n3. New committee', mom: 'The accounts were accepted. Repainting starts in February. The committee continues.', mom_published_at: new Date().toISOString() })
    await insert(adm, 'living_meetings', { ...own, title: 'Committee meeting', meeting_date: day(1, 10), agenda: 'Budget of the new year' })
    const ev = await insert(adm, 'living_events', { ...own, name: on + ' winter festival', category: 'Festival', event_date: day(0, 28), notes: 'Food stalls and music on the terrace' })
    if (apt === M.apt) for (const [n, a] of [['Flat 101', 500], ['Flat 103', 750], ['Local shop', 2000]]) await insert(adm, 'living_event_collections', { apartment_id: apt, event_id: ev.id, amount: a, collected_date: today, contributor_name: n, method: 'upi', recorded_by: adm })
    if (apt === M.apt) await insert(adm, 'living_event_expenses', { apartment_id: apt, event_id: ev.id, amount: 1400, expense_date: today, description: 'Lights and decoration', paid_to: 'City Lights', method: 'cash', recorded_by: adm })
    await insert(res, 'living_requests', { apartment_id: apt, flat_id: flat, raised_by: res, title: 'Corridor light does not work', description: 'Near flat 101, since Monday', status: 'open' })
    const done = await insert(res, 'living_requests', { apartment_id: apt, flat_id: flat, raised_by: res, title: 'Parking sign is missing', description: 'Slot 4', status: 'open' })
    await as(adm, `update public.living_requests set status = 'resolved', admin_response = 'A new sign was put up.', resolved_at = now() where id = $1`, [done.id])
    for (const [n, t, ph] of [['Ramesh Plumbing', 'Plumber', '+91 90000 11111'], ['Swift Electricals', 'Electrician', '+91 90000 22222'], ['SafeLift Services', 'Lift service', '+91 90000 33333']]) await insert(adm, 'living_service_providers', { ...own, name: n, phone: ph, service_type: t })
    for (const [n, qn, u, l, v] of [['Plastic chairs', 40, 'pieces', 'Community hall', 14000], ['Water pump, spare', 1, 'piece', 'Pump room', 9500], ['Fire extinguisher', 6, 'pieces', 'Every floor', 12000]]) await insert(adm, 'living_inventory_items', { ...own, item_name: n, quantity: qn, unit: u, location: l, value: v, purchased_on: day(-5, 10), category: 'General' })
    await insert(adm, 'living_pending_items', { ...own, description: 'Repair the compound wall near the gate', amount: 18000, reason: 'Waiting for two more quotes', raised_at: day(-1, 5) })
    const w = await insert(adm, 'living_pending_items', { ...own, description: 'Replace the terrace door lock', amount: 900, raised_at: day(-2, 11) }); await as(adm, `update public.living_pending_items set status = 'resolved', resolved_at = now() where id = $1`, [w.id])
  }

  // ═══ Lakeside Residency: the less common money screens ═══
  const D = past(day(0, 9))
  const dep = await W(LKT, `public.biz_collect_deposit($1,'rv-dep-1',$2,'MOVE_IN',5000,'BANK','upi','Farah Khan',$3,'Deposit for moving furniture','UTR-DEP-1')`, [LK, D, LF(1)])
  const depId = dep.deposit_id; await W(LKA, 'public.biz_decide_money_entry($1,true,$2)', [dep.entry_id, 'Checked against the bank']); await W(LKT, `public.biz_deduct_deposit($1,'rv-dep-d1',$2,800,'Scratch on the lift door repaired')`, [depId, D])
  await W(LKT, `public.biz_collect_deposit($1,'rv-dep-2',$2,'MOVE_IN',5000,'BANK','cheque','Gopal Reddy',$3,'Deposit for moving furniture','CHQ-104')`, [LK, D, LF(2)])
  await W(LKT, `public.biz_record_income($1,'rv-inc-1',$2,'FACILITY',3500,'BANK','OPERATING','outside','upi','Hall rent, birthday party',null,'Mrs Fernandes','UTR-INC-1',true,null)`, [LK, D])
  await W(LKT, `public.biz_record_transfer($1,'rv-tr-1',$2,2000,'BANK','OPERATING','CASH','OPERATING','Petty cash for the month')`, [LK, D]).catch((e) => console.log('NOTE transfer: ' + e.message))
  const lp = await W(LKT, `public.biz_propose_late_charge_policy($1,$2,true,'percentage',2,'monthly',10,500,true,false,'Agreed in the general meeting')`, [LK, day(0, 1)]).catch((e) => { console.log('NOTE late charge rule: ' + e.message); return null })
  if (lp) { if (lp.status === 'waiting') await W(LKA, `public.biz_decide_late_charge_policy($1,true,'Approved in the general meeting')`, [lp.policy_id]); await W(LKT, 'public.biz_prepare_late_charges($1,$2)', [LK, today]).catch((e) => console.log('NOTE late charges: ' + e.message)) }
  const claim = (d, amount, on) => W(LKR, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,'Ramesh Plumbing',$2,$3,$4,$4,'operating','resident',$5)`, [LK, d, amount, past(day(0, on)), LF(1)])
  await claim('Tap in the garden replaced', 850, 6).then((e) => W(LKR, 'public.biz_submit_expense($1)', [e])).catch((e) => console.log('NOTE claim: ' + e.message))
  await claim('Paint for the notice board (not sent yet)', 320, 7).catch((e) => console.log('NOTE claim draft: ' + e.message))
  const joinCode = (await q('select join_code from public.living_apartments where id = $1', [LK]))[0].join_code
  await W(JOIN, `public.biz_request_membership($1,$2,'tenant')`, [joinCode, LF(6)]).catch((e) => console.log('NOTE join request: ' + e.message))
  await W(LKA, 'public.biz_notifications_generate($1)', [LK]).catch((e) => console.log('NOTE notifications: ' + e.message))
  // one person in two apartments: the treasurer of Rosewood is also an administrator of Horizon (the apartment switcher)
  const m2 = (await q(`insert into public.fnd_memberships (user_id, apartment_id, status, valid_during) values ($1,$2,'active',daterange('2026-01-01',null)) returning id`, [RWT, GH]))[0].id
  await q(`insert into public.fnd_management_roles (apartment_id, membership_id, role, valid_during) values ($1,$2,'treasurer',daterange('2026-01-01',null))`, [GH, m2])
  for (const [u, [, name]] of Object.entries(PEOPLE)) await q('insert into public.fnd_user_profiles (user_id, display_name) values ($1,$2) on conflict (user_id) do update set display_name = excluded.display_name', [u, name])
  await c.query(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', 'proposed', 'cr02a-living-sequence-privileges.sql'), 'utf8'))
  await c.end(); console.log('review database ready: 7 apartments, ' + Object.keys(PEOPLE).length + ' people')
})().catch((e) => { console.error('SEED FAILED', e.message, e.where || '', e.detail || ''); process.exit(2) })
