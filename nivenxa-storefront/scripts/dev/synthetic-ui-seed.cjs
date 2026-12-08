/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Builds the LOCAL database `nivenxa_synthetic_ui` (from the local production-state baseline template) with the proposed financial migrations (packages 1 to 5) and SYNTHETIC data:
// one apartment, six flats, four synthetic people, a published November (maintenance with expense recovery, and water) and a December with deliberately missing water readings, so the screens show
// readiness blockers. Never connects anywhere but a local PostgreSQL (target guard). Not Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node scripts/dev/synthetic-ui-seed.cjs
const { createDb, run, MIGRATIONS, APPROVAL, ENTRY, readMigration } = require('../../tests/db-real/lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only (NIVENXA_TEST_DATABASE_URL).'); process.exit(3) }

const U = { admin: '10000000-0000-4000-8000-000000000001', treasurer: '20000000-0000-4000-8000-000000000002', owner101: '30000000-0000-4000-8000-000000000003', owner102: '40000000-0000-4000-8000-000000000004' }
const A = 'a0000000-0000-4000-8000-00000000000a'
const FLATS = ['101', '102', '201', '202', '301', '302']
const CONSENT_VERSION = '2026-10-22-terms'

;(async () => {
  const c = await createDb(BASE, 'nivenxa_synthetic_ui')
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
  await c.query(readMigration(APPROVAL)); await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(ENTRY))
  require('fs').rmSync(require('path').join(__dirname, '..', '..', '.synthetic-storage'), { recursive: true, force: true })
  const as = async (user, sql, p) => (await run(c, user, () => c.query(sql, p), true)).rows[0]
  await run(c, U.admin, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [A]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [A]); await c.query('select public.fnd_init_apartment($1)', [A]) }, true)
  const t = (sql, p) => as(U.treasurer, sql, p)
  const adm = (sql, p) => as(U.admin, sql, p)
  const val = async (sql, p) => Object.values(await t(`select ${sql} as r`, p))[0]
  const NOV = '2026-11-01', DEC = '2026-12-01'

  // water configuration (persistent)
  const srcM = await val(`public.biz_water_add_source($1,'municipal','Municipal connection',null,null,'CONN-SYNTH-1')`, [A])
  const srcT = await val(`public.biz_water_add_source($1,'private_tanker','Private tanker 10 kL',10000)`, [A])
  await val(`public.biz_water_add_source($1,'public_tanker','Public tanker 6 kL',6000)`, [A])
  await val(`public.biz_water_set_rule($1,'rate',100,'pro_rata')`, [A])
  const meters = []
  for (let i = 0; i < FLATS.length; i++) meters.push(await val(`public.biz_water_add_meter($1,'flat',$2,null,$3,'2026-04-01')`, [A, ids[i], 'M-' + FLATS[i]]))
  const mc = await val(`public.biz_water_add_meter($1,'common',null,null,'M-COMMON','2026-04-01')`, [A])

  // expense recovered over three months from November (approved by someone other than the submitter)
  const exp = await val(`public.biz_create_expense($1,'LIFT',null,'Synthetic Lift Co','Lift motor repair',9000,'2026-10-20','2026-10-20','operating','bank',null,null)`, [A])
  await t(`select public.biz_submit_expense($1)`, [exp]); await adm(`select public.biz_decide_recovery($1,'recover')`, [exp]); await adm(`select public.biz_approve_expense($1)`, [exp]); await adm(`select public.biz_recognise_expense($1)`, [exp])
  await adm(`select public.biz_create_recovery_schedule($1,null,3,'2026-11-01')`, [exp])

  // November: maintenance and water, published
  const pm = await val(`public.biz_create_period($1,$2)`, [A, NOV])
  await t(`select public.biz_set_period_charge($1,'General maintenance','equal',18000,'{}')`, [pm]); await t(`select public.biz_calculate_period($1)`, [pm]); await t(`select public.biz_publish_period($1,'seed-nov-maint')`, [pm])
  const pw = await val(`public.biz_create_water_period($1,$2)`, [A, NOV])
  const open = [100, 200, 150, 120, 80, 60], used = [20, 25, 30, 18, 12, 15]
  for (let i = 0; i < FLATS.length; i++) await t(`select public.biz_water_enter_reading($1,$2,$3,'2026-11-30',$4)`, [meters[i], NOV, open[i] + used[i], open[i]])
  await t(`select public.biz_water_enter_reading($1,$2,60,'2026-11-30',50)`, [mc, NOV])
  await t(`select public.biz_water_add_supply($1,$2,$3,60000,1500)`, [A, NOV, srcM]); await t(`select public.biz_water_add_supply($1,$2,$3,20000,4500,null,'3 private tanker loads')`, [A, NOV, srcT])
  await t(`select public.biz_water_prepare_period($1)`, [pw]); await t(`select public.biz_publish_period($1,'seed-nov-water')`, [pw])

  // payments for November: flat 101 pays in full, flat 102 pays part (oldest first), flat 201 pays more than it owes (an advance)
  const pay = (key, flat, amount) => t(`select public.biz_record_resident_payment_v2($1,$2,'2026-12-02',$3,$4,'BANK','bank_transfer','manager_confirmed_bank_statement',$5)`, [A, key, flat, amount, 'UTR-SYNTH-' + key])
  await pay('seed-pay-101', ids[0], 5500); await pay('seed-pay-102', ids[1], 2000); await pay('seed-pay-201', ids[2], 6000)

  // December: maintenance draft calculated; water with readings for four flats only (301 and 302 missing) and no tanker cost
  const pd = await val(`public.biz_create_period($1,$2)`, [A, DEC])
  await t(`select public.biz_set_period_charge($1,'General maintenance','equal',18000,'{}')`, [pd]); await t(`select public.biz_calculate_period($1)`, [pd])
  await val(`public.biz_create_water_period($1,$2)`, [A, DEC])
  for (let i = 0; i < 3; i++) await t(`select public.biz_water_enter_reading($1,$2,$3,'2026-12-07')`, [meters[i], DEC, open[i] + used[i] + 22])
  await t(`select public.biz_water_enter_reading($1,$2,$3,'2026-12-07',null,true,'meter glass broken, estimated from last 3 months')`, [meters[3], DEC, open[3] + used[3] + 20])
  // SCENARIO=published-current: the current month's maintenance cycle is already PUBLISHED, so the expense form shows the "included in the next billing cycle" message instead of the current/next choice
  if (process.env.SYNTH_SCENARIO === 'published-current') { await t(`select public.biz_publish_period($1,'seed-dec-maint')`, [pd]); console.log('scenario: December maintenance published') }
  console.log('synthetic UI database ready: nivenxa_synthetic_ui (apartment "Synthetic Heights", 6 flats, 4 synthetic users)')
  await c.end()
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1) })
