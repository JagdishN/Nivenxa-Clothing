import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SupabaseClient } from '@supabase/supabase-js'
import { OPERATIONS, validateOperation } from '@nivenxa/validation'
import { readiness, runOperation } from '../../src/lib/living/api/operations'

const APT = '11111111-1111-4111-8111-111111111111', PER = '33333333-3333-4333-8333-333333333333', MET = '44444444-4444-4444-8444-444444444444'
function fake(result: { data?: unknown; error?: { code?: string; message?: string } | null } = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = []
  const client = { rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return { data: result.data ?? null, error: result.error ?? null } } } as unknown as SupabaseClient
  return { client, calls }
}

test('registry: every operation names one database function, a scope, and has unique field keys and parameters', () => {
  for (const [name, op] of Object.entries(OPERATIONS)) {
    assert.match(op.fn, /^(biz|fnd)_[a-z0-9_]+$/, name); assert.ok(op.scope === 'apartment' || op.scope === 'period', name)
    assert.equal(new Set(op.fields.map((f) => f.key)).size, op.fields.length, name); assert.equal(new Set(op.fields.map((f) => f.param)).size, op.fields.length, name)
  }
})
test('validateOperation: required fields, month must be the first of a month, enums, positive amounts, estimates need a note', () => {
  assert.ok(!validateOperation('water/open-period', {}).ok)
  assert.ok(!validateOperation('water/open-period', { month: '2027-02-10' }).ok && validateOperation('water/open-period', { month: '2027-02-01' }).ok)
  assert.ok(!validateOperation('water/add-source', { kind: 'lake', name: 'x' }).ok && validateOperation('water/add-source', { kind: 'public_tanker', name: 'Gov tanker', capacity: 6000 }).ok)
  assert.ok(!validateOperation('water/add-source', { kind: 'private_tanker', name: 'x', capacity: 0 }).ok)
  assert.ok(!validateOperation('change/propose-water-rule', { effectiveFrom: '2027-02-01', method: 'rate', commonPolicy: 'absorb', reason: 'new rate agreed' }).ok && validateOperation('change/propose-water-rule', { effectiveFrom: '2027-02-01', method: 'rate', rate: 4.5, commonPolicy: 'absorb', reason: 'new rate agreed' }).ok)
  const est = validateOperation('water/enter-reading', { meterId: MET, month: '2027-02-01', closing: 12, date: '2027-02-28', estimated: true }); assert.ok(!est.ok && est.field === 'note')
  assert.ok(validateOperation('water/enter-reading', { meterId: MET, month: '2027-02-01', closing: 12, date: '2027-02-28', estimated: true, note: 'meter broken' }).ok)
  assert.ok(!validateOperation('period/adjust', { flatId: MET, direction: 'credit', amount: 0, reason: 'x' }).ok && !validateOperation('period/set-status', { status: 'draft' }).ok)
  assert.ok(!validateOperation('nope', {}).ok)
})
test('validateOperation: optional fields become null (or false for flags); charge parameters are gathered into p_params', () => {
  const v = validateOperation('water/enter-reading', { meterId: MET, month: '2027-02-01', closing: 12, date: '2027-02-28' }); assert.ok(v.ok)
  if (v.ok) { assert.equal(v.value.p_opening, null); assert.equal(v.value.p_estimated, false); assert.equal(v.value.p_note, null) }
  const c = validateOperation('period/set-charge', { description: 'Security', method: 'fixed', amountPerFlat: 500 }); assert.ok(c.ok); if (c.ok) assert.deepEqual(c.value.p_params, { amount_per_flat: 500 })
  const e = validateOperation('period/set-charge', { description: 'General', method: 'equal', total: 1000 }); assert.ok(e.ok); if (e.ok) assert.deepEqual(e.value.p_params, {})
})
test('runOperation: one database call through the caller client with the scope id; wrong scope, bad id and missing key never reach the database', async () => {
  const { client, calls } = fake({ data: 'new-id' })
  assert.ok((await runOperation(client, 'apartment', APT, 'water/open-period', { month: '2027-02-01' }, null)).ok)
  assert.deepEqual(calls.map((c) => c.fn), ['biz_create_water_period']); assert.equal(calls[0].args.p_apartment, APT); assert.equal(calls[0].args.p_month, '2027-02-01')
  const a = await runOperation(client, 'period', PER, 'water/open-period', { month: '2027-02-01' }, null); assert.ok(!a.ok && a.error.code === 'not_found')
  const b = await runOperation(client, 'apartment', 'not-a-uuid', 'water/open-period', { month: '2027-02-01' }, null); assert.ok(!b.ok && b.error.code === 'validation_failed')
  const k = await runOperation(client, 'period', PER, 'period/adjust', { flatId: MET, direction: 'credit', amount: 10, reason: 'fix' }, null); assert.ok(!k.ok && k.error.details?.field === 'Idempotency-Key')
  assert.equal(calls.length, 1)
  const ok = await runOperation(client, 'period', PER, 'period/adjust', { flatId: MET, direction: 'credit', amount: 10, reason: 'fix' }, 'adj-key-0001'); assert.ok(ok.ok); assert.equal(calls[1].args.p_key, 'adj-key-0001'); assert.equal(calls[1].args.p_period, PER)
})
test('runOperation: database refusals map to stable codes (readings missing is a validation refusal, not a server error)', async () => {
  const { client } = fake({ error: { code: '22023', message: 'water readings are missing for flat(s): 101' } })
  const r = await runOperation(client, 'period', PER, 'period/prepare-water', {}, null); assert.ok(!r.ok && r.error.code === 'validation_failed' && !/101/.test(r.error.message))
})
test('readiness: requires a first-of-month date and calls the matching database function', async () => {
  const { client, calls } = fake({ data: { ready: true, items: [] } })
  assert.ok(!(await readiness(client, 'water', APT, null)).ok && !(await readiness(client, 'water', APT, '2027-02-10')).ok); assert.equal(calls.length, 0)
  assert.ok((await readiness(client, 'maintenance', APT, '2027-02-01')).ok); assert.equal(calls[0].fn, 'biz_maintenance_readiness')
})

test('readView filters: a month (first day), a period id, a flat id and a status are accepted; anything else is refused before the query', async () => {
  const { readView } = await import('../../src/lib/living/api/finance')
  const seen: [string, unknown][] = []
  const b: Record<string, unknown> = {}
  Object.assign(b, { select: () => b, limit: () => b, eq: (c: string, v: unknown) => { seen.push([c, v]); return b }, then: (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res) })
  const client = { from: () => b } as unknown as SupabaseClient
  assert.ok((await readView(client, 'waterReadings', APT, { month: '2027-02-01' })).ok)
  assert.ok((await readView(client, 'billPreview', APT, { period_id: PER })).ok && (await readView(client, 'bills', APT, { status: 'published' })).ok)
  for (const f of [{ month: '2027-02-15' }, { month: 'x' }, { period_id: 'nope' }, { status: 'a b' }, { owner: 'x' }] as Record<string, string>[]) assert.ok(!(await readView(client, 'waterReadings', APT, f)).ok, JSON.stringify(f))
  assert.deepEqual(seen.filter(([c]) => c === 'month'), [['month', '2027-02-01']])
})

test('approval/set-policy: mode enum; threshold required for threshold and forbidden otherwise; reason required', () => {
  assert.ok(validateOperation('approval/set-policy', { mode: 'single', reason: 'small apartment' }).ok)
  assert.ok(validateOperation('approval/set-policy', { mode: 'threshold', threshold: 10000, reason: 'big spend needs two' }).ok)
  for (const b of [{ mode: 'threshold', reason: 'abc' }, { mode: 'single', threshold: 5, reason: 'abc' }, { mode: 'weird', reason: 'abc' }, { mode: 'single', reason: 'ab' }, { mode: 'threshold', threshold: 0, reason: 'abc' }, { mode: 'maker_checker' }]) assert.ok(!validateOperation('approval/set-policy', b).ok, JSON.stringify(b))
})

test('package 6 and 6d operations: the water tariff, the common-water choices and the maintenance policy are validated by shape; the database decides the rest', () => {
  const tariff = { effectiveFrom: '2027-01-01', method: 'slab', commonTreatment: 'recover', slabMode: 'progressive', slabs: [{ from: 0, to: 10, rate: 4 }, { from: 10, to: null, rate: 6 }], commonAllocation: 'equal', commonValuation: 'tariff', commonMeterMode: 'consolidated' }
  assert.ok(validateOperation('water/set-tariff', tariff).ok)
  assert.ok(!validateOperation('water/set-tariff', { ...tariff, commonMeterMode: undefined }).ok, 'the meter mode must be stated, never defaulted by the screen')
  assert.ok(!validateOperation('water/set-tariff', { ...tariff, slabs: [{ from: 0, to: 0, rate: 4 }] }).ok && !validateOperation('water/set-tariff', { ...tariff, slabs: [] }).ok)
  assert.ok(!validateOperation('water/set-tariff', { ...tariff, commonValuation: 'my_formula' }).ok, 'no user-defined formulas')
  const mp = validateOperation('water/map-meter', { meterId: MET, effectiveFrom: '2027-01-01', flatId: MET, reason: 'two meters, one flat', percentage: 50 }); assert.ok(mp.ok); if (mp.ok) assert.deepEqual(Object.keys(mp.value).sort(), ['p_effective_from', 'p_flat', 'p_meter', 'p_reason'])
  const pol = (o: Record<string, unknown>) => validateOperation('maintenance/set-policy', { effectiveFrom: '2027-04-01', ...o })
  assert.ok(pol({ method: 'rate_per_area', ratePerSqft: 3 }).ok && pol({ method: 'actual_expenses', allocation: 'area', expenseLagMonths: 1 }).ok && pol({ method: 'flat_type', flatTypeRates: { '2BHK': 2500, '3BHK': 3500 } }).ok)
  assert.ok(!pol({ method: 'budget' }).ok && !pol({ method: 'fixed', monthlyAmount: 0 }).ok && !pol({ method: 'actual_expenses', allocation: 'equal', expenseLagMonths: 2 }).ok && !pol({ method: 'flat_type', flatTypeRates: { '2BHK': -1 } }).ok && !pol({ method: 'flat_type', flatTypeRates: {} }).ok)
  assert.ok(!validateOperation('maintenance/preview-policy', { month: '2027-04-15' }).ok && validateOperation('maintenance/preview-policy', { month: '2027-04-01' }).ok)
  const rc = validateOperation('period/set-charge', { description: 'Maintenance at 3 per sq ft', method: 'rate_per_area', ratePerSqft: 3 }); assert.ok(rc.ok); if (rc.ok) assert.deepEqual(rc.value.p_params, { rate_per_sqft: 3 })
})

test('package 6g and 6h operations: due-date configuration, extension, responsibility, category funding and water-supply routing are validated by shape; the database decides the rest', () => {
  const cfg = (o: Record<string, unknown>) => validateOperation('billing/set-config', { effectiveFrom: '2027-04-01', maintenanceTiming: 'current', waterFixedTiming: 'current', ...o })
  assert.ok(cfg({ dueMode: 'days_after_publication', dueDays: 10 }).ok && cfg({ dueMode: 'fixed_day', dueDay: 31, minDaysAfterPublication: 5 }).ok)
  assert.ok(!cfg({ dueMode: 'whenever' }).ok && !cfg({ dueMode: 'fixed_day', dueDay: 32 }).ok && !cfg({ dueMode: 'days_after_publication', dueDays: 500 }).ok && !validateOperation('billing/set-config', { effectiveFrom: '2027-04-01', dueMode: 'fixed_day', dueDay: 5 }).ok, 'timing must be stated, never defaulted')
  assert.ok(validateOperation('period/open-supplementary', { month: '2028-01-01', reference: 'SUP-1', reason: 'special levy approved at the AGM', confirm: true }).ok && !validateOperation('period/open-supplementary', { month: '2028-01-01', reference: 'SUP-1', reason: 'x' }).ok && !validateOperation('period/open-supplementary', { month: '2028-01-01', reason: 'special levy', confirm: true }).ok, 'supplementary period needs month, reference, reason and confirmation')
  assert.ok(validateOperation('bill/extend-due-date', { billId: '11111111-1111-4111-8111-111111111111', newDueDate: '2028-02-20', reason: 'owner abroad', confirm: true }).ok && !validateOperation('bill/extend-due-date', { billId: '11111111-1111-4111-8111-111111111111', newDueDate: '2028-02-20', reason: 'owner abroad' }).ok && !validateOperation('bill/extend-due-date', { billId: 'x', newDueDate: '2028-02-20', reason: 'r', confirm: true }).ok, 'flat due-date extension needs bill, date, reason and confirmation')
  assert.ok(validateOperation('period/extend-due-date', { newDueDate: '2027-05-20', reason: 'festival week' }).ok && !validateOperation('period/extend-due-date', { newDueDate: '2027-05-20' }).ok && !validateOperation('period/extend-due-date', { newDueDate: 'soon', reason: 'x' }).ok)
  const EXP = '55555555-5555-4555-8555-555555555555', FLAT = '66666666-6666-4666-8666-666666666666'
  assert.ok(validateOperation('expense/set-responsibility', { expenseId: EXP, scope: 'flats', flatIds: [FLAT], reason: 'damage in this flat' }).ok && !validateOperation('expense/set-responsibility', { expenseId: EXP, scope: 'everyone' }).ok && !validateOperation('expense/set-responsibility', { expenseId: EXP, scope: 'flats', flatIds: ['not-a-uuid'] }).ok)
  assert.ok(validateOperation('expense/schedule-responsible', { expenseId: EXP, months: 12, firstCycle: '2027-05-01' }).ok && !validateOperation('expense/schedule-responsible', { expenseId: EXP, months: 1, firstCycle: '2027-05-01' }).ok && !validateOperation('expense/schedule-responsible', { expenseId: EXP, months: 25, firstCycle: '2027-05-01' }).ok)
  assert.ok(validateOperation('category/set-policy', { category: 'LIFT', effectiveFrom: '2027-05-01', fundKind: 'operating', recovery: 'pool', reason: 'ordinary upkeep' }).ok && !validateOperation('category/set-policy', { category: 'LIFT', effectiveFrom: '2027-05-01', fundKind: 'savings', recovery: 'pool', reason: 'x' }).ok && !validateOperation('category/set-policy', { category: 'LIFT', effectiveFrom: '2027-05-01', fundKind: 'operating', recovery: 'levy', reason: 'x' }).ok)
  assert.ok(validateOperation('water/set-supply-mode', { effectiveFrom: '2027-05-01', mode: 'maintenance_pool', reason: 'water is part of maintenance' }).ok && !validateOperation('water/set-supply-mode', { effectiveFrom: '2027-05-01', mode: 'free', reason: 'x' }).ok)
  assert.ok(!validateOperation('expense/override-recovery', { expenseId: EXP, decision: 'maybe' }).ok && validateOperation('expense/override-recovery', { expenseId: EXP, decision: 'none', reason: 'sponsor paid' }).ok)
})

test('service-period transition operations: preview needs the timing, a decision needs its reason and confirmation, the target month and instalments are optional', () => {
  assert.ok(validateOperation('billing/transition-preview', { effectiveFrom: '2028-02-01', maintenanceTiming: 'current', waterFixedTiming: 'arrears' }).ok && !validateOperation('billing/transition-preview', { effectiveFrom: '2028-02-01', maintenanceTiming: 'soon', waterFixedTiming: 'arrears' }).ok)
  const g = '11111111-1111-4111-8111-111111111111'
  assert.ok(validateOperation('billing/decide-service-gap', { gapId: g, decision: 'waive', reason: 'absorbed by the association', confirm: true }).ok)
  assert.ok(validateOperation('billing/decide-service-gap', { gapId: g, decision: 'spread', reason: 'agreed at the AGM', targetMonth: '2028-02-01', instalments: 3, confirm: true }).ok)
  assert.ok(!validateOperation('billing/decide-service-gap', { gapId: g, decision: 'forgive', reason: 'x', confirm: true }).ok && !validateOperation('billing/decide-service-gap', { gapId: g, decision: 'waive', reason: 'absorbed by the association' }).ok && !validateOperation('billing/decide-service-gap', { gapId: g, decision: 'spread', reason: 'agreed', instalments: 99, confirm: true }).ok)
})

test('approval lifecycle operations (6j): proposals carry a reason, decisions and applications need explicit confirmation, role lists are validated', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  assert.ok(validateOperation('change/propose-billing-config', { effectiveFrom: '2028-02-01', dueMode: 'days_after_publication', dueDays: 10, minDaysAfterPublication: 0, maintenanceTiming: 'current', waterFixedTiming: 'current', reason: 'agreed at the AGM' }).ok)
  assert.ok(!validateOperation('change/propose-billing-config', { effectiveFrom: '2028-02-01', dueMode: 'days_after_publication', dueDays: 10, maintenanceTiming: 'current', waterFixedTiming: 'current' }).ok, 'a reason is required')
  assert.ok(validateOperation('change/propose-approval-rule', { ruleClass: 'monetary', effectiveFrom: '2028-03-01', mode: 'threshold', thresholdAmount: 500, selfApproval: true, proposerRoles: ['admin'], deciderRoles: ['admin', 'secretary'], reason: 'a threshold of 500 agreed' }).ok)
  assert.ok(!validateOperation('change/propose-approval-rule', { ruleClass: 'monetary', effectiveFrom: '2028-03-01', mode: 'threshold', selfApproval: true, proposerRoles: [], deciderRoles: ['admin'], reason: 'empty proposer roles' }).ok && !validateOperation('change/propose-approval-rule', { ruleClass: 'other', effectiveFrom: '2028-03-01', mode: 'maker_checker', selfApproval: false, proposerRoles: ['admin'], deciderRoles: ['admin'], reason: 'unknown class' }).ok)
  assert.ok(validateOperation('change/decide', { requestId: id, approve: true, note: 'approved', confirm: true }).ok && !validateOperation('change/decide', { requestId: id, approve: true, note: 'approved' }).ok)
  assert.ok(validateOperation('change/apply', { requestId: id, confirm: true }).ok && !validateOperation('change/apply', { requestId: 'x', confirm: true }).ok && validateOperation('change/withdraw', { requestId: id, reason: 'not needed' }).ok)
})

test('budget operations (6l): lines are validated (categories, positive amounts, no duplicates), the method list has no budget method, outcomes name an enumerated outcome', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const base = { startMonth: '2026-04-01', months: 9, frequency: 'monthly', allocation: 'equal', lines: [{ category: 'SECURITY', amount: 22500 }, { category: 'MAINTENANCE_REPAIR', amount: 45000 }], changeReason: 'budget approved at the general meeting' }
  assert.ok(validateOperation('change/propose-budget', base).ok)
  assert.ok(!validateOperation('change/propose-budget', { ...base, lines: [{ category: 'SECURITY', amount: 1 }, { category: 'SECURITY', amount: 2 }] }).ok, 'duplicate categories')
  assert.ok(!validateOperation('change/propose-budget', { ...base, lines: [{ category: 'security', amount: 1 }] }).ok && !validateOperation('change/propose-budget', { ...base, lines: [{ category: 'SECURITY', amount: 0 }] }).ok && !validateOperation('change/propose-budget', { ...base, lines: [] }).ok)
  assert.ok(!validateOperation('change/propose-budget', { ...base, frequency: 'weekly' }).ok && !validateOperation('change/propose-budget', { ...base, months: 37 }).ok && !validateOperation('change/propose-budget', { ...base, allocation: 'flat_type' }).ok)
  assert.ok(!validateOperation('change/propose-maintenance-policy', { effectiveFrom: '2028-01-01', method: 'budget', changeReason: 'try the budget method directly' }).ok, 'the budget method is not a maintenance policy method')
  assert.ok(validateOperation('budget/record-reconciliation', { budgetId: id, windowStart: '2026-04-01' }).ok && !validateOperation('budget/record-reconciliation', { budgetId: id, windowStart: '2026-04-15' }).ok)
  assert.ok(validateOperation('change/propose-budget-outcome', { reconciliationId: id, outcome: 'carry_forward', amount: 0, reason: 'carry the surplus forward' }).ok && !validateOperation('change/propose-budget-outcome', { reconciliationId: id, outcome: 'refund', amount: 5, reason: 'not an offered outcome' }).ok)
})

test('bulk meter readings (6m): one to 500 flat rows of scalars, the commit flags are optional booleans, the slab editor payload (open-ended last slab as null) validates', () => {
  const rows = [{ serial: 'SN-1', closing: '18', date: '2027-04-30' }, { flat_no: '102', closing: 20, date: '2027-04-30', estimated: true, note: 'meter face cracked' }]
  const ok = validateOperation('water/bulk-readings', { month: '2027-04-01', rows })
  assert.ok(ok.ok); if (ok.ok) assert.deepEqual(Object.keys(ok.value).sort(), ['p_commit', 'p_confirm_warnings', 'p_month', 'p_rows'])
  assert.ok(validateOperation('water/bulk-readings', { month: '2027-04-01', rows, commit: true, confirmWarnings: true }).ok)
  assert.ok(!validateOperation('water/bulk-readings', { month: '2027-04-15', rows }).ok, 'a month starts on the first')
  assert.ok(!validateOperation('water/bulk-readings', { month: '2027-04-01', rows: [] }).ok && !validateOperation('water/bulk-readings', { month: '2027-04-01', rows: Array.from({ length: 501 }, () => ({ serial: 'x', closing: 1 })) }).ok)
  assert.ok(!validateOperation('water/bulk-readings', { month: '2027-04-01', rows: [{ serial: { nested: true } }] }).ok && !validateOperation('water/bulk-readings', { month: '2027-04-01', rows: [{ 'Bad Key': 1 }] }).ok && !validateOperation('water/bulk-readings', { month: '2027-04-01', rows: ['text'] }).ok)
  assert.ok(!validateOperation('water/bulk-readings', { month: '2027-04-01', rows, commit: 'yes' }).ok)
  assert.ok(validateOperation('change/propose-water-tariff', { effectiveFrom: '2027-05-01', method: 'slab', commonTreatment: 'not_applicable', slabMode: 'progressive', slabs: [{ from: 0, to: 15, rate: 4 }, { from: 15, to: null, rate: 8 }], commonAllocation: 'equal', commonValuation: 'tariff', commonMeterMode: 'consolidated', changeReason: 'slab revision' }).ok)
})

test('evidence, drafts and the broken-meter lifecycle (6n, 6o): the operations map to their one database function and validate their fields', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const rows = [{ serial: 'SN-1', closing: '18', date: '2027-04-30', item: id, reviewed: true, expected: '' }]
  const c = validateOperation('water/bulk-confirm', { month: '2027-04-01', rows }); assert.ok(c.ok); if (c.ok) assert.deepEqual(Object.keys(c.value).sort(), ['p_confirm_warnings', 'p_month', 'p_rows'])
  assert.ok(!validateOperation('water/bulk-confirm', { month: '2027-04-01', rows: [] }).ok)
  assert.ok(validateOperation('water/reading-draft-save', { month: '2027-04-01', rows, expectedVersion: 0 }).ok && !validateOperation('water/reading-draft-save', { month: '2027-04-01', rows, expectedVersion: -1 }).ok)
  assert.ok(validateOperation('water/reading-draft-discard', { month: '2027-04-01', expectedVersion: 2 }).ok)
  assert.ok(validateOperation('water/reading-photo-reject', { itemId: id, reason: 'not a meter' }).ok && !validateOperation('water/reading-photo-reject', { itemId: 'x' }).ok)
  const pol = { effectiveFrom: '2027-05-01', graceDays: 0, deadlineDays: 14, reminderDays: 7, escalation: [{ cycle: 1, multiplier: 1 }, { cycle: 2, multiplier: 2 }], maxMultiplier: 3, escalationEnabled: true, associationMayReplace: true, associationNoticeDays: 7 }
  assert.ok(validateOperation('meter-fault/set-policy', pol).ok && !validateOperation('meter-fault/set-policy', { ...pol, deadlineDays: 0 }).ok && !validateOperation('meter-fault/set-policy', { ...pol, reminderDays: 91 }).ok && !validateOperation('meter-fault/set-policy', { ...pol, escalation: [] }).ok)
  assert.ok(validateOperation('meter-fault/report', { meterId: id, reportedOn: '2027-04-05', reason: 'the dial is stuck' }).ok && !validateOperation('meter-fault/report', { meterId: id, reportedOn: '2027-04-05' }).ok)
  assert.ok(validateOperation('meter-fault/confirm', { faultId: id }).ok && validateOperation('meter-fault/confirm', { faultId: id, authorisedEstimate: 120, estimateReason: 'no earlier charge' }).ok)
  const rep = { faultId: id, newSerial: 'SN-1B', replacedOn: '2027-04-20', newInitial: 3, funding: 'association', purchaseCost: 300, installationCost: 50 }
  const r = validateOperation('meter-fault/replace', rep); assert.ok(r.ok); if (r.ok) assert.equal(r.value.p_funding, 'association')
  assert.ok(!validateOperation('meter-fault/replace', { ...rep, funding: 'tenant' }).ok && !validateOperation('meter-fault/replace', { faultId: id, newSerial: 'SN-1B' }).ok)
  assert.ok(validateOperation('meter-fault/verify-replacement', { replacementId: id, note: 'inspected on site' }).ok && !validateOperation('meter-fault/verify-replacement', { replacementId: id }).ok)
  assert.ok(validateOperation('meter-fault/authorise-recovery', { replacementId: id, note: 'policy and notice' }).ok && validateOperation('meter-fault/link-expense', { replacementId: id, expenseId: id }).ok && validateOperation('meter-fault/close', { faultId: id, reason: 'repaired' }).ok && validateOperation('meter-fault/run', {}).ok)
})

test('package 6p operations: month and step are validated, publishing the month needs an idempotency key, an authorised estimate needs a reason', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  assert.ok(validateOperation('billing/workspace', { month: '2026-04-01' }).ok && !validateOperation('billing/workspace', {}).ok && !validateOperation('billing/workspace', { month: 'April' }).ok)
  assert.ok(validateOperation('billing/step', { month: '2026-04-01', step: 'meter_readings', status: 'complete' }).ok && !validateOperation('billing/step', { month: '2026-04-01', step: 'review_publish', status: 'complete' }).ok && !validateOperation('billing/step', { month: '2026-04-01', step: 'water_supply', status: 'done' }).ok)
  assert.ok(validateOperation('billing/calculate', { month: '2026-04-01' }).ok && validateOperation('billing/calculate', { month: '2026-04-01', kind: 'water' }).ok && !validateOperation('billing/calculate', { month: '2026-04-01', kind: 'everything' }).ok)
  assert.equal(OPERATIONS['billing/publish-month'].keyParam, 'p_key')
  assert.ok(validateOperation('notification/mark', { source: 'fault', id, acknowledge: true }).ok && !validateOperation('notification/mark', { source: 'sms', id, acknowledge: true }).ok)
  assert.ok(validateOperation('utility-fault/report', { meterId: id, reportedOn: '2026-06-05', reason: 'pointer stuck' }).ok && !validateOperation('utility-fault/report', { meterId: id, reportedOn: '2026-06-05' }).ok)
  assert.ok(validateOperation('utility-fault/confirm', { faultId: id }).ok && validateOperation('utility-fault/confirm', { faultId: id, units: 50, note: 'based on tanker deliveries' }).ok && !validateOperation('utility-fault/confirm', { faultId: id, units: 50 }).ok && !validateOperation('utility-fault/confirm', { faultId: id, units: 50, note: 'short' }).ok)
  assert.ok(validateOperation('utility-fault/apply-estimate', { faultId: id, month: '2026-06-01' }).ok && validateOperation('utility-fault/replace', { faultId: id, newSerial: 'SN-2', on: '2026-07-02', oldFinal: 650, newOpening: 0, reason: 'stopped' }).ok)
})
test('packages 6y to 7a: governance, the independent reviewer and refundable deposits validate their inputs; deposit writes carry an idempotency key', () => {
  const id = '55555555-5555-4555-8555-555555555555'
  assert.ok(validateOperation('governance/request-change', { kind: 'grant_role', membershipId: id, role: 'treasurer', reason: 'new treasurer elected' }).ok)
  const noRole = validateOperation('governance/request-change', { kind: 'remove_role', membershipId: id, reason: 'stepped down' }); assert.ok(!noRole.ok && noRole.field === 'role')
  assert.ok(validateOperation('governance/request-change', { kind: 'revoke_membership', membershipId: id, reason: 'moved out' }).ok)
  assert.ok(!validateOperation('governance/request-change', { kind: 'make_owner', membershipId: id, role: 'admin', reason: 'x' }).ok)
  const shortWhy = validateOperation('governance/request-recovery', { reason: 'gone' }); assert.ok(!shortWhy.ok && shortWhy.field === 'reason')
  assert.ok(validateOperation('governance/request-recovery', { reason: 'the treasurer resigned and left the building' }).ok)
  assert.ok(validateOperation('opening/invite-reviewer', { batchId: id, name: 'R. Iyer', capacity: 'accountant', email: 'reviewer@example.com', days: 14, authorisedBy: 'Committee resolution 12 Oct', independent: true }).ok)
  assert.ok(!validateOperation('opening/invite-reviewer', { batchId: id, name: 'R. Iyer', capacity: 'accountant', email: 'not-an-email' }).ok)
  assert.ok(!validateOperation('opening/invite-reviewer', { batchId: id, name: 'R. Iyer', capacity: 'accountant', email: 'reviewer@example.com', authorisedBy: 'Committee resolution 12 Oct', independent: false }).ok, 'independence must be confirmed')
  assert.ok(!validateOperation('opening/invite-reviewer', { batchId: id, name: 'R. Iyer', capacity: 'accountant', email: 'reviewer@example.com', independent: true }).ok, 'who authorised the reviewer is required')
  assert.ok(validateOperation('advance/transfer', { date: '2026-12-01', fromFlatId: id, toFlatId: '22222222-2222-4222-8222-222222222222', amount: 200, reason: 'Owner moved flats', consent: 'written', consentReference: 'Letter of 3 Oct' }).ok)
  assert.ok(!validateOperation('advance/transfer', { date: '2026-12-01', fromFlatId: id, toFlatId: id, amount: 200, reason: 'Owner moved flats' }).ok, 'two different flats')
  assert.ok(!validateOperation('advance/transfer', { date: '2026-12-01', fromFlatId: id, toFlatId: '22222222-2222-4222-8222-222222222222', amount: 0, reason: 'Owner moved flats' }).ok, 'positive amount')
  assert.ok(!validateOperation('governance/object-recovery', { requestId: id, note: 'no' }).ok, 'objection needs a reason')
  assert.ok(validateOperation('governance/confirm-recovery', { requestId: id, approve: true, note: 'Checked the resignation letter' }).ok)
  assert.ok(!validateOperation('opening/invite-reviewer', { batchId: id, name: 'R. Iyer', capacity: 'friend', email: 'reviewer@example.com' }).ok)
  assert.ok(!validateOperation('opening/invite-reviewer', { batchId: id, name: 'R. Iyer', capacity: 'owner', email: 'reviewer@example.com', days: 31 }).ok)
  assert.ok(!validateOperation('review/decide', { batchId: id, approve: true, note: 'ok' }).ok && validateOperation('review/decide', { batchId: id, approve: true, note: 'matched every balance to the bank statement', confirm: true }).ok)
  const dep = { date: '2026-12-01', purpose: 'RENOVATION', amount: 5000, into: 'BANK', method: 'upi', payerName: 'Flat 101 owner', description: 'kitchen renovation deposit' }
  assert.ok(validateOperation('deposit/collect', dep).ok && !validateOperation('deposit/collect', { ...dep, amount: 0 }).ok && !validateOperation('deposit/collect', { ...dep, into: 'WALLET' }).ok)
  assert.ok(!validateOperation('deposit/deduct', { depositId: id, date: '2026-12-01', amount: 100, reason: 'damage' }).ok)
  assert.ok(!validateOperation('deposit/add-purpose', { code: 'bad code', name: 'x' }).ok && validateOperation('deposit/add-purpose', { code: 'CLUBHOUSE', name: 'Clubhouse booking' }).ok)
  for (const k of ['deposit/collect', 'deposit/refund', 'deposit/deduct']) assert.equal(OPERATIONS[k].keyParam, 'p_key', k)
  assert.ok(validateOperation('opening/add', { batchId: id, kind: 'deposit', label: 'Renovation deposit, flat 101', amount: 5000, evidence: 'register page 4', party: 'Flat 101 owner', detail: { purpose: 'RENOVATION' } }).ok)
})
test('packages 7d to 7f: financial requests, exceptional recovery, automatic adjustment and late charges validate their inputs', () => {
  const id = '55555555-5555-4555-8555-555555555555'
  assert.ok(!validateOperation('financial-request/decide', { requestId: id, approve: false }).ok, 'a rejection says why')
  assert.ok(validateOperation('financial-request/decide', { requestId: id, approve: true }).ok)
  assert.ok(!validateOperation('governance/request-recovery-exceptional', { reason: 'the treasurer resigned and left', basis: 'new' }).ok, 'the exceptional route is explained')
  assert.ok(validateOperation('governance/request-recovery-exceptional', { reason: 'the treasurer resigned and left', basis: 'the apartment registered last week' }).ok)
  assert.ok(!validateOperation('governance/resolve-objection', { objectionId: id, note: 'resolved at the meeting' }).ok, 'evidence is required')
  assert.ok(validateOperation('governance/resolve-objection', { objectionId: id, note: 'resolved at the meeting', evidence: 'Minutes 3 Dec' }).ok)
  assert.ok(!validateOperation('governance/confirm-recovery-exceptional', { requestId: id, approve: true, note: 'Checked the resignation letter' }).ok, 'approval names the authority')
  assert.ok(validateOperation('governance/confirm-recovery-exceptional', { requestId: id, approve: true, note: 'Checked the resignation letter', authority: 'Minutes 3 Dec' }).ok)
  assert.ok(validateOperation('adjustment/propose-policy', { from: '2027-01-01', enabled: true, priority: 'reimbursement_first', reason: 'committee decision' }).ok)
  assert.ok(!validateOperation('adjustment/propose-policy', { from: '2027-01-15', enabled: true, priority: 'reimbursement_first', reason: 'committee decision' }).ok, 'a month')
  assert.ok(!validateOperation('adjustment/reimbursement-mode', { expenseId: id, mode: 'cash', reason: 'asked' }).ok)
  const late = { from: '2027-01-01', enabled: true, type: 'percentage', rate: 2, frequency: 'monthly', graceDays: 15, cap: 500, reason: 'AGM decision' }
  assert.ok(validateOperation('late-charge/propose-policy', late).ok)
  assert.ok(!validateOperation('late-charge/propose-policy', { ...late, cap: undefined }).ok, 'monthly needs a cap')
  assert.ok(!validateOperation('late-charge/propose-policy', { ...late, rate: undefined }).ok, 'no default rate')
  assert.ok(!validateOperation('late-charge/propose-policy', { ...late, rate: 150 }).ok, 'percentage at most 100')
  assert.ok(!validateOperation('late-charge/propose-policy', { ...late, graceDays: 61 }).ok, 'grace at most 60 days')
  assert.ok(validateOperation('late-charge/propose-policy', { from: '2027-01-01', enabled: false, reason: 'switch off' }).ok, 'switching off needs no rate')
  for (const k of ['late-charge/waive', 'late-charge/reverse']) assert.equal(OPERATIONS[k].keyParam, 'p_key', k)
  assert.ok(!validateOperation('late-charge/waive', { chargeId: id, amount: 0, reason: 'goodwill' }).ok)
})
