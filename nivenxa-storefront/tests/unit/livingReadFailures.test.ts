import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SupabaseClient } from '@supabase/supabase-js'
import * as Q from '../../src/lib/living/queries'
import { getCarryForwardExpenses } from '../../src/lib/living/recovery/openExpenses'
import { publishCurrentPeriod } from '../../src/lib/living/maintenance/publishPeriod'
import type { Apartment, Flat, MaintenanceMonth } from '../../src/lib/living/types'

// FAULT INJECTION for RE-01 to RE-06 and RE-17: the REAL functions run against an in-memory client whose answers can be made to fail, per table and per kind of request. Nothing may be decided, calculated or
// written from a read that failed, and no refused write may pass as saved. The same file run on the version before the correction fails (evidence in the correction report).
// The database's own refusals (package 7o) are proved separately on real PostgreSQL: tests/db-real/living-earlier-record-protection-test.cjs.

type Row = Record<string, unknown>
type Fault = 'outage' | 'timeout' | 'denied' | 'no rows' | 'cut'
const ERR: Record<'outage' | 'timeout' | 'denied', { code: string; message: string }> = {
  outage: { code: '', message: 'TypeError: fetch failed' }, timeout: { code: '57014', message: 'canceling statement due to statement timeout' }, denied: { code: '42501', message: 'permission denied' },
}
const READ_FAULTS = ['outage', 'timeout', 'denied'] as const

const A = { id: 'apt', flat_split: 'equal', shared_cost_divisor: null, opening_cash_balance: 1000 } as unknown as Apartment
function records(): Record<string, Row[]> {
  const month = (id: string, m: string, e: string, status: string) => ({ id, apartment_id: 'apt', month: m, period_end: e, status, line_items: [{ description: 'Guard', amount: 3000, comment: '', category: '' }], published_at: null })
  const reading = (f: string, m: string, p: number, c: number) => ({ id: `r-${f}-${m}`, apartment_id: 'apt', flat_id: f, month: m, previous_reading: p, current_reading: c, flagged: false, flagged_since: null })
  const cost = (m: string, gap: number | null) => ({ id: 'c-' + m, apartment_id: 'apt', month: m, small_tanker_count: 10, large_tanker_count: 0, xlarge_tanker_count: 0, govt_small_tanker_count: 0, govt_large_tanker_count: 0, majeera_connection_count: 0, majeera_amount: 0, majeera_extra_enabled: false, majeera_extra_amount: null, carried_gap: gap })
  const flat = (n: string) => ({ id: 'f' + n, apartment_id: 'apt', flat_no: n, sq_ft: 1000, share_override: null, excluded_from_billing: false, merged_into_flat_id: null })
  const pay = (id: string, per: string, f: string, amount: number, method = 'upi') => ({ id, apartment_id: 'apt', maintenance_month_id: per, flat_id: f, amount, method, payment_date: '2026-09-10', created_at: '2026-09-10' })
  return {
    living_flats: [flat('101'), flat('102'), flat('103')],
    living_v_flat_contacts: [],
    living_maintenance_months: [month('sep', '2026-09-01', '2026-09-30', 'published'), month('oct', '2026-10-01', '2026-10-31', 'draft')],
    living_financial_statements: [{ id: 's1', apartment_id: 'apt', maintenance_month_id: 'sep' }],
    living_water_readings: ['101', '102', '103'].flatMap((n) => [reading('f' + n, '2026-08-01', 0, 4000), reading('f' + n, '2026-09-01', 4000, 9000), reading('f' + n, '2026-10-01', 9000, 12000)]),
    living_water_supply_costs: [cost('2026-08-01', null), cost('2026-09-01', null), cost('2026-10-01', null)],
    living_tanker_rates: [{ id: 't', apartment_id: 'apt', effective_from: '2026-01-01', rate_small_5000l: 500, rate_large_10000l: 0, rate_xlarge_25000l: 0, rate_govt_small_5000l: 0, rate_govt_large_10000l: 0 }],
    living_slab_configs: [{ id: 'slab', apartment_id: 'apt', effective_from: '2026-01-01', water_billing_method: 'slab', slab_calculation_method: 'progressive', slabs: [{ from_liters: 0, to_liters: null, rate_multiplier: 2 }] }],
    living_period_bill_basis: [],
    living_tanker_rate_states: [],
    living_water_bill_snapshots: [],
    living_statement_details: [{ statement_id: 's1', apartment_id: 'apt', paid_from_account: 400, paid_by_residents: 600, repaid_in_cash: 100, repaid_on_bills: 50, owed_to_residents: 450, overpaid_to_residents: 0 }],
    living_flat_ledger: [{ id: 'l1', apartment_id: 'apt', maintenance_month_id: 'sep', flat_id: 'f101', advance_payment: 900, late_fee: 0, previous_due: 0 }, { id: 'l2', apartment_id: 'apt', maintenance_month_id: 'sep', flat_id: 'f102', advance_payment: 0, late_fee: 0, previous_due: 700 }],
    living_payments: [pay('p1', 'sep', 'f101', 5000), pay('p2', 'sep', 'f102', 100), pay('p3', 'sep', 'f101', 1, 'advance')],
    living_expenses: [{ id: 'e1', apartment_id: 'apt', maintenance_month_id: 'sep', amount: 400, voided_at: null, paid_by: 'association', resident_flat_id: null, carry_forward_months: 3, carry_forward_remaining: 2, source_ref: 'water:tanker', category: 'Lift', expense_date: '2026-09-02' },
      { id: 'e2', apartment_id: 'apt', maintenance_month_id: 'sep', amount: 600, voided_at: null, paid_by: 'resident', resident_flat_id: 'f102', carry_forward_months: null, carry_forward_remaining: null, source_ref: null, category: null, expense_date: '2026-09-03' }],
    living_reimbursement_settlements: [{ id: 'z1', apartment_id: 'apt', expense_id: 'e2', flat_id: 'f102', maintenance_month_id: 'sep', settlement_type: 'cash', amount: 100, note: null, created_at: '2026-09-04' }, { id: 'z2', apartment_id: 'apt', expense_id: 'e2', flat_id: 'f102', maintenance_month_id: 'sep', settlement_type: 'bill_adjustment', amount: 50, note: '[auto-net]', created_at: '2026-09-05' }],
  }
}

// the answer of the database's own calculation for these records (proved on real PostgreSQL: tests/db-real/living-statement-cash-basis.test.ts): 1,000 + 5,100 - 400 the association paid - 100 paid back in cash; the 600 a resident paid are an expense, not a movement
const POSITION = { periods: [{ period_id: 'sep', month: '2026-09-01', opening_cash: 1000, collections: 5100, expenses: 1000, paid_from_account: 400, paid_by_residents: 600, repaid_in_cash: 100, repaid_on_bills: 50, closing_cash: 5600, owed_to_residents: 450, overpaid_to_residents: 0 }], cash_now: 5600, owed_now: 450, overpaid_now: 0, in_review: [] }

interface Write { op: string; table: string; values?: unknown }
/** An in-memory stand-in for the supabase client. `fault(table, op)` decides how a request fails ('cut' = the service returns at most 2 rows without saying so, as it does at its row limit). */
function client(fault: (table: string, op: string, nth: number) => Fault | undefined = () => undefined, rpc?: (name: string) => { data: unknown; error: unknown }) {
  const db = records(), writes: Write[] = [], rpcs: string[] = []; let nth = 0
  const from = (table: string) => {
    if (!db[table]) throw new Error('unexpected table ' + table)
    let op = 'select', values: unknown, count = false, head = false, returning = false, one = false, limit = Infinity, offset = 0, ignore = false
    const where: ((r: Row) => boolean)[] = [], sort: [string, boolean][] = []
    const cmp = (a: unknown, b: unknown) => (a === b ? 0 : (a as string) < (b as string) ? -1 : 1)
    const run = () => {
      const f = fault(table, op, nth++)
      if (f === 'outage' || f === 'timeout' || f === 'denied') return { data: null, error: ERR[f], count: null }
      if (f === 'no rows' && op !== 'select') return { data: returning ? [] : null, error: null, count: null }
      const match = db[table].filter((r) => where.every((w) => w(r)))
      if (op !== 'select') {
        writes.push({ op, table, values })
        if (op === 'update') match.forEach((r) => Object.assign(r, values))
        if (op === 'delete') db[table] = db[table].filter((r) => !match.includes(r))
        if (op === 'insert' || (op === 'upsert' && !ignore)) db[table].push(...(Array.isArray(values) ? values : [values]).map((v, i) => ({ id: `new-${nth}-${i}`, ...v })))
        const changed = op === 'insert' || op === 'upsert' ? [{ id: 'new' }] : match
        return { data: returning ? changed : null, error: null, count: null }
      }
      match.sort((a, b) => { for (const [k, asc] of sort) { const c = cmp(a[k], b[k]); if (c) return asc ? c : -c } return 0 })
      const page = match.slice(offset, offset + Math.min(limit, f === 'cut' ? 2 : Infinity)), total = count ? match.length : null
      if (head) return { data: null, error: null, count: total }
      if (one) return page.length > 1 ? { data: null, error: { code: 'PGRST116', message: 'more than one row' }, count: total } : { data: page[0] ?? null, error: null, count: total }
      return { data: page.map((r) => ({ ...r })), error: null, count: total }
    }
    const q: Record<string, unknown> = {}
    const chain = (f: (...a: never[]) => void) => (...a: never[]) => { f(...a); return q }
    Object.assign(q, {
      select: chain((_c: string, o?: { count?: string; head?: boolean }) => { if (op !== 'select') returning = true; else { count = !!o?.count; head = !!o?.head } }),
      insert: chain((v: unknown) => { op = 'insert'; values = v }), update: chain((v: unknown) => { op = 'update'; values = v }), delete: chain(() => { op = 'delete' }),
      upsert: chain((v: unknown, o?: { ignoreDuplicates?: boolean }) => { op = 'upsert'; values = v; ignore = !!o?.ignoreDuplicates }),
      eq: chain((k: string, v: unknown) => { where.push((r) => r[k] === v) }), is: chain((k: string, v: unknown) => { where.push((r) => (r[k] ?? null) === v) }),
      not: chain((k: string) => { where.push((r) => (r[k] ?? null) !== null) }), in: chain((k: string, v: unknown[]) => { where.push((r) => v.includes(r[k])) }),
      lte: chain((k: string, v: string) => { where.push((r) => (r[k] as string) <= v) }), gte: chain((k: string, v: string) => { where.push((r) => (r[k] as string) >= v) }),
      lt: chain((k: string, v: string) => { where.push((r) => (r[k] as string) < v) }), gt: chain((k: string, v: number) => { where.push((r) => r[k] !== null && (r[k] as number) > v) }),
      order: chain((k: string, o?: { ascending?: boolean }) => { sort.push([k, o?.ascending !== false]) }), limit: chain((n: number) => { limit = n }), range: chain((a: number, b: number) => { offset = a; limit = b - a + 1 }),
      maybeSingle: chain(() => { one = true }), single: chain(() => { one = true }),
      then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, no),
    })
    return q
  }
  const supabase = { from, rpc: async (name: string) => { if (name === 'living_apartment_today') return { data: new Date().toLocaleDateString('en-CA'), error: null }; if (name === 'living_cash_position') { const f = fault(name, 'select', nth++); return f && f !== 'no rows' && f !== 'cut' ? { data: null, error: ERR[f] } : { data: f ? null : POSITION, error: null } } rpcs.push(name); return rpc ? rpc(name) : { data: { result: 'published', consumed: [], skipped_voided: [] }, error: null } } } as unknown as SupabaseClient
  return { supabase, db, writes, rpcs }
}
const flat = (n: string) => ({ ...records().living_flats.find((f) => f.id === 'f' + n), owner_name: null, owner_contact: null }) as unknown as Flat
const period = (id: string) => records().living_maintenance_months.find((m) => m.id === id) as unknown as MaintenanceMonth

/** Every listed table, every kind of failed read: the call must refuse and write nothing. */
async function refuses(what: string, tables: string[], call: (s: SupabaseClient) => Promise<unknown>) {
  const ok = client(); await call(ok.supabase)   // works when nothing fails, so a refusal below is the fault's doing
  for (const table of tables) for (const f of READ_FAULTS) {
    const c = client((t, op) => (t === table && op === 'select' ? f : undefined))
    await assert.rejects(() => call(c.supabase), (e: Error) => /^Could not read /.test(e.message) && !e.message.includes('permission denied') && !e.message.includes('fetch'), `${what}: ${table} / ${f} must refuse`)
    const plain = (w: Write) => JSON.stringify(w, (k, v) => (k === 'updated_at' ? undefined : v)), wrote = c.writes.filter((w) => !ok.writes.some((o) => plain(o) === plain(w)))
    assert.deepEqual(wrote, [], `${what}: ${table} / ${f} must write nothing the undisturbed run would not write`)
  }
}

test('RE-01 closed months: a failed read is never "open"', async () => {
  assert.equal(await Q.isPeriodFinancialStatementLocked(client().supabase, 'apt', 'sep'), true); assert.equal(await Q.isPeriodFinancialStatementLocked(client().supabase, 'apt', 'oct'), false)
  assert.equal(await Q.isCalendarMonthFinancialStatementLocked(client().supabase, 'apt', '2026-09-01'), true); assert.equal(await Q.isCalendarMonthFinancialStatementLocked(client().supabase, 'apt', '2026-10-01'), false)
  await refuses('period lock', ['living_financial_statements'], (s) => Q.isPeriodFinancialStatementLocked(s, 'apt', 'sep'))
  await refuses('month lock', ['living_financial_statements', 'living_maintenance_months'], (s) => Q.isCalendarMonthFinancialStatementLocked(s, 'apt', '2026-09-01'))
})

test('RE-02 publishing: any failed check stops before the database is asked to publish', async () => {
  const now = client(); const good = await publishCurrentPeriod({ supabase: now.supabase, apartment: A, userId: 'u' }); assert.ok(good.ok && now.rpcs.length === 1)
  for (const table of ['living_maintenance_months', 'living_financial_statements', 'living_flats', 'living_water_readings']) for (const f of READ_FAULTS) {
    const c = client((t) => (t === table ? f : undefined)), r = await publishCurrentPeriod({ supabase: c.supabase, apartment: A, userId: 'u' })
    assert.ok(!r.ok && r.error.code === 'internal' && /Nothing was changed/.test(r.error.message), `${table} / ${f}`); assert.deepEqual([c.rpcs, c.writes], [[], []], `${table} / ${f}`)
  }
})

test('RE-03 water: no figure is worked out, stored or frozen from a failed read', async () => {
  const c = client(); const gap = await Q.getIncomingGap(c.supabase, 'apt', '2026-10-01')
  assert.ok(gap !== 0); assert.equal(c.db.living_water_supply_costs[1].carried_gap, gap)
  await refuses('carried cost', ['living_water_supply_costs', 'living_tanker_rates', 'living_tanker_rate_states', 'living_water_readings'], (s) => Q.getIncomingGap(s, 'apt', '2026-10-01'))
  await refuses('consumption', ['living_water_readings'], (s) => Q.getTotalConsumptionForMonth(s, 'apt', '2026-09-01'))
  await refuses('rate', ['living_water_supply_costs', 'living_tanker_rates', 'living_tanker_rate_states', 'living_water_readings'], (s) => Q.getCombinedWaterRate(s, 'apt', '2026-10-01'))
  const m = client(); await Q.getMeteredWaterCharge(m.supabase, A, flat('101'), '2026-09-01')
  assert.ok(m.writes.some((w) => w.table === 'living_water_bill_snapshots' && (w.values as Row).billing_method === 'slab'), 'the undisturbed run stores the slab charge')
  await refuses('past month charge', ['living_water_readings', 'living_water_bill_snapshots', 'living_slab_configs', 'living_water_supply_costs', 'living_tanker_rates', 'living_tanker_rate_states'], (s) => Q.getMeteredWaterCharge(s, A, flat('101'), '2026-09-01'))
})

test('RE-04 statements: no totals from a failed read', async () => {
  const [st] = await Q.computeFinancialStatements(client().supabase, A)
  assert.deepEqual([st.openingBalance, st.collections, st.expenses, st.closingBalance], [1000, 5100, 1000, 5600])
  assert.deepEqual([st.paidFromAccount, st.paidByResidents, st.repaidInCash, st.repaidOnBills, st.owedToResidents], [400, 600, 100, 50, 450])
  await assert.rejects(() => Q.computeFinancialStatements(client((t) => (t === 'living_cash_position' ? 'no rows' : undefined)).supabase, A), /^Error: Could not read|Could not read/)
  await refuses('statement', ['living_cash_position', 'living_maintenance_months', 'living_flats', 'living_payments', 'living_expenses', 'living_reimbursement_settlements', 'living_flat_ledger', 'living_water_readings', 'living_period_bill_basis', 'living_tanker_rate_states'], (s) => Q.computeFinancialStatements(s, A))
  await refuses('published statements', ['living_financial_statements', 'living_statement_details'], (s) => Q.getPublishedStatements(s, 'apt'))
})

test('RE-05 starting a month: dues, advances and instalments come complete or not at all', async () => {
  const tables = ['living_flats', 'living_flat_ledger', 'living_payments', 'living_reimbursement_settlements', 'living_water_readings', 'living_period_bill_basis']
  await refuses('previous due', tables, (s) => Q.getPreviousDueSuggestion(s, A, flat('102'), period('sep')))
  await refuses('advance left', tables, (s) => Q.getAdvanceCarryForwardSuggestion(s, A, flat('101'), period('sep')))
  await refuses('instalments', ['living_expenses'], (s) => getCarryForwardExpenses(s, 'apt'))
  await refuses('current period', ['living_maintenance_months'], (s) => Q.getCurrentMaintenancePeriod(s, 'apt'))
  const list = await Q.computeCarryForward(client().supabase, A, period('sep'))
  assert.deepEqual(list.map((x) => x.flat), ['f101', 'f102', 'f103'], 'every billed flat is in the list, also with zeros'); assert.ok(list[0].advance > 0 && list[1].previous_due > 0)
  await refuses('the whole list', tables, (s) => Q.computeCarryForward(s, A, period('sep')))
})

test('RE-06 expenses: reimbursements and use of a category are never "none" after a failed read', async () => {
  await refuses('expense', ['living_expenses'], (s) => Q.getExpenseById(s, 'apt', 'e2'))
  await refuses('reimbursement detail', ['living_expenses', 'living_reimbursement_settlements'], (s) => Q.getReimbursementDetailForExpense(s, 'e2'))
  await refuses('category use', ['living_expenses'], (s) => Q.countExpensesUsingCategory(s, 'apt', 'Lift'))
  await refuses('already taken over', ['living_expenses'], (s) => Q.getExistingSourceRefs(s, 'sep'))
})

test('RE-03 and RE-04, lists on the home page: a failed read is an error, never "no disputes", "no faulty meters" or "no activity"', async () => {
  const set = (c: ReturnType<typeof client>) => { c.db.living_water_readings[1] = { ...c.db.living_water_readings[1], flagged: true, dispute: { status: 'open' }, flat: flat('101') }; for (const p of c.db.living_payments) p.flat = flat('101'); for (const e of c.db.living_expenses) e.created_at = '2026-09-11'; return c }
  const ok = set(client()).supabase
  assert.deepEqual([(await Q.getOpenDisputes(ok, 'apt')).length, (await Q.getFlaggedReadings(ok, 'apt')).length, (await Q.getRecentActivity(ok, 'apt')).length], [1, 1, 4])
  for (const [call, tables] of [[Q.getOpenDisputes, ['living_water_readings']], [Q.getFlaggedReadings, ['living_water_readings']], [Q.getRecentActivity, ['living_payments', 'living_expenses']]] as const)
    for (const table of tables) for (const f of READ_FAULTS) await assert.rejects(() => call(set(client((t) => (t === table ? f : undefined))).supabase, 'apt'), /^LivingReadError: Could not read /, `${call.name}: ${table} / ${f}`)
})

test('incomplete answers: a list cut short by the service is completed, or refused when the rest cannot be read', async () => {
  const whole = await Q.getTotalConsumptionForMonth(client().supabase, 'apt', '2026-09-01'); assert.equal(whole, 15000)
  assert.equal(await Q.getTotalConsumptionForMonth(client(() => 'cut').supabase, 'apt', '2026-09-01'), whole)
  assert.equal((await Q.getFlats(client(() => 'cut').supabase, 'apt')).length, 3)
  assert.equal((await Q.getReadingMonths(client(() => 'cut').supabase, 'apt')).length, 3)
  let n = 0; await assert.rejects(() => Q.getTotalConsumptionForMonth(client(() => (n++ === 0 ? 'cut' : 'timeout')).supabase, 'apt', '2026-09-01'), /Could not read/)
})

test('RE-17 water correction: refused or ineffective is an error, never "saved"', async () => {
  const call = (s: SupabaseClient) => Q.setWaterChargeAdjustment(s, 'apt', 'f101', '2026-09-01', -10, 'leak', 'u')
  const ok = client(); await call(ok.supabase); assert.ok(ok.writes.some((w) => (w.values as Row).manual_adjustment === -10))
  for (const f of ['outage', 'timeout', 'denied', 'no rows'] as const) await assert.rejects(() => call(client((t, op) => (t === 'living_water_bill_snapshots' && op === 'upsert' ? f : undefined)).supabase), /^\w*Error: Could not save|^LivingWriteError|Could not save/, f)
})

test('RE-17 advance line: each of its three writes is checked; the others are reported by flat', async () => {
  const run = (f: Fault | undefined, op: string, prep?: (db: Record<string, Row[]>) => void) => { const c = client((t, o) => (t === 'living_payments' && o === op ? f : undefined)); prep?.(c.db); return { c, p: Q.syncAdvanceApplicationPayment(c.supabase, A, flat('101'), period('sep'), 'u') } }
  const line = (c: { db: Record<string, Row[]> }) => c.db.living_payments.filter((p) => p.flat_id === 'f101' && p.method === 'advance')
  const upd = run(undefined, 'update'); await upd.p; assert.equal(line(upd.c).length, 1); assert.equal(line(upd.c)[0].amount, 900)
  const none = (db: Record<string, Row[]>) => { db.living_payments = db.living_payments.filter((p) => p.method !== 'advance') }, unused = (db: Record<string, Row[]>) => { db.living_flat_ledger[0].advance_payment = 0 }
  for (const f of ['outage', 'timeout', 'denied', 'no rows'] as const) {
    await assert.rejects(run(f, 'update').p, /Could not save/, 'update ' + f); await assert.rejects(run(f, 'insert', none).p, /Could not save/, 'insert ' + f); await assert.rejects(run(f, 'delete', unused).p, /Could not save/, 'delete ' + f)
  }
  for (const f of READ_FAULTS) { const r = run(f, 'select'); await assert.rejects(r.p, /Could not read/); assert.deepEqual(r.c.writes.filter((w) => w.table === 'living_payments'), [], 'RE-07: no second line after a failed read') }
  const twice = run(undefined, 'x', (db) => { db.living_payments.push({ ...db.living_payments[2], id: 'p9' }) }); await twice.p; assert.equal(line(twice.c).length, 1, 'a second line left by the old fault is removed')
  const c = client((t, op, nth) => (t === 'living_payments' && op !== 'select' && nth > 0 ? 'denied' : undefined))
  assert.deepEqual(await Q.refreshAdvanceLines(c.supabase, A, [flat('101'), flat('103')], period('sep'), 'u'), ['101'])
})

test('RE-17 automatic bill adjustment: a failed save stops the calculation; a closed month or a reader without the right keeps the recorded amount', async () => {
  const call = (f?: Fault, code?: string) => { const c = client((t, op) => (t === 'living_reimbursement_settlements' && op === 'update' ? f : undefined)); if (code) { const from = c.supabase.from.bind(c.supabase); (c.supabase as { from: unknown }).from = (t: string) => { const q = from(t) as unknown as Record<string, unknown>; if (t === 'living_reimbursement_settlements') q.update = () => ({ eq: async () => ({ data: null, error: { code, message: 'x' } }) }); return q } } c.db.living_financial_statements = []; return Q.computeBillForFlat(c.supabase, A, flat('102'), '2026-09-01', { maintenanceMonth: period('sep') }) }
  const right = await call(); assert.equal(right.reimbursement_credit, 500, 'the 600 expense less 100 cash, capped at what is owed')
  for (const f of ['outage', 'timeout'] as const) await assert.rejects(() => call(f), /Could not save/, f)
  assert.equal((await call('denied')).reimbursement_credit, 500, 'a resident sees the right figure without storing it')
  assert.equal((await call(undefined, '55000')).reimbursement_credit, 50, 'closed in the meantime: what was recorded stands')
})

test('RE-17 stored copies (carried cost, water charge): a failed save changes nothing and invents nothing; the figure shown stays right', async () => {
  const right = await Q.getIncomingGap(client().supabase, 'apt', '2026-10-01')
  for (const f of ['outage', 'denied', 'no rows'] as const) { const c = client((_t, op) => (op === 'update' || op === 'upsert' ? f : undefined)); assert.equal(await Q.getIncomingGap(c.supabase, 'apt', '2026-10-01'), right); assert.equal(c.db.living_water_supply_costs[1].carried_gap, null) }
})

test('RE-17 publishing: a lost answer is looked up, a line that could not be refreshed is reported and never turns a publication into a failure', async () => {
  const lost = { data: null, error: { code: '', message: 'fetch failed' } }
  const went = client(undefined, () => { went.db.living_maintenance_months[1].status = 'published'; return lost }); let r = await publishCurrentPeriod({ supabase: went.supabase, apartment: A, userId: 'u' }); assert.ok(r.ok && r.value.result === 'published')
  const not = client(undefined, () => lost); r = await publishCurrentPeriod({ supabase: not.supabase, apartment: A, userId: 'u' }); assert.ok(!r.ok && /Nothing was changed/.test(r.error.message)); assert.deepEqual(not.writes, [])
  let down = false; const dark = client(() => (down ? 'outage' : undefined), () => { down = true; return lost }); r = await publishCurrentPeriod({ supabase: dark.supabase, apartment: A, userId: 'u' }); assert.ok(!r.ok && /could not be confirmed/.test(r.error.message) && !/Nothing was changed/.test(r.error.message))
  let after = false; const part = client((t) => (after && t === 'living_payments' ? 'timeout' : undefined), () => { after = true; return { data: { result: 'published' }, error: null } }); r = await publishCurrentPeriod({ supabase: part.supabase, apartment: A, userId: 'u' })
  assert.ok(r.ok); if (r.ok) assert.deepEqual(r.value.advanceLinesNotRefreshed, ['101', '102', '103'])
  const guard = client(undefined, () => ({ data: null, error: { code: '55000', message: 'water readings are missing or incomplete for: 102, 103' } })); r = await publishCurrentPeriod({ supabase: guard.supabase, apartment: A, userId: 'u' })
  assert.ok(!r.ok && r.error.reason === 'water_readings_missing'); if (!r.ok) assert.deepEqual(r.error.details?.flats, ['102', '103'])
})

test('RV-02: a rate that was never entered, a rate of 0 and a rate that could not be read are three different answers', async () => {
  const supply = (over: Row) => ({ ...records().living_water_supply_costs[1], ...over }) as unknown as Parameters<typeof Q.getRatesForSupply>[3]
  const state = (p: string, g: string) => [{ rate_id: 't', apartment_id: 'apt', private_state: p, government_state: g }]
  const ask = (states: Row[], over: Row = {}) => { const c = client(); c.db.living_tanker_rate_states = states; return Q.getRatesForSupply(c.supabase, 'apt', '2026-09-01', supply(over)) }
  assert.equal(await ask(state('not_set', 'entered')), null, 'private tankers are counted and have no rate')
  assert.ok(await ask(state('entered', 'not_set')), 'the missing group has no tankers')
  assert.equal(await ask(state('entered', 'not_set'), { govt_small_tanker_count: 1 }), null, 'a government tanker is counted and has no rate')
  const zero = client(); zero.db.living_tanker_rates[0].rate_small_5000l = 0; zero.db.living_tanker_rate_states = state('entered', 'entered')
  assert.equal((await Q.getRatesForSupply(zero.supabase, 'apt', '2026-09-01', supply({})))?.rate_small_5000l, 0, 'an entered 0 is a rate')
  await refuses('rates for the tankers', ['living_tanker_rates', 'living_tanker_rate_states'], (s) => Q.getRatesForSupply(s, 'apt', '2026-09-01', supply({})))
  const none = client(); none.db.living_tanker_rate_states = state('not_set', 'entered'); await Q.getIncomingGap(none.supabase, 'apt', '2026-10-01')
  assert.ok(!none.writes.some((w) => w.table === 'living_water_supply_costs'), 'no carried cost is stored from a month without rates')
})
