import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createExpense, expenseAction, mapDbError, publishPeriod, readView } from '../../src/lib/living/api/finance'
import { validateCreateExpense, validateExpenseAction, isIdempotencyKey } from '@nivenxa/validation'

// Fake of the caller's client: records calls, returns scripted data/errors. LOCAL MOCK: this proves the request validation, argument mapping and error mapping of the handler layer, NOT the database behaviour (see tests/db-real/living-business-test.cjs).
const APT = '11111111-1111-4111-8111-111111111111', EXP = '22222222-2222-4222-8222-222222222222', PER = '33333333-3333-4333-8333-333333333333', VEN = '44444444-4444-4444-8444-444444444444', FLAT = '55555555-5555-4555-8555-555555555555'
function fake(result: { data?: unknown; error?: { code?: string; message?: string } | null }) {
  const calls: { fn: string; args: Record<string, unknown> }[] = []; const queries: { table: string; filters: [string, unknown][] }[] = []
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return { data: result.data ?? null, error: result.error ?? null } },
    from: (table: string) => { const q = { table, filters: [] as [string, unknown][] }; queries.push(q); const b = { select: () => b, limit: () => b, eq: (c: string, v: unknown) => { q.filters.push([c, v]); return b }, then: (res: (v: unknown) => void) => res({ data: result.data ?? [], error: result.error ?? null }) }; return b },
  } as unknown as SupabaseClient
  return { client, calls, queries }
}
const TXN = '77777777-7777-4777-8777-777777777777'
const goodBody = { category: 'LIFT', description: 'Lift repair', amount: 20000, expenseDate: '2026-12-01', recognitionDate: '2026-12-01', funding: 'payable', vendorId: VEN }

test('database error codes map to stable API codes and reasons, never by message text; unknown codes do not leak database wording', () => {
  const t: [string, string, string][] = [['42501', 'forbidden', 'not_allowed'], ['28000', 'unauthenticated', 'not_allowed'], ['PT404', 'not_found', 'not_found'], ['22023', 'validation_failed', 'invalid_request'], ['23505', 'conflict', 'duplicate_or_idempotency_conflict'],
    ['55000', 'conflict', 'state_not_allowed'], ['23514', 'conflict', 'limit_exceeded'], ['40001', 'conflict', 'stale_calculation'], ['23P01', 'conflict', 'overlapping_record']]
  for (const [pg, code, reason] of t) { const e = mapDbError({ code: pg, message: 'forbidden unauthenticated' }); assert.equal(e.code, code, pg); assert.equal(e.reason, reason, pg) }
  const u = mapDbError({ code: 'XX000', message: 'relation "biz_expenses" does not exist at character 17' }); assert.equal(u.code, 'internal'); assert.ok(!/biz_expenses|character/.test(u.message))
  assert.equal(mapDbError(null).code, 'internal')
})
test('validateCreateExpense: accepts a good request and rejects each bad field with its name', () => {
  assert.ok(validateCreateExpense(goodBody).ok)
  const bads: [Record<string, unknown>, string][] = [[{ ...goodBody, category: 'lift' }, 'category'], [{ ...goodBody, description: '' }, 'description'], [{ ...goodBody, amount: 0 }, 'amount'], [{ ...goodBody, amount: 10.005 }, 'amount'], [{ ...goodBody, expenseDate: '2026-13-40' }, 'expenseDate'],
    [{ ...goodBody, funding: 'gold' }, 'funding'], [{ ...goodBody, vendorId: undefined }, 'vendorId'], [{ ...goodBody, funding: 'resident', vendorId: undefined }, 'paidByFlatId'], [{ ...goodBody, paidByFlatId: FLAT }, 'paidByFlatId'], [{ ...goodBody, treatment: 'weird' }, 'treatment']]
  for (const [b, f] of bads) { const r = validateCreateExpense(b); assert.ok(!r.ok && r.field === f, JSON.stringify([f, r])) }
  assert.ok(!validateCreateExpense(null).ok && !validateCreateExpense([]).ok)
  assert.ok(validateCreateExpense({ ...goodBody, funding: 'resident', vendorId: undefined, paidByFlatId: FLAT }).ok)
})
test('validateExpenseAction: reject and void need a reason; decide-recovery needs none|recover; dates are checked', () => {
  assert.ok(!validateExpenseAction('reject', {}).ok && !validateExpenseAction('void', { reason: 'x' }).ok && validateExpenseAction('reject', { reason: 'no invoice' }).ok)
  assert.ok(!validateExpenseAction('decide-recovery', { decision: 'maybe' }).ok && validateExpenseAction('decide-recovery', { decision: 'recover' }).ok && validateExpenseAction('approve', undefined).ok)
  assert.ok(!validateExpenseAction('void', { reason: 'duplicate', date: '2026-02-31x' }).ok)
  assert.ok(isIdempotencyKey('publish-2027-01') && !isIdempotencyKey('short') && !isIdempotencyKey('has space in it') && !isIdempotencyKey(null))
})
test('createExpense: maps the request to ONE database function call through the caller\'s client and returns the new id; invalid requests never reach the database', async () => {
  const f = fake({ data: EXP }); const r = await createExpense(f.client, APT, goodBody)
  assert.ok(r.ok && r.value.id === EXP); assert.equal(f.calls.length, 1); assert.equal(f.calls[0].fn, 'biz_create_expense')
  assert.deepEqual(f.calls[0].args, { p_apartment: APT, p_category: 'LIFT', p_party: VEN, p_vendor_name: null, p_description: 'Lift repair', p_amount: 20000, p_expense_date: '2026-12-01', p_recognition_date: '2026-12-01', p_treatment: null, p_funding: 'payable', p_paid_by_flat: null, p_fund: null })
  const g = fake({}); const bad = await createExpense(g.client, APT, { ...goodBody, amount: -1 }); assert.ok(!bad.ok && bad.error.code === 'validation_failed'); assert.equal(g.calls.length, 0)
  const bad2 = await createExpense(g.client, 'not-a-uuid', goodBody); assert.ok(!bad2.ok && bad2.error.code === 'validation_failed'); assert.equal(g.calls.length, 0)
})
test('createExpense: a database refusal (not a member) is returned as forbidden, not as an internal error', async () => {
  const r = await createExpense(fake({ error: { code: '42501', message: 'not allowed' } }).client, APT, goodBody); assert.ok(!r.ok && r.error.code === 'forbidden' && r.error.reason === 'not_allowed')
})
test('expenseAction: each action calls exactly the matching database function; arguments are the validated ones; unknown actions are not_found', async () => {
  const cases: [string, unknown, string, Record<string, unknown>][] = [
    ['submit', {}, 'biz_submit_expense', { p_expense: EXP }], ['approve', {}, 'biz_approve_expense', { p_expense: EXP }], ['reject', { reason: 'no invoice' }, 'biz_reject_expense', { p_expense: EXP, p_reason: 'no invoice' }],
    ['recognise', {}, 'biz_recognise_expense', { p_expense: EXP }], ['void', { reason: 'duplicate', date: '2026-12-06' }, 'biz_void_expense', { p_expense: EXP, p_reason: 'duplicate', p_date: '2026-12-06' }], ['decide-recovery', { decision: 'recover' }, 'biz_decide_recovery', { p_expense: EXP, p_decision: 'recover' }]]
  for (const [a, body, fn, args] of cases) { const f = fake({ data: null }); const r = await expenseAction(f.client, EXP, a, body); assert.ok(r.ok, a); assert.deepEqual(f.calls, [{ fn, args }], a) }
  const f = fake({}); const u = await expenseAction(f.client, EXP, 'delete', {}); assert.ok(!u.ok && u.error.code === 'not_found'); assert.equal(f.calls.length, 0)
  const m = await expenseAction(f.client, EXP, 'reject', {}); assert.ok(!m.ok && m.error.code === 'validation_failed'); assert.equal(f.calls.length, 0)
})
test('expenseAction: the transaction id and the replay flag from the database are passed through; a state refusal is a conflict', async () => {
  const r = await expenseAction(fake({ data: { txn_id: 'T1', replayed: true } }).client, EXP, 'recognise', {}); assert.ok(r.ok && r.value.transactionId === 'T1' && r.value.replayed === true)
  const c = await expenseAction(fake({ error: { code: '55000' } }).client, EXP, 'approve', {}); assert.ok(!c.ok && c.error.code === 'conflict' && c.error.reason === 'state_not_allowed')
})
test('publishPeriod: an Idempotency-Key is mandatory and nothing reaches the database without it; the key is passed through unchanged; the response is mapped', async () => {
  const f = fake({ data: { period_id: PER, regular_txn_id: 'R1', recovery_txn_id: null, total_billed: '27000.000', instalments_consumed: 1, replayed: false } })
  for (const k of [null, '', 'short', 'has space in it']) { const r = await publishPeriod(f.client, PER, k); assert.ok(!r.ok && r.error.code === 'validation_failed', String(k)) }
  assert.equal(f.calls.length, 0)
  const r = await publishPeriod(f.client, PER, 'publish-2027-01'); assert.ok(r.ok); assert.deepEqual(f.calls, [{ fn: 'biz_publish_period', args: { p_period: PER, p_key: 'publish-2027-01' } }])
  assert.deepEqual(r.ok && r.value, { periodId: PER, regularTransactionId: 'R1', recoveryTransactionId: null, totalBilled: 27000, instalmentsConsumed: 1, replayed: false })
  const s = await publishPeriod(fake({ error: { code: '40001' } }).client, PER, 'publish-2027-01'); assert.ok(!s.ok && s.error.reason === 'stale_calculation')
})
test('readView: reads only the named database view for the named apartment through the caller\'s client; a bad apartment id is refused before any query', async () => {
  const f = fake({ data: [{ a: 1 }] }); const r = await readView(f.client, 'expenditure', APT); assert.ok(r.ok && r.value.length === 1)
  assert.equal(f.queries[0].table, 'biz_v_common_expenditure'); assert.deepEqual(f.queries[0].filters, [['apartment_id', APT]])
  const c = fake({ data: [] }); await readView(c.client, 'contexts', null); assert.equal(c.queries[0].table, 'biz_v_my_contexts'); assert.deepEqual(c.queries[0].filters, [])
  const b = await readView(c.client, 'bills', 'x'); assert.ok(!b.ok && b.error.code === 'validation_failed'); assert.equal(c.queries.length, 1)
})

test('validateExpenseAction: pay needs a positive amount; schedule-recovery checks months, first cycle (first of a month), allocation and exempt flats', () => {
  assert.ok(!validateExpenseAction('pay', {}).ok && !validateExpenseAction('pay', { amount: 0 }).ok && !validateExpenseAction('pay', { amount: -5 }).ok && validateExpenseAction('pay', { amount: 250.5 }).ok)
  assert.ok(!validateExpenseAction('pay', { amount: 10, from: 'bank account' }).ok && validateExpenseAction('pay', { amount: 10, from: 'CASH' }).ok)
  assert.ok(validateExpenseAction('schedule-recovery', {}).ok && validateExpenseAction('schedule-recovery', { months: 6, firstCycle: '2027-03-01', allocation: 'area' }).ok)
  for (const b of [{ months: 0 }, { months: 1.5 }, { months: 121 }, { firstCycle: '2027-03-15' }, { allocation: 'random' }, { exemptFlatIds: ['x'] }]) assert.ok(!validateExpenseAction('schedule-recovery', b).ok, JSON.stringify(b))
})
test('expenseAction pay: refuses without an Idempotency-Key before reaching the database; with one it calls biz_pay_expense once with the key and a default BANK source', async () => {
  const { client, calls } = fake({ data: { payment_id: 'p', txn_id: TXN, replayed: false } })
  const miss = await expenseAction(client, EXP, 'pay', { amount: 100, date: '2027-01-15' }); assert.ok(!miss.ok && miss.error.code === 'validation_failed'); assert.equal(calls.length, 0)
  const ok = await expenseAction(client, EXP, 'pay', { amount: 100, date: '2027-01-15' }, 'pay-key-0001'); assert.ok(ok.ok && ok.value.transactionId === TXN)
  assert.deepEqual(calls.map((c) => c.fn), ['biz_pay_expense']); assert.equal(calls[0].args.p_key, 'pay-key-0001'); assert.equal(calls[0].args.p_from, 'BANK'); assert.equal(calls[0].args.p_amount, 100)
})
test('expenseAction schedule-recovery: one database call, returns the schedule id, sends no amounts (the database apportions)', async () => {
  const { client, calls } = fake({ data: '66666666-6666-4666-8666-666666666666' })
  const r = await expenseAction(client, EXP, 'schedule-recovery', { months: 4, firstCycle: '2027-03-01' }); assert.ok(r.ok && r.value.scheduleId === '66666666-6666-4666-8666-666666666666')
  assert.deepEqual(calls.map((c) => c.fn), ['biz_create_recovery_schedule']); assert.ok(!('p_total' in calls[0].args) && !('p_instalments' in calls[0].args)); assert.equal(calls[0].args.p_months, 4)
})
test('expenseAction (package 7l, resident claims): return, review-duplicate and update call exactly their database function; invalid requests never reach the database', async () => {
  const PREV = '33333333-3333-4333-8333-333333333333'
  const cases: [string, unknown, string, Record<string, unknown>][] = [
    ['return', { reason: 'the receipt is unreadable' }, 'biz_return_expense', { p_expense: EXP, p_reason: 'the receipt is unreadable' }],
    ['review-duplicate', { duplicateDecision: 'duplicate', reason: 'already paid to the vendor' }, 'biz_review_duplicate', { p_expense: EXP, p_decision: 'duplicate', p_reason: 'already paid to the vendor' }],
    ['update', { amount: 1750, description: '  Lift door  ', previousClaimId: PREV }, 'biz_update_expense_claim', { p_expense: EXP, p_amount: 1750, p_expense_date: null, p_category: null, p_vendor_name: null, p_description: 'Lift door', p_previous_claim: PREV }]]
  for (const [a, body, fn, args] of cases) { const f = fake({ data: null }); const r = await expenseAction(f.client, EXP, a, body); assert.ok(r.ok, a); assert.deepEqual(f.calls, [{ fn, args }], a) }
  for (const [a, body] of [['return', { reason: 'too short' }], ['review-duplicate', { reason: 'already paid to the vendor' }], ['review-duplicate', { duplicateDecision: 'maybe', reason: 'already paid to the vendor' }],
    ['update', {}], ['update', { amount: -5 }], ['update', { previousClaimId: 'nope' }], ['update', { expenseDate: '2026-02-31x' }]] as [string, unknown][]) {
    const f = fake({}); const r = await expenseAction(f.client, EXP, a, body); assert.ok(!r.ok && r.error.code === 'validation_failed', `${a} ${JSON.stringify(body)}`); assert.equal(f.calls.length, 0)
  }
})
