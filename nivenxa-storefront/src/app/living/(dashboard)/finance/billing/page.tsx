import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { readView, type FinanceViewName } from '@/lib/living/api/finance'
import { runOperation } from '@/lib/living/api/operations'
import { EmptyState, ErrorState, Money, PageHeader, StatCard, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import { MonthPicker, explainInputs, monthKey, monthLabel, monthParam } from '../shared'
import BulkReadings from '../water/BulkReadings'
import { CalculateControl, PublishMonth, StepMark } from './BillingClient'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'

// Unified Monthly Billing workspace: five steps, any order for the first three, real dependencies for the last two. Every figure and every readiness item comes from the database (biz_billing_workspace and the
// consolidated preview view); this page shows them and offers the action that resolves each item in place. Maintenance and water remain separate financial modules underneath.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
interface Item { code: string; severity: 'blocker' | 'warning' | 'info'; message: string; flat_no?: string; serial?: string; fault_id?: string }
interface Step { step: string; order: number; applicable: boolean; marked: string | null; stale: boolean; blockers: number; items: Item[]; needs_period: boolean }
interface Calc { period_id: string | null; period_status: string | null; calculation: 'fresh' | 'stale' | 'none' | 'unknown' | 'published' | 'not_opened' | 'not_applicable'; calculated_at?: string | null; snapshot?: { total_cost: number; recoverable: number; gap: number; common_units: number; estimated_readings: number } | null }
interface Workspace { month: string; water_applicable: boolean; steps: Step[]; maintenance: Calc; water: Calc; publish_blockers: { code: string; message: string }[]; can_publish: boolean }
const BASE = '/living/finance/billing'
const LABEL: Record<string, string> = { common_maintenance: 'Common maintenance', meter_readings: 'Water meter readings', water_supply: 'Water supply costs and billing rules', calculate: 'Calculate the bills', review: 'Review and publish' }
const TONE: Record<string, Tone> = { blocker: 'bad', warning: 'warn', info: 'info' }
const SEV: Record<string, string> = { blocker: 'Must fix', warning: 'Check', info: 'For information' }
const num = (x: unknown) => Number(x ?? 0)

function stepState(st: Step): { tone: Tone; text: string } {
  if (st.blockers > 0) return { tone: 'bad', text: `${st.blockers} to fix` }
  if (st.stale) return { tone: 'warn', text: 'Changed' }
  if (st.marked === 'complete') return { tone: 'ok', text: 'Complete' }
  if (st.marked === 'in_progress') return { tone: 'info', text: 'In progress' }
  return { tone: 'neutral', text: 'Not started' }
}

export default async function MonthlyBillingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const month = monthParam(sp.month)
  const r = await runOperation(supabase, 'apartment', apartment.id, 'billing/workspace', { month }, null)
  if (!r.ok) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Monthly Billing" /><ErrorState title="Monthly billing is not available for this apartment yet." hint="Your existing billing pages are unaffected. Ask your administrator when the new ledger will be enabled." /></div>
  const w = r.value as Workspace
  const stepOf = (k: string) => w.steps.find((x) => x.step === k)
  const visible = ['common_maintenance', ...(w.water_applicable ? ['meter_readings', 'water_supply'] : []), 'calculate', 'review']
  const wanted = typeof sp.step === 'string' && visible.includes(sp.step) ? sp.step : 'common_maintenance'
  const A = `apartments/${apartment.id}/ops`
  const get = async (v: FinanceViewName, f: Record<string, string> = {}, o: { all?: boolean; order?: string } = {}) => { const x = await readView(supabase, v, apartment.id, f, o); return x.ok ? (x.value as Row[]) : [] }
  const anyBlockers = w.steps.reduce((a, x) => a + x.blockers, 0)
  const calcState = (c: Calc) => c.calculation
  // out of date = the fingerprint says the inputs changed, OR the period was calculated before and an input change has already returned it to draft (so the screen regenerates it instead of asking anyone to go back)
  const invalidated = (c: Calc) => ['stale', 'unknown'].includes(c.calculation) || (c.calculation === 'none' && !!c.calculated_at)
  const everythingFresh = ['fresh', 'published'].includes(w.maintenance.calculation) && (!w.water_applicable || ['fresh', 'published'].includes(w.water.calculation))
  const calcDone = everythingFresh
  const status = (k: string): { tone: Tone; text: string } => {
    if (k === 'calculate') { if (anyBlockers > 0) return { tone: 'neutral', text: 'Waiting' }; return calcDone ? { tone: 'ok', text: 'Calculated' } : (w.maintenance.calculation === 'stale' || w.water.calculation === 'stale' ? { tone: 'warn', text: 'Out of date' } : { tone: 'neutral', text: 'Not calculated' }) }
    if (k === 'review') { if (w.maintenance.calculation === 'published') return { tone: 'ok', text: 'Published' }; return w.can_publish ? { tone: 'info', text: 'Ready' } : { tone: 'neutral', text: 'Waiting' } }
    const st = stepOf(k); return st ? stepState(st) : { tone: 'neutral', text: '' }
  }

  let content: React.ReactNode = null
  const issues = (items: Item[]) => items.length === 0 ? <p className={s.sub}>Nothing to fix here.</p> : (
    <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>{items.map((i, n) => (
      <li key={n} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', padding: '0.4rem 0', borderBottom: '1px solid var(--nx-border)' }}>
        <StatusBadge tone={TONE[i.severity]}>{SEV[i.severity]}</StatusBadge><span style={{ flex: 1 }}>{i.message}</span>
        {i.code === 'utility_estimate_available' && i.fault_id ? <ActionButton quiet path={`${A}/utility-fault/apply-estimate`} body={{ faultId: i.fault_id, month }} label="Enter the authorised estimate" /> : null}
      </li>))}</ul>)

  if (wanted === 'common_maintenance') {
    const st = stepOf('common_maintenance') as Step
    const pid = w.maintenance.period_id
    const editable = !w.maintenance.period_status || ['draft', 'calculated'].includes(w.maintenance.period_status)
    const charges = pid ? await get('charges', { period_id: pid }) : []
    content = <div className={s.layout}><div>
      <h2>Common maintenance for {monthLabel(month)}</h2>
      {st.needs_period ? <div className={s.actions}><ActionButton path={`${A}/maintenance/open-period`} body={{ month }} label="Open the billing period for this month" /></div> : null}
      {pid ? (charges.length === 0 ? <EmptyState title="No charges yet" hint="Add the regular monthly charges. Approved recovery instalments due this month are added when the bills are calculated." /> : (
        <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Charges</caption><thead><tr><th>Description</th><th>How it is shared</th><th className={s.num}>Amount</th><th /></tr></thead>
          <tbody>{charges.map((c) => <tr key={String(c.id)}><td>{c.description}</td><td>{String(c.method).replace('_', ' ')}</td><td className={s.num}>{c.total_amount !== null ? <Money value={c.total_amount} /> : '—'}</td><td>{editable ? <ActionButton quiet path={`periods/${pid}/ops/period/remove-charge`} body={{ chargeId: c.id }} label="Remove" confirm={`Remove "${c.description}" from this month?`} /> : null}</td></tr>)}</tbody></table></div>)) : null}
      <h3>Items for this step</h3>{issues(st.items)}
      <StepMark apartmentId={apartment.id} month={month} step="common_maintenance" marked={st.marked} stale={st.stale} blockers={st.blockers} />
    </div>
    {pid && editable ? <OpForm title="Add a charge" path={`periods/${pid}/ops/period/set-charge`} submit="Add charge" fields={[
      { name: 'description', label: 'Description', required: true }, { name: 'method', label: 'How it is shared', type: 'select', required: true, options: [{ value: 'equal', label: 'Equal share per flat' }, { value: 'fixed', label: 'Fixed amount per flat' }, { value: 'area', label: 'By flat area' }, { value: 'flat_type', label: 'By flat type' }, { value: 'consumption', label: 'By consumption' }, { value: 'hybrid', label: 'Part equal, part by area' }] },
      { name: 'total', label: 'Total amount (not needed for fixed)', type: 'number' }, { name: 'amountPerFlat', label: 'Amount per flat (fixed method)', type: 'number' }, { name: 'equalShare', label: 'Equal part, 0 to 1 (hybrid method)', type: 'number' }]} /> : null}
    </div>
  } else if (wanted === 'meter_readings') {
    const st = stepOf('meter_readings') as Step
    const [meters, readings, rPhotos, rItems, rDrafts] = await Promise.all([get('waterMeters', {}, { all: true, order: 'serial' }), get('waterReadings', { month }, { all: true, order: 'reading_id' }), get('readingPhotos', { month }, { order: 'uploaded_at' }), get('readingPhotoItems', { month }, { all: true, order: 'seq' }), get('readingDrafts', { month })])
    const flatRows = ((await supabase.from('living_flats').select('id, flat_no').eq('apartment_id', apartment.id).order('flat_no')).data ?? []) as { id: string; flat_no: string }[]
    const flatNo = new Map(flatRows.map((x) => [x.id, x.flat_no]))
    const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10)
    const bulkLines = meters.filter((m) => String(m.installed_on).slice(0, 10) <= monthEnd && (!m.removed_on || String(m.removed_on).slice(0, 10) >= month)).map((m) => ({ serial: String(m.serial), flat_no: m.flat_id ? (flatNo.get(String(m.flat_id)) ?? '') : '', scope: String(m.scope), closing: String(readings.find((x) => String(x.serial) === String(m.serial))?.closing ?? '') }))
    content = <div>
      <h2>Water meter readings for {monthLabel(month)}</h2>
      <h3>Items for this step</h3>{issues(st.items)}
      <BulkReadings key={month} apartmentId={apartment.id} month={month} meters={bulkLines} photos={rPhotos as never} items={(rItems as { status: string }[]).filter((i) => i.status === 'pending') as never} draft={rDrafts[0] ? ({ version: Number(rDrafts[0].version), rows: rDrafts[0].rows as unknown as Record<string, unknown>[], updated_at: String(rDrafts[0].updated_at) }) : null} />
      <p className={s.sub}>A faulty meter is reported and replaced from <Link href={`/living/finance/water?tab=faults&month=${monthKey(month)}`}>Meter faults</Link>, flat meters and common or source meters alike.</p>
      <StepMark apartmentId={apartment.id} month={month} step="meter_readings" marked={st.marked} stale={st.stale} blockers={st.blockers} />
    </div>
  } else if (wanted === 'water_supply') {
    const st = stepOf('water_supply') as Step
    const [sources, supply] = await Promise.all([get('waterSources'), get('waterSupply', { month })])
    content = <div className={s.layout}><div>
      <h2>Water supply costs and billing rules for {monthLabel(month)}</h2>
      {supply.length === 0 ? <EmptyState title="No supply recorded for this month" hint="Add the quantity delivered and its cost." /> : (
        <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Supply entries</caption><thead><tr><th>Note</th><th className={s.num}>Quantity</th><th className={s.num}>Cost</th></tr></thead>
          <tbody>{supply.map((x) => <tr key={String(x.id)}><td>{x.note ?? ''}</td><td className={s.num}>{x.quantity}</td><td className={s.num}><Money value={x.cost} /></td></tr>)}</tbody></table></div>)}
      <h3>Items for this step</h3>{issues(st.items)}
      <p className={s.sub}>The tariff, the billing basis, flat modes and gap treatment are set once and reused every month in <Link href={`/living/finance/water?tab=tariff&month=${monthKey(month)}`}>Water configuration</Link>; a change there after you finish this step is detected and the bills are recalculated.</p>
      <StepMark apartmentId={apartment.id} month={month} step="water_supply" marked={st.marked} stale={st.stale} blockers={st.blockers} />
    </div>
    <OpForm title="Record supply for this month" path={`${A}/water/add-supply`} submit="Add supply" fixed={{ month }} fields={[
      { name: 'sourceId', label: 'Source', type: 'select', required: true, options: sources.map((x) => ({ value: String(x.source_id), label: `${x.name} (${String(x.kind).replace('_', ' ')})` })) }, { name: 'quantity', label: 'Quantity delivered', type: 'number', required: true }, { name: 'cost', label: 'Cost', type: 'number', required: true }, { name: 'note', label: 'Note' }]} />
    </div>
  } else if (wanted === 'calculate') {
    const blocked = w.steps.filter((x) => x.blockers > 0)
    const why = blocked.length ? `Resolve the items in: ${blocked.map((x) => LABEL[x.step]).join(', ')}.` : null
    const snap = w.water.snapshot
    content = <div>
      <h2>Calculate the bills for {monthLabel(month)}</h2>
      <div className={s.cards}>
        <StatCard label="Maintenance bills" value={<StatusBadge tone={w.maintenance.calculation === 'fresh' || w.maintenance.calculation === 'published' ? 'ok' : w.maintenance.calculation === 'stale' ? 'warn' : 'neutral'}>{({ fresh: 'Up to date', published: 'Published', stale: 'Out of date', none: 'Not calculated', unknown: 'Recalculate here', not_opened: 'Not started' } as Record<string, string>)[calcState(w.maintenance)] ?? ''}</StatusBadge>} />
        {w.water_applicable ? <StatCard label="Water bills" value={<StatusBadge tone={w.water.calculation === 'fresh' || w.water.calculation === 'published' ? 'ok' : w.water.calculation === 'stale' ? 'warn' : 'neutral'}>{({ fresh: 'Up to date', published: 'Published', stale: 'Out of date', none: 'Not calculated', unknown: 'Recalculate here', not_opened: 'Not started' } as Record<string, string>)[calcState(w.water)] ?? ''}</StatusBadge>} /> : null}
      </div>
      <CalculateControl apartmentId={apartment.id} month={month} state={(invalidated(w.maintenance) || (w.water_applicable && invalidated(w.water)) ? 'stale' : calcDone ? (w.maintenance.calculation === 'published' ? 'published' : 'fresh') : 'none')} canCalculate={anyBlockers === 0 && w.maintenance.calculation !== 'published'} why={why} />
      {snap ? <><h3>Water cost and recovery</h3>
        <div className={s.cards}><StatCard label="Actual water cost" value={<Money value={snap.total_cost} />} /><StatCard label="Billed to flats" value={<Money value={snap.recoverable} />} /><StatCard label="Unbilled recovery gap" value={<Money value={snap.gap} />} /><StatCard label="Common-area units" value={snap.common_units} /></div>
        {num(snap.gap) !== 0 ? <p className={s.sub}>The unbilled gap is water cost that is not billed to any flat this month. It is shown here and is never spread over flats without an explicit decision; decide whether to carry it forward under <Link href={`/living/finance/water?tab=approvals&month=${monthKey(month)}`}>Water approvals</Link>.</p> : null}</> : null}
    </div>
  } else {
    const cons = await get('billingConsolidated', { month }, { all: true, order: 'flat_no' })
    const periods = await get('periods')
    const sum = (k: string) => cons.reduce((a, x) => a + num(x[k]), 0)
    const mperiod = periods.find((p) => String(p.period_id) === w.maintenance.period_id)
    const mOk = mperiod ? Math.abs(num(mperiod.regular_billed) + num(mperiod.recovery_billed) - (sum('maintenance') + sum('recovery'))) < 0.005 : true
    const snap = w.water.snapshot
    const wOk = snap ? Math.abs(num(snap.recoverable) - sum('water')) < 0.005 : true
    const published = w.maintenance.calculation === 'published'
    const summary = { apartment: apartment.name ?? 'Apartment', monthLabel: monthLabel(month), flats: cons.length, maintenance: sum('maintenance'), recovery: sum('recovery'), water: sum('water'), newCharges: sum('new_charges'), previousDues: sum('previous_outstanding'), netPayable: sum('net_payable'), creditsAvailable: sum('advance_available'), reimbursementPending: sum('reimbursement_pending'), faultAdjustments: sum('fault_adjustments') }
    content = <div>
      <h2>Review and publish {monthLabel(month)}</h2>
      {cons.length === 0 ? <EmptyState title="Nothing to review yet" hint="Calculate the bills first (step 4)." /> : <>
        <div className={s.cards}><StatCard label="Flats" value={cons.length} /><StatCard label="Maintenance" value={<Money value={summary.maintenance + summary.recovery} />} /><StatCard label="Water" value={<Money value={summary.water} />} /><StatCard label="New charges" value={<Money value={summary.newCharges} />} /><StatCard label="Earlier dues" value={<Money value={summary.previousDues} />} /><StatCard label="Net payable" value={<Money value={summary.netPayable} />} /></div>
        <p aria-label="Reconciliation"><StatusBadge tone={mOk ? 'ok' : 'bad'}>{mOk ? 'Maintenance bills add up to the calculated period total' : 'Maintenance bills do not add up to the period total'}</StatusBadge> {w.water_applicable ? <StatusBadge tone={wOk ? 'ok' : 'bad'}>{wOk ? 'Water bills add up to the amount billed in the water calculation' : 'Water bills do not add up to the water calculation'}</StatusBadge> : null}</p>
        <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>One bill per flat</caption>
          <thead><tr><th>Flat</th><th className={s.num}>Maintenance</th><th className={s.num}>Recovery</th><th className={s.num}>Water</th><th className={s.num}>New charges</th><th className={s.num}>Earlier dues</th><th className={s.num}>Net payable</th></tr></thead>
          <tbody>{cons.map((x) => <tr key={String(x.flat_id)}><td><details><summary>{x.flat_no}</summary>
            <ul style={{ margin: '0.5rem 0', paddingLeft: '1rem' }}>{(x.items as unknown as { kind: string; description: string; amount: number; inputs: unknown }[]).map((i, n) => <li key={n}>{i.description}: <Money value={i.amount} /> <span className={s.sub}>({String(i.kind).startsWith('water') ? 'Water' : i.kind.endsWith('recovery') ? 'Expense recovery instalment' : 'Regular charge'}{explainInputs(i.inputs) ? `; ${explainInputs(i.inputs)}` : ''})</span></li>)}
              {num(x.fault_adjustments) !== 0 ? <li>Broken-meter charges posted separately: <Money value={x.fault_adjustments} /></li> : null}
              {num(x.advance_available) > 0 ? <li>Advance available (not applied by publication): <Money value={x.advance_available} /></li> : null}
              {num(x.reimbursement_pending) > 0 ? <li>Reimbursement pending (not applied by publication): <Money value={x.reimbursement_pending} /></li> : null}</ul></details></td>
            <td className={s.num}><Money value={x.maintenance} /></td><td className={s.num}><Money value={x.recovery} /></td><td className={s.num}><Money value={x.water} /></td><td className={s.num}><Money value={x.new_charges} /></td><td className={s.num}><Money value={x.previous_outstanding} /></td><td className={s.num}><strong><Money value={x.net_payable} /></strong></td></tr>)}</tbody></table></div>
        <div className={s.actions}><Link className={s.btnQuiet} href={`/api/v1/living/finance/apartments/${apartment.id}/export/billing-month?month=${month}&format=xlsx`}>Excel</Link><Link className={s.btnQuiet} href={`/api/v1/living/finance/apartments/${apartment.id}/export/billing-month?month=${month}&format=pdf`}>PDF</Link></div>
        {published ? <p><StatusBadge tone="ok">Published</StatusBadge> This month is published. Corrections use adjustments, supplementary bills or reversals.</p>
          : <PublishMonth apartmentId={apartment.id} month={month} summary={summary} enabled={w.can_publish && mOk && wOk} why={w.publish_blockers[0]?.message ?? (!mOk || !wOk ? 'The totals do not reconcile; recalculate.' : null)} />}
      </>}
    </div>
  }

  const gv = await readView(supabase, 'notificationGaps', apartment.id, {}, { all: true })
  const missingNotices = gv.ok ? (gv.value as Row[]).reduce((a, g) => a + num(g.missing), 0) : 0
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title="Monthly Billing" sub="Prepare, calculate, review and publish one month's bills in one place. Your progress is saved." />
      <MonthPicker base={BASE} tab={wanted} month={month} />
      <nav aria-label="Billing steps" className={s.toolbar} style={{ borderBottom: '1px solid var(--nx-border)' }}>{visible.map((k, n) => {
        const st = status(k)
        return <Link key={k} href={`${BASE}?step=${k}&month=${monthKey(month)}`} aria-current={k === wanted ? 'step' : undefined} className={k === wanted ? s.btn : s.btnQuiet} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', textDecoration: 'none' }}>{n + 1}. {LABEL[k]} <StatusBadge tone={st.tone}>{st.text}</StatusBadge></Link>
      })}</nav>
      {w.maintenance.calculation === 'published' && (!w.water_applicable || w.water.calculation === 'published') ? <p><StatusBadge tone="ok">This month is published</StatusBadge></p> : null}
      {missingNotices > 0 ? <p role="status"><StatusBadge tone="warn">{missingNotices} published bill(s) have no notice yet</StatusBadge> <ActionButton quiet path={`${A}/notification/retry`} label="Create the missing notices" /></p> : null}
      {content}
    </div>
  )
}
