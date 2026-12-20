// RV-01 and RV-02 (document 56), package 7s: the REAL application functions (src/lib/living/queries.ts) and the REAL proposed SQL together on local PostgreSQL, with signed-in people and a clock the test sets. Synthetic data; NOT Supabase.
//   RV-01: the bills, the flat ledgers, the bill history, the financial statement and the carried-forward amounts of a month always say the same, whatever day it is, and a past month does not move when the settings change.
//   RV-02: a tanker rate that could not be read, was left out or was never entered is never a 0.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres npx tsx tests/db-real/living-bill-basis-tanker-rates.test.ts [results.json]
import fs from 'node:fs'
import { createRequire } from 'node:module'
import type { SupabaseClient } from '@supabase/supabase-js'
import * as Q from '../../src/lib/living/queries'
import { publishCurrentPeriod } from '../../src/lib/living/maintenance/publishPeriod'
import { getApartmentToday } from '../../src/lib/living/today'
import type { Apartment, Flat, MaintenanceMonth } from '../../src/lib/living/types'
const require = createRequire(import.meta.url)
const { Client } = require('pg')
const { MIGRATIONS, createDb, readMigration } = require('./lib/pg-caller-client.cjs')
const { recordsClient } = require('./lib/pg-records-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL as string, DB = 'nivenxa_bill_basis'
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
type R = Record<string, unknown>
const results: { name: string; ok: boolean; detail: string }[] = []; let fails = 0
const rec = (name: string, ok: unknown, detail: unknown = '') => { const d = typeof detail === 'string' ? detail : JSON.stringify(detail); results.push({ name, ok: !!ok, detail: ok ? '' : d }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + d.slice(0, 900))) }
const uid = (n: number) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin: uid(1), treas: uid(2), owner: uid(3), other: uid(4), fresh: uid(5) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', N = 'c0000000-0000-4000-8000-00000000000c'
const fl = (n: number) => `f${n}00000-0000-4000-8000-0000000000${n}`
const F = { 11: fl(11), 12: fl(12), 13: fl(13), 14: fl(14), 15: fl(15), 16: fl(16) }
const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y)

async function main() {
  const c = await createDb(BASE, DB), S = async (s: string, p?: unknown[]): Promise<R[]> => { const r = await c.query(s, p); return Array.isArray(r) ? r[r.length - 1].rows : r.rows }
  for (const [k, id] of Object.entries(U)) await S('insert into auth.users (id, email) values ($1,$2)', [id, `${k}@example.invalid`])
  for (const [id, n, u] of [[A, 'A', U.admin], [B, 'B', U.other], [N, 'N', U.fresh]]) await S(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by, opening_cash_balance) values ($1,$2,'x','x',$3,$4,0)`, [id, n, 'J' + n, u])
  // 14 is a second meter of 13; 16 is the shared meter
  for (const [n, size] of [[11, 1000], [12, 1000], [13, 1000], [14, 500], [16, 100]] as const) await S('insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,$4)', [F[n], A, String(n), size])
  await S('update public.living_flats set merged_into_flat_id = $2 where id = $1', [F[14], F[13]]); await S('update public.living_flats set excluded_from_billing = true where id = $1', [F[16]])
  for (const [u, a, r, f] of [[U.admin, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner, A, 'owner', F[11]], [U.other, B, 'admin', null], [U.fresh, N, 'admin', null]]) await S('insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)', [u, a, r, f])
  if (!(await S(`select to_regprocedure('public.living_publish_period(uuid)') f`))[0].f) await S(readMigration('20261208100000_living_recovery_atomic_publication.sql'))
  for (const m of MIGRATIONS) await S(readMigration(m))
  for (const [u, a] of [[U.admin, A], [U.other, B], [U.fresh, N]]) { await S('begin'); await S(`select set_config('request.jwt.claim.sub', $1, true)`, [u]); await S('select public.fnd_backfill_from_legacy($1)', [a]); await S('commit') }
  const pk = (manifest.ordered() as { key: string; file: string }[]).filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at7s = pk.findIndex((p) => p.key === '7s')
  for (const p of pk.slice(0, at7s)) { if (p.key === '6b') await S('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await S(readMigration(p.file)) }

  // ── records that exist before the package ──
  const month = async (m: string, e: string, st: string, amount: number) => (await S(`insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, created_by, published_at) values ($1,$2,$3,$4,$5,$6,$7) returning id`, [A, m, e, JSON.stringify([{ description: 'Guard', amount, comment: '', category: '' }]), st, U.admin, st === 'published' ? e : null]))[0].id as string
  const reads = async (m: string, v: Partial<Record<keyof typeof F, [number, number]>>) => { for (const [n, [p, q]] of Object.entries(v) as [string, [number, number]][]) await S('insert into public.living_water_readings (apartment_id, flat_id, month, previous_reading, current_reading) values ($1,$2,$3,$4,$5)', [A, F[Number(n) as 11], m, p, q]) }
  await reads('2026-08-01', { 11: [0, 5000], 12: [0, 5000], 13: [0, 5000], 14: [0, 0], 16: [0, 0] })
  await reads('2026-09-01', { 11: [5000, 15000], 12: [5000, 25000], 13: [5000, 15000], 14: [0, 5000], 16: [0, 0] })
  await S(`insert into public.living_tanker_rates (apartment_id, effective_from, rate_small_5000l) values ($1,'2026-01-01',500)`, [A])
  for (const [m, n] of [['2026-09-01', 10], ['2026-10-01', 20]]) await S('insert into public.living_water_supply_costs (apartment_id, month, small_tanker_count) values ($1,$2,$3)', [A, m, n])
  await month('2026-08-01', '2026-08-31', 'published', 300)
  const SEP = await month('2026-09-01', '2026-09-30', 'published', 3000)
  await S(`insert into public.living_flat_ledger (apartment_id, maintenance_month_id, flat_id, previous_due) values ($1,$2,$3,700)`, [A, SEP, F[12]])
  await S(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, method, payment_date, recorded_by) values ($1,$2,$3,500,'upi','2026-09-20',$4)`, [A, SEP, F[11], U.admin])

  // an earlier application can overwrite the other group with zeros; after the package it cannot
  const as = (u: string) => recordsClient(c, u) as SupabaseClient, sb = as(U.admin)
  const oldWrite = () => sb.from('living_tanker_rates').upsert({ apartment_id: A, effective_from: '2028-12-01', rate_small_5000l: 0, rate_large_10000l: 0, rate_xlarge_25000l: 0, rate_govt_small_5000l: 300, rate_govt_large_10000l: 600 }, { onConflict: 'apartment_id,effective_from' }).select('id')
  const before = await oldWrite(); rec('BEFORE 7s: a line with zeros for the group that was not entered can be written directly (the defect)', !before.error, before)
  await S(`delete from public.living_tanker_rates where effective_from = '2028-12-01'`)
  const hash = async () => (await S(`select md5(string_agg(x, '|' order by x)) h from (select 'm'||t::text x from public.living_maintenance_months t union all select 'r'||t::text from public.living_tanker_rates t union all select 'p'||t::text from public.living_payments t union all select 'w'||t::text from public.living_water_readings t union all select 'l'||t::text from public.living_flat_ledger t union all select 's'||t::text from public.living_water_bill_snapshots t) q`))[0].h
  const pre = await S(readMigration('bill-basis-tanker-rates-pre-check.sql')); rec('PRE-CHECK passes before 7s', pre[0].status === 'PASS', pre)
  const h = await hash(); await S(readMigration(pk[at7s].file)); rec('HISTORY: installing 7s changes no month, rate, payment, reading, ledger line or stored charge', (await hash()) === h)
  const POST = readMigration('bill-basis-tanker-rates-post-deploy-verification.sql'), post = await S(POST); rec('POST-CHECK passes after 7s', post[0].status === 'PASS', post)
  for (const p of pk.slice(at7s + 1)) await S(readMigration(p.file))
  const twice = await S('begin').then(() => S(readMigration(pk[at7s].file).replace(/^begin;/m, '').replace(/commit;\s*$/, ''))).then(() => '', (e: Error) => e.message); await S('rollback'); rec('7s cannot be installed twice', /already installed/.test(twice), twice)
  const kept = await S('select m.month, b.kept_when from public.living_period_bill_basis b join public.living_maintenance_months m on m.id = b.maintenance_month_id'); rec('months already past get the settings of the installation, the current month gets none', same(kept, [{ month: '2026-08-01', kept_when: 'installation' }]), kept)

  // ── the clock ──
  await S(`create or replace function public.fnd_now() returns timestamptz language sql stable as $$ select coalesce(nullif(current_setting('nvx.clock', true), '')::timestamptz, now()) $$`)
  const clock = (iso: string) => S(`select set_config('nvx.clock', $1, false)`, [iso])
  const apt = async (id = A) => (await S('select * from public.living_apartments where id = $1', [id]))[0] as unknown as Apartment
  /** every place that shows a month, for every flat billed in it */
  const everywhere = async (period: string) => {
    const a = await apt(), flats = await Q.getFlats(sb, A), today = await getApartmentToday(sb, A), cur = (await Q.getCurrentMaintenancePeriod(sb, A))!
    const basis = (await Q.getPeriodBillBases(sb, A)).get(period), ids = basis ? basis.flats.filter((f) => !f.excluded && !f.merged_into).map((f) => f.id) : Q.getBillableFlats(flats).map((f) => f.id)
    const out: Record<string, { history: number; ledger: number; own: number; billsPage: number | null; water: number; share: number }> = {}
    for (const id of ids) {
      const f = flats.find((x) => x.id === id) as Flat, hist = (await Q.getBillHistoryForFlat(sb, a, f)).find((x) => x.period.id === period)!, led = await Q.getFlatLedgerHistory(sb, a, f), line = led.transactions.find((t) => t.kind === 'bill' && t.periodStart === hist.period.month)
      const page = cur.id === period ? await Q.computeBillForFlat(sb, a, f, Q.getRelevantWaterMonth(cur, today), { allFlats: flats, maintenanceMonth: cur }) : null
      out[f.flat_no] = { history: hist.bill.balance_remaining, ledger: line ? line.amount : 0, own: Q.sumPayments([]) + Math.round((hist.bill.total_due - hist.bill.previous_due) * 100) / 100, billsPage: page ? page.balance_remaining : null, water: hist.bill.water_charge, share: hist.bill.maintenance_share }
    }
    const st = (await Q.computeFinancialStatements(sb, a)).find((s) => s.period.id === period)!
    return { flats: out, dues: st.outstandingDues, sum: Math.round(Object.values(out).reduce((x, f) => x + f.history, 0) * 100) / 100, agree: Object.values(out).every((f) => f.ledger === f.own && (f.billsPage === null || f.billsPage === f.history)) }
  }
  type Seen = Awaited<ReturnType<typeof everywhere>>
  // by hand: 10 tankers of 5,000 L at 500 = 5,000 for 50,000 L, so 100 per 1,000 L; 13 carries the 5,000 L of its second meter 14
  const SEPT = { 11: 1000 + 1000 - 500, 12: 1000 + 2000 + 700, 13: 1000 + 1500 }, DUES = SEPT[11] + SEPT[12] + SEPT[13]
  const right = (x: Seen) => ([11, 12, 13] as const).every((n) => x.flats[n].history === SEPT[n]) && x.agree && x.dues === DUES && x.sum === DUES && x.flats[11].water === 1000 && x.flats[12].water === 2000 && x.flats[13].water === 1500
  for (const [n, iso] of [['the last second of 30 September in India (the UTC day is the same)', '2026-09-30T18:29:59Z'], ['the first second of 1 October in India (still 30 September in UTC)', '2026-09-30T18:30:00Z'], ['20 October, the next month not started', '2026-10-20T06:00:00Z'], ['New Year, three months late', '2026-12-31T18:45:00Z']]) {
    await clock(iso); const x = await everywhere(SEP); rec(`RV-01 SEPTEMBER on ${n}: the bills, the bill history, the ledgers and the statement all say ${DUES}`, right(x), x)
  }
  // other months' water exists and is different
  await reads('2026-10-01', { 11: [15000, 35000], 12: [25000, 35000], 13: [15000, 20000], 14: [5000, 10000], 16: [0, 0] })
  await clock('2026-10-20T06:00:00Z'); let x = await everywhere(SEP); rec('RV-01 the same when October readings are already entered', right(x), x)
  const f11 = (await Q.getFlats(sb, A)).find((f) => f.flat_no === '11')!, led = await Q.getFlatLedgerHistory(sb, await apt(), f11)
  rec('RV-01 the resident sees the same balance on My account and in the bill history as the manager', same((await Q.getBillHistoryForFlat(as(U.owner), await apt(), f11)).map((e) => e.bill.balance_remaining), (await Q.getBillHistoryForFlat(sb, await apt(), f11)).map((e) => e.bill.balance_remaining)) && (await Q.getFlatLedgerHistory(as(U.owner), await apt(), f11)).closingBalance === led.closingBalance, led)

  // ── the next month is started: what is carried forward is what the bills say ──
  const cur = (await Q.getCurrentMaintenancePeriod(sb, A))!, carry = await Q.computeCarryForward(sb, await apt(), cur), due = (f: string) => carry.find((y) => y.flat === f)?.previous_due
  rec('RV-01 the dues carried into October are the September balances', due(F[11]) === SEPT[11] && due(F[12]) === SEPT[12] && due(F[13]) === SEPT[13] && carry.length === 3, carry)
  const started = await sb.rpc('living_start_period', { p_apartment: A, p_start: '2026-10-01', p_end: '2026-10-31', p_lines: [{ description: 'Guard', amount: 6000, comment: '', category: '' }], p_prior: SEP, p_ledger: carry })
  const OCT = (started.data as MaintenanceMonth)?.id; rec('October is started, and how September was divided is kept at that moment', !started.error && (await S('select kept_when k from public.living_period_bill_basis where maintenance_month_id = $1', [SEP]))[0]?.k === 'next_period', started)
  const pub = await publishCurrentPeriod({ supabase: sb, apartment: await apt(), userId: U.admin }); rec('October is published', pub.ok, pub)
  // October by hand: 20 tankers = 10,000 for 100,000 L plus 500 not recovered in September (45,000 L at 100, of 5,000) = 105 per 1,000 L
  const oct = await everywhere(OCT); rec('RV-01 OCTOBER has its own water (2,100 / 1,050 / 1,050), September keeps its own', oct.flats[11].water === 2100 && oct.flats[12].water === 1050 && oct.flats[13].water === 1050 && oct.dues === oct.sum && oct.agree && right(await everywhere(SEP)), oct)

  // ── the settings change afterwards ──
  await S(`update public.living_apartments set flat_split = 'weighted' where id = $1`, [A])
  await S('update public.living_flats set sq_ft = 3000 where id = $1', [F[11]]); await S('update public.living_flats set merged_into_flat_id = null where id = $1', [F[14]])
  await S('insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,900)', [F[15], A, '15'])
  x = await everywhere(SEP); rec('RV-01 A PAST MONTH DOES NOT MOVE when the split, a flat\'s size, a merged meter and the list of flats change', right(x) && Object.keys(x.flats).length === 3, x)
  const o2 = await everywhere(OCT); rec('the current month follows the new settings, as before (no new rule)', o2.flats[11].share !== 2000 && Object.keys(o2.flats).length === 5 && o2.dues === o2.sum, o2)
  const f14 = (await Q.getFlats(sb, A)).find((f) => f.flat_no === '14')!; rec('the meter that was merged in September has no September water of its own (it was billed to flat 13)', (await Q.getBillHistoryForFlat(sb, await apt(), f14)).find((e) => e.period.id === SEP)!.bill.water_charge === 0)

  // ── rates change afterwards; a correction and a removed payment ──
  const save = (u: string, d: string | null, g: string, rates: unknown, a = A) => as(u).rpc('living_save_tanker_rates', { p_apartment: a, p_effective_from: d, p_group: g, p_rates: rates })
  const P = (s: unknown, l: unknown = 1000, xl: unknown = 2400) => ({ rate_small_5000l: s, rate_large_10000l: l, rate_xlarge_25000l: xl }), G = (s: unknown, l: unknown = 600) => ({ rate_govt_small_5000l: s, rate_govt_large_10000l: l })
  const late = await save(U.admin, '2026-09-01', 'private', P('900')); x = await everywhere(SEP); rec('RV-01 a later rate change does not move September: its stored charge is used', !late.error && right(x), x)
  await S('delete from public.living_tanker_rates where effective_from = $1', ['2026-09-01'])
  await Q.setWaterChargeAdjustment(sb, A, F[12], '2026-09-01', -50, 'meter misread', U.admin)
  x = await everywhere(SEP); rec('RV-01 A CORRECTION of September (-50 for flat 12) shows in the history, the ledger and the statement alike', x.flats[12].water === 1950 && x.agree && x.dues === DUES - 50 && x.sum === DUES - 50, x)
  await sb.from('living_payments').delete().eq('flat_id', F[11]).eq('maintenance_month_id', SEP).select('id')
  x = await everywhere(SEP); rec('RV-01 A PAYMENT TAKEN BACK raises the flat and the statement by the same 500', x.flats[11].history === SEPT[11] + 500 && x.dues === DUES + 450 && x.sum === x.dues, x)

  // ── the statement is published ──
  const publishStatement = async (period: string) => { const s = (await Q.computeFinancialStatements(sb, await apt())).find((y) => y.period.id === period)!; return sb.from('living_financial_statements').insert({ apartment_id: A, maintenance_month_id: period, opening_balance: s.openingBalance, collections: s.collections, expenses: s.expenses, closing_balance: s.closingBalance, outstanding_dues: s.outstandingDues, published_by: U.admin }).select('id') }
  const ps = await publishStatement(SEP); rec('RV-01 THE PUBLISHED STATEMENT stores the dues of the bills', !ps.error && (await S('select outstanding_dues::float d from public.living_financial_statements where maintenance_month_id = $1', [SEP]))[0].d === DUES + 450, ps)
  for (const [n, r] of [['changing the rate in force', await save(U.admin, '2026-01-01', 'private', P('999'))], ['a new line inside it', await save(U.admin, '2026-08-15', 'government', G('1'))], ['removing the rate in force', await sb.from('living_tanker_rates').delete().eq('effective_from', '2026-01-01').select('id')]] as const) rec(`A CLOSED MONTH keeps its tanker rates: ${n} is refused`, r.error?.code === '55000' && /closed month/.test(r.error.message), r)
  const po = await publishStatement(OCT); const before2 = await everywhere(OCT)
  await S('update public.living_flats set sq_ft = 1 where id = $1', [F[12]]); await S(`update public.living_apartments set flat_split = 'equal', shared_cost_divisor = 9 where id = $1`, [A])
  rec('a closed current month keeps its division too', !po.error && same(await everywhere(OCT), before2), [po, before2])

  // ── a month started early ──
  await clock('2026-10-28T06:00:00Z')
  const nov = await sb.rpc('living_start_period', { p_apartment: A, p_start: '2026-11-01', p_end: '2026-11-30', p_lines: [], p_prior: OCT, p_ledger: await Q.computeCarryForward(sb, await apt(), (await Q.getCurrentMaintenancePeriod(sb, A))!) })
  const NOV = (nov.data as MaintenanceMonth)?.id, pn = (await Q.getCurrentMaintenancePeriod(sb, A))!
  rec('RV-01 NOVEMBER STARTED ON 28 OCTOBER uses November\'s water, not October\'s a second time', !nov.error && Q.getRelevantWaterMonth(pn, '2026-10-28') === '2026-11-01' && (await Q.computeBillForFlat(sb, await apt(), f11, Q.getRelevantWaterMonth(pn, '2026-10-28'))).water_charge === 0, nov)
  if (NOV) await S('delete from public.living_maintenance_months where id = $1', [NOV]); rec('removing the month started last leaves the closed one as it was', same(await everywhere(OCT), before2))

  // ── RV-02: saving rates ──
  const line = async (d: string, a = A) => (await S('select r.rate_small_5000l::float s, r.rate_large_10000l::float l, r.rate_xlarge_25000l::float x, r.rate_govt_small_5000l::float gs, r.rate_govt_large_10000l::float gl, t.private_state p, t.government_state g from public.living_tanker_rates r left join public.living_tanker_rate_states t on t.rate_id = r.id where r.apartment_id = $1 and r.effective_from = $2', [a, d]))[0] ?? {}
  let r = await save(U.admin, '2026-11-01', 'government', G('300'))
  rec('RV-02 A NEW DATE: saving the government rates carries the private rates on (500), it does not write 0', !r.error && same(await line('2026-11-01'), { s: 500, l: 0, x: 0, gs: 300, gl: 600, p: 'not_recorded', g: 'entered' }), [r, await line('2026-11-01')])
  r = await save(U.admin, '2026-11-01', 'private', P('550')); rec('RV-02 THE OTHER FORM on the same date changes only its own rates', !r.error && same(await line('2026-11-01'), { s: 550, l: 1000, x: 2400, gs: 300, gl: 600, p: 'entered', g: 'entered' }), await line('2026-11-01'))
  r = await save(U.admin, '2026-12-01', 'private', P('600.50')); rec('RV-02 A LEGITIMATE CHANGE from a later date: new private rates, the government rates carried on, the earlier line unchanged', !r.error && same(await line('2026-12-01'), { s: 600.5, l: 1000, x: 2400, gs: 300, gl: 600, p: 'entered', g: 'carried' }) && (await line('2026-11-01')).s === 550, await line('2026-12-01'))
  r = await save(U.admin, '2027-01-01', 'government', G('0', '0')); rec('RV-02 A RATE OF 0 that somebody enters is a rate (entered)', !r.error && same(await line('2027-01-01'), { s: 600.5, l: 1000, x: 2400, gs: 0, gl: 0, p: 'carried', g: 'entered' }), await line('2027-01-01'))
  const lines = async () => (await S('select count(*) n from public.living_tanker_rates'))[0].n, n0 = await lines()
  const bad: [string, unknown][] = [['empty', P('')], ['left out', { rate_small_5000l: '5' }], ['null', P(null)], ['not a number', P('abc')], ['NaN', P('NaN')], ['negative', P('-1')], ['three decimals', P('1.234')], ['too large', P('99999999')], ['another form\'s figure', { ...P('5'), rate_govt_small_5000l: '5' }], ['a list', [1]], ['nothing', null]]
  for (const [n, v] of bad) { r = await save(U.admin, '2027-02-01', 'private', v); rec(`RV-02 refused by the database, nothing saved: ${n}`, r.error?.code === '22023' && (await lines()) === n0, r) }
  r = await save(U.admin, null, 'private', P('5')); rec('RV-02 refused: no date', r.error?.code === '22023', r); r = await save(U.admin, '2027-02-01', 'both', P('5')); rec('RV-02 refused: unknown form', r.error?.code === '22023', r)
  for (const [n, u] of [['a treasurer', U.treas], ['a resident', U.owner], ['the administrator of another apartment', U.other]] as const) { r = await save(u, '2027-02-01', 'private', P('5')); rec(`RV-02 PERMISSION: ${n} is refused`, r.error?.code === '42501', r) }
  const direct = await oldWrite(); rec('RV-02 THE EARLIER WAY OF SAVING (writing the line directly, with zeros) is refused, also for an administrator', direct.error?.code === '42501', direct)
  const upd = await sb.from('living_tanker_rates').update({ rate_small_5000l: 0 }).eq('effective_from', '2026-12-01').select('id'); rec('RV-02 a direct change is refused as well', upd.error?.code === '42501' && (await line('2026-12-01')).s === 600.5, upd)
  const st2 = await sb.from('living_tanker_rate_states').insert({ rate_id: A, apartment_id: A, private_state: 'entered', government_state: 'entered' }), st3 = await sb.from('living_period_bill_basis').delete().eq('maintenance_month_id', SEP); rec('the states and the kept divisions cannot be written by a signed-in person', st2.error?.code === '42501' && st3.error?.code === '42501', [st2, st3])
  rec('another apartment sees neither; a resident of the apartment can read them', (await Q.getPeriodBillBases(as(U.other), A)).size === 0 && (await Q.getTankerRateStates(as(U.other), A)).size === 0 && (await Q.getPeriodBillBases(as(U.owner), A)).size > 0)
  // a failed write: the database does not answer in time
  const c2 = new Client({ connectionString: (() => { const u = new URL(BASE); u.pathname = '/' + DB; return u.toString() })() }); await c2.connect(); await c2.query('begin'); await c2.query(`select pg_advisory_xact_lock(hashtextextended('fnd:' || $1::text, 0))`, [A])
  await S('set statement_timeout = 400'); r = await save(U.admin, '2026-12-01', 'private', P('1')); await S('reset statement_timeout'); await c2.query('rollback')
  rec('RV-02 A TIMEOUT while saving: an error, and neither form\'s rates changed', r.error?.code === '57014' && same(await line('2026-12-01'), { s: 600.5, l: 1000, x: 2400, gs: 300, gl: 600, p: 'entered', g: 'carried' }), r)
  // the two forms are saved at the same moment, for a date that does not exist yet
  const two = (cl: unknown, g: string, v: unknown) => (recordsClient(cl, U.admin) as SupabaseClient).rpc('living_save_tanker_rates', { p_apartment: A, p_effective_from: '2027-03-01', p_group: g, p_rates: v })
  const both = await Promise.all([two(c, 'private', P('700')), two(c2, 'government', G('350'))]); rec('RV-02 BOTH FORMS SAVED AT THE SAME MOMENT for a new date: both are kept', both.every((y) => !y.error) && same(await line('2027-03-01'), { s: 700, l: 1000, x: 2400, gs: 350, gl: 600, p: 'entered', g: 'entered' }), [both, await line('2027-03-01')])
  await c2.end()

  // ── RV-02: missing, failed and zero are three different things ──
  const fresh = as(U.fresh), FN = 'fa000000-0000-4000-8000-0000000000fa'
  await S('insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)', [FN, N, '1']); await S('insert into public.living_water_readings (apartment_id, flat_id, month, previous_reading, current_reading) values ($1,$2,$3,0,10000)', [N, FN, '2026-12-01'])
  await S(`insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, created_by) values ($1,'2026-12-01','2026-12-31','[]','draft',$2)`, [N, U.fresh])
  await S('insert into public.living_water_supply_costs (apartment_id, month, govt_small_tanker_count) values ($1,$2,10)', [N, '2026-12-01']); await clock('2026-12-20T06:00:00Z')
  const publishN = async () => publishCurrentPeriod({ supabase: fresh, apartment: await apt(N), userId: U.fresh })
  let p = await publishN(); rec('RV-02 MISSING: tankers are counted and no rate was ever entered: the bill is not published', !p.ok && /never entered/.test(p.error.message) && (await S('select status from public.living_maintenance_months where apartment_id = $1', [N]))[0].status === 'draft', p)
  r = await save(U.fresh, '2026-12-01', 'private', P('500'), N); rec('the first rates of an apartment: the other group is "not set", not 0', !r.error && (r.data as R).other_group === 'not_set' && (await line('2026-12-01', N)).g === 'not_set', r)
  p = await publishN(); rec('RV-02 MISSING: still not published when only the other group has rates', !p.ok && /never entered/.test(p.error.message), p)
  const cost = (await Q.getWaterSupplyCost(fresh, N, '2026-12-01'))!; rec('RV-02 MISSING: the application does not price those tankers with 0', (await Q.getRatesForSupply(fresh, N, '2026-12-01', cost)) === null)
  const priv = (v: string, t: string) => S(`${v} select on public.${t} ${v === 'revoke' ? 'from' : 'to'} authenticated`)
  for (const t of ['living_tanker_rates', 'living_tanker_rate_states']) { await priv('revoke', t); const thrown = await Q.getRatesForSupply(fresh, N, '2026-12-01', cost).then(() => 'answered', (e: Error) => e.name); await priv('grant', t); rec(`RV-02 FAILED READ of ${t}: it stops, it is not "not set" and not 0`, thrown === 'LivingReadError', thrown) }
  r = await save(U.fresh, '2026-12-01', 'government', G('0', '0'), N); p = await publishN(); rec('RV-02 ZERO: once 0 is entered for free tankers, the bill can be published', !r.error && p.ok, [r, p])

  // ── the emergency switch ──
  await S(readMigration('bill-basis-tanker-rates-forward-recovery.sql')); const off = await S(POST), offWrite = await oldWrite(); rec('SWITCHED OFF: the verification says so, and a line can be written directly again', off[0].status === 'FAIL' && !offWrite.error, [off, offWrite])
  await S(readMigration('bill-basis-tanker-rates-forward-recovery-reenable.sql')); const on = await S(POST), onWrite = await oldWrite(); rec('SWITCHED BACK: the verification passes and the direct way is refused again', on[0].status === 'PASS' && onWrite.error?.code === '42501', [on, onWrite])
  const review = await S(readMigration('published-statement-dues-review.sql')); rec('the review list for already published statements runs', Array.isArray(review), review)
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })
