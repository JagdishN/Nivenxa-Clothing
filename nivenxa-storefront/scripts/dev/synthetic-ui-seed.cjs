/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Builds the LOCAL database `nivenxa_synthetic_ui` (from the local production-state baseline template) with the proposed financial migrations (packages 1 to 5) and SYNTHETIC data:
// one apartment, six flats, four synthetic people, a published November (maintenance with expense recovery, and water) and a December with deliberately missing water readings, so the screens show
// readiness blockers. Never connects anywhere but a local PostgreSQL (target guard). Not Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node scripts/dev/synthetic-ui-seed.cjs
const { createDb, run, MIGRATIONS, APPROVAL, ENTRY, WATER6, CYCLE, POLICY, REPORT, FACILITIES, readMigration } = require('../../tests/db-real/lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../lib/target-guard.cjs')
const manifest = require('../lib/migration-manifest.cjs')
if (manifest.verify().length) { console.error('the migration manifest does not verify: ' + manifest.verify().join('; ')); process.exit(3) }
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only (NIVENXA_TEST_DATABASE_URL).'); process.exit(3) }

const U = { admin: '10000000-0000-4000-8000-000000000001', treasurer: '20000000-0000-4000-8000-000000000002', owner101: '30000000-0000-4000-8000-000000000003', owner102: '40000000-0000-4000-8000-000000000004', gardensAdmin: '50000000-0000-4000-8000-000000000005', gardensTreasurer: '60000000-0000-4000-8000-000000000006', courtAdmin: '70000000-0000-4000-8000-000000000007', courtTreasurer: '80000000-0000-4000-8000-000000000008', orchardAdmin: '90000000-0000-4000-8000-000000000009', orchardTreasurer: 'b1000000-0000-4000-8000-00000000000b' }
const A = 'a0000000-0000-4000-8000-00000000000a'
const FLATS = ['101', '102', '201', '202', '301', '302']
const CONSENT_VERSION = '2026-10-22-terms'

;(async () => {
  // SYNTH_DB_NAME builds a SEPARATE database (for automated browser tests) so the owner's manual-testing database is never touched or reseeded; the default is the owner's database
  const DBNAME = process.env.SYNTH_DB_NAME || 'nivenxa_synthetic_ui'
  if (!/^nivenxa_synthetic_[a-z0-9_]+$/.test(DBNAME)) throw new Error('the database name must look like nivenxa_synthetic_<name>')
  const c = await createDb(BASE, DBNAME)
  const names = { admin: 'Synthetic Admin', treasurer: 'Synthetic Treasurer', owner101: 'Synthetic Owner 101', owner102: 'Synthetic Owner 102' }
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@synthetic.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'Synthetic Heights','1 Synthetic Road','admin@synthetic.invalid','SYNTH1',$2)`, [A, U.admin])
  const ids = FLATS.map((_, i) => `f${i + 1}000000-0000-4000-8000-00000000000${i + 1}`)
  for (let i = 0; i < FLATS.length; i++) await c.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$2,$3)`, [ids[i], A, FLATS[i]])
  const mem = [['admin', 'admin', null], ['treasurer', 'treasurer', null], ['owner101', 'owner', ids[0]], ['owner102', 'owner', ids[1]]]
  for (const [k, role, flat] of mem) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id, consent_at, consent_policy_version) values ($1,$2,$3,$4,now(),$5)`, [U[k], A, role, flat, CONSENT_VERSION])
  void names
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  // optional proposed packages that the screens use: 6a approval policy, 6b expense entry/documents. (Package 6 water extensions are added when built.) Storage: the baseline's stand-in storage schema needs the same grants Supabase gives signed-in users.
  // every optional financial package, in the CANONICAL manifest order (supabase/proposed/migration-manifest.json; packages 1 to 5 were applied above). The Storage stand-in needs the grants Supabase gives signed-in users before 6b.
  const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
  for (const p of manifest.ordered()) { if (['1', '2', '3', '4', '5'].includes(p.key)) continue; if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  if (DBNAME === 'nivenxa_synthetic_ui') require('fs').rmSync(require('path').join(__dirname, '..', '..', '.synthetic-storage'), { recursive: true, force: true })   // only the owner's database owns the storage folder
  const as = async (user, sql, p) => (await run(c, user, () => c.query(sql, p), true)).rows[0]
  await run(c, U.admin, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [A]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [A]); await c.query('select public.fnd_init_apartment($1)', [A]) }, true)
  const t = (sql, p) => as(U.treasurer, sql, p)
  const adm = (sql, p) => as(U.admin, sql, p)
  const val = async (sql, p) => Object.values(await t(`select ${sql} as r`, p))[0]
  // the months are RELATIVE TO TODAY so the scenarios stay true whenever the seed is run: DEC is the current calendar month (the "current cycle"), NOV the month before it
  const mo = (k) => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1)).toISOString().slice(0, 10) }
  const dd = (m, day) => m.slice(0, 8) + String(day).padStart(2, '0')
  const NOV = mo(-1), DEC = mo(0), OCT = mo(-2)

  // water configuration (persistent)
  const srcM = await val(`public.biz_water_add_source($1,'municipal','Municipal connection',null,null,'CONN-SYNTH-1')`, [A])
  const srcT = await val(`public.biz_water_add_source($1,'private_tanker','Private tanker 10 kL',10000)`, [A])
  await val(`public.biz_water_add_source($1,'public_tanker','Public tanker 6 kL',6000)`, [A])
  const rule = (await adm(`select public.biz_propose_water_rule($1,'${OCT}','rate',100,'pro_rata','Rate agreed by the committee (synthetic)') as r`, [A])).r   // configuration changes only through a change request
  await adm(`select public.biz_decide_change($1,true,'Approved (synthetic)',true)`, [rule]); await adm(`select public.biz_apply_change($1,true)`, [rule])
  const meters = []
  for (let i = 0; i < FLATS.length; i++) meters.push(await val(`public.biz_water_add_meter($1,'flat',$2,null,$3,'2026-04-01')`, [A, ids[i], 'M-' + FLATS[i]]))
  const mc = await val(`public.biz_water_add_meter($1,'common',null,null,'M-COMMON','2026-04-01')`, [A])

  // expense recovered over three months from November (approved by someone other than the submitter)
  const exp = await val(`public.biz_create_expense($1,'LIFT',null,'Synthetic Lift Co','Lift motor repair',9000,'${dd(OCT, 20)}','${dd(OCT, 20)}','operating','bank',null,null)`, [A])
  await t(`select public.biz_submit_expense($1)`, [exp]); await adm(`select public.biz_decide_recovery($1,'recover')`, [exp]); await adm(`select public.biz_approve_expense($1)`, [exp]); await adm(`select public.biz_recognise_expense($1)`, [exp])
  await adm(`select public.biz_create_recovery_schedule($1,null,3,'${NOV}')`, [exp])

  // November: maintenance and water, published
  const pm = await val(`public.biz_create_period($1,$2)`, [A, NOV])
  await t(`select public.biz_set_period_charge($1,'General maintenance','equal',18000,'{}')`, [pm]); await t(`select public.biz_calculate_period($1)`, [pm]); await t(`select public.biz_publish_period($1,'seed-nov-maint')`, [pm])
  const pw = await val(`public.biz_create_water_period($1,$2)`, [A, NOV])
  const open = [100, 200, 150, 120, 80, 60], used = [20, 25, 30, 18, 12, 15]
  for (let i = 0; i < FLATS.length; i++) await t(`select public.biz_water_enter_reading($1,$2,$3,'${dd(NOV, 28)}',$4)`, [meters[i], NOV, open[i] + used[i], open[i]])
  await t(`select public.biz_water_enter_reading($1,$2,60,'${dd(NOV, 28)}',50)`, [mc, NOV])
  await t(`select public.biz_water_add_supply($1,$2,$3,60000,1500)`, [A, NOV, srcM]); await t(`select public.biz_water_add_supply($1,$2,$3,20000,4500,null,'3 private tanker loads')`, [A, NOV, srcT])
  await t(`select public.biz_water_prepare_period($1)`, [pw]); await t(`select public.biz_publish_period($1,'seed-nov-water')`, [pw])

  // payments for November: flat 101 pays in full, flat 102 pays part (oldest first), flat 201 pays more than it owes (an advance)
  const pay = (key, flat, amount) => t(`select public.biz_record_resident_payment_v2($1,$2,'${dd(DEC, 2)}',$3,$4,'BANK','bank_transfer','manager_confirmed_bank_statement',$5)`, [A, key, flat, amount, 'UTR-SYNTH-' + key])
  await pay('seed-pay-101', ids[0], 5500); await pay('seed-pay-102', ids[1], 2000); await pay('seed-pay-201', ids[2], 6000)

  // December: maintenance draft calculated; water with readings for four flats only (301 and 302 missing) and no tanker cost
  const pd = await val(`public.biz_create_period($1,$2)`, [A, DEC])
  await t(`select public.biz_set_period_charge($1,'General maintenance','equal',18000,'{}')`, [pd]); await t(`select public.biz_calculate_period($1)`, [pd])
  await val(`public.biz_create_water_period($1,$2)`, [A, DEC])
  for (let i = 0; i < 3; i++) await t(`select public.biz_water_enter_reading($1,$2,$3,'${dd(DEC, 7)}')`, [meters[i], DEC, open[i] + used[i] + 22])
  await t(`select public.biz_water_enter_reading($1,$2,$3,'${dd(DEC, 7)}',null,true,'meter glass broken, estimated from last 3 months')`, [meters[3], DEC, open[3] + used[3] + 20])
  // ═══ Representative expense records for Synthetic Heights (current cycle OPEN; the previous month is published) ═══
  const vendor = await val(`public.fnd_add_party($1,'Synthetic Plumbing Works')`, [A])
  const mk = (desc, amount, cat, day, treatment, funding, o = {}) => val(`public.biz_create_expense($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10)`, [A, cat, o.party || null, o.vendorName || 'Synthetic Vendor', desc, amount, dd(DEC, day), treatment, funding, o.flat || null])
  const submit = async (e) => { await t(`select public.biz_submit_expense($1)`, [e]) }
  const approve = async (e, decision) => { await submit(e); await adm(`select public.biz_decide_recovery($1,$2)`, [e, decision]); await adm(`select public.biz_approve_expense($1)`, [e]) }
  const recognise = async (e, decision) => { await approve(e, decision); await adm(`select public.biz_recognise_expense($1)`, [e]) }
  await mk('Plumbing repair, block B (draft, not yet submitted)', 3200, 'MAINTENANCE_REPAIR', 3, 'operating', 'bank')
  const eSub = await mk('Security staff salary (submitted, awaiting approval)', 18000, 'SECURITY', 1, 'operating', 'bank'); await submit(eSub)
  const eApp = await mk('Garden upkeep (approved, not yet recognised)', 2500, 'GARDEN', 2, 'operating', 'bank'); await approve(eApp, 'none')
  const eEle = await mk('Common-area electricity (recognised, the association bears it)', 6400, 'ELECTRICITY', 4, 'operating', 'bank'); await recognise(eEle, 'none')
  const ePnt = await mk('Staircase repainting (recognised, to be recovered; plan saved, schedule not yet created)', 24000, 'MAINTENANCE_REPAIR', 5, 'operating', 'bank'); await recognise(ePnt, 'recover')
  await adm(`select public.biz_plan_expense_recovery($1,$2,4)`, [ePnt, mo(1)])
  const ePmp = await mk('Water pump replacement (recognised, unpaid invoice, part paid)', 12500, 'MAINTENANCE_REPAIR', 6, 'operating', 'payable', { party: vendor }); await recognise(ePmp, 'recover')
  await adm(`select public.biz_pay_expense($1,'seed-pump-part',$2,5000,'BANK')`, [ePmp, dd(DEC, 7)])
  const eRej = await mk('Festival decoration (rejected)', 4000, 'EVENT', 2, 'operating', 'bank'); await submit(eRej); await adm(`select public.biz_reject_expense($1,'Not approved by the committee in this quarter')`, [eRej])
  const eVoid = await mk('Duplicate invoice (recognised, then voided)', 1800, 'HOUSEKEEPING', 3, 'operating', 'bank'); await recognise(eVoid, 'none'); await adm(`select public.biz_void_expense($1,'Entered twice by mistake')`, [eVoid])
  const eRes = await mk('Emergency plumber paid by the owner of flat 101 (resident-funded claim)', 2100, 'MAINTENANCE_REPAIR', 6, 'operating', 'resident', { flat: ids[0] }); await submit(eRes)
  // a supporting document with real bytes on the local synthetic storage stand-in (a one-page PDF), registered through the real function
  { const fs = require('fs'), path = require('path'), crypto = require('crypto')
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n')
    const name = `${A}/${ePmp}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa-pump-invoice.pdf`
    await c.query(`insert into storage.objects (bucket_id, name, owner) values ('expense-documents', $1, $2)`, [name, U.treasurer])
    const full = path.join(__dirname, '..', '..', '.synthetic-storage', 'expense-documents', name); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, pdf)
    await t(`select public.biz_add_expense_document($1,$2,$3,'application/pdf',$4)`, [ePmp, name, crypto.createHash('sha256').update(pdf).digest('hex'), pdf.length]) }

  // ═══ Two more apartments so BOTH published and unpublished cycle scenarios are available at the same time ═══
  const scenarios = []
  async function apartment(key, label, apt, adminU, treasU, flatNos, setup) {
    const fl = flatNos.map((_, i) => `${key}${i + 1}000000-0000-4000-8000-00000000000${i + 1}`)
    await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'2 Synthetic Road','admin@synthetic.invalid',$3,$4)`, [apt, label, 'SYN' + key.toUpperCase(), adminU])
    for (let i = 0; i < flatNos.length; i++) await c.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$2,$3)`, [fl[i], apt, flatNos[i]])
    for (const [u, role] of [[adminU, 'admin'], [treasU, 'treasurer']]) await c.query(`insert into auth.users (id, email) values ($1,$2) on conflict do nothing`, [u, `${u.slice(0, 2)}@synthetic.invalid`]).then(() => c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id, consent_at, consent_policy_version) values ($1,$2,$3,null,now(),$4)`, [u, apt, role, CONSENT_VERSION]))
    await run(c, adminU, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [apt]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [apt]); await c.query('select public.fnd_init_apartment($1)', [apt]) }, true)
    const T = (sql, p) => as(treasU, sql, p), AD = (sql, p) => as(adminU, sql, p)
    const v2 = async (sql, p) => Object.values(await T(`select ${sql} as r`, p))[0]
    const exp = async (desc, amount, cat, date, decision, final) => { const e = await v2(`public.biz_create_expense($1,$2,null,'Synthetic Vendor',$3,$4,$5,$5,'operating','bank',null,null)`, [apt, cat, desc, amount, date]); if (final === 'draft') return e; await T(`select public.biz_submit_expense($1)`, [e]); await AD(`select public.biz_decide_recovery($1,$2)`, [e, decision]); await AD(`select public.biz_approve_expense($1)`, [e]); if (final === 'recognised') await AD(`select public.biz_recognise_expense($1)`, [e]); return e }
    const period = async (month, publish, calc = true) => { const p = await v2(`public.biz_create_period($1,$2)`, [apt, month]); await T(`select public.biz_set_period_charge($1,'General maintenance','equal',9000,'{}')`, [p]); if (calc) await T(`select public.biz_calculate_period($1)`, [p]); if (publish) await T(`select public.biz_publish_period($1,$2)`, [p, `seed-${key}-${month}`]); return p }
    await setup({ exp, period, AD, T })
    scenarios.push({ key, label, admin: adminU, treasurer: treasU })
  }
  // Synthetic Gardens: the CURRENT month is already PUBLISHED (the previous month too), so a new expense is included in NEXT month's cycle
  await apartment('c', 'Synthetic Gardens', 'c0000000-0000-4000-8000-00000000000c', U.gardensAdmin, U.gardensTreasurer, ['G1', 'G2', 'G3'], async ({ exp, period, AD }) => {
    await period(NOV, true); await period(DEC, true)
    const lift = await exp('Generator service (recognised, recovered from next month)', 15000, 'MAINTENANCE_REPAIR', dd(DEC, 3), 'recover', 'recognised')
    await AD(`select public.biz_plan_expense_recovery($1,$2,3)`, [lift, mo(1)])
    await exp('Lobby lighting (draft)', 5200, 'MAINTENANCE_REPAIR', dd(DEC, 6), 'recover', 'draft')
  })
  // Synthetic Court: DELAYED BILLING. Nothing has been published: the two previous months were never billed and the current month is open. Useful for the cycle-selection rules (see Cycle-Selection-Proposal.md)
  await apartment('d', 'Synthetic Court', 'd0000000-0000-4000-8000-00000000000d', U.courtAdmin, U.courtTreasurer, ['C1', 'C2', 'C3'], async ({ exp, period }) => {
    await period(OCT, false, true); await period(NOV, false, false)
    await exp('Backdated: lift repair incurred two months ago (recognised, to be recovered)', 11000, 'LIFT', dd(OCT, 20), 'recover', 'recognised')
    await exp('Current month: terrace waterproofing (recognised, to be recovered)', 18000, 'MAINTENANCE_REPAIR', dd(DEC, 5), 'recover', 'recognised')
  })

  // Synthetic Orchard: a NEW apartment where billing has NEVER been started (no billing period of any kind) and no expense yet. Recording expenses must not depend on a billing period.
  await apartment('e', 'Synthetic Orchard', 'e0000000-0000-4000-8000-00000000000e', U.orchardAdmin, U.orchardTreasurer, ['O1', 'O2', 'O3'], async () => {})

  // ═══ Self-check: the seed must produce the scenarios it claims (fails loudly rather than leaving a misleading database) ═══
  const cyc = async (u, apt) => (await run(c, u, () => c.query(`select current_published, to_char(first_open_month, 'YYYY-MM') as first_open, to_char(next_month, 'YYYY-MM') as next from public.biz_v_expense_cycle where apartment_id = $1`, [apt]), false)).rows[0]
  const cH = await cyc(U.admin, A), cG = await cyc(U.gardensAdmin, 'c0000000-0000-4000-8000-00000000000c'), cD = await cyc(U.courtAdmin, 'd0000000-0000-4000-8000-00000000000d')
  const periodsOrchard = (await c.query(`select (select count(*)::int from public.biz_maint_periods where apartment_id = 'e0000000-0000-4000-8000-00000000000e') n, (select count(*)::int from public.biz_expenses where apartment_id = 'e0000000-0000-4000-8000-00000000000e') x`)).rows[0]
  const counts = (await c.query(`select status, count(*)::int n from public.biz_expenses where apartment_id = $1 group by status order by status`, [A])).rows
  const need = (cond, msg) => { if (!cond) throw new Error('self-check failed: ' + msg) }
  need(cH && cH.current_published === false && cH.first_open === DEC.slice(0, 7), `Heights: current cycle must be open (${JSON.stringify(cH)})`)
  need(cG && cG.current_published === true && cG.first_open === mo(1).slice(0, 7), `Gardens: current cycle must be published and the first open cycle the next month (${JSON.stringify(cG)})`)
  // the CURRENT implementation starts from today's calendar month (the proposal in Cycle-Selection-Proposal.md would change this); the check records today's behaviour so a later change is noticed, not hidden
  need(cD && cD.current_published === false && cD.first_open === DEC.slice(0, 7), `Court: nothing published; today's rule starts from the current month (${JSON.stringify(cD)})`)
  const oldestUnpublished = (await c.query(`select to_char(min(month), 'YYYY-MM') m from public.biz_maint_periods where apartment_id = 'd0000000-0000-4000-8000-00000000000d' and status in ('draft', 'calculated')`)).rows[0].m
  need(oldestUnpublished === OCT.slice(0, 7), `Court: the oldest unpublished cycle should be ${OCT.slice(0, 7)} (${oldestUnpublished})`)
  need(periodsOrchard.n === 0 && periodsOrchard.x === 0, `Orchard must have no billing period and no expense (${JSON.stringify(periodsOrchard)})`)
  for (const st of ['draft', 'submitted', 'approved', 'recognised', 'rejected', 'voided']) need(counts.some((x) => x.status === st), `Heights has no ${st} expense (${JSON.stringify(counts)})`)
  console.log('scenarios (cycle view as the administrator sees it):')
  console.log(`  Synthetic Heights  current cycle ${DEC.slice(0, 7)} OPEN        -> radios current/next   (cookie nx_synthetic_user = ${U.admin} admin, ${U.treasurer} treasurer)`)
  console.log(`  Synthetic Gardens  current cycle ${DEC.slice(0, 7)} PUBLISHED   -> info line, next ${cG.first_open}  (admin ${U.gardensAdmin}, treasurer ${U.gardensTreasurer})`)
  console.log(`  Synthetic Court    nothing published since ${OCT.slice(0, 7)} -> delayed billing; today's rule offers ${cD.first_open} while the oldest unpublished cycle is ${oldestUnpublished}  (admin ${U.courtAdmin}, treasurer ${U.courtTreasurer})`)
  console.log(`  Synthetic Orchard  billing never started: no period, no expense  -> an empty list and a working Record expense   (admin ${U.orchardAdmin}, treasurer ${U.orchardTreasurer})`)
  console.log('Heights expenses by status:', counts.map((x) => `${x.status}=${x.n}`).join(', '))
  if (process.env.SYNTH_SCENARIO === 'published-current') console.log('NOTE: SYNTH_SCENARIO=published-current also publishes Heights\' current month; Gardens and Court are unaffected.')
  // SCENARIO=published-current: the current month's maintenance cycle is already PUBLISHED, so the expense form shows the "included in the next billing cycle" message instead of the current/next choice
  if (process.env.SYNTH_SCENARIO === 'published-current') { await t(`select public.biz_publish_period($1,'seed-dec-maint')`, [pd]); console.log('scenario: December maintenance published') }
  console.log(`synthetic UI database ready: ${DBNAME} (apartment "Synthetic Heights", 6 flats, 4 synthetic users)`)
  await c.end()
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1) })
