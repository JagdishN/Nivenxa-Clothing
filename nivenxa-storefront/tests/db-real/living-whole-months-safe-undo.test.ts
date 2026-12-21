// RV-04, RV-05, RV-07, RV-15, RV-16 and RV-17 (document 56), package 7t, and RV-03, RV-10 and RV-11: the REAL application functions and the REAL proposed SQL together on local PostgreSQL, with signed-in people, a second
// connection for simultaneous changes and a clock the test sets. Synthetic data; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres npx tsx tests/db-real/living-whole-months-safe-undo.test.ts [results.json]
import fs from 'node:fs'
import { createRequire } from 'node:module'
import type { SupabaseClient } from '@supabase/supabase-js'
import * as Q from '../../src/lib/living/queries'
import { computeSyncCandidates } from '../../src/lib/living/expenseSync'
import { publishCurrentPeriod } from '../../src/lib/living/maintenance/publishPeriod'
import type { Apartment, MaintenanceMonth } from '../../src/lib/living/types'
const require = createRequire(import.meta.url)
const { Client } = require('pg')
const { MIGRATIONS, createDb, readMigration } = require('./lib/pg-caller-client.cjs')
const { recordsClient } = require('./lib/pg-records-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL as string, DB = 'nivenxa_whole_months'
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
type R = Record<string, unknown>
const results: { name: string; ok: boolean; detail: string }[] = []; let fails = 0
const rec = (name: string, ok: unknown, detail: unknown = '') => { const d = typeof detail === 'string' ? detail : JSON.stringify(detail); results.push({ name, ok: !!ok, detail: ok ? '' : d }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + d.slice(0, 900))) }
const uid = (n: number) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin: uid(1), treas: uid(2), owner: uid(3), other: uid(4) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', C = 'c0000000-0000-4000-8000-00000000000c', D = 'd0000000-0000-4000-8000-00000000000d'
const F = { a1: 'fa100000-0000-4000-8000-0000000000a1', a2: 'fa200000-0000-4000-8000-0000000000a2', a3: 'fa300000-0000-4000-8000-0000000000a3', b1: 'fb100000-0000-4000-8000-0000000000b1', c1: 'fc100000-0000-4000-8000-0000000000c1', d1: 'fd100000-0000-4000-8000-0000000000d1' }
const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y)
const uuid = (n: number) => `99999999-0000-4000-8000-${String(n).padStart(12, '0')}`
type Res = { data: unknown; error: { code?: string; message: string } | null }
const refused = (r: Res, code: string, re: RegExp) => r.error?.code === code && re.test(r.error.message)

async function main() {
  const c = await createDb(BASE, DB), S = async (s: string, p?: unknown[]): Promise<R[]> => { const r = await c.query(s, p); return Array.isArray(r) ? r[r.length - 1].rows : r.rows }
  for (const [k, id] of Object.entries(U)) await S('insert into auth.users (id, email) values ($1,$2)', [id, `${k}@example.invalid`])
  for (const [id, n] of [[A, 'A'], [B, 'B'], [C, 'C'], [D, 'D']]) await S(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by, opening_cash_balance) values ($1,$2,'x','x',$3,$4,0)`, [id, n, 'J' + n, n === 'A' ? U.admin : U.other])
  for (const [f, a, n] of [[F.a1, A, '101'], [F.a2, A, '102'], [F.a3, A, '103'], [F.b1, B, '101'], [F.c1, C, '1'], [F.d1, D, '1']]) await S('insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)', [f, a, n])
  const V = uid(5), W = uid(6); for (const [u, n] of [[V, 'adminc'], [W, 'admind']]) await S('insert into auth.users (id, email) values ($1,$2)', [u, `${n}@example.invalid`])
  for (const [u, a, r, f] of [[U.admin, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner, A, 'owner', F.a1], [U.other, B, 'admin', null], [V, C, 'admin', null], [W, D, 'admin', null]]) await S('insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)', [u, a, r, f])
  if (!(await S(`select to_regprocedure('public.living_publish_period(uuid)') f`))[0].f) await S(readMigration('20261208100000_living_recovery_atomic_publication.sql'))
  for (const m of MIGRATIONS) await S(readMigration(m))
  for (const [u, a] of [[U.admin, A], [U.other, B], [V, C], [W, D]]) { await S('begin'); await S(`select set_config('request.jwt.claim.sub', $1, true)`, [u]); await S('select public.fnd_backfill_from_legacy($1)', [a]); await S('commit') }
  const pk = (manifest.ordered() as { key: string; file: string }[]).filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7t')
  for (const p of pk.slice(0, at)) { if (p.key === '6b') await S('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await S(readMigration(p.file)) }

  const as = (u: string) => recordsClient(c, u) as SupabaseClient, sb = as(U.admin)
  const old = async <X>(f: () => Promise<X>): Promise<X> => { await S(`set session_replication_role = replica`); try { return await f() } finally { await S(`set session_replication_role = origin`) } }   // records from before the rules of the packages existed
  const month = async (a: string, m: string, e: string, st: string, amount = 3000, u = U.admin) => (await old(() => S(`insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, created_by, published_at) values ($1,$2,$3,$4,$5,$6,$7) returning id`, [a, m, e, JSON.stringify([{ description: 'Guard', amount, comment: '', category: '' }]), st, u, st === 'published' ? e : null])))[0].id as string
  const read = (a: string, f: string, m: string, p: number, q: number) => S('insert into public.living_water_readings (apartment_id, flat_id, month, previous_reading, current_reading) values ($1,$2,$3,$4,$5) returning id', [a, f, m, p, q])
  const pay = (f: string, d: string, no: string | null, per: string, a = A) => S(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, method, payment_date, receipt_no, recorded_by) values ($1,$2,$3,100,'upi',$4,$5,$6)`, [a, per, f, d, no, U.admin])

  // ── records that exist before the package: a published period 15 June to 14 July, the defects, two equal receipt numbers, a negative advance ──
  const OLD = await month(A, '2026-06-15', '2026-07-14', 'published')
  await pay(F.a1, '2026-06-20', 'NXL-2026-06-101-001', OLD); await pay(F.a1, '2026-06-25', 'NXL-2026-06-101-004', OLD); await pay(F.a1, '2026-06-26', 'NXL-2026-06-101-004', OLD); await pay(F.a2, '2026-06-20', null, OLD)
  const NEG = await month(B, '2026-06-01', '2026-06-30', 'published', 0, U.other); await S('insert into public.living_flat_ledger (apartment_id, maintenance_month_id, flat_id, advance_payment, late_fee) values ($1,$2,$3,-100,0)', [B, NEG, F.b1])
  const junR = (await read(A, F.a1, '2026-06-01', 0, 1000))[0].id as string
  await S(`insert into public.living_slab_configs (apartment_id, effective_from, water_billing_method) values ($1,'2026-01-01','standard')`, [A])
  const start = (client: SupabaseClient, a: string, s: string, e: string, prior: string | null, led: unknown = []) => client.rpc('living_start_period', { p_apartment: a, p_start: s, p_end: e, p_lines: [], p_prior: prior, p_ledger: led })
  const hash = async () => (await S(`select md5(string_agg(x, '|' order by x)) h from (select 'm'||(to_jsonb(t) - 'water_month')::text x from public.living_maintenance_months t union all select 'p'||(to_jsonb(t) - 'request_id')::text from public.living_payments t union all select 'w'||to_jsonb(t)::text from public.living_water_readings t union all select 'l'||to_jsonb(t)::text from public.living_flat_ledger t
    union all select 's'||(to_jsonb(t) - 'meter_state')::text from public.living_slab_configs t union all select 't'||(to_jsonb(t) - 'undone_at' - 'undone_by')::text from public.living_advance_transfers t union all select 'f'||to_jsonb(t)::text from public.living_financial_statements t) q`))[0].h
  const pre = await S(readMigration('whole-months-safe-undo-pre-check.sql')); rec('PRE-CHECK passes before 7t and counts the exceptions', pre[0].status === 'PASS' && /published=1 open=0/.test(String(pre.find((x) => x.seq === 50)?.detail)) && pre.find((x) => x.seq === 60)?.detail === 'lines=1' && pre.find((x) => x.seq === 70)?.detail === 'numbers=1', pre)
  const inv0 = await S(readMigration('earlier-records-exceptions-inventory.sql')), kinds = (v: R[]) => v.map((x) => String(x.kind).slice(0, 2)).join(',')
  rec('INVENTORY (before): the mid-month period, the negative advance, the two equal receipt numbers and the payment without a number are listed', kinds(inv0) === '01,04,05,05,06', inv0)
  const notYet = await start(sb, A, '2026-07-15', '2026-08-10', OLD, [F.a1, F.a2, F.a3].map((f) => ({ flat: f, previous_due: 0, advance: 0 })))
  rec('BEFORE 7t (the defect): a signed-in person can start a period from 15 July to 10 August', !notYet.error, notYet); const OPEN = (notYet.data as MaintenanceMonth).id
  const zones = `select public.fnd_i_role_timezone($1, current_date)::text a, public.fnd_i_zone($1, now())::text b`, zoneBefore = await S(zones, [A])
  const viewBefore = (await as(U.admin).from('biz_v_member_roles').select('*')).data

  const h = await hash(); await S(readMigration(pk[at].file)); rec('HISTORY: installing 7t changes no period, payment, receipt number, reading, advance, transfer, setting or statement', (await hash()) === h)
  const POST = readMigration('whole-months-safe-undo-post-deploy-verification.sql'); const post = await S(POST); rec('POST-CHECK passes after 7t', post[0].status === 'PASS', post)
  const twice = await S('begin').then(() => S(readMigration(pk[at].file).replace(/^begin;/m, '').replace(/commit;\s*$/, ''))).then(() => '', (e: Error) => e.message); await S('rollback'); rec('7t cannot be installed twice', /already installed/.test(twice), twice)
  for (const p of pk.slice(at + 1)) await S(readMigration(p.file))
  rec('INVENTORY (after): the same exceptions, and the open period; nothing was corrected', kinds(await S(readMigration('earlier-records-exceptions-inventory.sql'))) === '01,01,04,05,05,06', await S(readMigration('earlier-records-exceptions-inventory.sql')))

  await S(`create or replace function public.fnd_now() returns timestamptz language sql stable as $$ select coalesce(nullif(current_setting('nvx.clock', true), '')::timestamptz, now()) $$`)
  const clock = (iso: string) => S(`select set_config('nvx.clock', $1, false)`, [iso])
  const apt = async (id = A) => (await S('select * from public.living_apartments where id = $1', [id]))[0] as unknown as Apartment
  const per = async (id: string) => (await S('select * from public.living_maintenance_months where id = $1', [id]))[0] as unknown as MaintenanceMonth & { water_month: string | null }

  // ═══ RV-05: the one extension ═══
  await clock('2026-08-12T06:00:00Z')
  const L = [{ description: 'Guard', amount: 4200.5, comment: 'reviewed for the longer period', category: '' }, { description: 'Lift', amount: 300, comment: '', category: '' }]
  const ext = (client: SupabaseClient, o: R = {}) => client.rpc('living_extend_period', { p_period: OPEN, p_end: '2026-08-10', p_lines: L, p_water_month: '2026-08-01', p_reason: 'moving to whole months', p_confirm: true, ...o }) as unknown as Promise<Res>
  const rows: [string, string, string, string][] = [['from 15 to 14', '2026-09-15', '2026-10-14', '22023'], ['two months', '2026-09-01', '2026-10-31', '22023'], ['not to the last day', '2026-09-01', '2026-09-29', '22023'], ['a leap day left out', '2028-02-01', '2028-02-28', '22023']]
  const zero = [F.a1, F.a2, F.a3].map((f) => ({ flat: f, previous_due: 0, advance: 0 }))
  for (const [n, s, e, code] of rows) { const r = await start(sb, A, s, e, OPEN, zero); rec(`NEW PERIOD refused: ${n}`, refused(r, code, /whole calendar month/), r) }
  let r: Res = await start(sb, A, '2026-08-01', '2026-08-31', OPEN, zero); rec('NEW PERIOD refused: it overlaps the open one', refused(r, '55000', /another billing period/), r)
  r = await sb.from('living_maintenance_months').update({ month: '2026-08-01', period_end: '2026-08-31' }).eq('id', OPEN).select('id'); rec('the dates of a period that is not a whole month cannot be changed directly', refused(r, '55000', /extend it/), r)
  r = await sb.from('living_maintenance_months').update({ water_month: '2026-08-01' }).eq('id', OPEN).select('id'); rec('nor can the month of its water', refused(r, '42501', /only when a billing period is extended/), r)
  await read(A, F.a1, '2026-08-01', 1000, 3000); await read(A, F.a2, '2026-08-01', 0, 1000); await read(A, F.a3, '2026-08-01', 0, 1000)
  r = await sb.rpc('living_publish_period', { p_period_id: OPEN }) as unknown as Res; rec('PUBLISHING a period that is not a whole month is refused and says what to do', refused(r, '55000', /extend it to the end of the month/), r)
  for (const [n, o, code, re] of [['not confirmed', { p_confirm: false }, '22023', /confirm/], ['no reason', { p_reason: ' ' }, '22023', /say why/], ['no month for the water', { p_water_month: null }, '22023', /choose the month/], ['a month outside the period', { p_water_month: '2026-09-01' }, '22023', /choose the month/], ['a day that is not the 1st', { p_water_month: '2026-08-02' }, '22023', /choose the month/],
    ['costs without an amount', { p_lines: [{ description: 'Guard' }] }, '22023', /description and an amount/], ['costs that are not a list', { p_lines: { a: 1 } }, '22023', /description and an amount/], ['no costs', { p_lines: null }, '22023', /description and an amount/], ['an end date the person did not see', { p_end: '2026-08-09' }, '55000', /changed in the meantime/]] as [string, R, string, RegExp][]) { r = await ext(sb, o); rec(`EXTENSION refused: ${n}`, refused(r, code, re), r) }
  r = await ext(as(U.owner)); rec('EXTENSION refused for a resident', r.error?.code === '42501', r); r = await ext(as(U.other)); rec('EXTENSION: for another apartment the period does not exist', r.error?.code === 'PT404', r)
  rec('after all refusals the period is unchanged', same([(await per(OPEN)).period_end, (await S('select count(*) n from public.living_period_extensions'))[0].n], ['2026-08-10', 0]))
  const c2 = new Client({ connectionString: (() => { const u = new URL(BASE); u.pathname = '/' + DB; return u.toString() })() }); await c2.connect(); await c2.query(`select set_config('nvx.clock', '2026-08-12T06:00:00Z', false)`)
  const sb2 = recordsClient(c2, U.treas) as SupabaseClient
  const both = await Promise.all([ext(sb), ext(sb2)]); rec('EXTENSION by two people at the same moment: one succeeds, the other is told it was done', both.filter((x) => !x.error).length === 1 && both.some((x) => x.error && refused(x, '55000', /only once/)), both)
  const p1 = await per(OPEN), e1 = (await S('select * from public.living_period_extensions'))[0]
  rec('EXTENSION: to the end of the month in which it ended, with the reviewed costs exactly as entered (nothing divided by days) and the named month of water', p1.month === '2026-07-15' && p1.period_end === '2026-08-31' && p1.water_month === '2026-08-01' && same(p1.line_items.map((l) => l.amount), [4200.5, 300]), p1)
  rec('THE ORIGINAL dates and costs, the reason and the person are kept', e1.original_start === '2026-07-15' && e1.original_end === '2026-08-10' && e1.revised_end === '2026-08-31' && same(e1.original_lines, []) && e1.reason === 'moving to whole months' && [U.admin, U.treas].includes(String(e1.extended_by)), e1)
  r = await sb.from('living_period_extensions').delete().eq('maintenance_month_id', OPEN).select('maintenance_month_id'); rec('that record cannot be changed or removed by a signed-in person', r.error?.code === '42501', r)
  rec('it is read by the managers of the apartment only', ((await as(U.treas).from('living_period_extensions').select('maintenance_month_id')).data ?? []).length === 1 && ((await as(U.owner).from('living_period_extensions').select('maintenance_month_id')).data ?? []).length === 0 && ((await as(U.other).from('living_period_extensions').select('maintenance_month_id')).data ?? []).length === 0)
  r = await ext(sb, { p_end: '2026-08-31' }); rec('a second extension is refused', refused(r, '55000', /only once/), r)
  for (const day of ['2026-07-20', '2026-08-31', '2026-09-03', '2027-01-01']) rec(`THE MONTH OF THE WATER is August on ${day}, in the application and in the database`, Q.getRelevantWaterMonth(p1, day) === '2026-08-01' && Q.waterMonthOfPeriod(p1, null, day) === '2026-08-01' && (await S('select public.living_i_water_month($1,$2,$3,$4)::text m', [p1.month, p1.period_end, p1.water_month, day]))[0].m === '2026-08-01')
  for (const [m, e, day] of [['2026-09-01', '2026-09-30', '2026-08-28'], ['2026-09-01', '2026-09-30', '2026-09-10'], ['2026-09-01', '2026-09-30', '2026-10-05'], ['2026-06-15', '2026-07-14', '2026-07-03'], ['2026-06-15', '2026-07-14', '2026-09-01']]) rec(`the application and the database agree on ${m} to ${e} seen on ${day}`, Q.getRelevantWaterMonth({ ...p1, water_month: null, month: m, period_end: e }, day) === (await S('select public.living_i_water_month($1,$2,null,$3)::text m', [m, e, day]))[0].m)
  await clock('2026-09-03T06:00:00Z')
  let pb = await publishCurrentPeriod({ supabase: sb, apartment: await apt(), userId: U.admin }); rec('THE EXTENDED PERIOD is published with August\'s readings, also in September', pb.ok, pb)

  // ── RV-05: later periods, and the readings that support closed periods ──
  r = await start(sb, A, '2026-09-01', '2026-09-30', OPEN, zero); rec('the next period is September, from its first to its last day', !r.error, r); const SEP = (r.data as MaintenanceMonth).id
  r = await sb.from('living_maintenance_months').update({ month: '2026-10-01', period_end: '2026-10-31' }).eq('id', SEP).select('id'); rec('an open whole month can be moved to another whole month', !r.error, r)
  r = await sb.from('living_maintenance_months').update({ period_end: '2026-10-30' }).eq('id', SEP).select('id'); rec('but not made shorter', refused(r, '22023', /whole calendar month/), r)
  await sb.from('living_maintenance_months').update({ month: '2026-09-01', period_end: '2026-09-30' }).eq('id', SEP).select('id')
  r = await sb.from('living_maintenance_months').update({ month: '2026-11-01', period_end: '2026-11-30' }).eq('id', OPEN).select('id'); rec('the dates of a published period cannot be changed', refused(r, '55000', /published billing period/), r)
  const statement = async (id: string, a = A, client = sb) => { const s = (await Q.computeFinancialStatements(client, await apt(a))).find((y) => y.period.id === id)!; return { s, r: await client.from('living_financial_statements').insert({ apartment_id: a, maintenance_month_id: id, opening_balance: s.openingBalance, collections: s.collections, expenses: s.expenses, closing_balance: s.closingBalance, outstanding_dues: s.outstandingDues, published_by: U.admin }).select('id') as Res } }
  const st1 = await statement(OLD); rec('a statement can be published for the earlier mid-month period, from its stored figures', !st1.r.error, st1)
  const change = (id: string) => sb.from('living_water_readings').update({ current_reading: 1234 }).eq('id', id).select('id') as unknown as Promise<Res>
  r = await change(junR); rec('A CLOSED MID-MONTH PERIOD: the June reading, which existed when its statement was published, can no longer be changed (the defect of RV-05)', refused(r, '55000', /closed/), r)
  r = await sb.from('living_water_readings').delete().eq('id', junR).select('id'); rec('nor removed', refused(r, '55000', /closed/), r)
  r = await sb.from('living_water_readings').insert({ apartment_id: A, flat_id: F.a1, month: '2026-07-01', previous_reading: 0, current_reading: 1 }).select('id'); rec('a reading for July, inside that period, is refused as before', refused(r, '55000', /closed/), r)
  const st2 = await statement(OPEN); rec('the statement of the extended period is published', !st2.r.error, st2)
  for (const [n, q] of [['a reading of August', sb.from('living_water_readings').update({ current_reading: 9999 }).eq('flat_id', F.a1).eq('month', '2026-08-01').select('id')], ['the water costs of August', sb.from('living_water_supply_costs').insert({ apartment_id: A, month: '2026-08-01', small_tanker_count: 1 }).select('id')]] as const) { r = await q as unknown as Res; rec(`A CLOSED EXTENDED PERIOD: ${n} cannot be changed`, refused(r, '55000', /closed/), r) }
  rec('the application says the same before it tries', await Q.isCalendarMonthFinancialStatementLocked(sb, A, '2026-08-01'))
  const frozen = await S('select * from public.living_maintenance_months where id = $1', [OLD]); rec('THE EARLIER MID-MONTH PERIOD keeps its dates and costs', frozen[0].month === '2026-06-15' && frozen[0].period_end === '2026-07-14')
  await S(`insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, created_by) values ($1,'2030-01-10','2030-02-09','[]','draft',$2)`, [B, U.other]); await S(`delete from public.living_maintenance_months where month = '2030-01-10'`); rec('an import by the operator (not a signed-in person) may still store an earlier period as it was', true)

  // ═══ RV-04 ═══
  const led = async (f: string, p = SEP) => Number((await S('select advance_payment::float v from public.living_flat_ledger where maintenance_month_id = $1 and flat_id = $2', [p, f]))[0]?.v ?? 0)
  const setAdv = (f: string, v: number, client = sb) => client.from('living_flat_ledger').upsert({ apartment_id: A, maintenance_month_id: SEP, flat_id: f, advance_payment: v, late_fee: 0, previous_due: 0 }, { onConflict: 'maintenance_month_id,flat_id' }).select('id') as unknown as Promise<Res>
  const move = (client: SupabaseClient, a: string, b: string, v: number, p = SEP) => client.rpc('living_transfer_advance', { p_period: p, p_from: a, p_to: b, p_amount: v }) as unknown as Promise<Res>
  const undo = (client: SupabaseClient, id: unknown) => client.rpc('living_undo_advance_transfer', { p_transfer: id }) as unknown as Promise<Res>
  await setAdv(F.a1, 800); const t1 = await move(sb, F.a1, F.a2, 500); rec('an advance of 500 is moved from 101 to 102', !t1.error && (await led(F.a1)) === 300 && (await led(F.a2)) === 500, t1)
  await setAdv(F.a2, 120); r = await undo(sb, t1.data)
  rec('UNDO REFUSED when 102 has only 120 left: the message gives the amount, what there is and what is missing', refused(r, '23514', /^this transfer cannot be undone: flat 102 must give back 500 but has an advance of only 120; 380 is missing$/), r)
  const tr = async (id: unknown) => (await S('select * from public.living_advance_transfers where id = $1', [id]))[0]
  rec('nothing was changed by the refusal: no negative advance, no partial undo, the transfer still stands', (await led(F.a1)) === 300 && (await led(F.a2)) === 120 && (await tr(t1.data)).undone_at === null)
  await setAdv(F.a2, 500); const un = await Promise.all([undo(sb, t1.data), undo(sb2, t1.data)]); rec('UNDO by two people at the same moment: once, and the second is told', un.filter((x) => !x.error).length === 1 && un.some((x) => x.error && refused(x, '55000', /already undone/)) && (await led(F.a1)) === 800 && (await led(F.a2)) === 0, un)
  const kept = await tr(t1.data); rec('THE TRANSFER IS KEPT with who undid it and when', kept.undone_at && kept.undone_by && Number(kept.amount) === 500, kept)
  const t2 = await move(sb, F.a1, F.a2, 800), race = await Promise.all([undo(sb, t2.data), setAdv(F.a2, 0, sb2)]); rec('UNDO and a change of the same advance at the same moment never leave a negative one', (await led(F.a2)) >= 0 && (await led(F.a1)) >= 0, [race, await led(F.a1), await led(F.a2)])
  await setAdv(F.a1, 100); const t3 = await Promise.all([move(sb, F.a1, F.a2, 100), move(sb2, F.a1, F.a3, 100)]); rec('two transfers of the same 100 at the same moment: one', t3.filter((x) => !x.error).length === 1 && (await led(F.a1)) === 0 && t3.some((x) => x.error?.code === '23514'), t3)
  r = await setAdv(F.a1, -1); rec('AN ADVANCE BELOW 0 cannot be saved by hand', refused(r, '23514', /less than 0/), r)
  r = await sb.from('living_flat_ledger').update({ advance_payment: -5 }).eq('flat_id', F.a2).eq('maintenance_month_id', SEP).select('id'); rec('nor by a direct change', refused(r, '23514', /less than 0/), r)
  const sbB = as(U.other), negRow = (v: number, fee: number) => sbB.from('living_flat_ledger').upsert({ apartment_id: B, maintenance_month_id: NEG, flat_id: F.b1, advance_payment: v, late_fee: fee, previous_due: 0 }, { onConflict: 'maintenance_month_id,flat_id' }).select('id') as unknown as Promise<Res>
  rec('AN EARLIER NEGATIVE ADVANCE stays: the rest of its line can be saved, it can be corrected upwards, not made worse', !(await negRow(-100, 10)).error && !(await negRow(-40, 10)).error && refused(await negRow(-41, 10), '23514', /less than 0/))
  for (const [n, q] of [['added', sb.from('living_advance_transfers').insert({ apartment_id: A, maintenance_month_id: SEP, from_flat_id: F.a1, to_flat_id: F.a2, amount: 5 }).select('id')], ['changed', sb.from('living_advance_transfers').update({ amount: 1 }).eq('id', t1.data as string).select('id')], ['removed', sb.from('living_advance_transfers').delete().eq('id', t1.data as string).select('id')]] as const) { r = await q as unknown as Res; rec(`a transfer cannot be ${n} directly`, refused(r, '42501', /only by the application/), r) }
  r = await move(as(U.owner), F.a1, F.a2, 1); rec('a resident cannot move an advance', r.error?.code === '42501', r); r = await move(as(U.other), F.a1, F.a2, 1); rec('for another apartment the period does not exist', r.error?.code === 'PT404', r); r = await undo(as(U.owner), t1.data); rec('a resident cannot undo one', r.error?.code === '42501', r)

  // ═══ RV-07 ═══
  const insert = (client: SupabaseClient, o: R = {}) => client.from('living_payments').insert({ apartment_id: A, maintenance_month_id: SEP, flat_id: F.a1, amount: 10, method: 'upi', payment_date: '2026-06-28', recorded_by: U.admin, ...o }).select('id, receipt_no') as unknown as Promise<Res & { data: { id: string; receipt_no: string }[] | null }>
  let q = await insert(sb, { receipt_no: 'NXL-2026-06-101-001' }); rec('RECEIPT: after ...-004 (used twice before) the next is 005, whatever number the caller sent', q.data?.[0].receipt_no === 'NXL-2026-06-101-005', q)
  await sb.from('living_payments').delete().eq('id', q.data![0].id).select('id'); q = await insert(sb); rec('RECEIPT: after a payment is removed its number is not given again', q.data?.[0].receipt_no === 'NXL-2026-06-101-006', q)
  const ten = await Promise.all(Array.from({ length: 10 }, (_, i) => insert(i % 2 ? sb : sb2))); const nos = ten.map((x) => x.data?.[0].receipt_no); rec('RECEIPT: ten payments from two connections at once get ten different numbers, without a gap', new Set(nos).size === 10 && nos.every((n) => /-0(0[7-9]|1[0-6])$/.test(String(n))), nos)
  q = await insert(sb, { flat_id: F.a2, payment_date: '2026-09-02' }); rec('RECEIPT: the first one of a flat and month is 001, in the known format', q.data?.[0].receipt_no === 'NXL-2026-09-102-001', q)
  await S(`update public.living_receipt_counters set last_no = 999 where prefix = 'NXL-2026-09-102-'`); q = await insert(sb, { flat_id: F.a2, payment_date: '2026-09-02' }); rec('RECEIPT: after 999 comes 1000', q.data?.[0].receipt_no === 'NXL-2026-09-102-1000', q)
  const req = uuid(1), tw = await Promise.all([insert(sb, { request_id: req }), insert(sb2, { request_id: req })]); rec('A RETRY of the same form (also at the same moment) is one payment', tw.filter((x) => !x.error).length === 1 && tw.some((x) => x.error?.code === '23505'), tw)
  const last = tw.find((x) => !x.error)!.data![0], nx = await insert(sb); rec('a refused retry uses up no number', Number(nx.data![0].receipt_no.slice(-3)) === Number(last.receipt_no.slice(-3)) + 1, [last, nx])
  r = await sb.from('living_payments').update({ receipt_no: 'NXL-2026-06-101-001' }).eq('id', last.id).select('id'); rec('a receipt number cannot be changed', refused(r, '42501', /cannot be changed/), r)
  r = await sb.from('living_payments').update({ reference_note: 'x' }).eq('id', last.id).select('id'); rec('the rest of a payment can', !r.error, r)
  q = await insert(sb, { method: 'advance', receipt_no: 'NXL-1' }); rec('the line the system writes for a used advance has no receipt number', !q.error && q.data?.[0].receipt_no === null, q)
  const older = (await S(`select receipt_no, count(*) n from public.living_payments where receipt_no like 'NXL-2026-06-101-00%' and receipt_no <= 'NXL-2026-06-101-004' group by 1 order by 1`)).map((x) => [x.receipt_no, Number(x.n)]); rec('THE EARLIER NUMBERS, the double one included, are unchanged', same(older, [['NXL-2026-06-101-001', 1], ['NXL-2026-06-101-004', 2]]), older)

  // ═══ RV-15 ═══
  const save = (client: SupabaseClient, g: string, v: unknown, d: string | null = '2026-10-01', a = A) => client.rpc('living_save_water_settings', { p_apartment: a, p_effective_from: d, p_group: g, p_values: v }) as unknown as Promise<Res>
  const M = (o: R = {}) => ({ grace_period_days: '10', escalation_cadence: 'weekly', escalation_multiplier: '1.5', rise_threshold_percent: '25', notify_admin_at_streak: '2', ...o }), T = (...t: [unknown, unknown, unknown][]) => ({ water_billing_method: 'slab', slab_calculation_method: 'progressive', slabs: t.map(([f, to, m]) => ({ from_liters: f, to_liters: to, rate_multiplier: m })) })
  const cfg = async (d: string, a = A) => (await S('select * from public.living_slab_configs where apartment_id = $1 and effective_from = $2', [a, d]))[0] ?? {}
  r = await save(sb, 'meter', M()); let g = await cfg('2026-10-01'); rec('SETTINGS: the rules for faulty meters on a new date; the billing method goes on as it was', !r.error && g.grace_period_days === 10 && Number(g.escalation_multiplier) === 1.5 && g.water_billing_method === 'standard' && g.meter_state === 'entered', [r, g])
  r = await save(sb, 'method', T(['0', '10000', '1'], ['10000', '', '1.5'])); g = await cfg('2026-10-01'); rec('SETTINGS: slabs on the same date change only the method', !r.error && g.grace_period_days === 10 && (g.slabs as R[]).length === 2 && (g.slabs as R[])[1].to_liters === null && g.meter_state === 'entered', [r, g])
  const n0 = (await S('select md5(string_agg(to_jsonb(t)::text, \'|\' order by id)) h from public.living_slab_configs t'))[0].h
  const badS: [string, string, unknown][] = [['slab billing without slabs', 'method', { water_billing_method: 'slab', slab_calculation_method: 'progressive', slabs: [] }], ['a row without its multiplier', 'method', T(['0', '10000', '1'], ['10000', '', ''])], ['a row without its start', 'method', T(['', '', '1'])], ['a gap', 'method', T(['0', '10000', '1'], ['12000', '', '2'])], ['an overlap', 'method', T(['0', '10000', '1'], ['9000', '', '2'])],
    ['not from 0', 'method', T(['5', '', '1'])], ['an upper limit on the last row', 'method', T(['0', '10000', '1'])], ['an unknown method', 'method', { water_billing_method: 'x' }], ['no method', 'method', {}], ['slabs without the way to calculate', 'method', { water_billing_method: 'slab', slabs: [{ from_liters: 0, to_liters: null, rate_multiplier: 1 }] }],
    ['an empty figure', 'meter', M({ grace_period_days: '' })], ['a missing figure', 'meter', { grace_period_days: '1' }], ['not a number', 'meter', M({ escalation_multiplier: 'abc' })], ['a multiplier of 0', 'meter', M({ escalation_multiplier: '0' })], ['another form\'s figure', 'meter', M({ slabs: [] })], ['nothing', 'meter', null], ['an unknown form', 'all', M()]]
  for (const [n, k, v] of badS) { r = await save(sb, k, v); rec(`SETTINGS refused, nothing saved: ${n}`, r.error?.code === '22023' && (await S('select md5(string_agg(to_jsonb(t)::text, \'|\' order by id)) h from public.living_slab_configs t'))[0].h === n0, r) }
  r = await save(sb, 'meter', M(), null); rec('SETTINGS refused: no date', r.error?.code === '22023', r)
  for (const [n, u] of [['a treasurer', U.treas], ['a resident', U.owner], ['the administrator of another apartment', U.other]] as const) { r = await save(as(u), 'meter', M()); rec(`SETTINGS PERMISSION: ${n} is refused`, r.error?.code === '42501', r) }
  r = await sb.from('living_slab_configs').upsert({ apartment_id: A, effective_from: '2026-10-01', water_billing_method: 'slab', slabs: [] }, { onConflict: 'apartment_id,effective_from' }).select('id'); rec('THE EARLIER WAY OF SAVING (writing the line directly) is refused', refused(r, '42501', /current version/), r)
  r = await save(sb, 'meter', M(), '2026-08-01'); rec('settings of a closed month stay as they are', refused(r, '55000', /closed month/), r)
  r = await save(sb, 'method', { water_billing_method: 'standard' }, '2026-12-01'); rec('a later date carries the rules for faulty meters on', !r.error && (await cfg('2026-12-01')).meter_state === 'carried' && (await cfg('2026-12-01')).grace_period_days === 10, await cfg('2026-12-01'))

  // ── RV-15 and RV-16: what cannot be priced is not published ──
  const sbC = as(V); const DEC = await month(C, '2026-12-01', '2026-12-31', 'draft', 1000, V); await read(C, F.c1, '2026-12-01', 0, 10000); await clock('2026-12-20T06:00:00Z')
  const publishC = async () => publishCurrentPeriod({ supabase: sbC, apartment: await apt(C), userId: V }), draft = async () => (await per(DEC)).status === 'draft'
  const supply = (o: R) => S('insert into public.living_water_supply_costs (apartment_id, month, small_tanker_count, majeera_connection_count, majeera_amount) values ($1,$2,$3,$4,$5) on conflict (apartment_id, month) do update set small_tanker_count = excluded.small_tanker_count, majeera_connection_count = excluded.majeera_connection_count, majeera_amount = excluded.majeera_amount', [C, '2026-12-01', o.t ?? 0, o.n ?? 0, o.m ?? 0])
  await supply({ m: 5000 }); pb = await publishC(); rec('MAJEERA ONLY, amount without connections: not published, with the reason', !pb.ok && /no connections/.test(pb.error.message) && await draft(), pb)
  const missing = await Q.getWaterPricing(sbC, C, '2026-12-01'); rec('the application says "cannot be priced", not 0', missing.state === 'no_quantity', missing)
  await supply({ n: 2, m: 3100 }); const bill = async () => (await Q.computeBillForFlat(sbC, await apt(C), (await Q.getFlats(sbC, C))[0], '2026-12-01')).water_charge
  rec('MAJEERA ONLY, two connections, 3,100 for 31,000 litres and no tanker rates at all: 100 per 1,000 litres, 1,000 for 10,000 litres (it was 0)', (await bill()) === 1000, await bill())
  await supply({ n: 2, m: 0 }); rec('A MAJEERA AMOUNT OF 0 that was entered is 0', (await bill()) === 0 && (await Q.getWaterPricing(sbC, C, '2026-12-01')).state === 'priced')
  await supply({ t: 1, n: 2, m: 3100 }); rec('with a tanker and no rate it cannot be priced', (await Q.getWaterPricing(sbC, C, '2026-12-01')).state === 'no_rates'); pb = await publishC(); rec('and is not published', !pb.ok && /never entered/.test(pb.error.message), pb)
  await supply({ n: 2, m: 3100 }); await S(`update public.living_water_readings set flagged = true, flagged_since = '2026-12-05' where flat_id = $1`, [F.c1])
  pb = await publishC(); rec('A FAULTY METER without any rules: not published, the flat is named (it was billed 0)', !pb.ok && /faulty meters were never entered: 1$/.test(pb.error.message), pb)
  const fb = await Q.computeBillForFlat(sbC, await apt(C), (await Q.getFlats(sbC, C))[0], '2026-12-01'); rec('and the bill says that nothing was charged yet and why', fb.water_is_fallback && /not charged yet/.test(fb.water_fallback_reason ?? ''), fb)
  r = await save(sbC, 'method', { water_billing_method: 'standard' }, '2026-12-01', C); pb = await publishC(); rec('entering only the billing method does not stand in for the faulty-meter rules', !r.error && (await cfg('2026-12-01', C)).meter_state === 'not_set' && !pb.ok, [r, pb])
  r = await save(sbC, 'meter', M(), '2026-12-01', C); pb = await publishC(); rec('once the rules are entered, the bill is published', !r.error && pb.ok, [r, pb])

  // ═══ RV-03 ═══
  const sbD = as(W); await clock('2026-11-03T06:00:00Z'); const OCT = await month(D, '2026-10-01', '2026-10-31', 'draft', 500, W)
  for (const [m, a, n] of [['2026-10-01', 1000, 1], ['2026-11-01', 7777, 1]] as const) await S('insert into public.living_water_supply_costs (apartment_id, month, majeera_connection_count, majeera_amount) values ($1,$2,$3,$4)', [D, m, n, a])
  let sc = await computeSyncCandidates(sbD, D, await per(OCT)); rec('EXPENSES OF OCTOBER, taken over on 3 November: October\'s 1,000, not November\'s 7,777 (the defect of RV-03)', sc.ok && same(sc.rows.map((x) => [x.sourceRef, x.amount]), [['maintenance:Guard', 500], ['water:majeera', 1000]]) && sc.waterMonth === '2026-10-01', sc)
  const put = (client: SupabaseClient, rows: { sourceRef: string; source: string; category: string; amount: number }[]) => client.from('living_expenses').insert(rows.map((x) => ({ apartment_id: D, maintenance_month_id: OCT, expense_date: '2026-10-01', category: x.category, description: x.category, amount: x.amount, method: 'other', source: x.source, source_ref: x.sourceRef, recorded_by: W }))).select('id') as unknown as Promise<Res>
  const cw = recordsClient(c2, W) as SupabaseClient, syncs = sc.ok ? await Promise.all([put(sbD, sc.rows), put(cw, sc.rows)]) : []; rec('TAKEN OVER TWICE at the same moment: once, the second is refused as a whole', syncs.filter((x) => !x.error).length === 1 && syncs.some((x) => x.error?.code === '23505') && Number((await S('select count(*) n from public.living_expenses where apartment_id = $1', [D]))[0].n) === 2, syncs)
  sc = await computeSyncCandidates(sbD, D, await per(OCT)); rec('afterwards there is nothing left to take over', sc.ok && sc.rows.length === 0, sc)
  await S(`update public.living_water_supply_costs set small_tanker_count = 3 where apartment_id = $1 and month = '2026-10-01'`, [D]); sc = await computeSyncCandidates(sbD, D, await per(OCT)); rec('tankers without a rate: stopped with the reason, not left out silently', !sc.ok && sc.why === 'no_rates', sc)
  await S('revoke select on public.living_water_supply_costs from authenticated'); const fr = await computeSyncCandidates(sbD, D, await per(OCT)).then(() => 'answered', (e: Error) => e.name); await S('grant select on public.living_water_supply_costs to authenticated'); rec('a failed read stops it', fr === 'LivingReadError', fr)
  const MID = await month(D, '2026-11-10', '2026-12-09', 'draft', 500, W); await clock('2026-12-20T06:00:00Z'); sc = await computeSyncCandidates(sbD, D, await per(MID)); rec('a period that is not a whole month: its water is not guessed', !sc.ok && sc.why === 'month_unknown', sc); await S('delete from public.living_maintenance_months where id = $1', [MID])

  // ═══ RV-11 and RV-10 ═══
  await S(`update public.living_water_supply_costs set small_tanker_count = 0 where apartment_id = $1`, [D]); const FD2 = 'fd200000-0000-4000-8000-0000000000d2'; await S(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,'2',1000)`, [FD2, D])
  await old(() => S(`update public.living_maintenance_months set status = 'published' where id = $1`, [OCT]))
  await S('insert into public.living_flat_ledger (apartment_id, maintenance_month_id, flat_id, advance_payment) values ($1,$2,$3,1000)', [D, OCT, F.d1])
  const sD = (await Q.computeFinancialStatements(sbD, await apt(D))).find((x) => x.period.id === OCT)!; rec('DUES: flat 2 owes 250, flat 1 holds 750 in advance. Dues 250, advances 750, net -500 (it was dues -500)', sD.outstandingDues === 250 && sD.advancesHeld === 750, sD)
  const plain = (await Q.getCashPosition(sbD, D)).cashNow; rec('AVAILABLE BALANCE without reimbursements equals the closing balance of the statement', plain === -1500 && sD.closingBalance === plain, [plain, sD])
  const expId = (await S(`insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, category, description, amount, method, source, recorded_by, paid_by, resident_flat_id) values ($1,$2,'2026-10-05','Repair','Repair',300,'cash','manual',$3,'resident',$4) returning id`, [D, OCT, W, F.d1]))[0].id
  await S(`insert into public.living_reimbursement_settlements (apartment_id, maintenance_month_id, expense_id, flat_id, amount, settlement_type, settled_by) values ($1,$2,$3,$4,120,'cash',$5),($1,$2,$3,$4,50,'bill_adjustment',$5)`, [D, OCT, expId, F.d1, W])
  const after = await Q.getCashPosition(sbD, D), cashOut = after.periods.find((x) => x.periodId === OCT)!.repaidInCash, ex2 = await Q.getExpensesForPeriod(sbD, OCT), avail = after.cashNow
  rec('AVAILABLE BALANCE: of a repair of 300 that a resident paid, only the 120 paid back in cash is taken off, once; not the 300, not the 50 settled on the bill', cashOut === 120 && avail === -1620 && Q.sumExpenses(ex2) === 1800, [cashOut, avail])

  // ═══ RV-17 ═══
  const list = (await S('select name from pg_timezone_names order by name')).map((x) => String(x.name)), wrong = (await S('select n.name from pg_timezone_names n where not public.fnd_i_known_zone(n.name)')); rec(`ZONES: every one of the ${list.length} zones of the server is accepted`, wrong.length === 0, wrong)
  for (const z of ['', ' ', 'IST', 'XYZ-5:30', '+05:30', 'asia/kolkata ', 'Asia/Calcuttta', 'UTC+5', '../etc']) rec(`ZONES: "${z}" gets the same answer as before`, (await S('select public.fnd_i_known_zone($1) a, exists (select 1 from pg_timezone_names n where n.name = $1) b', [z])).every((x) => x.a === x.b))
  await S(`delete from public.fnd_time_zones where name = 'Asia/Kathmandu'`); rec('ZONES: a zone the table does not know yet is still found, in the full list', (await S(`select public.fnd_i_known_zone('Asia/Kathmandu') a`))[0].a === true); await S(`insert into public.fnd_time_zones values ('Asia/Kathmandu')`)
  // the roles of this test start on the day it runs: read them on that day again, not on the test clock's day
  const testClock = String((await S(`select current_setting('nvx.clock', true) v`))[0].v ?? ''); await clock('')
  rec('the answers for a configured apartment are the same before and after', same(zoneBefore, await S(zones, [A])) && same(viewBefore, (await as(U.admin).from('biz_v_member_roles').select('*')).data), [zoneBefore, await S(zones, [A])]); await clock(testClock)
  await S('alter table public.fnd_apartment_settings disable trigger user'); await S(`insert into public.fnd_apartment_settings (apartment_id, effective_from, country_code, currency_code, timezone, fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods) values ($1, '2020-01-01', 'IN', 'INR', 'Asia/Calcuttta', 4, 1, 'en', 'en-IN', 'sq_ft', 'litre', '{upi}')`, [B]).catch((e: Error) => console.log('fixture: ' + e.message)); await S('alter table public.fnd_apartment_settings enable trigger user')
  if ((await S(`select 1 from public.fnd_apartment_settings where apartment_id = $1`, [B])).length) { const t0 = await S('select public.living_i_today($1)', [B]).then(() => 'answered', (e: Error) => e.message); rec('AN INVALID ZONE is refused with the reason; no UTC or browser zone takes its place', /not valid/.test(t0), t0); const rz = (await S('select public.fnd_i_role_timezone($1, current_date)::text t', [B]))[0].t; rec('also for the end of a role', /not a valid time zone/.test(String(rz)), rz) } else rec('invalid zone fixture', false)
  const ms = async (sql: string, p: unknown[] = []) => { const t = process.hrtime.bigint(); for (let i = 0; i < 20; i++) await S(sql, p).catch(() => undefined); return Number(process.hrtime.bigint() - t) / 2e7 }
  const tOld = await ms(`select exists (select 1 from pg_timezone_names n where n.name = 'Asia/Kolkata')`), tNew = await ms(`select public.fnd_i_known_zone('Asia/Kolkata')`), tDay = await ms('select public.living_i_today($1)', [A]), tBad = await ms(`select public.fnd_i_known_zone('Asia/Calcuttta')`), tNone = await ms('select public.fnd_i_known_zone(null)')
  rec(`SPEED (20 calls each, ms per call): the list ${tOld.toFixed(1)}; now ${tNew.toFixed(2)}, the day of an apartment ${tDay.toFixed(2)}, an invalid name ${tBad.toFixed(2)}, none ${tNone.toFixed(2)}`, tNew < tOld / 3 && tDay < tOld / 2 && tBad < tOld / 2, [tOld, tNew, tDay, tBad, tNone])

  const Z = uid(8).replace(/^8/, 'e'); await S(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'Z','x','x','JZ',$2)`, [Z, U.admin])
  await S(`insert into public.fnd_apartment_settings (apartment_id, effective_from, country_code, currency_code, timezone, fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods, created_by)
    select $1, '2026-01-01', country_code, currency_code, 'Asia/Kolkata', fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods, $2 from public.fnd_regional_templates where code = 'IN'`, [Z, U.admin])
  const say = async (a: string, at: string) => (await S('select public.living_i_instant_text($1,$2) x', [a, at]))[0].x
  rec("NOTICES (RV-13): a moment is written with the apartment's own day, time and zone; without a known zone it is UTC and says so", (await say(Z, '2026-12-19T20:00:00Z')) === '20 Dec 2026, 01:30 (Asia/Kolkata)' && (await say(uuid(7), '2026-12-19T20:00:00Z')) === '19 Dec 2026, 20:00 (UTC)', [await say(Z, '2026-12-19T20:00:00Z'), await say(uuid(7), '2026-12-19T20:00:00Z')])

  // ═══ the recovery ═══
  await setAdv(F.a1, 50); const t4 = await move(sb, F.a1, F.a2, 10)
  const keep = await S('select count(*) n from public.living_payments'); await S(readMigration('whole-months-safe-undo-forward-recovery.sql')); const off = await S(POST)
  const paused = [await insert(sb), await setAdv(F.a1, 5), await move(sb, F.a1, F.a2, 1), await undo(sb, t4.data), await save(sb, 'meter', M(), '2027-01-01'), await sb.rpc('living_publish_period', { p_period_id: SEP }) as unknown as Res, await start(sb, A, '2027-01-01', '2027-01-31', SEP, zero)]
  rec('PAUSED: every change this package is about is refused with a clear message, nothing unsafe comes back, and the verification says FAIL', off[0].status === 'FAIL' && paused.every((x) => refused(x, '55000', /paused for maintenance/)) && same(keep, await S('select count(*) n from public.living_payments')), paused)
  rec('PAUSED: everything can be read, and meter readings can be entered', (await Q.getFlats(sb, A)).length === 3 && !(await sb.from('living_water_readings').insert({ apartment_id: A, flat_id: F.a1, month: '2026-09-01', previous_reading: 3000, current_reading: 4000 }).select('id')).error)
  await S(readMigration('whole-months-safe-undo-forward-recovery-reenable.sql')); const on = await S(POST), again = await insert(sb); rec('PAUSE ENDED: the verification passes, payments work, and the numbers go on', on[0].status === 'PASS' && !again.error && Number(again.data![0].receipt_no.slice(-3)) === Number(nx.data![0].receipt_no.slice(-3)) + 1, [on, again])
  await S(readMigration('local-dates-forward-recovery.sql')); await S(readMigration('local-dates-forward-recovery-reenable.sql')); rec('the switch of 7q turned on and back keeps the fast check of 7t', (await S(POST))[0].status === 'PASS', await S(POST))
  await c2.end(); await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })
