/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// NIVENXA LIVING POST-SNAPSHOT RECORDS REPORT (migration verification and reconciliation ONLY).
//
//   node scripts/ops/living-post-snapshot-report.cjs --snapshot <fingerprint at the staging snapshot>.json --current <fingerprint at the write freeze>.json --out-dir <dir>
//
// Both inputs are results of supabase/proposed/living-record-fingerprint.sql (the production read-only runner's result file, or a plain array of its rows).
// This script NEVER connects to a database and NEVER writes to one. It lists, per apartment, every legacy Living record that was CREATED, MODIFIED or DELETED
// between the two fingerprints, with its creation time, last recorded change time, financial effective date, status, migration status and reconciliation status.
// It is NOT an incremental migration mechanism: the production migration loads production's OWN records at the controlled write freeze (document 22, section 5).
// Exit codes: 0 report written (changes or not); 2 usage or input problem; 3 the two fingerprints are not comparable (different table structure).
const fs = require('fs')
const path = require('path')

const FINANCIAL = new Set(['living_advance_transfers', 'living_event_collections', 'living_event_expenses', 'living_expenses', 'living_financial_statements', 'living_flat_ledger',
  'living_maintenance_months', 'living_payments', 'living_reimbursement_settlements', 'living_slab_configs', 'living_tanker_rates', 'living_water_bill_snapshots',
  'living_water_readings', 'living_water_supply_costs'])
const ACCESS = new Set(['living_apartments', 'living_flats', 'living_memberships', 'living_flat_claims'])
// Tables whose rows record no change time at all: a modification is detected (the row fingerprint differs) but WHEN it happened is not recorded.
const NO_CHANGE_TIME = new Set(['living_advance_transfers', 'living_apartments', 'living_bill_documents', 'living_event_categories', 'living_event_collections', 'living_event_expenses',
  'living_events', 'living_expense_categories', 'living_flats', 'living_inventory_categories', 'living_inventory_units', 'living_notices', 'living_payments',
  'living_reimbursement_settlements', 'living_service_types', 'living_slab_configs', 'living_tanker_rates'])

const LIMITATIONS = [
  'Deletions: the existing application deletes some records outright (for example a payment) and keeps no audit trail. A deletion is detected because the record is in the snapshot fingerprint and not in the later one; the time of the deletion and who made it are not recorded anywhere.',
  'Change times: ' + NO_CHANGE_TIME.size + ' legacy tables keep no change time. A change to one of their records is detected (its row fingerprint differs) and reported with the change time "not recorded". Where a table has an updated_at column, the existing application sets it itself; the database does not maintain it, so it is reported as "as recorded by the application".',
  'Repeated changes: only the state at each fingerprint is compared. A record changed several times between them, or changed and changed back, shows as one change or none.',
  'Records created and deleted between the two fingerprints leave no trace in either and cannot be reported.',
  'Expense voids are the only legacy reversal with their own time (voided_at); they are reported as reversals. Other corrections are ordinary changes of a row.',
  'Values are compared by fingerprint only: the report says that a record changed, not what changed. The freeze-time reconciliation (document 22) compares the amounts.',
  'Shared lists (event categories, inventory categories and units, service types) have no apartment column: the apartment shown is the apartment of the person who added the entry.',
  'Stored documents (bills and receipts in storage) are not fingerprinted here; their database records are.',
]

const argv = process.argv.slice(2)
const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
const fail = (code, msg) => { console.error(msg); process.exit(code) }

function load(file, label) {
  let j
  try { j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')) } catch (e) { fail(2, `${label}: cannot read or parse ${path.basename(file)} (${e.message})`) }
  const rows = Array.isArray(j) ? j : j && Array.isArray(j.rows) ? j.rows : null
  if (!rows) fail(2, `${label}: no rows found (expected the fingerprint script's result)`)
  for (const r of rows) if (!('record_type' in r && 'record_id' in r && 'row_md5' in r)) fail(2, `${label}: a row is not a fingerprint row`)
  const takenAt = rows.find((r) => r.fingerprint_taken_at)?.fingerprint_taken_at || null
  const schema = new Map(rows.filter((r) => r.record_type === '__schema__').map((r) => [r.record_id, r.row_md5]))
  const recs = new Map(rows.filter((r) => r.record_type !== '__schema__').map((r) => [r.record_type + '/' + r.record_id, r]))
  return { takenAt, schema, recs, source: { file: path.basename(file), target: j && j.target ? j.target : null } }
}

const iso = (v) => (v ? new Date(v).toISOString() : '')
const day = (v) => (v ? String(v).slice(0, 10) : '')

function compare(snap, cur, snapshotAt) {
  const problems = []
  for (const [t, h] of snap.schema) if (cur.schema.has(t) && cur.schema.get(t) !== h) problems.push(`the columns of ${t} differ between the two fingerprints`)
  for (const t of snap.schema.keys()) if (!cur.schema.has(t)) problems.push(`${t} is missing from the later fingerprint`)
  if (problems.length) return { comparable: false, problems }
  const at = snapshotAt ? new Date(snapshotAt) : snap.takenAt ? new Date(snap.takenAt) : null
  const out = []
  const statusFor = (type, kind) => {
    const fin = FINANCIAL.has(type)
    const migration = kind === 'deleted'
      ? 'not in production at the freeze: the freeze-time load will not include it; the rehearsal (which did include it) must not be used as its evidence'
      : 'not covered by the staging rehearsal snapshot: the freeze-time load carries it from production\'s own records; confirm it in the freeze-time verification'
    const reconciliation = fin ? 'financial: re-reconcile this apartment at the freeze (balances, dues, cash) before reopening'
      : ACCESS.has(type) ? 'access: confirm identities, flats and roles at the freeze' : 'record count and fingerprint check only'
    return { migration, reconciliation, financial: fin }
  }
  for (const [k, r] of cur.recs) {
    const s = snap.recs.get(k)
    if (!s) {
      const createdBefore = at && r.created_at && new Date(r.created_at) <= at
      out.push({ change: 'created', anomaly: createdBefore ? 'its creation time is before the snapshot but it is not in the snapshot fingerprint: investigate' : '', ...row(r) , ...statusFor(r.record_type, 'created') })
    } else if (s.row_md5 !== r.row_md5) {
      const reversal = r.record_type === 'living_expenses' && r.status === 'voided' && s.status !== 'voided'
      out.push({ change: reversal ? 'reversed (voided)' : 'modified', anomaly: '', ...row(r), previous_status: s.status || '', ...statusFor(r.record_type, 'modified') })
    }
  }
  for (const [k, s] of snap.recs) if (!cur.recs.has(k)) out.push({ change: 'deleted', anomaly: '', ...row(s), changed_at: 'not recorded (deleted records leave no trace in the legacy tables)', ...statusFor(s.record_type, 'deleted') })
  const order = { created: 0, modified: 1, 'reversed (voided)': 2, deleted: 3 }
  out.sort((a, b) => (a.apartment_ref || '').localeCompare(b.apartment_ref || '') || a.record_type.localeCompare(b.record_type) || order[a.change] - order[b.change] || (a.created_at || '').localeCompare(b.created_at || ''))
  return { comparable: true, snapshotAt: at ? at.toISOString() : null, rows: out, totals: { snapshot: snap.recs.size, current: cur.recs.size } }

  function row(r) {
    const noTime = NO_CHANGE_TIME.has(r.record_type)
    return { apartment_ref: r.apartment_ref || 'unknown', record_type: r.record_type, record_id: r.record_id, created_at: iso(r.created_at),
      changed_at: r.changed_at ? iso(r.changed_at) + ' (as recorded by the application)' : noTime ? 'not recorded (this table keeps no change time)' : '',
      effective_date: day(r.effective_date), status: r.status || '' }
  }
}

function csv(rows) {
  const cols = ['apartment_ref', 'record_type', 'record_id', 'change', 'created_at', 'changed_at', 'effective_date', 'status', 'previous_status', 'financial', 'migration', 'reconciliation', 'anomaly']
  const q = (v) => { const s = v === undefined || v === null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }
  return [cols.join(','), ...rows.map((r) => cols.map((c) => q(r[c])).join(','))].join('\n') + '\n'
}

function markdown(res, snap, cur) {
  const L = ['# Living post-snapshot records report', '', `Snapshot fingerprint: ${snap.source.file} (taken ${snap.takenAt || 'unknown'}). Later fingerprint: ${cur.source.file} (taken ${cur.takenAt || 'unknown'}).`,
    `Snapshot time used: ${res.snapshotAt || 'unknown'}. Records: ${res.totals.snapshot} then ${res.totals.current}.`, '',
    'Purpose: migration verification and reconciliation. This report changes no record and is not a migration mechanism: production is migrated from its own records at the write freeze.', '']
  const byApt = new Map()
  for (const r of res.rows) { if (!byApt.has(r.apartment_ref)) byApt.set(r.apartment_ref, []); byApt.get(r.apartment_ref).push(r) }
  if (!res.rows.length) L.push('**No record was created, modified or deleted between the two fingerprints.**', '')
  for (const [a, rows] of byApt) {
    const n = (k) => rows.filter((r) => r.change === k).length
    L.push(`## Apartment ${a}`, '', `Created ${n('created')}, modified ${n('modified')}, reversed ${n('reversed (voided)')}, deleted ${n('deleted')}; financial records affected: ${rows.filter((r) => r.financial).length}.`, '',
      '| Record type | Record | Change | Created | Last change | Effective date | Status | Reconciliation |', '|---|---|---|---|---|---|---|---|')
    for (const r of rows) L.push(`| ${r.record_type.replace(/^living_/, '')} | ${r.record_id} | ${r.change}${r.anomaly ? ' (ANOMALY: ' + r.anomaly + ')' : ''} | ${r.created_at} | ${r.changed_at} | ${r.effective_date} | ${r.status} | ${r.reconciliation} |`)
    L.push('')
  }
  L.push('## Limitations', '', ...LIMITATIONS.map((x) => '- ' + x), '')
  return L.join('\n')
}

if (require.main === module) {
  const sFile = get('--snapshot'); const cFile = get('--current'); const outDir = get('--out-dir')
  if (!sFile || !cFile || !outDir) fail(2, 'usage: --snapshot <file.json> --current <file.json> --out-dir <dir> [--snapshot-at <ISO time>]')
  const snap = load(sFile, 'snapshot'); const cur = load(cFile, 'current')
  const res = compare(snap, cur, get('--snapshot-at'))
  if (!res.comparable) fail(3, 'NOT COMPARABLE: ' + res.problems.join('; ') + '. No report was written.')
  fs.mkdirSync(outDir, { recursive: true })
  const base = path.join(outDir, 'living-post-snapshot-report')
  fs.writeFileSync(base + '.json', JSON.stringify({ generatedUtc: new Date().toISOString(), snapshot: { ...snap.source, takenAt: snap.takenAt }, current: { ...cur.source, takenAt: cur.takenAt }, snapshotAt: res.snapshotAt, totals: res.totals, limitations: LIMITATIONS, rows: res.rows }, null, 1))
  fs.writeFileSync(base + '.csv', csv(res.rows))
  fs.writeFileSync(base + '.md', markdown(res, snap, cur))
  const count = (k) => res.rows.filter((r) => r.change === k).length
  console.log(JSON.stringify({ outcome: 'report written', created: count('created'), modified: count('modified'), reversed: count('reversed (voided)'), deleted: count('deleted'), anomalies: res.rows.filter((r) => r.anomaly).length, files: [base + '.json', base + '.csv', base + '.md'].map((f) => path.basename(f)) }))
}

module.exports = { compare, load, LIMITATIONS, FINANCIAL, NO_CHANGE_TIME }
