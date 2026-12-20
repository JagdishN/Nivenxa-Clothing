import ExcelJS from 'exceljs'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isUuid } from '@nivenxa/validation'
import { readView, type HandlerResult } from './finance'
import { EXPENSE_CATEGORY, FUND, INCOME_CATEGORY } from '@/app/living/_ui/text/messages'
import { buildDuesAgeing, DUE_BAND_EN, DUE_BANDS, type DuesLine } from '@/lib/living/duesAgeing'
import { REPORT } from '@/app/living/_ui/text/report'
import { getApartmentToday, NOT_A_MEMBER } from '@/lib/living/today'
import { LivingReadError } from '@/lib/living/readOrFail'

// Financial exports (Excel, CSV, PDF). The data is read ONLY through the caller's own client from the same database views the screens use, so what a person can export is exactly what the database lets them see
// (a resident exports their own flat's ledger and nothing else; the dashboard is management only). Nothing is calculated here except display formatting. No file is stored.

export type ExportFormat = 'xlsx' | 'csv' | 'pdf'
export const EXPORT_KINDS = ['flat-ledger', 'dashboard', 'billing-month', 'dues', 'financial-report', 'bank-reconciliation', 'receipt', 'other-income', 'report-entries', 'budget'] as const
export type ExportKind = (typeof EXPORT_KINDS)[number]
export const isExportKind = (k: string): k is ExportKind => (EXPORT_KINDS as readonly string[]).includes(k)
export const isExportFormat = (f: string): f is ExportFormat => f === 'xlsx' || f === 'csv' || f === 'pdf'
export interface Section { name: string; headers: string[]; rows: (string | number)[][]; /** zero-based columns holding money (shown with regional grouping; right aligned) */ money: number[] }
export interface ExportDoc { title: string; subtitle: string; filename: string; sections: Section[] }
export interface Regional { locale: string; currency: string }
export interface ExportFile { bytes: Uint8Array; contentType: string; filename: string }

type Row = Record<string, string | number | boolean | null | unknown>
const num = (x: unknown) => Number(x ?? 0)
const bad = (code: 'not_found' | 'validation_failed' | 'internal', message: string): HandlerResult<never> => ({ ok: false, error: { code, reason: code === 'not_found' ? 'not_found' : code === 'internal' ? 'date_not_read' : 'invalid_request', message } })
const TYPE: Record<string, string> = {
  maintenance_charge: 'Maintenance bill', water_charge: 'Water bill', recovery_charge: 'Expense recovery instalment', opening_balance: 'Opening balance', adjustment_debit: 'Adjustment (charge)', adjustment_credit: 'Adjustment (credit)',
  payment: 'Payment received', advance_applied: 'Advance applied to bills', reimbursement_applied: 'Reimbursement applied to bills', reversal: 'Reversal',
  advance_paid: 'Advance paid', advance_utilised: 'Advance used', advance_refunded: 'Advance refunded', advance_adjustment: 'Advance adjustment', spent_on_behalf: 'Spent for the apartment', reimbursement_paid: 'Reimbursement received',
}
const METHOD: Record<string, string> = { bank_transfer: 'Bank transfer', upi: 'UPI', cheque: 'Cheque', cash: 'Cash', other: 'Other' }
const RECEIPT_FOR: Record<string, string> = { maintenance: 'Maintenance', water: 'Water', opening: 'Earlier balance', advance: 'Advance for future bills' }
const STATUS: Record<string, string> = { waiting: 'Waiting for approval (not counted)', posted: 'Recorded', reversal_waiting: 'Recorded, cancellation asked for', reversed: 'Cancelled (not counted)' }
const REPORT_METRICS = ['billed', 'collections', 'expenditure', 'cash_receipts', 'cash_payments', 'advances_received', 'other_income'] as const
const REPORT_METRIC_EN: Record<string, string> = Object.fromEntries(REPORT_METRICS.map((m) => [m, REPORT[`m_${m}`].en]))
const KIND_EN: Record<string, string> = Object.fromEntries(Object.entries(REPORT).filter(([k]) => k.startsWith('k_')).map(([k, v]) => [k.slice(2), v.en]))
const HEAD: Record<string, string> = { receivable: 'Bills and payments', advance: 'Advances', reimbursement: 'Spent for the apartment' }

/** Regional formatting comes from the apartment's own settings where the caller may read them; otherwise Indian rupees in the Indian grouping. */
export async function regionalFor(supabase: SupabaseClient, apartmentId: string): Promise<Regional> {
  try {
    const { data } = await supabase.from('fnd_apartment_settings').select('display_locale, currency_code').eq('apartment_id', apartmentId).order('effective_from', { ascending: false }).limit(1)
    const r = (data ?? [])[0] as { display_locale?: string; currency_code?: string } | undefined
    if (r?.display_locale && r.currency_code && /^[A-Za-z-]{2,12}$/.test(r.display_locale) && /^[A-Z]{3}$/.test(r.currency_code)) return { locale: r.display_locale, currency: r.currency_code }
  } catch { /* fall through to the default */ }
  return { locale: 'en-IN', currency: 'INR' }
}

export async function buildExport(supabase: SupabaseClient, apartmentId: string, apartmentName: string, kind: ExportKind, q: { flat?: string | null; month?: string | null; from?: string | null; to?: string | null; granularity?: string | null; account?: string | null; receipt?: string | null; metric?: string | null; block?: string | null; category?: string | null; status?: string | null }): Promise<HandlerResult<ExportDoc>> {
  if (!isUuid(apartmentId)) return bad('validation_failed', 'A valid apartment id is required.')
  let stamp: string   // the apartment's own day
  try { stamp = await getApartmentToday(supabase, apartmentId) } catch (e) { return e instanceof LivingReadError && e.code === NOT_A_MEMBER ? bad('not_found', 'That was not found.') : bad('internal', 'The date of the apartment could not be read. Please try again.') }
  if (kind === 'flat-ledger') {
    if (!q.flat || !isUuid(q.flat)) return bad('validation_failed', 'A flat is required.')
    const pv = await readView(supabase, 'flatPosition', apartmentId, { flat_id: q.flat })
    const pos = pv.ok ? (pv.value as Row[])[0] : undefined
    if (!pos) return bad('not_found', 'That flat was not found.')
    const lv = await readView(supabase, 'flatLedger', apartmentId, { flat_id: q.flat }, { all: true, order: 'entry_id' })
    const lines = ((lv.ok ? lv.value : []) as Row[]).sort((a, b) => String(a.txn_date).localeCompare(String(b.txn_date)) || String(a.posted_at).localeCompare(String(b.posted_at)) || num(a.entry_id) - num(b.entry_id))
    const summary: [string, unknown][] = [['Maintenance charged', pos.maintenance_charged], ['Water charged', pos.water_charged], ['Expense recovery charged', pos.recovery_charged], ['Other charges and opening balance', pos.other_charges], ['Payments received', pos.payments_received],
      ['Advance applied to bills', pos.advance_applied_to_bills], ['Reimbursement applied to bills', pos.reimbursement_applied_to_bills], ['Still owed', pos.outstanding], ['Spent for the apartment', pos.spent_on_behalf], ['Reimbursements received', pos.reimbursements_received],
      ['Still to be reimbursed', pos.pending_reimbursement], ['Advances paid', pos.advances_paid], ['Advances used', pos.advances_utilised], ['Advances refunded', pos.advances_refunded], ['Advance balance', pos.advance_balance]]
    return { ok: true, value: { title: `Flat ${pos.flat_no} ledger`, subtitle: `${apartmentName} · ${stamp}`, filename: `nivenxa-flat-${String(pos.flat_no).replace(/[^A-Za-z0-9_-]/g, '_')}-ledger-${stamp}`, sections: [
      { name: 'Summary', headers: ['Item', 'Amount'], rows: summary.map(([k, v]) => [k, num(v)]), money: [1] },
      { name: 'Ledger', headers: ['Date', 'Account', 'What', 'Detail', 'Increases', 'Decreases', 'Balance'], rows: lines.map((l) => { const up = l.head === 'receivable' ? l.side === 'debit' : l.side === 'credit'; return [String(l.txn_date).slice(0, 10), HEAD[String(l.head)] ?? String(l.head), TYPE[String(l.line_type)] ?? String(l.line_type), String(l.description ?? ''), up ? num(l.amount) : 0, up ? 0 : num(l.amount), num(l.running_balance)] }), money: [4, 5, 6] }] } }
  }
  if (kind === 'dashboard') {
    const dv = await readView(supabase, 'apartmentDashboard', apartmentId)
    const d = dv.ok ? (dv.value as Row[])[0] : undefined
    if (!d) return { ok: false, error: { code: 'forbidden', reason: 'not_allowed', message: 'You are not allowed to export this.' } }
    const funds = (d.funds as { fund: string; balance: number }[]) ?? []
    const rows: [string, unknown][] = [['Bank balance', d.bank_balance], ['Cash in hand', d.cash_balance], ...funds.map((f) => [`${f.fund} fund`, f.balance] as [string, unknown]), ['Billed this month', d.current_billed], ['Collected on this month\'s bills', d.current_collected], ['Still to collect this month', d.current_outstanding],
      ['Dues from earlier months', d.previous_outstanding], ['Overdue dues', d.overdue_outstanding], ['Income billed to date', d.income_total], ['Actual expenditure to date', d.expenditure_total], ['Owed to vendors', d.vendor_liabilities], ['Owed to residents (reimbursements)', d.reimbursement_liabilities],
      ['Advances held for residents', d.resident_advances], ['Recovered through bills', d.recovery_billed], ['Recovery scheduled, not yet billed', d.recovery_scheduled], ['Marked for recovery, no schedule yet', d.recovery_unscheduled]]
    return { ok: true, value: { title: 'Financial dashboard', subtitle: `${apartmentName} · as of ${String(d.today)}`, filename: `nivenxa-dashboard-${stamp}`, sections: [{ name: 'Dashboard', headers: ['Item', 'Amount'], rows: rows.map(([k, v]) => [k, num(v)]), money: [1] }] } }
  }
  if (kind === 'financial-report') {
    const date = /^\d{4}-\d{2}-\d{2}$/
    if (!q.from || !q.to || !date.test(q.from) || !date.test(q.to)) return bad('validation_failed', 'A from and a to date (YYYY-MM-DD) are required.')
    const gran = q.granularity ?? 'custom'
    if (!['monthly', 'quarterly', 'half_yearly', 'annual', 'financial_year', 'custom'].includes(gran)) return bad('validation_failed', 'That period type is not valid.')
    const { data, error } = await supabase.rpc('biz_financial_report', { p_apartment: apartmentId, p_granularity: gran, p_from: q.from, p_to: q.to, p_compare: true })
    if (error || !data) return { ok: false, error: { code: 'forbidden', reason: 'not_allowed', message: 'You are not allowed to export this.' } }
    type St = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- opaque database result
    type Line = [string, (x: St) => unknown]
    const periods = (data as { periods: { label: string; partial?: boolean; statement: St }[] }).periods
    // the same sections as the reports page: money that moved, billing, amounts owed, recognised income and spending, liabilities, advances, funds; lines that moved no money are marked
    const NC = ' (no money moved)'
    const mv = (k: string) => (x: St) => x.outstanding?.movement?.[k]
    const incomeCats = [...new Set(periods.flatMap((p) => Object.keys(p.statement?.income?.other?.by_category ?? {})))]
    const funds = [...new Set(periods.flatMap((p) => Object.keys(p.statement?.funds ?? {})))]
    const groups: [string, Line[]][] = [
      ['Cash: money in the bank and in hand', [['Bank at the start', (x) => x.cash?.bank?.opening], ['Into the bank', (x) => x.cash?.bank?.receipts], ['Out of the bank', (x) => x.cash?.bank?.payments], ['Bank at the end', (x) => x.cash?.bank?.closing],
        ['Cash in hand at the start', (x) => x.cash?.cash_in_hand?.opening], ['Cash received', (x) => x.cash?.cash_in_hand?.receipts], ['Cash paid out', (x) => x.cash?.cash_in_hand?.payments], ['Cash in hand at the end', (x) => x.cash?.cash_in_hand?.closing], ['Bank and cash at the end', (x) => x.cash?.total_closing]]],
      ['Billed to flats (charges, not money received)', [['Maintenance', (x) => x.billing?.maintenance], ['Water', (x) => x.billing?.water], ['Recovery of shared expenses', (x) => x.billing?.recovery], ['Billing cancelled' + NC, (x) => x.billing?.reversed], ['Total billed', (x) => x.billing?.billed_total]]],
      ['Collected from flats', [['Payments received', (x) => x.collections?.received], ['Payments cancelled', (x) => x.collections?.reversed], ['Collected', (x) => x.collections?.net]]],
      ['Still owed by flats', [['Owed at the start', (x) => x.outstanding?.opening], ['Added: billed' + NC, (x) => num(x.billing?.maintenance) + num(x.billing?.water) + num(x.billing?.recovery)], ['Added: earlier balances entered' + NC, mv('opening_balances_entered')],
        ['Added: payments cancelled', mv('payments_reversed')], ['Added: other charges' + NC, mv('other_debits')], ['Less: payments', mv('payments_applied')], ['Less: advances used for bills' + NC, mv('advance_applied')],
        ['Less: money owed to residents set against bills' + NC, mv('reimbursement_applied')], ['Less: billing cancelled' + NC, mv('billing_reversed')], ['Less: other credits' + NC, mv('other_credits')], ['Owed at the end', (x) => x.outstanding?.closing]]],
      ['Income recognised (when earned or billed)', [['All income recognised', (x) => x.income?.recognised], ['Other income (not from bills)', (x) => x.income?.other?.total ?? 0],
        ...incomeCats.map((k): Line => [`Other income: ${INCOME_CATEGORY[k as keyof typeof INCOME_CATEGORY]?.en ?? k}`, (x) => x.income?.other?.by_category?.[k] ?? 0])]],
      ['Spending recognised (when the expense is recorded)', [['Operating spending', (x) => x.expenditure?.operating], ['Capital purchases', (x) => x.expenditure?.capital], ['Paid out for expenses', (x) => x.expenditure?.paid_in_cash]]],
      ['Owed by the apartment', [['Owed to vendors at the start', (x) => x.liabilities?.vendors?.opening], ['Owed to vendors at the end', (x) => x.liabilities?.vendors?.closing], ['Owed to residents at the start', (x) => x.liabilities?.reimbursements_payable?.opening], ['Owed to residents at the end', (x) => x.liabilities?.reimbursements_payable?.closing]]],
      ['Advances held for flats', [['Held at the start', (x) => x.advances?.opening], ['Received', (x) => x.advances?.received], ['Used for bills' + NC, (x) => x.advances?.used], ['Moved between flats' + NC, (x) => x.advances?.moved_between_flats], ['Held at the end', (x) => x.advances?.closing]]],
      ['Bank and cash by fund', funds.flatMap((f): Line[] => { const n = FUND[f as keyof typeof FUND]?.en ?? f; return [[`${n} at the start`, (x) => x.funds?.[f]?.opening], [`${n} at the end`, (x) => x.funds?.[f]?.closing]] })],
    ]
    const head = ['Figure', ...periods.map((p) => p.label + (p.partial ? ' (to date)' : ''))], moneyCols = periods.map((_, i) => i + 1)
    const sections: Section[] = groups.filter(([, l]) => l.length).map(([name, lines]) => ({ name, headers: head, rows: lines.map(([k, f]) => [k, ...periods.map((p) => num(f(p.statement)))]), money: moneyCols }))
    // spending by heading for the range (package 7i); left out where the view is not installed
    const sv = await readView(supabase, 'reportSpending', apartmentId, {}, { all: true, order: 'month' })
    if (sv.ok) {
      const cats = await readView(supabase, 'expenseCategories', apartmentId)
      const catRows = (cats.ok ? cats.value : []) as Row[]
      const name = (code: unknown) => { if (code == null) return 'Not from an expense record'; const c = catRows.find((x) => x.code === code); return c && !c.system ? String(c.name ?? code) : EXPENSE_CATEGORY[String(code) as keyof typeof EXPENSE_CATEGORY]?.en ?? String(c?.name ?? code) }
      const by = new Map<string, [string, number, number, number]>()
      for (const r of (sv.value as Row[]).filter((x) => { const m = String(x.month).slice(0, 10); return m >= q.from!.slice(0, 7) + '-01' && m <= q.to! })) {
        const k = String(r.category_code ?? ''), cur = by.get(k) ?? [name(r.category_code), 0, 0, 0]
        if (r.kind === 'capital') cur[2] += num(r.amount); else cur[1] += num(r.amount)
        cur[3] += num(r.expenses); by.set(k, cur)
      }
      sections.push({ name: 'Spending by heading', headers: ['Heading', 'Operating', 'Capital', 'Expenses'], rows: [...by.values()].sort((a, b) => b[1] + b[2] - a[1] - a[2]), money: [1, 2] })
    }
    // Dues by age, as of today (the range does not change it). Only when both views are readable; the check line says whether the age bands add up to the ledger total.
    const [mdv, msv] = await Promise.all([readView(supabase, 'billDues', apartmentId, {}, { all: true }), readView(supabase, 'flatMoneySummary', apartmentId, {}, { all: true })])
    if (mdv.ok && msv.ok) {
      const ag = buildDuesAgeing(mdv.value as Row[], msv.value as Row[], 'All flats'), r2 = (v: number) => v / 100
      const row = (l: DuesLine) => [l.flat, ...DUE_BANDS.map((b) => r2(l.bands[b])), r2(l.late), r2(l.other), r2(l.total), r2(l.unapplied), r2(l.advance)]
      sections.push({ name: 'Dues by age (as of today)', headers: ['Flat', ...DUE_BANDS.map((b) => DUE_BAND_EN[b]), 'Late charges', 'Other amounts owed', 'Total owed', 'Received, not yet applied', 'Advance held'],
        rows: [...ag.lines.map(row), row(ag.all)], money: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] })
      sections.push({ name: 'Dues by age: check', headers: ['Check'], rows: [[ag.difference === 0 ? 'The age bands, late charges and other amounts add up to the total owed in the ledger.' : 'CHECK FAILED: the age bands do not add up to the total owed in the ledger (difference ' + r2(ag.difference).toFixed(2) + '). Do not rely on the split by age.']], money: [] })
    }
    return { ok: true, value: { title: 'Financial report', subtitle: `${apartmentName} · ${q.from} to ${q.to} · ${stamp}`, filename: `nivenxa-report-${q.from}-to-${q.to}`, sections } }
  }
  // package 7j: the entries behind a figure with the SAME filters as the screen (biz_report_entries), and the approved budget against actual (biz_report_budget).
  // Both are read-only database functions called through the caller's client; the database refuses anyone but the apartment's managers and a flat or block of another apartment.
  if (kind === 'report-entries' || kind === 'budget') {
    const date = /^\d{4}-\d{2}-\d{2}$/
    if (!q.from || !q.to || !date.test(q.from) || !date.test(q.to)) return bad('validation_failed', 'A from and a to date (YYYY-MM-DD) are required.')
    const refused = (e: { code?: string } | null): HandlerResult<never> => e?.code === '22023' ? bad('validation_failed', 'Those filters are not valid.') : { ok: false, error: { code: 'forbidden', reason: 'not_allowed', message: 'You are not allowed to export this.' } }
    const catLabel = (code: unknown) => code == null || code === '' ? '' : EXPENSE_CATEGORY[String(code) as keyof typeof EXPENSE_CATEGORY]?.en ?? INCOME_CATEGORY[String(code) as keyof typeof INCOME_CATEGORY]?.en ?? String(code)
    if (kind === 'report-entries') {
      const metric = q.metric ?? ''
      if (!(REPORT_METRICS as readonly string[]).includes(metric)) return bad('validation_failed', 'That figure is not valid.')
      if ((q.flat && !isUuid(q.flat)) || (q.block && !isUuid(q.block)) || (q.category && !/^[A-Z][A-Z0-9_]{1,40}$/.test(q.category)) || (q.status && !['all', 'active', 'reversed'].includes(q.status))) return bad('validation_failed', 'Those filters are not valid.')
      const args = { p_apartment: apartmentId, p_metric: metric, p_from: q.from, p_to: q.to, p_flat: q.flat || null, p_block: q.block || null, p_category: q.category || null, p_status: q.status || 'all', p_limit: 500 }
      const first = await supabase.rpc('biz_report_entries', { ...args, p_offset: 0 })
      if (first.error || !first.data) return refused(first.error)
      const head = first.data as Row & { lines: Row[]; by_category: Row[]; by_flat: Row[] }, lines = [...head.lines], total = num(head.total_lines)
      // every line, 500 at a time, up to 20,000 lines; the totals come from the database for the whole filtered set either way
      for (let off = 500; off < Math.min(total, 20000); off += 500) {
        const r = await supabase.rpc('biz_report_entries', { ...args, p_offset: off })
        if (r.error || !r.data) return refused(r.error)
        lines.push(...((r.data as { lines: Row[] }).lines))
      }
      const label = REPORT_METRIC_EN[metric] ?? metric
      const filters = [q.flat ? `Flat ${String(head.by_flat?.find((x) => x.flat_id === q.flat)?.flat_no ?? 'selected')}` : '', q.block ? 'Block selected' : '', q.category ? `Heading ${catLabel(q.category)}` : '', q.status && q.status !== 'all' ? (q.status === 'active' ? 'Not cancelled' : 'Cancelled and cancellations') : ''].filter(Boolean).join(', ') || 'None'
      const sections: Section[] = [
        { name: 'Summary', headers: ['Item', 'Detail'], rows: [['Figure', label], ['From', q.from], ['To', q.to], ['Filters', filters], ['Lines', total], ['Total', num(head.total_amount)], ...(total > lines.length ? [['Note', `Only the first ${lines.length} of ${total} lines are listed; the totals cover all of them.`]] : [])], money: [] },
        { name: 'Entries', headers: ['Date', 'What', 'Description', 'Flat', 'Block', 'Heading', 'Account', 'Debit or credit', 'Amount', 'Cancelled'], money: [8],
          rows: lines.map((x) => [String(x.date).slice(0, 10), KIND_EN[String(x.kind)] ?? String(x.kind), String(x.description ?? ''), String(x.flat_no ?? ''), String(x.block ?? ''), catLabel(x.category), String(x.account ?? ''), x.side === 'debit' ? 'Debit' : 'Credit', num(x.amount), x.is_reversal ? 'Cancellation' : x.reversed ? 'Cancelled' : '']) },
        { name: 'By heading', headers: ['Heading', 'Amount', 'Lines'], rows: (head.by_category ?? []).map((x) => [catLabel(x.category) || 'No heading', num(x.amount), num(x.lines)]), money: [1] },
        { name: 'By flat', headers: ['Flat', 'Block', 'Amount'], rows: (head.by_flat ?? []).map((x) => [String(x.flat_no ?? 'Not for a flat'), String(x.block ?? ''), num(x.amount)]), money: [2] },
      ]
      return { ok: true, value: { title: `Entries: ${label}`, subtitle: `${apartmentName} · ${q.from} to ${q.to} · ${stamp}`, filename: `nivenxa-entries-${metric}-${q.from}-to-${q.to}`, sections } }
    }
    const { data, error } = await supabase.rpc('biz_report_budget', { p_apartment: apartmentId, p_from: q.from, p_to: q.to })
    if (error || !data) return refused(error)
    const b = data as Row & { overall: Row; categories: Row[]; by_month: Row[]; drafts: Row[]; budgets: Row[] }
    const none = 'No approved budget', o = b.overall, has = !!b.has_approved_budget
    const pct = (v: unknown) => v == null ? '' : `${num(v)}%`
    const sections: Section[] = [
      { name: 'Summary', headers: ['Item', 'Detail'], money: [], rows: [['Months', `${String(b.from).slice(0, 7)} to ${String(b.to).slice(0, 7)}`], ['Approved budget', has ? num(o.budget) : none], ['Actual spending (budgeted headings, months with a budget)', num(o.actual_budgeted)],
        ['Remaining', has ? num(o.remaining) : ''], ['Over budget', has ? num(o.over_budget) : ''], ['Used', pct(o.utilisation)], ['Spending outside the budget', num(o.actual_unbudgeted)], ['All operating spending', num(o.actual_all)], ['Paid out for these expenses', num(o.paid)],
        ['Capital purchases (not compared)', num(b.capital)], ['Basis', 'Actual is spending recognised in the ledger when the expense is recorded. Advances, deposits and transfers are not spending; an expense recovered from flats is counted once. Budgets waiting for approval are not counted.']] },
      { name: 'By heading', headers: ['Heading', 'In the budget', 'Budget', 'Actual', 'Remaining', 'Over budget', 'Used', 'Paid out'], money: [2, 3, 4, 5, 7],
        rows: b.categories.map((x) => [catLabel(x.category) || 'Not from an expense record', x.budgeted ? 'Yes' : 'No', x.budgeted ? num(x.budget) : '', num(x.budgeted ? x.actual_in_budget_months : x.actual), x.budgeted ? num(x.remaining) : '', x.budgeted ? num(x.over_budget) : '', pct(x.utilisation), num(x.paid)]) },
      { name: 'By month', headers: ['Month', 'Budget', 'Actual (budgeted headings)', 'All operating spending', 'Budget less actual', 'Paid out'], money: [1, 2, 3, 4, 5],
        rows: b.by_month.map((x) => [String(x.month).slice(0, 7), x.covered ? num(x.budget) : none, x.covered ? num(x.actual_budgeted) : '', num(x.actual), x.covered ? num(x.variance) : '', num(x.paid)]) },
      { name: 'Budgets waiting for approval (not counted)', headers: ['From', 'Months', 'Total', 'Status'], money: [2], rows: b.drafts.map((x) => [String(x.start_month).slice(0, 7), num(x.months), num(x.total), String(x.status)]) },
    ]
    return { ok: true, value: { title: 'Budget against actual', subtitle: `${apartmentName} · ${q.from} to ${q.to} · ${stamp}`, filename: `nivenxa-budget-${q.from}-to-${q.to}`, sections } }
  }
  if (kind === 'bank-reconciliation') {
    if (!q.account || !isUuid(q.account)) return bad('validation_failed', 'A bank account is required.')
    const ma = await readView(supabase, 'moneyAccounts', apartmentId, {}, { all: true })
    if (!ma.ok || !(ma.value as Row[]).some((a) => String(a.money_account_id) === q.account)) return { ok: false, error: { code: 'forbidden', reason: 'not_allowed', message: 'You are not allowed to export this.' } }
    const [recs, lv, bv] = await Promise.all([readView(supabase, 'bankReconciliations', apartmentId, { money_account_id: q.account }, { all: true, order: 'signed_at' }), readView(supabase, 'bankLines', apartmentId, { money_account_id: q.account }, { all: true, order: 'txn_date' }), readView(supabase, 'bankBookItems', apartmentId, { money_account_id: q.account }, { all: true, order: 'txn_date' })])
    if (!recs.ok) return { ok: false, error: { code: 'forbidden', reason: 'not_allowed', message: 'You are not allowed to export this.' } }
    const lines = ((lv.ok ? lv.value : []) as Row[]).filter((l) => l.match_status !== 'matched')
    const book = ((bv.ok ? bv.value : []) as Row[]).filter((b) => b.statement_status !== 'seen')
    return { ok: true, value: { title: 'Bank reconciliation', subtitle: `${apartmentName} · ${stamp}`, filename: `nivenxa-bank-reconciliation-${stamp}`, sections: [
      { name: 'Signed reconciliations', headers: ['As of', 'Bank closing', 'Books', 'Unexplained', 'Accepted', 'Note'], rows: (recs.value as Row[]).map((r) => [String(r.as_of).slice(0, 10), num(r.bank_closing), num(r.book_balance), num(r.unexplained), r.variance_accepted ? 'Yes' : 'No', String(r.note ?? '')]), money: [1, 2, 3] },
      { name: 'Statement lines not matched', headers: ['Date', 'Reference', 'Description', 'In/out', 'Amount', 'Still to match'], rows: lines.map((l) => [String(l.txn_date).slice(0, 10), String(l.reference ?? ''), String(l.description ?? ''), l.direction === 'credit' ? 'In' : 'Out', num(l.amount), num(l.unmatched)]), money: [4, 5] },
      { name: 'Recorded, not seen on a statement', headers: ['Date', 'What', 'Flat', 'In/out', 'Not seen'], rows: book.map((b) => [String(b.txn_date).slice(0, 10), String(b.description ?? b.kind), String(b.flat_no ?? ''), b.direction === 'in' ? 'In' : 'Out', num(b.not_seen_on_statement)]), money: [4] }] } }
  }
  if (kind === 'receipt') {
    if (!q.receipt || !isUuid(q.receipt)) return bad('validation_failed', 'A receipt is required.')
    const rv = await readView(supabase, 'receipts', apartmentId, { receipt_id: q.receipt })
    const r = rv.ok ? (rv.value as Row[])[0] : undefined
    if (!r) return bad('not_found', 'That receipt was not found.')
    // the receipt shows what was true when it was issued (the stored content), then says plainly if it was cancelled later
    const c = r.content as { apartment?: string; address?: string; method?: string; reference?: string; lines?: Row[] }
    const facts: [string, string][] = [['Receipt number', String(r.receipt_no)], ['Received on', String(r.received_on).slice(0, 10)], ['Received from', [r.flat_no ? `Flat ${String(r.flat_no)}` : '', String(r.payer_name ?? '')].filter(Boolean).join(', ')], ['Paid by', METHOD[String(c.method)] ?? String(c.method ?? '')],
      ...(c.reference ? [['Reference', c.reference] as [string, string]] : []), ['Apartment', [c.apartment, c.address].filter(Boolean).join(', ')],
      ...(r.status === 'cancelled' ? [['CANCELLED', [r.cancelled_on ? String(r.cancelled_on).slice(0, 10) : '', String(r.cancel_reason ?? '')].filter(Boolean).join(': ')] as [string, string]] : []),
      ...(r.reallocated ? [['Note', 'This payment was later moved between bills. The amount received did not change.'] as [string, string]] : [])]
    return { ok: true, value: { title: r.status === 'cancelled' ? `Receipt ${String(r.receipt_no)} - CANCELLED` : `Receipt ${String(r.receipt_no)}`, subtitle: String(c.apartment ?? apartmentName), filename: `nivenxa-receipt-${String(r.receipt_no)}`, sections: [
      { name: 'Details', headers: ['Item', 'Detail'], rows: facts, money: [] },
      { name: 'What it was for', headers: ['For', 'Month', 'Amount'], rows: [...(c.lines ?? []).map((l) => [l.for === 'income' ? [l.category_name, l.description].filter(Boolean).join(': ') : RECEIPT_FOR[String(l.for)] ?? String(l.for), l.month ? String(l.month).slice(0, 7) : '', num(l.amount)] as (string | number)[]), ['Total received', '', num(r.amount)]], money: [2] }] } }
  }
  if (kind === 'other-income') {
    const date = /^\d{4}-\d{2}-\d{2}$/
    if (!q.from || !q.to || !date.test(q.from) || !date.test(q.to)) return bad('validation_failed', 'A from and a to date (YYYY-MM-DD) are required.')
    const mv = await readView(supabase, 'moneyEntries', apartmentId, { kind: 'income' }, { all: true, order: 'entry_id' })
    if (!mv.ok) return { ok: false, error: { code: 'forbidden', reason: 'not_allowed', message: 'You are not allowed to export this.' } }
    // an entry that was reversed stays in the list, marked, and is not in the total
    const rows = (mv.value as Row[]).filter((x) => String(x.entry_date) >= q.from! && String(x.entry_date) <= q.to! && x.status !== 'rejected').sort((a, b) => String(a.entry_date).localeCompare(String(b.entry_date)))
    const counted = rows.filter((x) => x.status === 'posted' || x.status === 'reversal_waiting').reduce((a, x) => a + num(x.amount), 0)
    return { ok: true, value: { title: 'Other income', subtitle: `${apartmentName} · ${q.from} to ${q.to} · ${stamp}`, filename: `nivenxa-other-income-${q.from}-to-${q.to}`, sections: [{ name: 'Other income', headers: ['Date', 'Kind', 'Detail', 'From', 'Fund', 'Status', 'Amount'],
      rows: [...rows.map((x) => [String(x.entry_date).slice(0, 10), String(x.category_name ?? x.category_code), String(x.description ?? ''), [x.flat_no ? `Flat ${String(x.flat_no)}` : '', String(x.payer_name ?? '')].filter(Boolean).join(', '), String(x.fund_name ?? x.fund_code), STATUS[String(x.status)] ?? String(x.status), num(x.amount)] as (string | number)[]), ['Total recorded', '', '', '', '', '', counted]], money: [6] }] } }
  }
  if (kind === 'billing-month') {
    if (!q.month || !/^\d{4}-\d{2}-01$/.test(q.month)) return bad('validation_failed', 'A month (YYYY-MM-01) is required.')
    const cv = await readView(supabase, 'billingConsolidated', apartmentId, { month: q.month }, { all: true, order: 'flat_no' })
    const rows = (cv.ok ? cv.value : []) as Row[]
    if (rows.length === 0) return bad('not_found', 'There are no bills for that month.')
    const tot = (k: string) => rows.reduce((a, x) => a + num(x[k]), 0)
    return { ok: true, value: { title: `Bills for ${q.month.slice(0, 7)}`, subtitle: `${apartmentName} · ${stamp}`, filename: `nivenxa-bills-${q.month.slice(0, 7)}`, sections: [{ name: 'Bills', headers: ['Flat', 'Maintenance', 'Expense recovery', 'Water', 'New charges', 'Earlier dues', 'Net payable'],
      rows: [...rows.map((x) => [String(x.flat_no), num(x.maintenance), num(x.recovery), num(x.water), num(x.new_charges), num(x.previous_outstanding), num(x.net_payable)] as (string | number)[]), ['Total', tot('maintenance'), tot('recovery'), tot('water'), tot('new_charges'), tot('previous_outstanding'), tot('net_payable')]], money: [1, 2, 3, 4, 5, 6] }] } }
  }
  const dv = await readView(supabase, 'billDues', apartmentId, {}, { all: true, order: 'flat_no' })
  const rows = ((dv.ok ? dv.value : []) as Row[]).filter((x) => num(x.outstanding) > 0)
  if (!dv.ok) return { ok: false, error: { code: 'forbidden', reason: 'not_allowed', message: 'You are not allowed to export this.' } }
  return { ok: true, value: { title: 'Outstanding dues', subtitle: `${apartmentName} · ${stamp}`, filename: `nivenxa-dues-${stamp}`, sections: [{ name: 'Dues', headers: ['Flat', 'Month', 'Billed', 'Paid', 'Outstanding', 'Due date', 'Status'],
    rows: rows.map((x) => [String(x.flat_no), String(x.month).slice(0, 7), num(x.total), num(x.paid), num(x.outstanding), x.due_date ? String(x.due_date).slice(0, 10) : '', String(x.due_status).replace('_', ' ')]), money: [2, 3, 4] }] } }
}

// ── formats ──
const fmtMoney = (n: number, r: Regional) => { try { return new Intl.NumberFormat(r.locale, { style: 'currency', currency: r.currency }).format(n) } catch { return n.toFixed(2) } }
// an amount is written as a plain number (a minus sign is not a formula); only typed text gets the leading apostrophe that stops a spreadsheet running it
const csvCell = (v: string | number) => { const t = String(v); const safe = /^[=+\-@\t\r]/.test(t) && typeof v === 'string' ? `'${t}` : t; return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe }

export function toCsv(doc: ExportDoc): Uint8Array {
  const out: string[] = [csvCell(doc.title), csvCell(doc.subtitle), '']
  for (const sec of doc.sections) { out.push(csvCell(sec.name)); out.push(sec.headers.map(csvCell).join(',')); for (const r of sec.rows) out.push(r.map((c, i) => (sec.money.includes(i) ? Number(c).toFixed(2) : csvCell(c))).join(',')); out.push('') }
  return new TextEncoder().encode('﻿' + out.join('\r\n'))
}

export async function toXlsx(doc: ExportDoc, regional: Regional): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook(); wb.creator = 'NIVENXA Living'; wb.created = new Date()
  const used = new Set<string>()
  // Excel sheet names: at most 31 characters, none of : \\ / ? * [ ], no leading or trailing apostrophe, unique (case ignored)
  const sheetName = (raw: string) => { const base = raw.replace(/[:\\/?*[\]]/g, ' ').replace(/\s+/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Sheet'; let n = base, i = 2; while (used.has(n.toLowerCase())) { const suffix = ` (${i++})`; n = base.slice(0, 31 - suffix.length) + suffix } used.add(n.toLowerCase()); return n }
  for (const sec of doc.sections) {
    const ws = wb.addWorksheet(sheetName(sec.name))
    ws.addRow([doc.title]).font = { bold: true, size: 14 }; ws.addRow([doc.subtitle]); ws.addRow([])
    const h = ws.addRow(sec.headers); h.font = { bold: true }
    for (const r of sec.rows) ws.addRow(r.map((c, i) => (sec.money.includes(i) ? Number(c) : typeof c === 'string' && /^[=+\-@]/.test(c) ? `'${c}` : c)))
    const fmt = regional.currency === 'INR' ? '[$₹-4009]#,##,##0.00' : '#,##0.00'
    for (const i of sec.money) ws.getColumn(i + 1).numFmt = fmt
    sec.headers.forEach((hd, i) => { ws.getColumn(i + 1).width = Math.min(48, Math.max(hd.length + 2, ...sec.rows.map((r) => String(r[i] ?? '').length + 2), 12)); if (sec.money.includes(i)) ws.getColumn(i + 1).alignment = { horizontal: 'right' } })
  }
  const buf = await wb.xlsx.writeBuffer()
  return new Uint8Array(buf as ArrayBuffer)
}

// A small, dependency-free PDF writer: A4, Helvetica (standard font, no embedding), a title, then each section as a table. Text outside Latin-1 is replaced so the file is always valid; the rupee sign is written as "Rs".
const pdfText = (v: string) => v.replace(/₹/g, 'Rs ').replace(/[–—]/g, '-').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7E -ÿ]/g, '?').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
export function toPdf(doc: ExportDoc, regional: Regional): Uint8Array {
  const W = 842, H = 595, M = 36, SIZE = 8, LEAD = 12 // A4 landscape in points
  const pages: string[][] = [[]]; let y = H - M
  const newPage = () => { pages.push([]); y = H - M }
  const put = (cmd: string) => pages[pages.length - 1].push(cmd)
  const text = (x: number, yy: number, t: string, size = SIZE, bold = false) => put(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(1)} ${yy.toFixed(1)} Td (${pdfText(t)}) Tj ET`)
  const cw = SIZE * 0.52
  text(M, y, doc.title, 14, true); y -= 18; text(M, y, doc.subtitle, 9); y -= 22
  if (/[^\x00-\xff₹–—’‘“”]/.test(JSON.stringify([doc.title, doc.subtitle, doc.sections]))) { text(M, y, 'Some letters cannot be shown in this PDF and appear as ?. Download Excel, or print from the screen, to see them.', 8); y -= 16 }
  for (const sec of doc.sections) {
    const rows = sec.rows.map((r) => r.map((c, i) => (sec.money.includes(i) ? fmtMoney(Number(c), regional) : String(c))))
    const raw = sec.headers.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length), 4))
    const total = raw.reduce((a, b) => a + b, 0), avail = W - 2 * M
    const widths = raw.map((r) => Math.max(40, (r / total) * avail)); const scale = avail / widths.reduce((a, b) => a + b, 0)
    const cols = widths.map((x) => x * scale); const xs = cols.reduce<number[]>((acc, w, i) => { acc.push(i === 0 ? M : acc[i - 1] + cols[i - 1]); return acc }, [])
    if (y < M + 60) newPage()
    text(M, y, sec.name, 11, true); y -= 16
    const header = () => { sec.headers.forEach((h, i) => { const t = h.slice(0, Math.floor(cols[i] / cw) - 1); const x = sec.money.includes(i) ? xs[i] + cols[i] - 4 - t.length * cw : xs[i] + 2; text(x, y, t, SIZE, true) }); put(`${M} ${(y - 3).toFixed(1)} m ${W - M} ${(y - 3).toFixed(1)} l S`); y -= LEAD + 2 }
    header()
    for (const r of rows) {
      if (y < M + LEAD) { newPage(); header() }
      r.forEach((c, i) => { const t = c.length * cw > cols[i] - 4 ? c.slice(0, Math.max(1, Math.floor((cols[i] - 4) / cw) - 1)) + '.' : c; const x = sec.money.includes(i) ? xs[i] + cols[i] - 4 - t.length * cw : xs[i] + 2; text(x, y, t) })
      y -= LEAD
    }
    y -= 14
  }
  const total = pages.length
  pages.forEach((p, n) => { p.push(`BT /F1 7 Tf ${M} 20 Td (${pdfText(`Page ${n + 1} of ${total}  -  generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC  -  NIVENXA Living`)}) Tj ET`) })
  const objs: string[] = []
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objs[2] = `<< /Type /Pages /Kids [${pages.map((_, n) => `${5 + n * 2} 0 R`).join(' ')}] /Count ${total} >>`
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
  pages.forEach((p, n) => {
    const content = p.join('\n')
    objs[5 + n * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + n * 2} 0 R >>`
    objs[6 + n * 2] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
  })
  let out = '%PDF-1.4\n'; const offsets: number[] = []
  for (let i = 1; i < objs.length; i++) { offsets[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n` }
  const xref = out.length
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') + `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  // every character is ASCII or Latin-1, so one byte per character keeps the offsets exact
  const bytes = new Uint8Array(out.length); for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff
  return bytes
}

export async function renderExport(doc: ExportDoc, format: ExportFormat, regional: Regional): Promise<ExportFile> {
  if (format === 'csv') return { bytes: toCsv(doc), contentType: 'text/csv; charset=utf-8', filename: `${doc.filename}.csv` }
  if (format === 'pdf') return { bytes: toPdf(doc, regional), contentType: 'application/pdf', filename: `${doc.filename}.pdf` }
  return { bytes: await toXlsx(doc, regional), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename: `${doc.filename}.xlsx` }
}
