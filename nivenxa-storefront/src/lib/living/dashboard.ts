// What the Living home pages show, chosen from rows of the authoritative views. Nothing here adds up money: every amount is a value the database already
// calculated (biz_v_flat_money_summary, biz_v_bill_adjustments, biz_v_resident_payments, biz_v_apartment_dashboard, billing/workspace). These functions only pick
// which rows and lines to show and in what order, so they can be tested without a database or a browser (tests/unit/living-dashboard.test.ts).
import type { SetupCheck } from './onboarding'

export type Row = Record<string, unknown>
const num = (x: unknown) => Number(x ?? 0)
const month7 = (x: unknown) => (x ? String(x).slice(0, 7) : '')

export interface AdjustmentLine { id: string; month: string; source: 'advance' | 'reimbursement'; opening: number; amount: number; closing: number; detail: string; reversed: boolean; createdAt: string }
export interface ResidentModel {
  flatNo: string
  payable: number
  status: { kind: 'overdue'; n: number } | { kind: 'due'; date: string } | { kind: 'none' }
  current: null | { month: string; billed: number; paidOrAdjusted: number; stillDue: number; adjustments: AdjustmentLine[] }
  previous: null | { amount: number; bills: number }
  other: number | null
  late: number | null
  held: { key: 'advanceLeft' | 'reimbLeft' | 'deposits' | 'unapplied'; amount: number }[]
  adjustments: AdjustmentLine[]
  payments: { id: string; date: string; amount: number; reversed: boolean }[]
  totalConfirmed: number
  lastPayment: null | { amount: number; date: string }
  receipt: null | { id: string; no: string }
}

export function adjustmentLines(rows: Row[]): AdjustmentLine[] {
  return rows
    .map((r) => ({ id: String(r.adjustment_id), month: month7(r.billing_month), source: r.source === 'reimbursement' ? 'reimbursement' as const : 'advance' as const, opening: num(r.opening_balance), amount: num(r.amount), closing: num(r.closing_balance), detail: String(r.expense_description ?? ''), reversed: r.reversed === true, createdAt: String(r.created_at ?? '') }))
    .sort((a, b) => b.month.localeCompare(a.month) || b.createdAt.localeCompare(a.createdAt))
}

/** The resident's home: one summary row for the flat, its adjustment rows and its payment rows. */
export function residentModel(s: Row, adjustmentRows: Row[], paymentRows: Row[]): ResidentModel {
  const adjustments = adjustmentLines(adjustmentRows)
  const cm = month7(s.current_month)
  const overdue = num(s.overdue_bills)
  const held: ResidentModel['held'] = ([['advanceLeft', s.advance_available], ['reimbLeft', s.owed_to_flat], ['deposits', s.deposits_held], ['unapplied', s.unapplied_money]] as const)
    .map(([key, v]) => ({ key, amount: num(v) }))
    .filter((x) => x.amount > 0)
  return {
    flatNo: String(s.flat_no ?? ''),
    payable: num(s.total_outstanding),
    status: overdue > 0 ? { kind: 'overdue', n: overdue } : s.current_due_date && num(s.total_outstanding) > 0 ? { kind: 'due', date: String(s.current_due_date).slice(0, 10) } : { kind: 'none' },
    current: cm ? { month: cm, billed: num(s.current_billed), paidOrAdjusted: num(s.current_paid), stillDue: num(s.current_outstanding), adjustments: adjustments.filter((a) => a.month === cm && !a.reversed) } : null,
    previous: num(s.previous_outstanding) !== 0 ? { amount: num(s.previous_outstanding), bills: num(s.previous_bills_unpaid) } : null,
    other: num(s.other_outstanding) !== 0 ? num(s.other_outstanding) : null,
    late: s.late_charges_in_use && num(s.late_charges) !== 0 ? num(s.late_charges) : null,
    held,
    adjustments: adjustments.slice(0, 12),
    // Adjustments appear in the payment history as payments made "by advance" or "by reimbursement adjustment"; they have their own table, so only real payments are listed here.
    payments: paymentRows
      .filter((p) => p.method !== 'advance' && p.method !== 'reimbursement_adjustment')
      .sort((a, b) => String(b.paid_date).localeCompare(String(a.paid_date)))
      .slice(0, 5)
      .map((p) => ({ id: String(p.payment_id), date: String(p.paid_date).slice(0, 10), amount: num(p.amount), reversed: p.status !== 'posted' })),
    totalConfirmed: num(s.payments_confirmed),
    lastPayment: s.last_payment_date ? { amount: num(s.last_payment_amount), date: String(s.last_payment_date).slice(0, 10) } : null,
    receipt: s.last_receipt_id ? { id: String(s.last_receipt_id), no: String(s.last_receipt_no ?? '') } : null,
  }
}

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral'
export interface AttentionItem { key: 'setup' | 'billing' | 'decisions' | 'overdue' | 'meters'; tone: Tone; vars: Record<string, string | number>; text: 'aSetup' | 'aBillingFix' | 'aBillingReady' | 'aBillingPrep' | 'aDecisions' | 'aOverdue' | 'aMeters'; href: string }
export interface Workspace { steps: { step: string; blockers: number }[]; can_publish: boolean; maintenance: { calculation: string } }
export interface ManagerModel {
  attention: AttentionItem[]
  next: { text: 'nextSetup' | 'nextBilling' | 'nextDecisions' | 'nextCollect' | 'nextNone'; href: string | null }
  collection: { billed: number; collected: number; toCollect: number; earlier: number; pct: number | null }
  money: { bank: number; cash: number }
  owes: { vendors: number; reimbursements: number; advances: number }
  billingState: 'published' | 'fix' | 'ready' | 'prep' | 'unknown'
  blockers: number
}

/** The managers' overview: the dashboard row, this month's billing workspace and the set-up checklist. */
export function managerModel(d: Row, ws: Workspace | null, checks: SetupCheck[], month: string): ManagerModel {
  const required = checks.filter((c) => !c.optional)
  const setupDone = required.filter((c) => c.done).length
  const blockers = ws ? ws.steps.reduce((a, x) => a + num(x.blockers), 0) : 0 // a count of problems, not money
  const billingState: ManagerModel['billingState'] = !ws ? 'unknown' : ws.maintenance?.calculation === 'published' ? 'published' : blockers > 0 ? 'fix' : ws.can_publish ? 'ready' : 'prep'
  const decisions = num(d.pending_expense_approvals) + num(d.pending_change_requests) // counts of items
  const mh = (d.meter_health ?? null) as Row | null
  const meterFaults = mh ? num(mh.faults_overdue) + num(mh.faults_reported) + num(mh.faults_confirmed) : 0
  const m = month.slice(0, 7)
  const billingHref = `/living/finance/billing?month=${m}`
  const attention: AttentionItem[] = []
  if (setupDone < required.length) attention.push({ key: 'setup', tone: 'warn', text: 'aSetup', vars: { done: setupDone, total: required.length }, href: '/living/start' })
  if (billingState === 'fix') attention.push({ key: 'billing', tone: 'bad', text: 'aBillingFix', vars: { n: blockers }, href: billingHref })
  else if (billingState === 'ready') attention.push({ key: 'billing', tone: 'info', text: 'aBillingReady', vars: {}, href: billingHref })
  else if (billingState === 'prep') attention.push({ key: 'billing', tone: 'warn', text: 'aBillingPrep', vars: {}, href: billingHref })
  if (decisions > 0) attention.push({ key: 'decisions', tone: 'warn', text: 'aDecisions', vars: { n: decisions }, href: '/living/finance/expenses' })
  if (num(d.overdue_bills) > 0) attention.push({ key: 'overdue', tone: 'bad', text: 'aOverdue', vars: { n: num(d.overdue_bills) }, href: '/living/finance/ledger' })
  if (meterFaults > 0) attention.push({ key: 'meters', tone: num(mh?.faults_overdue) > 0 ? 'bad' : 'warn', text: 'aMeters', vars: { n: meterFaults }, href: '/living/finance/water?tab=faults' })
  const next: ManagerModel['next'] = setupDone < required.length ? { text: 'nextSetup', href: '/living/start' }
    : billingState !== 'published' && billingState !== 'unknown' ? { text: 'nextBilling', href: billingHref }
    : decisions > 0 ? { text: 'nextDecisions', href: '/living/finance/expenses' }
    : num(d.current_outstanding) > 0 || num(d.overdue_bills) > 0 ? { text: 'nextCollect', href: '/living/finance/payments' }
    : { text: 'nextNone', href: null }
  const billed = num(d.current_billed), collected = num(d.current_collected)
  // The only figure derived here is the share collected, for the progress bar's length; the amounts beside it are the view's own.
  const pct = billed > 0 ? Math.max(0, Math.min(100, Math.round((collected / billed) * 100))) : null
  return {
    attention, next, billingState, blockers,
    collection: { billed, collected, toCollect: num(d.current_outstanding), earlier: num(d.previous_outstanding), pct },
    money: { bank: num(d.bank_balance), cash: num(d.cash_balance) },
    owes: { vendors: num(d.vendor_liabilities), reimbursements: num(d.reimbursement_liabilities), advances: num(d.resident_advances) },
  }
}
