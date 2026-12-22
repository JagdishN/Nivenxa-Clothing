import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { getFlatNumbers } from '@/lib/living/queries'
import { readView, type FinanceViewName } from '@/lib/living/api/finance'
import { runOperation } from '@/lib/living/api/operations'
import { ErrorState, Money, Notice, Section, StatCard, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import { ButtonLink, Buttons } from '@/app/living/_ui/Button'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop, Stack } from '@/app/living/_ui/PageTop'
import HeaderMonth from '@/app/living/_ui/HeaderMonth'
import { Card } from '@/app/living/_ui/Page'
import SidePanel from '@/app/living/_ui/SidePanel'
import Steps, { type StepState } from '@/app/living/_ui/Steps'
import StepBar from '@/app/living/_ui/StepBar'
import Icon from '@/app/living/_ui/Icon'
import Explain from '@/app/living/_ui/Explain'
import Table from '@/app/living/_ui/Table'
import { monthText } from '@/app/living/_ui/dates'
import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import { explainInputs, monthKey, monthParam } from '../shared'
import BulkReadings from '../water/BulkReadings'
import { CalculateControl, PublishMonth, StepMark, type AdjustmentPreview } from './BillingClient'
import { CHARGE_WAYS, waysWith } from './charge'
import b from './Billing.module.scss'
import { getLang } from '@/lib/living/i18n'
import { readinessDetail, readinessText } from '@/lib/living/messages'
import { formatCurrency } from '@/lib/living/format'
import { BILLING } from '@/app/living/_ui/text/billing'
import { COMMON } from '@/app/living/_ui/text/common'
import { translator } from '@/app/living/_ui/i18n'
import s from '@/app/living/_ui/ui.module.scss'
import { systemLabel } from '@/lib/living/systemText'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

// Unified Monthly Billing workspace: five steps, any order for the first three, real dependencies for the last two. Every figure and every readiness item comes from the database (biz_billing_workspace and the
// consolidated preview view); this page shows them and offers the action that resolves each item in place. Maintenance and water remain separate financial modules underneath.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
interface Item { code: string; severity: 'blocker' | 'warning' | 'info'; message: string; flat_no?: string; serial?: string; fault_id?: string; count?: number; amount?: number; water_period_status?: string }
interface Step { step: string; order: number; applicable: boolean; marked: string | null; stale: boolean; blockers: number; items: Item[]; needs_period: boolean }
interface Calc { period_id: string | null; period_status: string | null; calculation: 'fresh' | 'stale' | 'none' | 'unknown' | 'published' | 'not_opened' | 'not_applicable'; calculated_at?: string | null; snapshot?: { total_cost: number; recoverable: number; gap: number; common_units: number; estimated_readings: number } | null }
interface Workspace { month: string; water_applicable: boolean; steps: Step[]; maintenance: Calc; water: Calc; publish_blockers: { code: string; message: string }[]; can_publish: boolean }
const BASE = '/living/finance/billing'
const TONE: Record<string, Tone> = { blocker: 'warn', warning: 'warn', info: 'info' }
const SEV = { blocker: 'mustFix', warning: 'check', info: 'forInfo' } as const
type TB = ReturnType<typeof translator<typeof BILLING>>
const stepLabel = (t: TB, k: string) => t(`s_${k}` as keyof typeof BILLING)
const num = (x: unknown) => Number(x ?? 0)

interface Status { state: StepState; text: string }
function stepState(st: Step, t: TB): Status {
  if (st.blockers > 0) return { state: 'fix', text: t('stToFix', { n: st.blockers }) }
  if (st.stale) return { state: 'fix', text: t('stChanged') }
  if (st.marked === 'complete') return { state: 'done', text: t('stComplete') }
  if (st.marked === 'in_progress') return { state: 'open', text: t('stInProgress') }
  return { state: 'open', text: t('stNotStarted') }
}

export default async function MonthlyBillingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, userId, apartment, switched } = await requireMembership(['admin', 'treasurer'])
  const today = await getApartmentToday(supabase, apartment.id)
  const month = monthParam(sp.month, today)
  const lang = await getLang(), t = translator(BILLING, lang), c = translator(COMMON, lang)
  const monthLabel = (m: string) => monthText(m, lang, true)
  const r = await runOperation(supabase, 'apartment', apartment.id, 'billing/workspace', { month }, null)
  if (!r.ok) return <Kit><PageTop title={navTitle(lang, 'monthlyBilling')} /><ErrorState title={t('notAvailable')} hint={t('notAvailableHint')} /></Kit>
  const w = r.value as Workspace
  const stepOf = (k: string) => w.steps.find((x) => x.step === k)
  const visible = ['common_maintenance', ...(w.water_applicable ? ['meter_readings', 'water_supply'] : []), 'calculate', 'review']
  const wanted = typeof sp.step === 'string' && visible.includes(sp.step) ? sp.step : 'common_maintenance'
  const A = `apartments/${apartment.id}/ops`
  const get = async (v: FinanceViewName, f: Record<string, string> = {}, o: { all?: boolean; order?: string } = {}) => { const x = await readView(supabase, v, apartment.id, f, o); return x.ok ? (x.value as Row[]) : [] }
  const anyBlockers = w.steps.reduce((a, x) => a + x.blockers, 0)
  const calcState = (c: Calc) => c.calculation
  const calcText: Record<string, string> = { fresh: t('stUpToDate'), published: t('stPublished'), stale: t('stOutOfDate'), none: t('stNotCalculated'), unknown: t('stRecalcHere'), not_opened: t('stNotStarted') }
  // out of date = the fingerprint says the inputs changed, OR the period was calculated before and an input change has already returned it to draft (so the screen regenerates it instead of asking anyone to go back)
  const invalidated = (c: Calc) => ['stale', 'unknown'].includes(c.calculation) || (c.calculation === 'none' && !!c.calculated_at)
  const everythingFresh = ['fresh', 'published'].includes(w.maintenance.calculation) && (!w.water_applicable || ['fresh', 'published'].includes(w.water.calculation))
  const calcDone = everythingFresh
  const status = (k: string): Status => {
    if (k === 'calculate') { if (anyBlockers > 0) return { state: 'wait', text: t('stWaiting') }; return calcDone ? { state: 'done', text: t('stCalculated') } : (w.maintenance.calculation === 'stale' || w.water.calculation === 'stale' ? { state: 'fix', text: t('stOutOfDate') } : { state: 'open', text: t('stNotCalculated') }) }
    if (k === 'review') { if (w.maintenance.calculation === 'published') return { state: 'done', text: t('stPublished') }; return w.can_publish ? { state: 'open', text: t('stReady') } : { state: 'wait', text: t('stWaiting') } }
    const st = stepOf(k); return st ? stepState(st, t) : { state: 'open', text: '' }
  }
  // step 1 shows it in the bar at the end of the page, the other steps above their content
  const monthPublished = w.maintenance.calculation === 'published' && (!w.water_applicable || w.water.calculation === 'published') ? <StatusBadge tone="ok">{t('monthPublished')}</StatusBadge> : null
  const where = t('stepOf', { n: visible.indexOf(wanted) + 1, total: visible.length })
  // the months that have records, for the list in the header; step 5 uses the same rows
  const periods = await get('periods')

  let content: React.ReactNode = null
  // the row of the step, under the tabs: where the reader is, the step's name and status, and its buttons (docs/living-ui-rules.md, Steps)
  const barOf = (k: string) => ({ where, name: stepLabel(t, k), status: status(k).text })
  let bar: React.ReactNode = <StepBar where={where} name={stepLabel(t, wanted)} status={status(wanted).text} label={t('stepProgress')} />
  let ownLayout = false
  const gv = await readView(supabase, 'notificationGaps', apartment.id, {}, { all: true })
  const missingNotices = gv.ok ? (gv.value as Row[]).reduce((a, g) => a + num(g.missing), 0) : 0
  const lead = <>
    <Steps label={t('steps')} active={wanted} where={where} allSteps={t('allSteps')} help={<Explain title={navTitle(lang, 'monthlyBilling')}>{t('lead')}</Explain>}
      steps={visible.map((k) => { const st = status(k); return { id: k, label: stepLabel(t, k), href: `${BASE}?step=${k}&month=${monthKey(month)}`, state: st.state, status: st.text } })} />
    {missingNotices > 0 ? <p role="status" className={b.notice}><Icon name="alert" size={18} /><span>{missingNotices === 1 ? t('missingNoticesOne') : t('missingNotices', { n: missingNotices })}</span> <ActionButton link path={`${A}/notification/retry`} label={t('createNotices')} /></p> : null}
    {monthPublished ? <p>{monthPublished}</p> : null}
  </>
  const issues = (items: Item[]) => items.length === 0 ? <p className={s.sub}>{t('nothingToFix')}</p> : (
    <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>{items.map((i, n) => (
      <li key={n} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', padding: '0.4rem 0', borderBottom: '1px solid var(--nx-border)' }}>
        <StatusBadge tone={TONE[i.severity]}>{c(SEV[i.severity])}</StatusBadge><span style={{ flex: 1 }}>{readinessText(i, lang, formatCurrency)}{readinessDetail(i, lang) ? <span className={s.sub}> ({readinessDetail(i, lang)})</span> : null}</span>
        {i.code === 'utility_estimate_available' && i.fault_id ? <ActionButton quiet path={`${A}/utility-fault/apply-estimate`} body={{ faultId: i.fault_id, month }} label={t('applyEstimate')} /> : null}
      </li>))}</ul>)

  if (wanted === 'common_maintenance') {
    const st = stepOf('common_maintenance') as Step
    const pid = w.maintenance.period_id
    const editable = !w.maintenance.period_status || ['draft', 'calculated'].includes(w.maintenance.period_status)
    const charges = pid ? await get('charges', { period_id: pid }) : []
    const sentence = (i: Item) => { const n = i.count ?? 0, amount = formatCurrency(Number(i.amount ?? 0))
      return i.code === 'recovery_due' ? (n === 1 ? t('recoveryDueOne', { amount }) : t('recoveryDueMany', { n, amount })) : i.code === 'recovery_schedule_missing' ? (n === 1 ? t('noPlanOne') : t('noPlanMany', { n })) : readinessText(i, lang, formatCurrency) }
    content = <><div className={b.pair}>
      <Card icon={['billing', 'receipt']} title={stepLabel(t, 'common_maintenance')} help={t('noChargesHint')} actions={pid && editable ? <SidePanel kind="secondary" label={t('addCharge')}>
        <OpForm path={`periods/${pid}/ops/period/set-charge`} submit={t('addChargeBtn')} closeAfter fields={[
          { name: 'description', label: t('fDescription'), missing: t('needDescription') },
          { name: 'method', label: t('fMethod'), type: 'select', missing: t('needMethod'), options: CHARGE_WAYS.map((m) => ({ value: m, label: t(`m_${m}`) })) },
          { name: 'total', label: t('fTotal'), type: 'number', missing: t('needTotal'), when: { field: 'method', is: waysWith('total') } },
          { name: 'amountPerFlat', label: t('fPerFlat'), type: 'number', missing: t('needPerFlat'), when: { field: 'method', is: waysWith('amountPerFlat') } },
          { name: 'equalShare', label: t('fEqualShare'), type: 'number', hint: t('hEqualShare'), missing: t('needEqualShare'), when: { field: 'method', is: waysWith('equalShare') } },
          { name: 'typeRates', label: t('typeRatesNote'), type: 'note', when: { field: 'method', is: ['flat_type'] } }]} />
      </SidePanel> : undefined}>
        {st.needs_period ? <Buttons><ActionButton path={`${A}/maintenance/open-period`} body={{ month }} label={t('openPeriod')} /></Buttons> : null}
        {pid ? <Table plain caption={t('charges')} rows={charges} rowKey={(x) => String(x.id)} empty={<Empty icon="receipt" text={t('noCharges')} />} columns={[
          { key: 'd', label: t('colDescription'), render: (x) => systemLabel(String(x.description), lang) },
          { key: 'm', label: t('colShared'), render: (x) => t(`m_${x.method}` as keyof typeof BILLING) ?? String(x.method) },
          { key: 'a', label: t('colAmount'), numeric: true, part: 'amount', render: (x) => (x.total_amount !== null ? <Money value={x.total_amount} /> : '—') },
          ...(editable ? [{ key: 'x', label: t('actions'), render: (x: Row) => <ActionButton danger link path={`periods/${pid}/ops/period/remove-charge`} body={{ chargeId: x.id }} label={t('removeCharge')} confirm={t('removeConfirm', { what: String(x.description) })} /> }] : []),
        ]} /> : null}
      </Card>
      <Card icon={['attention', 'clipboard']} title={t('toCheck')} actions={st.items.length ? <p className={b.count}>{st.items.length === 1 ? t('itemOne') : t('itemMany', { n: st.items.length })}</p> : undefined}>
        {st.items.length === 0 ? <p className={s.sub}>{t('nothingToCheck')}</p> : <ul className={b.items}>{st.items.map((i, n) => (
          <li key={n}><span>{sentence(i)}{readinessDetail(i, lang) ? <span className={s.sub}> ({readinessDetail(i, lang)})</span> : null}</span><StatusBadge tone={TONE[i.severity]}>{c(SEV[i.severity])}</StatusBadge></li>))}</ul>}
      </Card>
    </div>
    </>
    bar = <StepMark apartmentId={apartment.id} month={month} step="common_maintenance" marked={st.marked} stale={st.stale} blockers={st.blockers} bar={barOf('common_maintenance')} />
  } else if (wanted === 'meter_readings') {
    const st = stepOf('meter_readings') as Step
    const known = async (v: FinanceViewName, f: Record<string, string> = {}, o: { all?: boolean; order?: string } = {}) => { const x = await readView(supabase, v, apartment.id, f, o); return x.ok ? (x.value as Row[]) : null }      // null = could not be read, which is not "none"
    const [metersOrNull, readingsOrNull, rPhotos, rItems, rDrafts] = await Promise.all([known('waterMeters', {}, { all: true, order: 'serial' }), known('waterReadings', { month }, { all: true, order: 'reading_id' }), get('readingPhotos', { month }, { order: 'uploaded_at' }), get('readingPhotoItems', { month }, { all: true, order: 'seq' }), known('readingDrafts', { month })])
    const meters = metersOrNull ?? [], readings = readingsOrNull ?? []
    const flatRows = await getFlatNumbers(supabase, apartment.id, switched)
    const flatNo = new Map(flatRows.map((x) => [x.id, x.flat_no]))
    const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10)
    const bulkLines = meters.filter((m) => String(m.installed_on).slice(0, 10) <= monthEnd && (!m.removed_on || String(m.removed_on).slice(0, 10) >= month)).map((m) => ({ serial: String(m.serial), flat_no: m.flat_id ? (flatNo.get(String(m.flat_id)) ?? '') : '', scope: String(m.scope), closing: String(readings.find((x) => String(x.serial) === String(m.serial))?.closing ?? '') }))
    content = <Section title={t('mrTitle', { month: monthLabel(month) })}><Stack>
      <div><h3>{t('itemsTitle')}</h3>{issues(st.items)}</div>
      {metersOrNull === null || readingsOrNull === null ? <ErrorState title={t('notAvailable')} hint={t('notAvailableHint')} /> : <BulkReadings key={`${userId}:${apartment.id}:${month}`} userId={userId} draftUnread={rDrafts === null} today={today} apartmentId={apartment.id} month={month} meters={bulkLines} photos={rPhotos as never} items={(rItems as { status: string }[]).filter((i) => i.status === 'pending') as never} draft={rDrafts && rDrafts[0] ? ({ version: Number(rDrafts[0].version), rows: rDrafts[0].rows as unknown as Record<string, unknown>[], updated_at: String(rDrafts[0].updated_at) }) : null} />}
      <p className={s.sub}>{t('faultNote')} <Link href={`/living/finance/water?tab=faults&month=${monthKey(month)}`}>{t('meterFaults')}</Link></p>
      <StepMark apartmentId={apartment.id} month={month} step="meter_readings" marked={st.marked} stale={st.stale} blockers={st.blockers} />
    </Stack></Section>
  } else if (wanted === 'water_supply') {
    const st = stepOf('water_supply') as Step
    const [sources, supply] = await Promise.all([get('waterSources'), get('waterSupply', { month })])
    content = <Stack sides><Section title={t('wsTitle', { month: monthLabel(month) })}><Stack>
      <Table caption={t('supplyEntries')} rows={supply} rowKey={(x) => String(x.id)} empty={<Empty icon="receipt" text={t('noSupply')} />} columns={[
        { key: 'n', label: t('colNote'), render: (x) => x.note ?? '' },
        { key: 'q', label: t('colQuantity'), numeric: true, render: (x) => x.quantity },
        { key: 'c', label: t('colCost'), numeric: true, part: 'amount', render: (x) => <Money value={x.cost} /> },
      ]} />
      <div><h3>{t('itemsTitle')}</h3>{issues(st.items)}</div>
      <p className={s.sub}>{t('tariffNote')} <Link href={`/living/finance/water?tab=tariff&month=${monthKey(month)}`}>{t('waterConfig')}</Link></p>
      <StepMark apartmentId={apartment.id} month={month} step="water_supply" marked={st.marked} stale={st.stale} blockers={st.blockers} />
    </Stack></Section>
    <OpForm title={t('recordSupply')} path={`${A}/water/add-supply`} submit={t('addSupply')} fixed={{ month }} fields={[
      { name: 'sourceId', label: t('fSource'), type: 'select', required: true, options: sources.map((x) => ({ value: String(x.source_id), label: `${x.name} (${String(x.kind).replace('_', ' ')})` })) }, { name: 'quantity', label: t('fQuantity'), type: 'number', required: true }, { name: 'cost', label: t('fCost'), type: 'number', required: true }, { name: 'note', label: t('fNote') }]} />
    </Stack>
  } else if (wanted === 'calculate') {
    const blocked = w.steps.filter((x) => x.blockers > 0)
    const why = blocked.length ? t('resolveIn', { steps: blocked.map((x) => stepLabel(t, x.step)).join(', ') }) : null
    const snap = w.water.snapshot
    bar = <CalculateControl apartmentId={apartment.id} month={month} state={(invalidated(w.maintenance) || (w.water_applicable && invalidated(w.water)) ? 'stale' : calcDone ? (w.maintenance.calculation === 'published' ? 'published' : 'fresh') : 'none')} canCalculate={anyBlockers === 0 && w.maintenance.calculation !== 'published'} why={why} bar={barOf('calculate')} />
    content = <Section title={t('calcTitle', { month: monthLabel(month) })}><Stack>
      <div className={s.cards}>
        <StatCard label={t('maintBills')} value={<StatusBadge tone={w.maintenance.calculation === 'fresh' || w.maintenance.calculation === 'published' ? 'ok' : w.maintenance.calculation === 'stale' ? 'warn' : 'neutral'}>{calcText[calcState(w.maintenance)] ?? ''}</StatusBadge>} />
        {w.water_applicable ? <StatCard label={t('waterBills')} value={<StatusBadge tone={w.water.calculation === 'fresh' || w.water.calculation === 'published' ? 'ok' : w.water.calculation === 'stale' ? 'warn' : 'neutral'}>{calcText[calcState(w.water)] ?? ''}</StatusBadge>} /> : null}
      </div>
      {snap ? <><h3>{t('waterCost')}</h3>
        <div className={s.cards}><StatCard label={t('actualWater')} value={<Money value={snap.total_cost} />} /><StatCard label={t('billedToFlats')} value={<Money value={snap.recoverable} />} /><StatCard label={t('gap')} value={<Money value={snap.gap} />} /><StatCard label={t('commonUnits')} value={snap.common_units} /></div>
        {num(snap.gap) !== 0 ? <p className={s.sub}>{t('gapNote')} <Link href={`/living/finance/water?tab=approvals&month=${monthKey(month)}`}>{t('waterApprovals')}</Link></p> : null}</> : null}
    </Stack></Section>
  } else {
    const [cons, pr] = await Promise.all([get('billingConsolidated', { month }, { all: true, order: 'flat_no' }), runOperation(supabase, 'apartment', apartment.id, 'adjustment/preview', { month }, null)])
    const sum = (rows: Row[], k: string) => rows.reduce((a, x) => a + num(x[k]), 0)
    const mperiod = periods.find((p) => String(p.period_id) === w.maintenance.period_id)
    const mOk = mperiod ? Math.abs(num(mperiod.regular_billed) + num(mperiod.recovery_billed) - (sum(cons, 'maintenance') + sum(cons, 'recovery'))) < 0.005 : true
    const snap = w.water.snapshot
    const wOk = snap ? Math.abs(num(snap.recoverable) - sum(cons, 'water')) < 0.005 : true
    const published = w.maintenance.calculation === 'published'
    // What publication will apply automatically, straight from biz_preview_bill_adjustments (nothing is applied until publication).
    // With package 7h the plan also carries opening and closing balances, the final amount payable, totals and a fingerprint; without it the older keys are shown.
    const pv = pr.ok ? (pr.value as { enabled: boolean; priority?: string; flats: Row[]; fingerprint?: string; totals?: Record<string, number> }) : null
    const full = !!pv?.fingerprint
    const adjRows = (pv?.flats ?? []).filter((f) => !f.excluded && (num(f.advance_used) > 0 || num(f.reimbursement_used) > 0 || num(f.reimbursement_opening) > 0 || num(f.advance_opening) > 0))
    const adjustments: AdjustmentPreview | null = pv ? { enabled: pv.enabled, priority: pv.priority, advanceUsed: sum(pv.flats, 'advance_used'), reimbursementUsed: sum(pv.flats, 'reimbursement_used'), fingerprint: pv.fingerprint ?? null, flats: pv.flats as never } : null
    const tot = (k: string) => (pv?.totals && k in pv.totals ? num(pv.totals[k]) : sum(pv?.flats ?? [], k))
    const order = pv?.priority === 'advance_first' ? t('orderAdvFirst') : t('orderReimbFirst')
    const summary = { apartment: apartment.name ?? '', monthLabel: monthLabel(month), flats: cons.length, maintenance: sum(cons, 'maintenance'), recovery: sum(cons, 'recovery'), water: sum(cons, 'water'), newCharges: sum(cons, 'new_charges'), previousDues: sum(cons, 'previous_outstanding'), netPayable: sum(cons, 'net_payable'), creditsAvailable: sum(cons, 'advance_available'), reimbursementPending: sum(cons, 'reimbursement_pending'), faultAdjustments: sum(cons, 'fault_adjustments') }
    const kind = (k: string) => (k.startsWith('water') ? t('kindWater') : k.endsWith('recovery') ? t('kindRecovery') : t('kindRegular'))
    content = <Section title={t('reviewTitle', { month: monthLabel(month) })}><Stack>
      {cons.length === 0 ? <Empty icon="receipt" text={t('nothingToReview')} action={<ButtonLink href={`${BASE}?step=calculate&month=${monthKey(month)}`}>{stepLabel(t, 'calculate')}</ButtonLink>} /> : <>
        <div className={s.cards}><StatCard label={t('flats')} value={cons.length} /><StatCard label={t('maintenance')} value={<Money value={summary.maintenance + summary.recovery} />} /><StatCard label={t('water')} value={<Money value={summary.water} />} /><StatCard label={t('newCharges')} value={<Money value={summary.newCharges} />} /><StatCard label={t('earlierDues')} value={<Money value={summary.previousDues} />} /><StatCard label={t('netPayable')} value={<Money value={summary.netPayable} />} /></div>
        <p role="group" aria-label={t('reconciliation')}><StatusBadge tone={mOk ? 'ok' : 'bad'}>{mOk ? t('mOk') : t('mBad')}</StatusBadge> {w.water_applicable ? <StatusBadge tone={wOk ? 'ok' : 'bad'}>{wOk ? t('wOk') : t('wBad')}</StatusBadge> : null}</p>
        <Table caption={t('oneBillPerFlat')} rows={cons} rowKey={(x) => String(x.flat_id)} columns={[
          { key: 'flat', label: t('flat'), render: (x) => <details><summary>{x.flat_no}</summary>
            <ul className={s.plainList}>{(x.items as unknown as { kind: string; description: string; amount: number; inputs: unknown }[]).map((i, n) => <li key={n}>{systemLabel(i.description, lang)}: <Money value={i.amount} /> <span className={s.sub}>({kind(String(i.kind))}{explainInputs(i.inputs, lang) ? `; ${explainInputs(i.inputs, lang)}` : ''})</span></li>)}
              {num(x.fault_adjustments) !== 0 ? <li>{t('faultCharges')}: <Money value={x.fault_adjustments} /></li> : null}
              {pv && !pv.enabled && num(x.advance_available) > 0 ? <li>{t('advNotApplied')}: <Money value={x.advance_available} /></li> : null}
              {pv && !pv.enabled && num(x.reimbursement_pending) > 0 ? <li>{t('reimbNotApplied')}: <Money value={x.reimbursement_pending} /></li> : null}</ul></details> },
          { key: 'm', label: t('maintenance'), numeric: true, render: (x) => <Money value={x.maintenance} /> },
          { key: 'r', label: t('recovery'), numeric: true, render: (x) => <Money value={x.recovery} /> },
          { key: 'w', label: t('water'), numeric: true, render: (x) => <Money value={x.water} /> },
          { key: 'n', label: t('newCharges'), numeric: true, render: (x) => <Money value={x.new_charges} /> },
          { key: 'e', label: t('earlierDues'), numeric: true, render: (x) => <Money value={x.previous_outstanding} /> },
          { key: 'p', label: t('netPayable'), numeric: true, part: 'amount', render: (x) => <strong><Money value={x.net_payable} /></strong> },
        ]} />

        <section className={s.section} aria-labelledby="adj-prev-h">
          <div className={s.sectionHead}><h3 className={s.sectionTitle} id="adj-prev-h">{t('adjPreviewTitle')}</h3><Link href="/living/finance/adjustments">{t('adjLink')}</Link></div>
          {!pv ? <Notice tone="warn">{t('adjPreviewFailed')}</Notice>
            : !pv.enabled ? <Notice tone="neutral">{t('adjOff')}</Notice>
            : <>
              <Notice tone="info">{t('adjOnLead', { order })}</Notice>
              {full ? <><Notice tone="warn"><strong>{t('projected')}.</strong> {t('projectedNote')}</Notice>
                <h4 className={s.sectionTitle}>{t('adjTotals')}</h4>
                <div className={s.cards}>
                  <StatCard label={`${t('colOriginal')} · ${t('projected')}`} value={<Money value={tot('original_bill')} />} />
                  <StatCard label={`${t('colRAdj')} · ${t('projected')}`} value={<Money value={tot('reimbursement_adjustment')} />} />
                  <StatCard label={`${t('colAAdj')} · ${t('projected')}`} value={<Money value={tot('advance_adjustment')} />} />
                  <StatCard label={`${t('colFinal')} · ${t('projected')}`} value={<Money value={tot('final_payable')} />} />
                </div></> : null}
              <Table<Row> caption={full ? `${t('adjPreviewTitle')} (${t('projected')})` : t('adjPreviewTitle')} rows={adjRows} rowKey={(f) => String(f.flat_id)} empty={<Empty icon="wallet" text={t('adjNone')} />} columns={full ? [
                { key: 'flat', label: t('flat'), render: (f) => String(f.flat_no) },
                { key: 'orig', label: t('colOriginal'), numeric: true, render: (f) => <Money value={f.original_bill} /> },
                { key: 'prev', label: t('colEarlier'), numeric: true, render: (f) => <Money value={f.previous_owed} /> },
                { key: 'ro', label: t('colROpen'), numeric: true, render: (f) => <Money value={f.reimbursement_opening} /> },
                { key: 'ra', label: t('colRAdj'), numeric: true, render: (f) => <Money value={f.reimbursement_adjustment} /> },
                { key: 'rc', label: t('colRClose'), numeric: true, render: (f) => <Money value={f.reimbursement_closing} /> },
                { key: 'ao', label: t('colAOpen'), numeric: true, render: (f) => <Money value={f.advance_opening} /> },
                { key: 'aa', label: t('colAAdj'), numeric: true, render: (f) => <Money value={f.advance_adjustment} /> },
                { key: 'ac', label: t('colAClose'), numeric: true, render: (f) => <Money value={f.advance_closing} /> },
                { key: 'fin', label: t('colFinal'), numeric: true, part: 'amount', render: (f) => <strong><Money value={f.final_payable} /></strong> },
              ] : [
                { key: 'flat', label: t('flat'), render: (f) => String(f.flat_no) },
                { key: 'owed', label: t('colOwed'), numeric: true, render: (f) => <Money value={f.owed_after_publication} /> },
                { key: 'ra', label: t('colReimbAvail'), numeric: true, render: (f) => <Money value={f.reimbursement_available} /> },
                { key: 'ru', label: t('colReimbUsed'), numeric: true, render: (f) => <Money value={f.reimbursement_used} /> },
                { key: 'aa', label: t('colAdvAvail'), numeric: true, render: (f) => <Money value={f.advance_available} /> },
                { key: 'au', label: t('colAdvUsed'), numeric: true, render: (f) => <Money value={f.advance_used} /> },
                { key: 'left', label: t('colLeft'), numeric: true, part: 'amount', render: (f) => <strong><Money value={f.left_to_pay} /></strong> },
              ]} />
              <p className={s.sub}>{t('adjAfterNote')}</p>
            </>}
        </section>

        <Buttons><ButtonLink file href={`/api/v1/living/finance/apartments/${apartment.id}/export/billing-month?month=${month}&format=xlsx`}>Excel</ButtonLink><ButtonLink file href={`/api/v1/living/finance/apartments/${apartment.id}/export/billing-month?month=${month}&format=pdf`}>PDF</ButtonLink></Buttons>
        {published ? <p><StatusBadge tone="ok">{t('stPublished')}</StatusBadge> {t('publishedNote')}</p>
          : <PublishMonth apartmentId={apartment.id} month={month} summary={summary} adjustments={adjustments} enabled={w.can_publish && mOk && wOk} why={w.publish_blockers[0] ? readinessText(w.publish_blockers[0] as never, lang, formatCurrency) : (!mOk || !wOk ? t('notReconciled') : null)} />}
      </>}
    </Stack></Section>
  }

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'monthlyBilling')} help={t('lead')} month={<HeaderMonth href={`${BASE}?step=${wanted}&month=`} month={monthKey(month)} current={monthKey(today)} known={periods.map((p) => monthKey(String(p.month ?? '')))} />} />
      {ownLayout ? content : <>{bar}{lead}{content}</>}
    </Kit>
  )
}
