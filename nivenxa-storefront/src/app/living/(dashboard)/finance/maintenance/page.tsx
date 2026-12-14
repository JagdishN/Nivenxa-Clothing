import { requireMembership } from '@/lib/living/auth'
import { readView, type FinanceViewName } from '@/lib/living/api/finance'
import { readiness } from '@/lib/living/api/operations'
import { EmptyState, ErrorState, Money, PageHeader, StatCard, StatusBadge } from '@/app/living/_ui/ui'
import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import { MonthPicker, Readiness, Tabs, explainInputs, monthParam, type ReadinessResult } from '../shared'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'

// Unified maintenance workspace: Readiness, Calculation, Bill preview, Collection, History. Every amount is calculated by the database; this page shows it and explains it. Draft calculation consumes nothing.
export const dynamic = 'force-dynamic'
const TABS = [{ id: 'readiness', label: 'Readiness' }, { id: 'calculation', label: 'Calculation' }, { id: 'preview', label: 'Bill preview' }, { id: 'collection', label: 'Collection' }, { id: 'history', label: 'History' }]
type Row = Record<string, string | number | boolean | null>
const BASE = '/living/finance/maintenance'
const METHOD: Record<string, string> = { equal: 'Equal share per flat', fixed: 'Fixed amount per flat', area: 'By flat area', flat_type: 'By flat type', consumption: 'By consumption', hybrid: 'Part equal, part by area' }

export default async function MaintenancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const month = monthParam(sp.month), tab = TABS.some((t) => t.id === sp.tab) ? String(sp.tab) : 'readiness'
  const rd = await readiness(supabase, 'maintenance', apartment.id, month)
  if (!rd.ok) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Maintenance" /><ErrorState title="The maintenance ledger is not available for this apartment yet." hint="Your existing maintenance pages are unaffected. Ask your administrator when the new ledger will be enabled." /></div>
  const r = rd.value as ReadinessResult
  const get = async (v: FinanceViewName, f: Record<string, string> = {}) => { const x = await readView(supabase, v, apartment.id, f); return x.ok ? (x.value as Row[]) : [] }
  const pid = r.period_id
  const [charges, preview, bills, periods] = await Promise.all([pid ? get('charges', { period_id: pid }) : [], pid ? get('billPreview', { period_id: pid }) : [], get('bills', { month }), get('periods')])
  const A = `apartments/${apartment.id}/ops/maintenance`, editable = r.period_status === 'draft' || r.period_status === 'calculated'
  const byFlat = new Map<string, Row[]>(); for (const row of preview) { const k = String(row.flat_no); byFlat.set(k, [...(byFlat.get(k) ?? []), row]) }
  const previewTotal = [...byFlat.values()].reduce((a, rows) => a + Number(rows[0]?.bill_total ?? 0), 0)
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title="Maintenance" sub="Check readiness, calculate, preview and publish monthly bills in one place." />
      <MonthPicker base={BASE} tab={tab} month={month} />
      <Tabs base={BASE} month={month} active={tab} tabs={TABS} />

      {tab === 'readiness' ? <div className={s.layout}>
        <Readiness r={r} month={month}>{pid === null ? <div className={s.actions}><ActionButton path={`${A}/open-period`} body={{ month }} label="Open the billing period for this month" /></div> : null}</Readiness>
        {r.period_status ? <aside className={s.panel}><h3 style={{ marginTop: 0 }}>Period</h3><p><StatusBadge tone={editable ? 'warn' : 'ok'}>{r.period_status}</StatusBadge></p>
          <p className={s.sub}>Water billing for this month is separate and is checked in the Water workspace.</p></aside> : null}
      </div> : null}

      {tab === 'calculation' ? <div className={s.layout}>
        <div>
          {pid === null ? <EmptyState title="Open the billing period first" hint="Use the Readiness tab." /> : <>
            <h2>Charges</h2>
            {charges.length === 0 ? <EmptyState title="No charges yet" hint="Add the regular monthly charges. Approved recovery instalments due this month are added automatically when the bills are calculated." /> : (
              <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Charges</caption><thead><tr><th>Description</th><th>How it is shared</th><th className={s.num}>Amount</th><th /></tr></thead>
                <tbody>{charges.map((c) => <tr key={String(c.id)}><td>{c.description}</td><td>{METHOD[String(c.method)] ?? c.method}</td><td className={s.num}>{c.total_amount !== null ? <Money value={c.total_amount} /> : '—'}</td><td>{editable ? <ActionButton quiet path={`periods/${pid}/ops/period/remove-charge`} body={{ chargeId: c.id }} label="Remove" confirm={`Remove "${c.description}" from this period?`} /> : null}</td></tr>)}</tbody></table></div>)}
            {editable ? <div className={s.actions}><ActionButton path={`periods/${pid}/ops/period/calculate`} label={r.period_status === 'calculated' ? 'Recalculate' : 'Calculate draft'} quiet={!r.ready} /></div> : null}
            {!r.ready ? <p className={s.sub}>The calculation will be refused until the items on the Readiness tab are fixed. Nothing is saved by a refused calculation.</p> : null}
          </>}
        </div>
        {pid && editable ? <OpForm title="Add a charge" path={`periods/${pid}/ops/period/set-charge`} submit="Add charge" fields={[
          { name: 'description', label: 'Description', required: true }, { name: 'method', label: 'How it is shared', type: 'select', required: true, options: Object.entries(METHOD).map(([value, label]) => ({ value, label })) },
          { name: 'total', label: 'Total amount (not needed for fixed)', type: 'number' }, { name: 'amountPerFlat', label: 'Amount per flat (fixed method)', type: 'number' }, { name: 'equalShare', label: 'Equal part, 0 to 1 (hybrid method)', type: 'number' }]} /> : null}
      </div> : null}

      {tab === 'preview' ? <div>
        {byFlat.size === 0 ? <EmptyState title="No calculated bills for this month" hint="Calculate a draft on the Calculation tab." /> : <>
          <div className={s.cards}><StatCard label="Flats" value={byFlat.size} /><StatCard label="Total of all bills" value={<Money value={previewTotal} />} /><StatCard label="Status" value={<StatusBadge tone={editable ? 'warn' : 'ok'}>{editable ? 'Draft' : String(r.period_status)}</StatusBadge>} /></div>
          {[...byFlat.entries()].map(([flat, rows]) => (
            <section key={flat} aria-label={`Flat ${flat}`} style={{ marginBottom: '1rem' }}>
              <h3>Flat {flat} · <Money value={rows[0]?.bill_total} /></h3>
              <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Why flat {flat} is charged</caption><thead><tr><th>Item</th><th>Type</th><th className={s.num}>Amount</th><th>How it was calculated</th></tr></thead>
                <tbody>{rows.map((x, i) => <tr key={i}><td>{x.description}</td><td>{x.item_kind === 'recovery' ? 'Expense recovery instalment' : 'Regular charge'}</td><td className={s.num}><Money value={x.amount} /></td><td className={s.sub}>{explainInputs(x.inputs)}</td></tr>)}</tbody></table></div>
            </section>))}
          {pid && editable ? <div className={s.actions}><ActionButton needsKey path={`periods/${pid}/publish`} label="Publish bills" confirm="Publishing creates the bills for every flat and consumes this month's recovery instalments. Published bills cannot be edited; later corrections are adjustments. Publish now?" /></div> : null}
          {pid && (r.period_status === 'published' || r.period_status === 'collection') ? <div className={s.actions}><ActionButton quiet path={`periods/${pid}/ops/period/set-status`} body={{ status: 'closed' }} label="Close period" confirm="Closing is only allowed when nothing is outstanding. Close this period?" /></div> : null}
        </>}
        <OpForm title="Supplementary billing" path={`${A}/open-period`} submit="Open supplementary period" fixed={{ month, supplementary: true }} fields={[]} />
      </div> : null}

      {tab === 'collection' ? <div>
        {bills.length === 0 ? <EmptyState title="No published bills for this month" /> : (
          <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Collection</caption><thead><tr><th>Flat</th><th className={s.num}>Billed</th><th className={s.num}>Paid</th><th className={s.num}>Outstanding</th><th>Status</th></tr></thead>
            <tbody>{bills.map((b) => { const out = Number(b.outstanding); return <tr key={String(b.bill_id)}><td>{b.flat_no}<div className={s.sub}>{b.period_kind === 'water' ? 'Water' : 'Maintenance'}</div></td><td className={s.num}><Money value={b.total} /></td><td className={s.num}><Money value={b.paid} /></td><td className={s.num}><Money value={b.outstanding} /></td><td><StatusBadge tone={out <= 0 ? 'ok' : Number(b.paid) > 0 ? 'warn' : 'bad'}>{out <= 0 ? 'Paid' : Number(b.paid) > 0 ? 'Part paid' : 'Unpaid'}</StatusBadge></td></tr> })}</tbody></table></div>)}
        <p className={s.sub}>Payments are recorded from the payments workspace. A payment is confirmed only by a manager from a bank statement or cash receipt; opening a payment app or sending a screenshot confirms nothing.</p>
      </div> : null}

      {tab === 'history' ? <div>
        {periods.length === 0 ? <EmptyState title="No billing periods yet" /> : (
          <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Billing periods</caption><thead><tr><th>Month</th><th>Status</th><th className={s.num}>Regular</th><th className={s.num}>Recovery</th><th className={s.num}>Flats</th></tr></thead>
            <tbody>{periods.map((p) => <tr key={String(p.period_id)}><td>{String(p.month).slice(0, 7)}{Number(p.seq) > 1 ? ` (supplementary ${p.seq})` : ''}</td><td><StatusBadge tone={p.status === 'draft' || p.status === 'calculated' ? 'warn' : 'ok'}>{String(p.status)}</StatusBadge></td><td className={s.num}><Money value={p.regular_billed} /></td><td className={s.num}><Money value={p.recovery_billed} /></td><td className={s.num}>{p.flats_billed}</td></tr>)}</tbody></table></div>)}
      </div> : null}
    </div>
  )
}
