/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// NIVENXA Living cutover loader: moves ONE apartment's records from the previous application to read-only history and prepares (never approves, never posts) its opening balances. Needs package 6u.
//   inventory  --apartment <id>                                                     read-only: what the previous application holds
//   plan       --apartment <id> --cutover YYYY-MM-01 --out <dir> [--evidence <json>]  read-only dry run: source-to-target mapping, exceptions, proposed openings; writes plan.json and plan.md, prints the plan's SHA-256
//   freeze     --apartment <id> --approval-ref <ref> --reason <text>                  makes the apartment's earlier financial records read-only
//   unfreeze   --apartment <id> --approval-ref <ref> --reason <text>                  (refused by the database once opening balances are posted)
//   load       --plan <plan.json> --plan-sha256 <approved> --approval-ref <ref> [--evidence <json>] [--dry-run]   one transaction; re-reads the source and refuses if anything changed since the plan; safe to run again
//   verify     --apartment <id>                                                     read-only: every old record against its copy, and posted openings against the ledger
// Connection and target policy are those of scripts/ops/migrate.cjs (local via NIVENXA_MIGRATE_DATABASE_URL; staging needs NIVENXA_TARGET=staging and --expect-ref; production is blocked by default).
// An amount the previous application never stored is loaded as "not stored". Nothing is recalculated and nothing unknown becomes zero. Plans hold personal data: keep --out outside the repository.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { Client } = require('pg')
const { checkPolicy } = require('./migrate.cjs')
const { tlsOptions, sanitise } = require('../lib/conn-diagnostics.cjs')

const VERSION = '1'
const LOCK_KEY = '7261903456'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex')
const canon = (v) => Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : JSON.stringify(v ?? null)
const TABLES = ['living_flats', 'living_maintenance_months', 'living_flat_ledger', 'living_payments', 'living_expenses', 'living_reimbursement_settlements', 'living_advance_transfers', 'living_water_readings', 'living_water_bill_snapshots', 'living_water_supply_costs', 'living_slab_configs', 'living_tanker_rates', 'living_financial_statements', 'living_events', 'living_event_collections', 'living_event_expenses', 'living_bill_documents']
// living_flats is live master data that the new application also edits, and the document library stays open for new papers: both are read, neither is part of the "did the source change" hash
const HASHED = TABLES.filter((t) => t !== 'living_flats' && t !== 'living_bill_documents')
class Refusal extends Error {}
const refuse = (m) => { throw new Refusal(m) }
const cents = (n) => Math.round(Number(n) * 100)
const money = (c) => (c / 100).toFixed(2)
const addMonths = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10) }

async function readSource(c, apartment) {
  const src = {}
  if (!(await c.query('select 1 from public.living_apartments where id = $1', [apartment])).rowCount) refuse('the apartment does not exist')
  for (const t of TABLES) src[t] = (await c.query(`select to_jsonb(t) #>> '{}' as j from public.${t} t where t.apartment_id = $1 order by t.id`, [apartment])).rows.map((r) => JSON.parse(r.j))
  // not a record of its own: only used to compare the last statement with the recorded money (RV-19)
  src.opening_cash = (await c.query('select opening_cash_balance::text as o from public.living_apartments where id = $1', [apartment])).rows[0].o
  return src
}
const sourceHash = (src) => sha(canon(Object.fromEntries(HASHED.map((t) => [t, src[t]]))))

/** Pure: source rows + evidence -> the whole plan. Same input, same plan. */
function buildPlan(apartment, cutover, src, evidence = {}) {
  if (!UUID.test(apartment || '')) refuse('--apartment must be an apartment id')
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(cutover || '')) refuse('--cutover must be the first day of a month (YYYY-MM-01)')
  const ex = []; const note = (severity, code, detail) => ex.push({ severity, code, detail })
  const flats = new Map(src.living_flats.map((f) => [f.id, f])); const byNo = new Map(src.living_flats.map((f) => [String(f.flat_no).toLowerCase(), f]))
  const months = new Map(src.living_maintenance_months.map((m) => [m.id, m])); const records = []
  const no = (id) => (flats.get(id) || {}).flat_no || '?'
  const mon = (id) => (months.get(id) || {}).month || null
  const add = (type, table, key, o) => {
    let flat = o.flat || null
    if (flat && !flats.has(flat)) { note('error', 'unknown_flat', `${table} ${key}: the flat it names is not in this apartment`); flat = null }
    let amount = null, basis = o.basis || 'not_money'
    if (o.amount !== undefined) { if (o.amount === null || !Number.isFinite(Number(o.amount))) { basis = 'unreadable'; note('error', 'unreadable_amount', `${table} ${key}: the amount cannot be read`) } else { amount = String(o.amount); basis = o.basis || 'recorded' } }
    const r = { record_type: type, source_table: table, source_key: key, flat_id: flat, month: o.month || null, occurred_on: o.on || null, amount, amount_basis: basis, label: o.label, evidence: o.evidence || null, payload: o.payload }
    r.row_hash = sha(canon(r)); records.push(r)
  }
  // ── evidence supplied by the apartment (copies of published bills, bank statements). Anything malformed stops the plan.
  const evBills = new Map()
  for (const b of evidence.bills || []) {
    const f = byNo.get(String(b.flat_no).toLowerCase())
    if (!f || !/^\d{4}-\d{2}-01$/.test(b.month || '') || !(Number(b.amount) >= 0) || String(b.evidence || '').trim().length < 5) refuse('evidence file: each bill needs a known flat_no, month (YYYY-MM-01), amount and evidence text: ' + JSON.stringify(b))
    evBills.set(f.id + ':' + b.month, b)
  }
  const evOpen = new Map()
  for (const o of evidence.openings || []) { if (!o.key || !Number.isFinite(Number(o.amount)) || String(o.evidence || '').trim().length < 5) refuse('evidence file: each opening needs key, amount and evidence text: ' + JSON.stringify(o)); evOpen.set(String(o.key).toLowerCase(), o) }

  // ── history
  for (const m of src.living_maintenance_months) {
    add('maintenance_month', 'living_maintenance_months', m.id, { month: m.month, label: 'Maintenance month (' + m.status + ')', payload: m })
    if (!Array.isArray(m.line_items) || m.line_items.some((l) => !l || !Number.isFinite(Number(l.amount)))) note('warning', 'line_items_unreadable', `${m.month}: the expense lines are not a list of amounts; kept exactly as stored`)
    if (m.status !== 'published') { note('info', 'month_not_published', `${m.month} is ${m.status}: no flat was billed`); continue }
    for (const f of src.living_flats) {
      const e = evBills.get(f.id + ':' + m.month)
      add('bill', 'living_maintenance_months', m.id + ':' + f.id, e ? { month: m.month, flat: f.id, amount: e.amount, basis: 'evidenced', evidence: e.evidence, label: 'Maintenance bill (from a document the apartment supplied)', payload: { month_id: m.id, evidence: e } }
        : { month: m.month, flat: f.id, basis: 'not_stored', label: 'Maintenance bill: the previous application did not keep the amount charged', payload: { month_id: m.id, note: 'the previous application recalculated this amount from today\'s areas and settings each time it was shown' } })
    }
  }
  for (const [k] of evBills) if (!records.some((r) => r.amount_basis === 'evidenced' && r.flat_id + ':' + r.month === k)) refuse('evidence file: a bill is for a month that was not published (' + k.slice(37) + ')')
  for (const l of src.living_flat_ledger) for (const [col, label] of [['previous_due', 'Earlier due noted on the bill'], ['late_fee', 'Late fee noted on the bill'], ['advance_payment', 'Advance noted on the bill']]) if (Number(l[col] || 0) !== 0) add('flat_ledger', 'living_flat_ledger', l.id + ':' + col, { month: mon(l.maintenance_month_id), flat: l.flat_id, amount: l[col], label, payload: l })
  const receipts = new Set()
  for (const p of src.living_payments) {
    if (p.payment_date === null) note('warning', 'payment_without_date', `payment ${p.id} of flat ${no(p.flat_id)} has no date`)
    if (p.payment_date && p.payment_date >= cutover) note('error', 'after_cutover', `payment ${p.id} is dated ${p.payment_date}, on or after the cutover`)
    if (p.receipt_no) { if (receipts.has(p.receipt_no)) note('warning', 'duplicate_receipt', `receipt number ${p.receipt_no} is used twice`); receipts.add(p.receipt_no) }
    // "advance" is the previous application's own row for using an advance: no money arrived, so it must never be added to collections
    if (p.method === 'advance') add('flat_ledger', 'living_payments', p.id, { month: mon(p.maintenance_month_id), on: p.payment_date, flat: p.flat_id, amount: p.amount, label: 'Advance used (no money was received)', payload: p })
    else add('payment', 'living_payments', p.id, { month: mon(p.maintenance_month_id), on: p.payment_date, flat: p.flat_id, amount: p.amount, label: 'Payment' + (p.method ? ' (' + p.method + ')' : ''), payload: p })
  }
  for (const e of src.living_expenses) {
    const on = e.expense_date || null
    if (!e.voided_at && on && on >= cutover) note('error', 'after_cutover', `expense ${e.id} is dated ${on}, on or after the cutover`)
    if (!e.voided_at && e.paid_by === 'resident' && !e.resident_flat_id) note('error', 'reimbursement_without_flat', `expense ${e.id} was paid by a resident but names no flat`)
    const base = { month: mon(e.maintenance_month_id), on, flat: e.resident_flat_id, payload: e }
    if (e.voided_at) add('expense', 'living_expenses', e.id, { ...base, basis: 'not_money', label: 'Cancelled expense: ' + e.description })
    else add('expense', 'living_expenses', e.id, { ...base, amount: e.amount, label: e.description })
  }
  for (const s of src.living_reimbursement_settlements) add('reimbursement_settlement', 'living_reimbursement_settlements', s.id, { month: mon(s.maintenance_month_id), on: String(s.created_at).slice(0, 10), flat: s.flat_id, amount: s.amount, label: s.settlement_type === 'cash' ? 'Paid back in cash' : 'Paid back by reducing the bill', payload: s })
  for (const t of src.living_advance_transfers) add('advance_transfer', 'living_advance_transfers', t.id, { month: mon(t.maintenance_month_id), on: String(t.created_at).slice(0, 10), flat: t.from_flat_id, amount: t.amount, label: 'Advance moved to another flat', payload: t })
  for (const r of src.living_water_readings) {
    if (r.current_reading !== null && r.previous_reading !== null && Number(r.current_reading) < Number(r.previous_reading)) note('warning', 'reading_goes_down', `flat ${no(r.flat_id)}, ${r.month}: the reading is lower than the one before`)
    add('water_reading', 'living_water_readings', r.id, { month: r.month, flat: r.flat_id, label: r.current_reading === null ? 'Meter not read' : r.flagged ? 'Meter reading (marked as doubtful)' : 'Meter reading', payload: r })
  }
  for (const s of src.living_water_bill_snapshots) add('water_charge', 'living_water_bill_snapshots', s.id, { month: s.month, flat: s.flat_id, amount: s.final_charge, label: 'Water charge as last stored (the previous application could recalculate it when a bill was viewed)', payload: s })
  for (const s of src.living_water_supply_costs) add('water_supply', 'living_water_supply_costs', s.id, { month: s.month, label: 'Water bought', payload: s })
  for (const t of ['living_slab_configs', 'living_tanker_rates']) for (const s of src[t]) add('water_settings', t, s.id, { on: s.effective_from, label: 'Water rates from ' + s.effective_from, payload: s })
  for (const s of src.living_financial_statements) add('statement', 'living_financial_statements', s.id, { month: mon(s.maintenance_month_id), label: 'Published monthly statement', payload: s })
  const evName = new Map(src.living_events.map((e) => [e.id, e.name]))
  for (const x of src.living_event_collections) add('event_collection', 'living_event_collections', x.id, { on: x.collected_date, flat: x.flat_id, amount: x.amount, label: 'Collected for ' + (evName.get(x.event_id) || 'an event'), payload: x })
  for (const x of src.living_event_expenses) add('event_expense', 'living_event_expenses', x.id, { on: x.expense_date, amount: x.amount, label: (evName.get(x.event_id) || 'Event') + ': ' + x.description, payload: x })
  for (const d of src.living_bill_documents) add('document', 'living_bill_documents', d.id, { month: d.month, label: d.label, payload: d })
  if (src.living_water_bill_snapshots.length) note('info', 'water_charges_may_have_moved', 'stored water charges were rewritten by the previous application whenever a bill was opened; compare with printed bills before relying on them')
  const gaps = records.filter((r) => r.amount_basis === 'not_stored').length
  if (gaps) note('warning', 'bill_amounts_not_stored', `${gaps} flat bills have no stored amount; unpaid dues must come from the apartment's own records`)

  // ── proposed opening balances: unknown unless the old records actually hold the answer
  const items = []
  const item = (key, kind, label, o = {}) => items.push({ item_key: key, kind, label, flat_id: null, party_name: null, fund_code: 'OPERATING', fund_kind: 'operating', fund_name: null, proposed_amount: null, basis: 'unknown', source: {}, detail: {}, ...o })
  const sum = (rows, f) => rows.reduce((a, r) => a + cents(f(r)), 0)
  const latest = (rows) => [...rows].sort((a, b) => String(b.month).localeCompare(String(a.month)))[0]
  for (const f of src.living_flats.filter((x) => !x.merged_into_flat_id)) {
    const led = latest(src.living_flat_ledger.filter((l) => l.flat_id === f.id).map((l) => ({ ...l, month: mon(l.maintenance_month_id) })))
    const hints = { last_month_noted: led ? led.month : null, earlier_due_noted: led ? led.previous_due : null, advance_noted: led ? led.advance_payment : null, payments_recorded: money(sum(src.living_payments.filter((p) => p.flat_id === f.id && p.method !== 'advance'), (p) => p.amount)), water_charges_stored: money(sum(src.living_water_bill_snapshots.filter((s) => s.flat_id === f.id), (s) => s.final_charge)), warning: 'hints only: the previous application did not store what this flat was charged' }
    item('dues:' + f.id, 'dues', 'Unpaid dues of flat ' + f.flat_no, { flat_id: f.id, source: hints }); item('advance:' + f.id, 'advance', 'Advance held for flat ' + f.flat_no, { flat_id: f.id, source: hints })
    const rd = src.living_water_readings.filter((r) => r.flat_id === f.id && r.current_reading !== null).sort((a, b) => b.month.localeCompare(a.month))
    if (rd.length) {
      const disputed = (r) => r.dispute && Object.keys(r.dispute).length > 0 && r.dispute.status !== 'resolved'
      const sure = rd.find((r) => !r.flagged && !disputed(r) && !(r.previous_reading !== null && Number(r.current_reading) < Number(r.previous_reading)))
      const last = rd[0]; const doubtful = !sure || sure.id !== last.id
      item('meter_reading:' + f.id, 'meter_reading', 'Last verified meter reading of flat ' + f.flat_no, { flat_id: f.id, proposed_amount: sure ? String(sure.current_reading) : null, basis: sure ? 'recorded' : 'unknown', source: sure ? { living_water_readings: sure.id, month: sure.month } : {}, detail: { verified_month: sure ? sure.month : null, latest_month: last.month, latest_reading: last.current_reading, latest_is_doubtful: doubtful } })
      if (doubtful) note('warning', 'latest_reading_doubtful', `flat ${f.flat_no}: the latest reading (${last.month}) is doubtful or disputed; ${sure ? 'the last dependable one is ' + sure.month : 'no dependable reading exists'}`)
    }
    const owed = src.living_expenses.filter((e) => !e.voided_at && e.paid_by === 'resident' && e.resident_flat_id === f.id)
    const left = sum(owed, (e) => e.amount) - sum(src.living_reimbursement_settlements.filter((s) => owed.some((e) => e.id === s.expense_id)), (s) => s.amount)
    if (left > 0) item('reimbursement:' + f.id, 'reimbursement', 'Money to pay back to flat ' + f.flat_no, { flat_id: f.id, proposed_amount: money(left), basis: 'derived', source: { living_expenses: owed.map((e) => e.id), method: 'expenses the resident paid, less what was paid back' } })
    if (left < 0) note('warning', 'reimbursed_more_than_spent', `flat ${f.flat_no}: ${money(-left)} more was paid back than spent`)
  }
  for (const f of src.living_flats.filter((x) => x.merged_into_flat_id)) if (records.some((r) => r.flat_id === f.id && r.record_type !== 'bill')) note('info', 'merged_flat_history', `flat ${f.flat_no} is merged; its history stays under its own number and its balance belongs to the flat it was merged into`)
  const st = latest(src.living_financial_statements.map((s) => ({ ...s, month: mon(s.maintenance_month_id) })))
  // RV-19: the earlier screens took expenses paid by residents off the closing balance twice. A statement is proposed only when it equals the money the records show: opening cash + payments - expenses the
  // association paid itself - repayments in cash, up to the end of its month. Otherwise the question stays open, with both figures, for a person with the bank statement.
  const inTime = (id) => { const m = mon(id); return st && m !== null && m <= st.month && months.get(id).status === 'published' }
  const undated = src.living_reimbursement_settlements.filter((s) => s.settlement_type === 'cash' && !months.has(s.maintenance_month_id))
  const recorded = st ? cents(src.opening_cash || 0) + sum(src.living_payments.filter((p) => p.method !== 'advance' && inTime(p.maintenance_month_id)), (p) => p.amount)
    - sum(src.living_expenses.filter((e) => !e.voided_at && e.paid_by !== 'resident' && inTime(e.maintenance_month_id)), (e) => e.amount) - sum(src.living_reimbursement_settlements.filter((s) => s.settlement_type === 'cash' && inTime(s.maintenance_month_id)), (s) => s.amount) : null
  const differs = st && cents(st.closing_balance) !== recorded
  if (differs) note('warning', 'statement_not_the_money', `the last statement (${st.month}) closes with ${money(cents(st.closing_balance))}, the recorded movements give ${money(recorded)}: ${src.living_expenses.some((e) => !e.voided_at && e.paid_by === 'resident' && inTime(e.maintenance_month_id)) ? 'expenses paid by residents were taken off twice, or something was recorded later' : 'something was recorded or changed after it was published'}; the opening bank balance must come from the bank statement`)
  if (undated.length) note('warning', 'repayment_without_month', `${undated.length} repayment(s) in cash, ${money(sum(undated, (s) => s.amount))} in all, have no billing month and are not in the recorded movements above`)
  const fresh = st && !differs && st.month === addMonths(cutover, -1) && Number(st.closing_balance) !== 0
  item('bank:OPERATING', 'bank', 'Money in the bank for running costs', fresh ? { proposed_amount: String(st.closing_balance), basis: 'recorded', source: { living_financial_statements: st.id, month: st.month, warning: 'the statement did not separate bank and cash: check both against the passbook' } } : { source: st ? { last_statement_month: st.month, closing_balance: st.closing_balance, recorded_movements: money(recorded), warning: differs ? 'the statement is not the recorded money: do not use it as the opening bank balance' : 'hint only: not for the month before the cutover' } : {} })
  item('cash:OPERATING', 'cash', 'Cash in hand for running costs'); item('bank:RESERVE', 'bank', 'Reserve fund in the bank', { fund_code: 'RESERVE', fund_kind: 'reserve', fund_name: 'Reserve fund' })
  for (const e of src.living_events) {
    const left = sum(src.living_event_collections.filter((x) => x.event_id === e.id), (x) => x.amount) - sum(src.living_event_expenses.filter((x) => x.event_id === e.id), (x) => x.amount)
    if (left !== 0) item('bank:event:' + e.id, 'bank', 'Balance of ' + e.name, { fund_code: 'EVENT_' + e.id.slice(0, 8).toUpperCase(), fund_kind: 'event', fund_name: e.name, proposed_amount: money(left), basis: 'derived', source: { living_events: e.id, method: 'collected less spent', warning: 'check that this money is not already inside the bank balance for running costs' } })
    if (left < 0) note('warning', 'event_overspent', `${e.name}: ${money(-left)} more was spent than collected`)
  }
  for (const e of src.living_expenses.filter((x) => !x.voided_at && Number(x.carry_forward_remaining || 0) > 0)) {
    const n = Number(e.carry_forward_months || 0), k = Number(e.carry_forward_remaining)
    if (!(n >= k)) { note('error', 'carry_forward_unclear', `expense ${e.id}: ${k} instalments remain of ${n}`); item('recovery:' + e.id, 'recovery', 'Still to collect: ' + e.description, { source: { living_expenses: e.id } }); continue }
    const each = Math.floor(cents(e.amount) / n), total = cents(e.amount) - each * (n - k)
    const instalments = Array.from({ length: k }, (_, i) => ({ cycle_month: addMonths(cutover, i), amount: Number(money(i === k - 1 ? total - each * (k - 1) : each)) }))
    item('recovery:' + e.id, 'recovery', 'Still to collect: ' + e.description, { proposed_amount: money(total), basis: 'derived', source: { living_expenses: e.id, method: `${k} of ${n} equal instalments remain` }, detail: { instalments, allocation: 'equal' } })
  }
  for (const [k, l] of [['vendors', 'No other unpaid vendor bills'], ['reimbursements', 'No other money to pay back to residents'], ['recoveries', 'No other expense still being recovered in instalments'], ['other', 'No other fund, asset or amount owed']]) item('declaration:' + k, 'declaration', l)
  // refundable deposits held at the move (package 7a): the old application never recorded them, so each comes only from the evidence file, with the payer, its purpose and its evidence
  for (const [k, o] of evOpen) {
    if (!/^deposit:/.test(k)) continue
    const fl = o.flat_no !== undefined && o.flat_no !== null ? byNo.get(String(o.flat_no).toLowerCase()) : null
    if (!/^deposit:[a-z0-9_-]{1,60}$/.test(k) || !(Number(o.amount) > 0) || String(o.payer || '').trim().length < 2 || !/^[A-Z][A-Z0-9_]{1,40}$/.test(String(o.purpose || '')) || (o.flat_no != null && !fl)) refuse('evidence file: a deposit needs a key deposit:<name>, an amount above zero, the payer, a purpose code (for example RENOVATION), evidence text, and a known flat_no if it belongs to a flat: ' + JSON.stringify(o))
    item(k, 'deposit', String(o.label || 'Refundable deposit from ' + String(o.payer).trim()).slice(0, 200), { flat_id: fl ? fl.id : null, party_name: String(o.payer).trim().slice(0, 120), proposed_amount: String(o.amount), basis: 'recorded', source: { evidence: o.evidence }, detail: { purpose: o.purpose } })
    evOpen.delete(k)
  }
  for (const [k, o] of evOpen) {
    const m = /^(dues|advance):(.+)$/.exec(k); const key = m && byNo.has(m[2]) ? m[1] + ':' + byNo.get(m[2]).id : k
    const it = items.find((i) => i.item_key.toLowerCase() === key)
    if (!it || it.kind === 'declaration') refuse('evidence file: no opening item is called ' + k)
    Object.assign(it, { proposed_amount: String(o.amount), basis: 'recorded', source: { ...it.source, evidence: o.evidence } })
  }
  // a proposed zero is not a balance: it stays a question for a person
  for (const it of items) if (it.proposed_amount !== null && Number(it.proposed_amount) === 0 && it.kind !== 'meter_reading') Object.assign(it, { proposed_amount: null, basis: 'unknown', source: { ...it.source, noted: 'zero' } })
  items.sort((a, b) => a.item_key < b.item_key ? -1 : 1)
  const counts = {}
  for (const r of records) { const k = counts[r.record_type] = counts[r.record_type] || { records: 0, recorded: 0, not_stored: 0, total: 0 }; k.records++; if (r.amount !== null) { k.recorded++; k.total += cents(r.amount) } if (r.amount_basis === 'not_stored') k.not_stored++ }
  for (const k of Object.values(counts)) k.total = money(k.total)
  return { loader: VERSION, apartment, cutover, source_hash: sourceHash(src), evidence_hash: sha(canon(evidence)), source_rows: Object.fromEntries(TABLES.map((t) => [t, src[t].length])), counts, exceptions: ex, errors: ex.filter((e) => e.severity === 'error').length, records, items }
}
const planText = (p) => JSON.stringify(p, null, 1) + '\n'

function planMarkdown(p, planSha) {
  const t = (h, rows) => ['| ' + h.join(' | ') + ' |', '|' + h.map(() => '---|').join(''), ...rows.map((r) => '| ' + r.map((x) => String(x ?? '').replace(/\|/g, '/')).join(' | ') + ' |'), ''].join('\n')
  return ['# Cutover plan (dry run)', '', `Apartment ${p.apartment}. Cutover ${p.cutover}. Nothing has been written.`, '', `Plan SHA-256: \`${planSha}\``, `Source SHA-256: \`${p.source_hash}\``, '', `**${p.errors} error(s) must be resolved before loading.** ${p.items.filter((i) => i.basis === 'unknown').length} of ${p.items.length} opening questions have no answer in the old records.`, '',
    '## Source to target', '', t(['Old table', 'Rows'], Object.entries(p.source_rows)), t(['Becomes history as', 'Records', 'With an amount', 'Amount not stored', 'Total of stored amounts'], Object.entries(p.counts).map(([k, v]) => [k, v.records, v.recorded, v.not_stored, v.total])),
    '## Exceptions', '', p.exceptions.length ? t(['Severity', 'What', 'Detail'], p.exceptions.map((e) => [e.severity, e.code, e.detail])) : 'None.\n',
    '## Opening balances to review', '', 'Every line is confirmed by a person with evidence, approved by a second person, and only then posted.', '', t(['Item', 'Proposed', 'Where it comes from'], p.items.map((i) => [i.label, i.proposed_amount ?? 'unknown', i.basis]))].join('\n')
}

async function freeze(c, apartment, reason, ref) {
  if (String(reason || '').trim().length < 10) refuse('--reason (10+ characters) is required')
  await c.query('insert into public.biz_legacy_freeze (apartment_id, reason, approval_ref) values ($1,$2,$3) on conflict (apartment_id) do update set reason = excluded.reason, approval_ref = excluded.approval_ref, frozen_at = case when public.biz_legacy_freeze.lifted_at is null then public.biz_legacy_freeze.frozen_at else now() end, lifted_at = null, lifted_reason = null', [apartment, reason, ref])
}
async function unfreeze(c, apartment, reason) {
  if (String(reason || '').trim().length < 10) refuse('--reason (10+ characters) is required')
  const r = await c.query('update public.biz_legacy_freeze set lifted_at = now(), lifted_reason = $2 where apartment_id = $1 and lifted_at is null', [apartment, reason])
  if (!r.rowCount) refuse('the apartment is not frozen')
}

/** One transaction. hooks.beforeCommit is for tests. */
async function load(c, plan, planSha, ref, evidence = {}, { dryRun = false, hooks = {} } = {}) {
  if (plan.loader !== VERSION) refuse('the plan was made by another version of the loader')
  if (plan.errors) refuse(`the plan has ${plan.errors} error(s); resolve them and make a new plan`)
  await c.query('begin')
  try {
    await c.query("set local timezone = 'UTC'")
    if (!(await c.query('select pg_try_advisory_xact_lock($1::bigint) g', [LOCK_KEY])).rows[0].g) refuse('another load is running on this database')
    const done = (await c.query('select id, plan_hash from public.biz_legacy_load_runs where apartment_id = $1', [plan.apartment])).rows
    if (done.length) {
      if (done.length === 1 && done[0].plan_hash === planSha) { await c.query('rollback'); return { outcome: 'already_loaded', run: done[0].id } }
      refuse('this apartment\'s history was already loaded from a different plan')
    }
    if (!(await c.query('select 1 from public.biz_legacy_freeze where apartment_id = $1 and lifted_at is null for share', [plan.apartment])).rowCount) refuse('freeze the apartment\'s earlier records first')
    const again = buildPlan(plan.apartment, plan.cutover, await readSource(c, plan.apartment), evidence)
    if (sha(planText(again)) !== planSha) refuse(again.source_hash !== plan.source_hash ? 'the old records changed after the plan was made; make and review a new plan' : 'the plan cannot be reproduced (the flats or the evidence file changed); make and review a new plan')
    const run = (await c.query('insert into public.biz_legacy_load_runs (apartment_id, cutover_date, source_hash, plan_hash, approval_ref, loader_version, counts) values ($1,$2,$3,$4,$5,$6,$7) returning id', [plan.apartment, plan.cutover, plan.source_hash, planSha, ref, VERSION, JSON.stringify(plan.counts)])).rows[0].id
    const n = (await c.query(`insert into public.biz_legacy_records (run_id, apartment_id, flat_id, record_type, source_table, source_key, month, occurred_on, amount, amount_basis, evidence, label, payload, row_hash)
      select $1, $2, r.flat_id, r.record_type, r.source_table, r.source_key, r.month, r.occurred_on, r.amount::numeric, r.amount_basis, r.evidence, r.label, r.payload, r.row_hash
      from jsonb_to_recordset($3::jsonb) r(flat_id uuid, record_type text, source_table text, source_key text, month date, occurred_on date, amount text, amount_basis text, evidence text, label text, payload jsonb, row_hash text)`, [run, plan.apartment, JSON.stringify(plan.records)])).rowCount
    if (n !== plan.records.length) throw new Error('loaded ' + n + ' of ' + plan.records.length + ' records')
    if (plan.items.some((i) => i.kind === 'deposit') && !(await c.query("select to_regclass('public.biz_deposits') is not null as x")).rows[0].x) refuse('the plan holds refundable deposits but this database does not have package 7a (refundable deposits)')
    let b = (await c.query("select id, status, cutover_date = $2::date as same from public.biz_opening_batches where apartment_id = $1 and status <> 'cancelled' for update", [plan.apartment, plan.cutover])).rows[0]
    if (b && (b.status !== 'draft' || !b.same)) refuse('opening balances are already being prepared for another date or are past the draft stage')
    if (b) await c.query('update public.biz_opening_batches set run_id = $2 where id = $1', [b.id, run])
    else b = (await c.query('insert into public.biz_opening_batches (apartment_id, cutover_date, run_id) values ($1,$2,$3) returning id', [plan.apartment, plan.cutover, run])).rows[0]
    // proposals only: an item a person has already decided keeps that decision
    await c.query(`insert into public.biz_opening_items (batch_id, apartment_id, item_key, kind, flat_id, party_name, fund_code, fund_kind, fund_name, label, proposed_amount, basis, source, detail)
      select $1, $2, i.item_key, i.kind, i.flat_id, i.party_name, i.fund_code, i.fund_kind, i.fund_name, i.label, i.proposed_amount::numeric, i.basis, i.source, i.detail
      from jsonb_to_recordset($3::jsonb) i(item_key text, kind text, flat_id uuid, party_name text, fund_code text, fund_kind text, fund_name text, label text, proposed_amount text, basis text, source jsonb, detail jsonb)
      on conflict (batch_id, item_key) do update set proposed_amount = excluded.proposed_amount, basis = excluded.basis, source = excluded.source, detail = excluded.detail where public.biz_opening_items.decision = 'pending'`, [b.id, plan.apartment, JSON.stringify(plan.items)])
    await c.query('select public.biz_i_opening_seed($1)', [b.id])
    if (hooks.beforeCommit) await hooks.beforeCommit(c)
    if (dryRun) { await c.query('rollback'); return { outcome: 'dry_run_ok', records: n, items: plan.items.length } }
    await c.query('commit')
    return { outcome: 'loaded', run, batch: b.id, records: n, items: plan.items.length }
  } catch (e) { await c.query('rollback').catch(() => {}); throw e }
}

async function verify(c, apartment) {
  const out = []; const ck = (check, ok, detail = '') => out.push({ check, status: ok ? 'PASS' : 'FAIL', detail: String(detail) })
  const run = (await c.query('select *, cutover_date::text cut from public.biz_legacy_load_runs where apartment_id = $1', [apartment])).rows[0]
  if (!run) { ck('history loaded', false, 'no load is recorded'); return out }
  const src = await readSource(c, apartment)
  ck('old records unchanged since the plan', sourceHash(src) === run.source_hash)
  const have = (await c.query('select record_type, source_table, source_key, row_hash from public.biz_legacy_records where run_id = $1', [run.id])).rows
  ck('number of history records equals the run', have.length === Object.values(run.counts).reduce((a, k) => a + k.records, 0), have.length)
  // the "bill" records are one per flat that existed at the cutover (flats may be added later), so they are covered by the count above; everything else is compared one by one
  const key = (r) => r.record_type + '|' + r.source_table + '|' + r.source_key; const old = have.filter((r) => r.record_type !== 'bill'); const map = new Map(old.map((r) => [key(r), r.row_hash]))
  const want = buildPlan(apartment, run.cut, src).records.filter((r) => r.record_type !== 'bill' && (r.record_type !== 'document' || map.has(key(r))))
  ck('every old record has its history copy, identical', want.length === old.length && want.every((r) => map.get(key(r)) === r.row_hash), `${want.length} expected, ${old.length} loaded`)
  ck('the apartment\'s old records are frozen', (await c.query('select 1 from public.biz_legacy_freeze where apartment_id = $1 and lifted_at is null', [apartment])).rowCount === 1)
  const b = (await c.query("select * from public.biz_opening_batches where apartment_id = $1 and status <> 'cancelled'", [apartment])).rows[0]
  ck('opening balances exist', !!b, b && b.status)
  if (b && b.status === 'posted') {
    const q = async (s) => (await c.query(s, [b.id])).rows[0]
    const j = await q(`select count(*) filter (where i.decision = 'confirmed' and i.kind <> 'meter_reading' and t.id is null) missing, count(*) filter (where i.decision <> 'confirmed' and i.txn_id is not null) extra,
      count(*) filter (where t.id is not null and (t.kind <> 'opening' or t.txn_date <> b.cutover_date - 1 or (select sum(e.amount) from public.fnd_ledger_entries e where e.txn_id = t.id and e.side = 'debit') <> abs(i.amount))) wrong
      from public.biz_opening_items i join public.biz_opening_batches b on b.id = i.batch_id left join public.fnd_ledger_transactions t on t.id = i.txn_id where i.batch_id = $1`)
    ck('each approved opening has exactly one ledger entry of that amount, dated the day before cutover', Number(j.missing) + Number(j.extra) + Number(j.wrong) === 0, JSON.stringify(j))
    const o = await q(`select (select count(*) from public.fnd_ledger_transactions t where t.apartment_id = b.apartment_id and t.kind = 'opening' and t.id not in (select txn_id from public.biz_opening_items where batch_id = b.id and txn_id is not null)) strays, (select count(*) from public.fnd_ledger_transactions t where t.apartment_id = b.apartment_id and t.kind <> 'opening' and t.txn_date < b.cutover_date) early,
      (select coalesce(sum(amount), 0) from public.biz_opening_items where batch_id = b.id and kind = 'dues' and decision = 'confirmed') dues, (select coalesce(sum(x.total), 0) from public.biz_maint_bills x join public.biz_maint_periods p on p.id = x.period_id where p.apartment_id = b.apartment_id and p.period_kind = 'opening' and p.status in ('published', 'collection', 'closed')) bills from public.biz_opening_batches b where b.id = $1`)
    ck('no other opening entry exists', Number(o.strays) === 0, o.strays); ck('nothing else is dated before the cutover', Number(o.early) === 0, o.early); ck('brought-forward bills equal the approved dues', Number(o.dues) === Number(o.bills), JSON.stringify(o))
  }
  return out
}

function connection(args, env, ref, shaValue) {
  const url = env.NIVENXA_MIGRATE_DATABASE_URL
  const local = url && ['localhost', '127.0.0.1'].includes(new URL(url).hostname)
  const conn = url ? { connectionString: url, ...(local ? {} : { ssl: tlsOptions(env, new URL(url).hostname).ssl }) } : { host: env.SUPABASE_host, port: Number(env.SUPABASE_port || 5432), database: env.SUPABASE_database || 'postgres', user: env.SUPABASE_user, password: env.SUPABASE_DB_PASSWORD, ssl: env.SUPABASE_host ? tlsOptions(env, env.SUPABASE_host).ssl : undefined }
  if (!url && !conn.host) refuse('no database is configured (NIVENXA_MIGRATE_DATABASE_URL, or run through with-env.cjs)')
  try { checkPolicy({ connection: conn, sha256: shaValue, approvalRef: ref, expectRef: args['expect-ref'] }, env) } catch (e) { refuse(e.message) }
  return new Client(conn)
}

async function main(argv, env = process.env, log = console.log) {
  const cmd = argv[0]; const args = {}
  for (let i = 1; i < argv.length; i++) if (argv[i].startsWith('--')) { const k = argv[i].slice(2); if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) args[k] = true; else args[k] = argv[++i] }
  if (!['inventory', 'plan', 'freeze', 'unfreeze', 'load', 'verify'].includes(cmd)) { log('usage: living-cutover-loader.cjs inventory|plan|freeze|unfreeze|load|verify (see the head of the file)'); return 2 }
  const writes = ['freeze', 'unfreeze', 'load'].includes(cmd)
  if (writes && (args['approval-ref'] === true || String(args['approval-ref'] || '').length < 8)) refuse('--approval-ref (8+ characters) is required')
  let plan, planSha
  if (cmd === 'load') {
    let raw; try { raw = fs.readFileSync(args.plan, 'utf8') } catch { refuse('--plan cannot be read') }
    planSha = sha(raw); if (planSha !== args['plan-sha256']) refuse('--plan-sha256 does not equal the plan file (the approved SHA-256 is required)')
    plan = JSON.parse(raw)
  } else if (!UUID.test(args.apartment || '')) refuse('--apartment must be an apartment id')
  let evidence = {}; if (args.evidence) { try { evidence = JSON.parse(fs.readFileSync(args.evidence, 'utf8')) } catch { refuse('--evidence is not readable JSON') } }
  if (cmd === 'plan') {
    if (!args.out || args.out === true) refuse('--out <folder> is required')
    const rel = path.relative(path.resolve(__dirname, '..', '..', '..'), path.resolve(args.out))
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) refuse('--out must be outside the repository: a plan contains personal data')
  }
  const c = connection(args, env, args['approval-ref'] || 'read-only-run', planSha || 'a'.repeat(64))
  await c.connect()
  try {
    await c.query("set timezone = 'UTC'"); await c.query("set lock_timeout = '10s'")
    if (!writes) await c.query('begin transaction isolation level repeatable read read only')
    if (cmd === 'inventory') { const s = await readSource(c, args.apartment); log(JSON.stringify({ apartment: args.apartment, rows: Object.fromEntries(TABLES.map((t) => [t, s[t].length])), source_hash: sourceHash(s) }, null, 2)); return 0 }
    if (cmd === 'plan') {
      const p = buildPlan(args.apartment, args.cutover, await readSource(c, args.apartment), evidence); const text = planText(p); const h = sha(text)
      fs.mkdirSync(args.out, { recursive: true }); fs.writeFileSync(path.join(args.out, 'plan.json'), text); fs.writeFileSync(path.join(args.out, 'plan.md'), planMarkdown(p, h))
      log(JSON.stringify({ plan_sha256: h, errors: p.errors, exceptions: p.exceptions.length, counts: p.counts, openings: p.items.length, unknown: p.items.filter((i) => i.basis === 'unknown').length }, null, 2)); return p.errors ? 1 : 0
    }
    if (cmd === 'freeze') { await freeze(c, args.apartment, args.reason, args['approval-ref']); log('frozen'); return 0 }
    if (cmd === 'unfreeze') { await unfreeze(c, args.apartment, args.reason); log('unfrozen'); return 0 }
    if (cmd === 'load') { log(JSON.stringify(await load(c, plan, planSha, args['approval-ref'], evidence, { dryRun: !!args['dry-run'] }), null, 2)); return 0 }
    const v = await verify(c, args.apartment); for (const r of v) log(`${r.status} ${r.check}${r.detail ? '  [' + r.detail + ']' : ''}`)
    return v.some((r) => r.status === 'FAIL') ? 1 : 0
  } finally { if (!writes) await c.query('rollback').catch(() => {}); await c.end().catch(() => {}) }
}
module.exports = { main, buildPlan, planText, planMarkdown, readSource, sourceHash, load, freeze, unfreeze, verify, sha, Refusal }
if (require.main === module) main(process.argv.slice(2)).then((x) => process.exit(x)).catch((e) => { console.error((e instanceof Refusal ? 'REFUSED: ' : 'ERR ') + sanitise(e.message, process.env)); process.exit(e instanceof Refusal ? 3 : 1) })
