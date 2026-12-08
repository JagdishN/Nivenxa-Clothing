/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Expense billing-cycle selection (package 6c) on REAL local PostgreSQL, synthetic data: the expense date, the apartment's billing context (including no billing started) and publication status together; examples 1-10 of
// Cycle-Selection-Proposal.md; refusal of a cycle earlier than the natural one; save-time publication revalidation; migration ordering. LOCAL ONLY.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-cycle-selection-test.cjs [results.json]
const fs = require('fs')
const { APPROVAL, ENTRY, WATER6, CYCLE, MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), owner: uid(4), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', F1 = 'f1000000-0000-4000-8000-000000000001', FB = 'fb000000-0000-4000-8000-0000000000fb'
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 400))) }
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code : null }
const STORAGE_STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const J = JSON.stringify
const mo = (k) => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1)).toISOString().slice(0, 10) }
const ym = (s) => String(s).slice(0, 7)
async function base(name, packs) {
  const d = await createDb(BASE, name)
  for (const [k, id] of Object.entries(U)) await d.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await d.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.adminB])
  await d.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$3,'101'),($2,$4,'201')`, [F1, FB, A, B])
  await d.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$5,'admin',null),($2,$5,'treasurer',null),($3,$5,'owner',$6),($4,$7,'admin',null)`, [U.admin1, U.treas, U.owner, U.adminB, A, F1, B])
  for (const m of MIGRATIONS) await d.query(readMigration(m))
  c = d
  for (const a of [A, B]) await run(c, a === A ? U.admin1 : U.adminB, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [a]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [a]); await c.query('select public.fnd_init_apartment($1)', [a]) }, true)
  for (const p of packs || []) await apply(p)
  return d
}
const apply = async (w) => { if (w === 'w') await c.query(readMigration(WATER6)); if (w === 'a') await c.query(readMigration(APPROVAL)); if (w === 'e') { await c.query(STORAGE_STUB); await c.query(readMigration(ENTRY)) } if (w === 'c') await c.query(readMigration(CYCLE)) }
const cyc = (date, u = U.treas) => W(u, 'public.biz_expense_cycle_for($1,$2)', [A, date])
const exp = async (date) => { const e = await W(U.treas, `public.biz_create_expense($1,'LIFT',null,'Synthetic Co','Cycle test',6000,$2,$2,'operating','bank',null,null)`, [A, date]); await W(U.treas, 'public.biz_submit_expense($1)', [e]); await W(U.admin1, `public.biz_decide_recovery($1,'recover')`, [e]); await W(U.admin1, 'public.biz_approve_expense($1)', [e]); return e }
const period = (month, status) => c.query(`insert into public.biz_maint_periods (apartment_id, month, seq, status, calc_hash, published_at, published_by, created_by, period_kind) values ($1,$2,1,$3,$4,$5,$6,$6,'maintenance')`, [A, month, status, status === 'draft' ? null : 'x', status === 'draft' ? null : new Date().toISOString(), U.admin1])
const reset = async () => { await c.query('set session_replication_role = replica'); await c.query('delete from public.biz_maint_periods where apartment_id = $1', [A]); await c.query('set session_replication_role = default') }   // test-only: the guard trigger forbids deleting periods

;(async () => {
  console.log('== Expense billing-cycle selection (package 6c) on real PostgreSQL (local) ==')
  { const x = await createDb(BASE, 'cyc_order'); for (const m of MIGRATIONS) await x.query(readMigration(m)); const e = await err(() => x.query(readMigration(CYCLE))); rec('MIGRATION: refuses to run before the expense entry package (6b)', e && /20261217/.test(e.message), e && e.message); await x.end() }
  await base('cyc_main', ['e', 'c'])
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(CYCLE)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await c.query(`select has_function_privilege('anon','public.biz_expense_cycle_for(uuid,date)','EXECUTE') a, has_function_privilege('authenticated','public.biz_expense_cycle_for(uuid,date)','EXECUTE') u, has_function_privilege('authenticated','public.biz_i_expense_natural_month(uuid,date)','EXECUTE') h`)).rows[0]
  rec('SECURITY: the decision function is for signed-in users only; the helper is internal', !sec.a && sec.u && !sec.h, J(sec))
  rec('SECURITY: a resident (42501) and another apartment\'s administrator (42501) cannot ask', (await code(U.owner, 'public.biz_expense_cycle_for($1,$2)', [A, mo(0)])) === '42501' && (await code(U.adminB, 'public.biz_expense_cycle_for($1,$2)', [A, mo(0)])) === '42501')

  // ── billing never started ──
  let r = await cyc(mo(0))
  rec('NO BILLING STARTED: an expense this month is recovered from the current month; the choice is current / next; billing is reported as not started', r.billing_started === false && ym(r.default_month) === ym(mo(0)) && r.choice === 'current_next' && ym(r.next_month) === ym(mo(1)) && r.default_is_current_month === true, J(r))
  r = await cyc(mo(-5) + '')
  rec('NO BILLING STARTED, backdated: an expense incurred five months ago is NOT pushed into the past: the natural cycle is the current month and the screen is told it predates billing', ym(r.natural_month) === ym(mo(0)) && ym(r.default_month) === ym(mo(0)) && r.before_billing_start === true, J(r))
  r = await cyc(mo(2))
  rec('NO BILLING STARTED, future-dated: an expense two months ahead follows its own month', ym(r.default_month) === ym(mo(2)) && r.choice === 'current_next', J(r))
  const e0 = await exp(mo(0)); const p0 = await W(U.admin1, 'public.biz_plan_expense_recovery($1,$2,3)', [e0, mo(0)])
  rec('NO BILLING STARTED: a recovery plan can be saved (3 months from the current month) without any billing period', ym(p0.first_cycle) === ym(mo(0)) && p0.months === 3 && p0.shifted === false, J(p0))

  // ── example 1 and 2: the current cycle open / published ──
  await period(mo(0), 'draft')
  r = await cyc(mo(0))
  rec('EXAMPLE 1: current cycle initiated but unpublished: current / next, default is the current month', r.billing_started === true && r.choice === 'current_next' && ym(r.default_month) === ym(mo(0)) && ym(r.next_month) === ym(mo(1)), J(r))
  await reset(); await period(mo(0), 'published')
  r = await cyc(mo(0))
  rec('EXAMPLE 2: the current cycle is published: only the next month is offered (information line), the choice is next-only', r.choice === 'next_only' && r.natural_published === true && ym(r.default_month) === ym(mo(1)), J(r))

  // ── example 3-5: delayed billing ──
  await reset(); await period(mo(-2), 'draft'); await period(mo(-1), 'draft')
  r = await cyc(mo(0))
  rec('EXAMPLE 3 (delayed billing: two months initiated, unpublished): a current-month expense is offered the current month; the older unpublished cycles are NOT offered', ym(r.default_month) === ym(mo(0)) && r.choice === 'current_next' && ym(r.natural_month) === ym(mo(0)), J(r))
  r = await cyc(mo(-2))
  rec('EXAMPLE 4 (same apartment): an expense incurred two months ago is offered that cycle (the first unpublished cycle on or after it), then the next', ym(r.default_month) === ym(mo(-2)) && ym(r.next_month) === ym(mo(-1)) && r.choice === 'current_next' && r.default_is_current_month === false, J(r))
  await reset(); await period(mo(-2), 'published'); await period(mo(-1), 'draft')
  r = await cyc(mo(-2))
  rec('EXAMPLE 5 (older cycle published, the next not): the expense of the published month goes to the next unpublished cycle; only the information line', r.choice === 'next_only' && ym(r.default_month) === ym(mo(-1)), J(r))
  r = await cyc(mo(-6))
  rec('BEFORE BILLING START: an expense dated before the first initiated cycle is recovered from that first cycle, never earlier; flagged as before billing start', ym(r.natural_month) === ym(mo(-2)) && r.before_billing_start === true && ym(r.default_month) === ym(mo(-1)), J(r))

  // ── example 6-9: year transition, future, several published ──
  await reset(); await period('2026-11-01', 'published'); await period('2026-12-01', 'published')
  r = await cyc('2026-12-28')
  rec('EXAMPLE 6 (year transition): an expense of 28 December with December published goes to January 2027', ym(r.default_month) === '2027-01' && r.choice === 'next_only', J(r))
  await reset(); await period('2026-11-01', 'draft'); await period('2026-12-01', 'published')
  r = await cyc('2027-01-03')
  rec('EXAMPLE 8 (future-dated): an expense of 3 January 2027 follows its own month; December is not offered', ym(r.default_month) === '2027-01' && ym(r.natural_month) === '2027-01' && r.choice === 'current_next', J(r))
  await reset(); await period('2026-12-01', 'published'); await period('2027-01-01', 'collection')
  r = await cyc('2026-12-05')
  rec('EXAMPLE 9 (December and January published or in collection): the expense goes to February 2027', ym(r.default_month) === '2027-02' && r.choice === 'next_only', J(r))

  // ── plan saving ──
  await reset(); await period(mo(-2), 'published'); await period(mo(-1), 'draft')
  const e1 = await exp(mo(-1) )
  rec('PLAN REFUSES a first cycle earlier than the expense period (22023): an expense of last month cannot be recovered from the month before', (await code(U.admin1, 'public.biz_plan_expense_recovery($1,$2,2)', [e1, mo(-2)])) === '22023')
  const pl = await W(U.admin1, 'public.biz_plan_expense_recovery($1,$2,2)', [e1, mo(-1)])
  rec('PLAN accepts the natural cycle', ym(pl.first_cycle) === ym(mo(-1)) && pl.shifted === false)
  const e2 = await exp(mo(-1))
  rec('A plan starting in a still-unpublished cycle saves without any shift', (await code(U.admin1, 'public.biz_plan_expense_recovery($1,$2,2)', [e2, mo(-1) ])) === null)
  await c.query('set session_replication_role = replica'); await c.query(`update public.biz_maint_periods set status = 'published', calc_hash = 'x', published_at = now(), published_by = $2 where apartment_id = $1 and month = $3`, [A, U.admin1, mo(-1)]); await c.query('set session_replication_role = default')   // test-only: publishing is normally done by the publish function
  const e3 = await exp(mo(-1))
  rec('SAVE-TIME REVALIDATION: after the month is published meanwhile, saving is refused with NXPUB; confirming moves the plan to the next open month and says so', (await code(U.admin1, 'public.biz_plan_expense_recovery($1,$2,2)', [e3, mo(-1)])) === 'NXPUB' && (await W(U.admin1, 'public.biz_plan_expense_recovery($1,$2,2,true)', [e3, mo(-1)])).shifted === true)
  rec('A resident cannot save a plan (42501)', (await code(U.owner, 'public.biz_plan_expense_recovery($1,$2,2)', [e3, mo(0)])) === '42501')
  await c.end()

  // ── migration ordering with the other packages (6b must precede 6c) ──
  const fp = []
  for (const o of ['ewac', 'eacw', 'weac', 'aewc', 'ecaw', 'eawc']) {
    await base('cyc_' + o, o.split(''))
    const chk = (await c.query(`select position('earlier than the expense period' in pg_get_functiondef('public.biz_plan_expense_recovery(uuid,date,integer,boolean)'::regprocedure)) > 0 plan_ok, to_regprocedure('public.biz_expense_cycle_for(uuid,date)') is not null fn,
       md5(pg_get_functiondef('public.biz_plan_expense_recovery(uuid,date,integer,boolean)'::regprocedure) || pg_get_functiondef('public.biz_expense_cycle_for(uuid,date)'::regprocedure)) fp`)).rows[0]
    fp.push(chk.fp); rec(`ORDER ${o}: installs; the new plan function is in force (e = entry 6b, a = approval 6a, w = water 6, c = cycle 6c)`, chk.plan_ok && chk.fn, J(chk)); await c.end()
  }
  rec('ORDER INDEPENDENCE: the function bodies package 6c owns are identical in every order', new Set(fp).size === 1, J(fp))

  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
