// RV-19 (document 58), package 7u: the statement follows the money. The REAL application functions and the REAL proposed SQL together on local PostgreSQL, with signed-in people and a second connection for simultaneous changes.
// The expected figures come from a small bookkeeping model in this file (cash, owed to residents, expenses), written from the owner's instruction and not from the code under test. Synthetic data; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres npx tsx tests/db-real/living-statement-cash-basis.test.ts [results.json]
import fs from 'node:fs'
import { createRequire } from 'node:module'
import type { SupabaseClient } from '@supabase/supabase-js'
import * as Q from '../../src/lib/living/queries'
import type { Apartment } from '../../src/lib/living/types'
const require = createRequire(import.meta.url)
const { Client } = require('pg')
const { MIGRATIONS, createDb, readMigration } = require('./lib/pg-caller-client.cjs')
const { recordsClient } = require('./lib/pg-records-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const loader = require('../../scripts/ops/living-cutover-loader.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL as string, DB = 'nivenxa_cash_basis'
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
type R = Record<string, unknown>
type Res = { data: unknown; error: { code?: string; message: string } | null }
const results: { name: string; ok: boolean; detail: string }[] = []; let fails = 0
const rec = (name: string, ok: unknown, detail: unknown = '') => { const d = typeof detail === 'string' ? detail : JSON.stringify(detail); results.push({ name, ok: !!ok, detail: ok ? '' : d }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + d.slice(0, 1200))) }
const uid = (n: number) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin: uid(1), treas: uid(2), owner: uid(3), other: uid(4), hist: uid(5), plain: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', H = 'c0000000-0000-4000-8000-00000000000c', N = 'd0000000-0000-4000-8000-00000000000d'
const F = { a1: 'fa100000-0000-4000-8000-0000000000a1', a2: 'fa200000-0000-4000-8000-0000000000a2', b1: 'fb100000-0000-4000-8000-0000000000b1', h1: 'fc100000-0000-4000-8000-0000000000c1', n1: 'fd100000-0000-4000-8000-0000000000d1' }
const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y)
const refused = (r: Res, code: string, re: RegExp) => r.error?.code === code && re.test(r.error.message)
const r2 = (n: number) => Math.round(n * 100) / 100

async function main() {
  const c = await createDb(BASE, DB), S = async (s: string, p?: unknown[]): Promise<R[]> => { const r = await c.query(s, p); return Array.isArray(r) ? r[r.length - 1].rows : r.rows }
  for (const [k, id] of Object.entries(U)) await S('insert into auth.users (id, email) values ($1,$2)', [id, `${k}@example.invalid`])
  for (const [id, n, cash, u] of [[A, 'A', 1000, U.admin], [B, 'B', 0, U.other], [H, 'H', 0, U.hist], [N, 'N', 100, U.plain]] as const) await S(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by, opening_cash_balance) values ($1,$2,'x','x',$3,$4,$5)`, [id, n, 'J' + n, u, cash])
  for (const [f, a, n] of [[F.a1, A, '101'], [F.a2, A, '102'], [F.b1, B, '1'], [F.h1, H, '1'], [F.n1, N, '1']]) await S('insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)', [f, a, n])
  for (const [u, a, r, f] of [[U.admin, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner, A, 'owner', F.a1], [U.other, B, 'admin', null], [U.hist, H, 'admin', null], [U.plain, N, 'admin', null]]) await S('insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)', [u, a, r, f])
  if (!(await S(`select to_regprocedure('public.living_publish_period(uuid)') f`))[0].f) await S(readMigration('20261208100000_living_recovery_atomic_publication.sql'))
  for (const m of MIGRATIONS) await S(readMigration(m))
  for (const [u, a] of [[U.admin, A], [U.other, B], [U.hist, H], [U.plain, N]]) { await S('begin'); await S(`select set_config('request.jwt.claim.sub', $1, true)`, [u]); await S('select public.fnd_backfill_from_legacy($1)', [a]); await S('commit') }
  const pk = (manifest.ordered() as { key: string; file: string }[]).filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7u')
  for (const p of pk.slice(0, at)) { if (p.key === '6b') await S('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await S(readMigration(p.file)) }

  const as = (u: string) => recordsClient(c, u) as SupabaseClient, sb = as(U.admin)
  const apt = async (id = A) => (await S('select * from public.living_apartments where id = $1', [id]))[0] as unknown as Apartment
  // published periods as earlier records (their bills are not the subject here)
  const month = async (a: string, m: string, u: string) => {
    await S('set session_replication_role = replica')
    try { return (await S(`insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, created_by, published_at) values ($1,$2,($2::date + interval '1 month - 1 day')::date,'[]','published',$3,now()) returning id`, [a, m, u]))[0].id as string } finally { await S('set session_replication_role = origin') }
  }
  const pay = async (a: string, f: string, per: string, amount: number, u: string, method = 'upi') => { await S(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, method, payment_date, recorded_by) values ($1,$2,$3,$4,$5,'2026-12-05',$6)`, [a, per, f, amount, method, u]) }
  const expense = async (a: string, per: string, amount: number, u: string, flat: string | null = null) => (await S(`insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, category, description, amount, method, source, recorded_by, paid_by, resident_flat_id) values ($1,$2,'2026-12-06','Repairs','x',$3,'cash','manual',$4,$5,$6) returning id`, [a, per, amount, u, flat ? 'resident' : 'association', flat]))[0].id as string
  const settle = (client: SupabaseClient, a: string, e: string, f: string, per: string | null, type: string, amount: number, u: string, id?: string) => client.from('living_reimbursement_settlements').insert({ ...(id ? { id } : {}), apartment_id: a, expense_id: e, flat_id: f, maintenance_month_id: per, settlement_type: type, amount, settled_by: u }).select('id') as unknown as Promise<Res>
  const publish = (client: SupabaseClient, a: string, per: string, u: string, o: number, col: number, e: number, z: number) => client.from('living_financial_statements').insert({ apartment_id: a, maintenance_month_id: per, opening_balance: o, collections: col, expenses: e, closing_balance: z, outstanding_dues: 0, published_by: u }).select('id') as unknown as Promise<Res>
  const reverse = (e: string) => sb.from('living_expenses').update({ voided_at: new Date().toISOString(), voided_by: U.admin, void_reason: 'wrong' }).eq('id', e).select('id') as unknown as Promise<Res>

  // ═══ statements published by the earlier rule, before the package ═══
  const h1 = await month(H, '2026-01-01', U.hist), h2 = await month(H, '2026-02-01', U.hist), h3 = await month(H, '2026-03-01', U.hist), hb = as(U.hist)
  await pay(H, F.h1, h1, 5000, U.hist); await expense(H, h1, 1000, U.hist); const HR = await expense(H, h1, 600, U.hist, F.h1)
  let r: Res = await publish(hb, H, h1, U.hist, 0, 5000, 1600, 4000); rec('BEFORE 7u (the defect): the database refuses a closing balance that is the money in the account (4,000)', refused(r, '55000', /does not agree/), r)
  r = await publish(hb, H, h1, U.hist, 0, 5000, 1600, 3400); rec('BEFORE 7u (the defect): it accepts 3,400, which takes the 600 a resident paid off the account', !r.error, r)
  await pay(H, F.h1, h2, 2000, U.hist); await expense(H, h2, 500, U.hist); await settle(hb, H, HR, F.h1, h2, 'cash', 600, U.hist)
  r = await publish(hb, H, h2, U.hist, 3400, 2000, 500, 4300); rec('BEFORE 7u (the defect): the 600 leave the account when they are paid back, and the balance stays 600 too low: 4,300 instead of 4,900', !r.error, r)
  await pay(H, F.h1, h3, 100, U.hist)
  const n1 = await month(N, '2026-01-01', U.plain), n2 = await month(N, '2026-02-01', U.plain), nb = as(U.plain); await pay(N, F.n1, n1, 900, U.plain); await expense(N, n1, 250, U.plain)
  r = await publish(nb, N, n1, U.plain, 100, 900, 250, 750); rec('an apartment without resident-paid expenses publishes its statement', !r.error, r)
  const c2 = new Client({ connectionString: (() => { const u = new URL(BASE); u.pathname = '/' + DB; return u.toString() })() }); await c2.connect()
  const b1 = await month(B, '2026-01-01', U.other), BE = await expense(B, b1, 300, U.other, F.b1)
  const over = await Promise.all([settle(as(U.other), B, BE, F.b1, b1, 'cash', 300, U.other), settle(recordsClient(c2, U.other) as SupabaseClient, B, BE, F.b1, b1, 'cash', 300, U.other)])
  rec('BEFORE 7u (the defect): two people paying back the same 300 at the same moment pay 600', over.every((x) => !x.error), over)

  const inventory = () => S(readMigration('statement-cash-basis-inventory.sql')), kind = (x: R) => String(x.kind).slice(0, 2)
  const inv = await inventory()
  rec('INVENTORY (before): both statements of H, the opening that carries the difference, the expense, its repayment, the warning for the move, and the expense of B that was paid back twice', inv.map(kind).join(',') === '01,01,02,03,04,08,09', inv)
  const i1 = inv.filter((x) => kind(x) === '01').map((x) => [x.stored, x.recorded_then, x.twice]); rec('INVENTORY: each statement with its stored figure, the recorded money and the double part', same(i1, [[3400, 4000, 600], [4300, 4900, 600]]), i1)
  const stored = async () => (await S(`select md5(string_agg(x, '|' order by x)) h from (select 's'||to_jsonb(t)::text x from public.living_financial_statements t union all select 'e'||to_jsonb(t)::text from public.living_expenses t union all select 'r'||to_jsonb(t)::text from public.living_reimbursement_settlements t
    union all select 'p'||to_jsonb(t)::text from public.living_payments t union all select 'm'||to_jsonb(t)::text from public.living_maintenance_months t) q`))[0].h
  const pre = await S(readMigration('statement-cash-basis-pre-check.sql')); rec('PRE-CHECK passes before 7u and counts what it finds', pre[0].status === 'PASS' && pre.find((x) => x.seq === 50)?.detail === 'statements=2 of 3' && pre.find((x) => x.seq === 60)?.detail === 'expenses=1', pre)
  const h = await stored(); await S(readMigration(pk[at].file)); rec('HISTORY: installing 7u changes no statement, expense, repayment, payment or period', (await stored()) === h)
  const POST = readMigration('statement-cash-basis-post-deploy-verification.sql'); const post = await S(POST); rec('POST-CHECK passes after 7u', post[0].status === 'PASS' && post.find((x) => x.seq === 80)?.detail === 'statements=2', post)
  const twice = await S('begin').then(() => S(readMigration(pk[at].file).replace(/^begin;/m, '').replace(/commit;\s*$/, ''))).then(() => '', (e: Error) => e.message); await S('rollback'); rec('7u cannot be installed twice', /already installed/.test(twice), twice)
  for (const p of pk.slice(at + 1)) await S(readMigration(p.file))
  const inv2 = await inventory(); rec('INVENTORY (after): the same lines', same(inv2, inv), inv2)

  // ═══ the scenarios: December 2026 to April 2027, over the end of a calendar year and of a financial year ═══
  const P: string[] = []; for (const m of ['2026-12-01', '2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01']) P.push(await month(A, m, U.admin))
  // the model: one line per real event; m = month
  type Ev = { m: number; col?: number; own?: number; res?: number; cash?: number; bill?: number }
  const book: Ev[] = [], did = (e: Ev) => { book.push(e) }
  const model = (i: number) => {
    const sum = (k: Exclude<keyof Ev, 'm'>, f: (e: Ev) => boolean) => r2(book.filter(f).reduce((n, e) => n + (e[k] ?? 0), 0)), upto = (e: Ev) => e.m <= i, before = (e: Ev) => e.m < i, now = (e: Ev) => e.m === i
    const money = (f: (e: Ev) => boolean) => r2(1000 + sum('col', f) - sum('own', f) - sum('cash', f))
    return { opening: money(before), collections: sum('col', now), expenses: r2(sum('own', now) + sum('res', now)), own: sum('own', now), res: sum('res', now), cash: sum('cash', now), bill: sum('bill', now), closing: money(upto), owed: r2(sum('res', upto) - sum('cash', upto) - sum('bill', upto)) }
  }
  const full = async (i: number) => (await Q.computeFinancialStatements(sb, await apt())).find((x) => x.period.id === P[i])!
  const shown = async (i: number) => { const s = await full(i); return { opening: s.openingBalance, collections: s.collections, expenses: s.expenses, own: s.paidFromAccount, res: s.paidByResidents, cash: s.repaidInCash, bill: s.repaidOnBills, closing: s.closingBalance, owed: s.owedToResidents } }
  const agrees = async (name: string, i: number) => { const x = await shown(i), y = model(i); rec(name, same(x, y), { shown: x, expected: y }) }

  await pay(A, F.a1, P[0], 5000, U.admin); did({ m: 0, col: 5000 }); await pay(A, F.a2, P[0], 77, U.admin, 'advance')
  await expense(A, P[0], 1000, U.admin); did({ m: 0, own: 1000 }); await agrees('PAID BY THE APARTMENT: the expense counts once and the money leaves the account', 0)
  const R1 = await expense(A, P[0], 600, U.admin, F.a1); did({ m: 0, res: 600 }); await agrees('PAID BY A RESIDENT: the expense counts in December, the account does not change, 600 is owed to the resident', 0)
  rec('...so the closing balance is 5,000 (1,000 + 5,000 - 1,000), as in the account', (await shown(0)).closing === 5000)
  const publishShown = async (i: number) => { const s = await shown(i); return publish(sb, A, P[i], U.admin, s.opening, s.collections, s.expenses, s.closing) }
  r = await publish(sb, A, P[0], U.admin, 1000, 5000, 1600, 4400); rec('A STATEMENT BY THE EARLIER RULE (4,400) is refused by the database', refused(r, '55000', /does not agree/), r)
  r = await publish(sb, A, P[0], U.admin, 1000, 5000, 1000, 5000); rec('a statement that leaves the resident-paid expense out is refused too', refused(r, '55000', /does not agree/), r)
  r = await publishShown(0); rec('THE STATEMENT with the right figures is published', !r.error, r)
  const detail = async (i: number, u: string): Promise<R | undefined> => {
    const id = (await S('select id from public.living_financial_statements where maintenance_month_id = $1', [P[i]]))[0]?.id
    return ((await as(u).from('living_statement_details').select('*').eq('apartment_id', A)).data as R[] | null)?.find((x) => x.statement_id === id)
  }
  let d = await detail(0, U.owner); rec('ITS DETAILS are stored by the database and read by a resident: 1,000 from the account, 600 by residents, 600 owed', d && same([d.paid_from_account, d.paid_by_residents, d.repaid_in_cash, d.repaid_on_bills, d.owed_to_residents], [1000, 600, 0, 0, 600]), d)

  r = await settle(sb, A, R1, F.a1, P[1], 'cash', 200, U.admin); did({ m: 1, cash: 200 }); rec('PARTLY PAID BACK in cash in January', !r.error, r); await agrees('the account falls by 200, no expense is counted, 400 stays owed', 1)
  await settle(sb, A, R1, F.a1, P[1], 'cash', 50.25, U.admin); did({ m: 1, cash: 50.25 }); await agrees('A SECOND REPAYMENT of 50.25 in the same month', 1)
  const net = (s: { outstandingDues: number; advancesHeld: number }) => r2(s.outstandingDues - s.advancesHeld), dues0 = net(await full(1))
  await settle(sb, A, R1, F.a1, P[1], 'bill_adjustment', 100, U.admin); did({ m: 1, bill: 100 }); await agrees('SET OFF AGAINST A BILL: the account and the expenses do not change, the amount owed falls by 100', 1)
  const dues1 = net(await full(1)); rec('...and the flat owes 100 less for its bill', r2(dues1 - dues0) === -100, [dues0, dues1])
  const R2 = await expense(A, P[1], 900, U.admin, F.a2); did({ m: 1, res: 900 }); await agrees('A SECOND RESIDENT pays 900 in January: both amounts are carried', 1)
  await settle(sb, A, R1, F.a1, P[2], 'bill_adjustment', 100, U.admin); did({ m: 2, bill: 100 }); await settle(sb, A, R2, F.a2, P[2], 'cash', 400, U.admin); did({ m: 2, cash: 400 }); await settle(sb, A, R2, F.a2, P[2], 'bill_adjustment', 300, U.admin); did({ m: 2, bill: 300 })
  await agrees('CASH AND BILL TOGETHER, and a set-off over two months (February)', 2); await agrees('the end of the calendar year: January opens with the closing balance of December', 1)
  const R3 = await expense(A, P[3], 250, U.admin, F.a1), W1 = await expense(A, P[3], 700, U.admin); for (const e of [R3, W1]) await reverse(e)
  await agrees('REVERSED: an expense of a resident and one of the apartment leave no trace in expenses, account or amounts owed', 3)
  r = await settle(sb, A, R3, F.a1, P[3], 'cash', 10, U.admin); rec('nothing can be paid back for a reversed expense', refused(r, '55000', /was reversed/), r)
  await pay(A, F.a2, P[3], 1234.56, U.admin); did({ m: 3, col: 1234.56 })
  await settle(sb, A, R1, F.a1, P[4], 'cash', 149.75, U.admin); did({ m: 4, cash: 149.75 }); await settle(sb, A, R2, F.a2, P[4], 'cash', 200, U.admin); did({ m: 4, cash: 200 })
  await agrees('MARCH, the end of the financial year, with 349.75 still owed', 3); await agrees('APRIL: everything is paid back; nothing is owed', 4)
  const all: Awaited<ReturnType<typeof shown>>[] = []; for (let i = 0; i < 5; i++) all.push(await shown(i)); rec('OVER ALL MONTHS every expense is counted once: 1,000 + 600 + 900', r2(all.reduce((n, x) => n + x.expenses, 0)) === 2500, all)
  rec('every opening balance is the closing balance of the month before', all.every((x, i) => i === 0 || x.opening === all[i - 1].closing), all)
  const actual = (await S(`select 1000 + (select coalesce(sum(amount),0) from public.living_payments where apartment_id = $1 and method <> 'advance') - (select coalesce(sum(amount),0) from public.living_expenses where apartment_id = $1 and paid_by <> 'resident' and voided_at is null)
    - (select coalesce(sum(amount),0) from public.living_reimbursement_settlements where apartment_id = $1 and settlement_type = 'cash') n`, [A]))[0].n
  const pos = await Q.getCashPosition(sb, A); rec('THE OVERVIEW says the same as the last statement and as the recorded movements added up; nothing is owed', pos.cashNow === actual && pos.cashNow === all[4].closing && pos.owedNow === 0, [pos, actual])
  const due = await Q.getApartmentReimbursementsDue(sb, A), bal = await Q.getReimbursementBalanceForFlat(sb, A, F.a1); rec('the repayments page and the ledger of the flat agree: 0', due.total === 0 && bal === 0, [due, bal])

  // ═══ too much, twice, at the same moment ═══
  const R4 = await expense(A, P[4], 500, U.admin, F.a1); did({ m: 4, res: 500 }); const cb = recordsClient(c2, U.treas) as SupabaseClient
  const both = await Promise.all([settle(sb, A, R4, F.a1, P[4], 'cash', 400, U.admin), settle(cb, A, R4, F.a1, P[4], 'bill_adjustment', 400, U.treas)])
  rec('TWO PEOPLE pay back 400 of 500 at the same moment, one in cash and one on the bill: one succeeds, the other is told that 100 is left', both.filter((x) => !x.error).length === 1 && both.some((x) => x.error && refused(x, '23514', /only 100(\.00)? is still owed/)), both); did(!both[0].error ? { m: 4, cash: 400 } : { m: 4, bill: 400 })
  const id = 'abababab-0000-4000-8000-000000000001', one = [await settle(sb, A, R4, F.a1, P[4], 'cash', 40, U.admin, id), await settle(sb, A, R4, F.a1, P[4], 'cash', 40, U.admin, id)]; did({ m: 4, cash: 40 })
  rec('THE SAME REQUEST twice is recorded once', !one[0].error && one[1].error?.code === '23505' && Number((await S('select count(*) n from public.living_reimbursement_settlements where expense_id = $1 and amount = 40', [R4]))[0].n) === 1, one)
  r = await settle(sb, A, R4, F.a1, P[4], 'cash', 60.01, U.admin); rec('one paisa too much is refused', refused(r, '23514', /only 60(\.00)? is still owed/), r)
  r = await settle(sb, A, R4, F.a2, P[4], 'cash', 10, U.admin); rec('another flat cannot be paid for it', refused(r, '55000', /this flat paid/), r)
  const E0 = await expense(A, P[4], 90, U.admin); did({ m: 4, own: 90 }); r = await settle(sb, A, E0, F.a1, P[4], 'cash', 10, U.admin); rec('an expense the apartment paid itself cannot be paid back', refused(r, '55000', /this flat paid/), r)
  r = await settle(sb, A, R4, F.a1, null, 'cash', 10, U.admin); rec('a repayment without a billing period is refused', refused(r, '55000', /needs a billing period/), r)
  r = await settle(as(U.owner), A, R4, F.a1, P[4], 'cash', 10, U.owner); rec('a resident cannot record a repayment', !!r.error, r)
  await agrees('after all refusals April says what the model says', 4)
  const R5 = await expense(A, P[4], 80, U.admin, F.a2); await c2.query('begin'); await c2.query(`select set_config('request.jwt.claim.sub', '${U.treas}', true)`); await c2.query(`update public.living_expenses set voided_at = now(), voided_by = '${U.treas}', void_reason = 'wrong' where id = '${R5}'`)
  const late = settle(sb, A, R5, F.a2, P[4], 'cash', 80, U.admin); await new Promise((ok) => setTimeout(ok, 400)); await c2.query('commit'); rec('A REVERSAL AND A REPAYMENT at the same moment: the repayment waits and is refused', refused(await late, '55000', /was reversed/), await late)
  const R6 = await expense(A, P[4], 120, U.admin, F.a2); await settle(sb, A, R6, F.a2, P[4], 'cash', 70, U.admin); await reverse(R6); did({ m: 4, cash: 70 })
  const x6 = await Q.getCashPosition(sb, A), last = x6.periods[x6.periods.length - 1], m4 = model(4)
  rec('REVERSED AFTER A REPAYMENT: the 70 has left the account, the expense is gone, the flat was paid 70 too much, and what is owed to the other flat is not lowered', x6.cashNow === m4.closing && last.overpaidToResidents === 70 && last.owedToResidents === r2(m4.owed + 70), [x6, m4])

  // ═══ the other statements ═══
  for (let i = 1; i < 5; i++) { r = await publishShown(i); if (r.error) break }
  rec('ALL STATEMENTS up to April are published', !r.error, r)
  d = await detail(2, U.treas); rec('February: 400 in cash, 400 on bills, 349.75 owed', d && same([d.repaid_in_cash, d.repaid_on_bills, d.owed_to_residents], [400, 400, 349.75]), d)
  const v = (await Q.getPublishedStatements(sb, A)).find((x) => x.maintenance_month_id === P[2]); rec('the application reads a statement with its details', v?.details?.repaid_in_cash === 400 && v.details.owed_to_residents === 349.75, v)
  const sid = (await S('select id from public.living_financial_statements where maintenance_month_id = $1', [P[2]]))[0].id
  for (const [n, q] of [['changed', sb.from('living_statement_details').update({ owed_to_residents: 0 }).eq('apartment_id', A).select('statement_id')], ['removed', sb.from('living_statement_details').delete().eq('apartment_id', A).select('statement_id')], ['added', sb.from('living_statement_details').insert({ statement_id: sid, apartment_id: A }).select('statement_id')]] as const) { r = await q as unknown as Res; rec(`THE DETAILS cannot be ${n} by a signed-in person`, r.error?.code === '42501', r) }
  rec('another apartment reads neither the details nor the position', ((await as(U.other).from('living_statement_details').select('*').eq('apartment_id', A)).data ?? []).length === 0 && (await as(U.other).rpc('living_cash_position', { p_apartment: A })).error?.code === '42501')
  rec('a resident does not read the position; a visitor neither', (await as(U.owner).rpc('living_cash_position', { p_apartment: A })).error?.code === '42501' && (await S(`select has_function_privilege('anon', 'public.living_cash_position(uuid)', 'EXECUTE') x`))[0].x === false)
  await pay(A, F.a1, P[0], 10, U.admin); const li = (await inventory()).filter((x) => x.apartment_id === A)
  rec('A LATE PAYMENT for a closed month: the statements stay, the money now includes it, and the inventory names it as normal, not as the double deduction', same([...new Set(li.map(kind))].sort(), ['06', '10']) && (await Q.getCashPosition(sb, A)).cashNow === r2(model(4).closing + 10), li)

  // ═══ apartments with earlier statements ═══
  const hp = await Q.getCashPosition(hb, H); rec('H: the overview shows the money (5,000), not the stored closing balance carried on (4,400)', hp.cashNow === 5000 && hp.inReview.length === 2 && hp.inReview[1].storedClosing === 4300 && hp.inReview[1].twice === 600, hp)
  const h3s = (await Q.computeFinancialStatements(hb, await apt(H))).find((x) => x.period.id === h3)!; rec('H: March is worked out from the recorded movements: 4,900 + 100', h3s.openingBalance === 4900 && h3s.closingBalance === 5000, h3s)
  for (const [n, a] of [['with the right figures', [4900, 100, 0, 5000]], ['carrying the difference on', [4300, 100, 0, 4400]]] as const) { r = await publish(hb, H, h3, U.hist, a[0], a[1], a[2], a[3]); rec(`H: THE NEXT STATEMENT ${n} waits for the owner's decision`, refused(r, '55000', /must be decided first/), r) }
  for (const [n, v] of [['by the difference', -600], ['to nothing', null]] as const) { r = await hb.from('living_apartments').update({ opening_cash_balance: v }).eq('id', H).select('id') as unknown as Res; rec(`H: THE HOLD CANNOT BE AVOIDED by changing the opening cash ${n}`, refused(r, '55000', /must be decided first/) && (await Q.getCashPosition(hb, H)).inReview.length === 2, r) }
  r = await hb.from('living_apartments').update({ admin_contact: 'y' }).eq('id', H).select('id') as unknown as Res; rec('H: other settings can still be changed', !r.error && (r.data as unknown[] | null)?.length === 1, r)
  r = await nb.from('living_apartments').update({ opening_cash_balance: 100 }).eq('id', N).select('id') as unknown as Res; rec('N: without a statement in review the opening cash is handled as before', !r.error && (r.data as unknown[] | null)?.length === 1, r)
  const old = (await Q.getPublishedStatements(hb, H)).map((x) => [x.closing_balance, x.details]).sort(); rec('H: the published statements still say 3,400 and 4,300, and carry no details', same(old, [[3400, null], [4300, null]]), old)
  r = await publish(nb, N, n2, U.plain, 750, 0, 0, 750); rec('N, without resident-paid expenses, goes on as before', !r.error, r)
  const plan = async (a: string, cut: string) => { const p = loader.buildPlan(a, cut, await loader.readSource(c, a)); return { bank: p.items.find((i: R) => i.item_key === 'bank:OPERATING'), ex: p.exceptions as R[] } }
  let lp = await plan(H, '2026-03-01'); rec('MOVE TO THE NEW SYSTEM: the closing balance of H is not proposed as the opening bank balance; both figures and the reason are shown', lp.bank.proposed_amount === null && lp.bank.basis === 'unknown' && lp.bank.source.closing_balance === 4300 && lp.bank.source.recorded_movements === '4900.00' && lp.ex.some((e) => e.code === 'statement_not_the_money'), lp)
  lp = await plan(N, '2026-03-01'); rec('...that of N is, because it equals the recorded movements', lp.bank.proposed_amount === '750' && !lp.ex.some((e) => e.code === 'statement_not_the_money'), lp)

  // ═══ the recovery ═══
  await S(readMigration('statement-cash-basis-forward-recovery.sql')); const off = await S(POST), before = await stored()
  const held = [await settle(sb, A, R4, F.a1, P[4], 'cash', 5, U.admin), await sb.from('living_expenses').insert({ apartment_id: A, maintenance_month_id: P[4], expense_date: '2027-04-02', description: 'x', amount: 5, recorded_by: U.admin }).select('id') as unknown as Res, await publish(nb, N, n2, U.plain, 750, 0, 0, 750), await reverse(E0)]
  rec('PAUSED: statements, repayments and expenses are refused with a clear message; the earlier rule does not come back; the verification says FAIL', off[0].status === 'FAIL' && held.every((x) => refused(x, '55000', /paused for maintenance/)) && (await stored()) === before, held)
  rec('PAUSED: everything can be read', (await Q.computeFinancialStatements(sb, await apt())).length === 5 && (await Q.getCashPosition(sb, A)).periods.length === 5)
  await S(readMigration('statement-cash-basis-forward-recovery-reenable.sql')); r = await settle(sb, A, R4, F.a1, P[4], 'cash', 5, U.admin); rec('PAUSE ENDED: repayments work again and the verification passes', !r.error && (await S(POST))[0].status === 'PASS', r)
  // (an apartment without members of the new system)
  const Z = 'a9000000-0000-4000-8000-0000000000a9'; await S(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by, opening_cash_balance) values ($1,'Z','x','x','JZ',$2,0)`, [Z, U.admin])
  const z1 = await month(Z, '2026-01-01', U.admin); await S(`insert into public.living_financial_statements (apartment_id, maintenance_month_id, opening_balance, collections, expenses, closing_balance, outstanding_dues, published_by) values ($1,$2,0,0,0,0,0,$3)`, [Z, z1, U.admin])
  rec('...with a statement and its details', (await S('select 1 from public.living_statement_details where apartment_id = $1', [Z])).length === 1)
  const gone = await S('delete from public.living_apartments where id = $1', [Z]).then(() => '', (e: Error) => e.message); rec('REMOVING A WHOLE APARTMENT: held by the records of the new system, as before; nothing of 7u is in the way', /violates foreign key constraint "biz_earlier_record_marks/.test(gone), gone)
  await c2.end(); await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })
