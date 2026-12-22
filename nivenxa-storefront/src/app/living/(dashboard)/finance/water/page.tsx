import { requireMembership } from '@/lib/living/auth'
import { readView, type FinanceViewName } from '@/lib/living/api/finance'
import { readiness, runOperation } from '@/lib/living/api/operations'
import { getLang } from '@/lib/living/i18n'
import { formatCurrency } from '@/lib/living/format'
import { translator } from '@/app/living/_ui/i18n'
import { WATER } from '@/app/living/_ui/text/water'
import { BILLING } from '@/app/living/_ui/text/billing'
import { TABS } from '@/app/living/_ui/text/billingTabs'
import { Card, ErrorState, Money, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop, Stack } from '@/app/living/_ui/PageTop'
import HeaderMonth from '@/app/living/_ui/HeaderMonth'
import Choices from '@/app/living/_ui/Choices'
import SplitButton from '@/app/living/_ui/SplitButton'
import Table from '@/app/living/_ui/Table'
import MoneyTile, { MoneyTiles } from '@/app/living/_ui/MoneyTile'
import Icon from '@/app/living/_ui/Icon'
import DetailsCard, { DetailsRows } from '@/app/living/_ui/DetailsCard'
import { Due, FitPage, GoLink, Grow, StepCard, StepCards, ViewRow } from '@/app/living/_ui/Views'
import { monthText } from '@/app/living/_ui/dates'
import Drawer from '@/app/living/_ui/Drawer'
import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import MoreActions from '../MoreActions'
import { monthKey, monthParam, readinessItems, type ReadinessResult } from '../shared'
import ChangeRequests from '../ChangeRequests'
import { MeterActions, MetersTab, TariffActions, TariffTab } from './WaterSetup'
import MeterFaults, { FaultActions } from './MeterFaults'
import UtilityFaults from './UtilityFaults'
import s from '@/app/living/_ui/ui.module.scss'
import v from './WaterViews.module.scss'
import { getApartmentToday } from '@/lib/living/today'
import { getFlatNumbers } from '@/lib/living/queries'
import { navTitle } from '@/app/living/_ui/nav'

// Water: a switch "This month | Setup" with the views of each as small buttons (docs/living-ui-rules.md, Views of a page). This month has Overview and History; the readings, the water bought and the
// bills of a month are entered in Prepare bills (steps 2 to 4), so Overview shows where each stands with a link to its step. The old addresses of the monthly views (tab=billing, readings, supply)
// open Overview. Setup has Sources and rule, Tariffs, Meters, Meter faults and Approvals. Every figure comes from the database (readiness, the billing workspace, snapshots); this page computes nothing.
export const dynamic = 'force-dynamic'
const ROUTINE = ['billing', 'readings', 'supply', 'history'] as const
const SETTINGS = ['sources', 'tariff', 'meters', 'faults', 'approvals'] as const
type Row = Record<string, string | number | boolean | null>
const BASE = '/living/finance/water'
const PB = '/living/finance/billing'
const KINDS = ['municipal', 'public_tanker', 'private_tanker', 'borewell', 'other'] as const
const WATER_KINDS = ['water_tariff', 'water_supply_mode', 'flat_water_mode', 'water_rule', 'water_basis']
interface Calc { period_id: string | null; period_status: string | null; calculation: string }
interface Workspace { water_applicable: boolean; steps: { step: string; blockers: number; marked: string | null }[]; water: Calc }

export default async function WaterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, switched } = await requireMembership(['admin', 'treasurer'])
  const today = await getApartmentToday(supabase, apartment.id)
  const lang = await getLang(); const t = translator(WATER, lang), b = translator(BILLING, lang), x = translator(TABS, lang)
  const month = monthParam(sp.month, today), mk = monthKey(month)
  const tab = ([...ROUTINE, ...SETTINGS] as readonly string[]).includes(String(sp.tab)) ? String(sp.tab) : 'billing'
  const setup = (SETTINGS as readonly string[]).includes(tab)
  // the monthly views of before (billing, readings, supply) are Overview now
  const view = setup ? tab : tab === 'history' ? 'history' : 'billing'
  const rd = await readiness(supabase, 'water', apartment.id, month)
  const get = async (v: FinanceViewName, f: Record<string, string> = {}, o: { all?: boolean; order?: string } = {}) => { const r = await readView(supabase, v, apartment.id, f, o); return r.ok ? (r.value as Row[]) : null }
  const [sources, meters, rule, supply, readings, snaps, recovery] = await Promise.all([get('waterSources'), get('waterMeters', {}, { all: true, order: 'serial' }), get('waterRule'), get('waterSupply', { month }), get('waterReadings', { month }, { all: true, order: 'reading_id' }), get('waterSnapshots'), get('waterRecovery')])
  const [tariffs, supplyModes, wconfig, flatModes, exceptions, changes, impacts, details, effects] = setup ? await Promise.all([get('waterTariffs'), get('waterSupplyModes'), get('waterConfig'), get('waterFlatModes'), get('waterMeterExceptions'), get('changeRequests'), get('changeImpact'), get('changeDetails', {}, { all: true }), get('changeFlatEffects', {}, { all: true })]) : [null, null, null, null, null, null, null, null, null]
  const [fFaults, fNotices, fCharges, fReps, fEvidence, fPolicy, fHealth, fExpenses] = view === 'faults' ? await Promise.all([get('meterFaults', {}, { order: 'reported_on' }), get('meterFaultNotices', {}, { order: 'due_on' }), get('meterFaultCharges', {}, { order: 'month' }), get('meterReplacements'), get('meterEvidence'), get('meterFaultPolicy', {}, { order: 'effective_from' }), get('meterHealth'), get('expenseManagement')]) : [null, null, null, null, null, null, null, null]
  const uFaults = view === 'faults' ? await get('utilityMeterFaults', {}, { order: 'reported_on' }) : null
  const flatRows = view === 'meters' ? await getFlatNumbers(supabase, apartment.id, switched) : []
  const flats = flatRows.map((f) => ({ value: f.id, label: t('flatN', { n: f.flat_no }) }))
  const ws = view === 'billing' ? await runOperation(supabase, 'apartment', apartment.id, 'billing/workspace', { month }, null) : null
  const w = ws && ws.ok ? (ws.value as Workspace) : null
  if (!rd.ok || sources === null) return <Kit><PageTop title={navTitle(lang, 'water')} /><ErrorState title={t('notAvailable')} /></Kit>
  const r = rd.value as ReadinessResult
  const snap = (snaps ?? []).find((s) => String(s.month).slice(0, 7) === mk)
  const kindText = (k: unknown) => ((KINDS as readonly string[]).includes(String(k)) ? t(`k_${k}` as 'k_other') : String(k))
  const srcOpts = sources.map((s) => ({ value: String(s.source_id), label: `${s.name} (${kindText(s.kind)})` }))
  const meterOpts = (meters ?? []).filter((m) => !m.removed_on).map((m) => ({ value: String(m.id), label: `${m.serial} · ${m.scope === 'flat' ? t('sc_flat') : m.scope === 'common' ? t('sc_common') : t('sc_source')}` }))
  const ruleRow = (rule ?? [])[0]
  const commonText = (c: unknown) => (c === 'pro_rata' || c === 'equal_share' || c === 'absorb' ? t(`c_${c}`) : String(c ?? ''))
  const monthName = monthText(month, lang, true)
  const known = [...(recovery ?? []), ...(snaps ?? [])].map((s) => monthKey(String(s.month ?? '')))
  const psText = (st: unknown) => (['published', 'collection', 'calculated', 'draft', 'closed'].includes(String(st)) ? t(`ps_${st}` as 'ps_draft') : String(st ?? ''))
  const psTone = (st: unknown): Tone => (st === 'published' || st === 'collection' || st === 'closed' ? 'ok' : 'warn')
  const A = `apartments/${apartment.id}/ops/water`
  const waiting = (changes ?? []).filter((c) => WATER_KINDS.includes(String(c.kind)) && c.status === 'proposed').length

  // the row of the page: the switch, the views of the chosen part as small buttons, and the view's main action on the right
  const partOpts = [{ id: 'month', label: x('thisMonth'), href: `${BASE}?tab=billing&month=${mk}` }, { id: 'setup', label: x('setup'), href: `${BASE}?tab=sources&month=${mk}` }]
  const viewOpts = setup
    ? SETTINGS.map((id) => ({ id, label: id === 'meters' ? x('meters') : t(`tab_${id}` as 'tab_sources'), href: `${BASE}?tab=${id}&month=${mk}`, badge: id === 'approvals' && waiting ? waiting : undefined }))
    : [{ id: 'billing', label: x('overview'), href: `${BASE}?tab=billing&month=${mk}` }, { id: 'history', label: t('tab_history'), href: `${BASE}?tab=history&month=${mk}` }]
  const open = r.period_id && (r.period_status === 'draft' || r.period_status === 'calculated')
  const actions = view === 'billing'
    ? (r.period_id === null
      ? <ActionButton path={`${A}/open-period`} body={{ month }} label={t('openPeriod')} />
      : open ? <MoreActions label={x('moreActions')} actions={[
        { id: 'prepare', label: x('prepareWaterOnly'), path: `periods/${r.period_id}/ops/period/prepare-water` },
        ...(snap ? [{ id: 'publish', label: x('publishWaterOnly'), path: `periods/${r.period_id}/publish`, needsKey: true, confirm: t('publishConfirm'), divider: true }] : []),
      ]} /> : null)
    : view === 'sources' ? <SplitButton actions={[
      { id: 'source', label: t('addSource'), content: <OpForm path={`${A}/add-source`} submit={t('addSourceBtn')} effect={t('addSourceEffect')} fields={[
        { name: 'kind', label: t('type'), type: 'select', required: true, options: KINDS.map((k) => ({ value: k, label: t(`k_${k}`) })) },
        { name: 'name', label: t('name'), required: true }, { name: 'capacity', label: t('tankerCap'), type: 'number' }, { name: 'connectionRef', label: t('connRef') }]} /> },
      { id: 'rule', label: t('setRule'), content: <OpForm path={`${A}/set-rule`} submit={t('saveRule')} effect={t('ruleEffect')} fields={[
        { name: 'method', label: t('method'), type: 'select', required: true, initial: String(ruleRow?.method ?? ''), options: [{ value: 'cost_recovery', label: t('m_cost_recovery') }, { value: 'rate', label: t('m_rate') }] },
        { name: 'rate', label: t('ratePerUnit'), type: 'number', initial: String(ruleRow?.rate_per_unit ?? '') },
        { name: 'commonPolicy', label: t('commonWater'), type: 'select', required: true, initial: String(ruleRow?.common_policy ?? ''), options: (['pro_rata', 'equal_share', 'absorb'] as const).map((c) => ({ value: c, label: t(`c_${c}`) })) }]} /> },
    ]} />
    : view === 'tariff' ? <TariffActions apartmentId={apartment.id} lang={lang} />
    : view === 'meters' ? <MeterActions apartmentId={apartment.id} flats={flats} meters={meters ?? []} sources={srcOpts} lang={lang} />
    : view === 'faults' ? <FaultActions apartmentId={apartment.id} today={today} meters={meters ?? []} lang={lang} />
    : null

  // History and the last six months: what was billed above the cost is a positive amount; billed below it is "Not yet billed", in the colours of dues (as in step 4)
  const historyTable = (rows: Row[], caption: string) => <Table plain caption={caption} rows={rows} rowKey={(h) => String(h.month)} empty={<Empty icon="history" text={t('noHistory')} />} columns={[
    { key: 'm', label: t('month'), render: (h) => monthText(h.month, lang) },
    { key: 's', label: t('status'), part: 'status', render: (h) => <StatusBadge tone={psTone(h.period_status)}>{psText(h.period_status)}</StatusBadge> },
    { key: 'c', label: x('costPaid'), numeric: true, render: (h) => <Money value={h.total_cost} /> },
    { key: 'b', label: t('billedFlats'), numeric: true, render: (h) => <Money value={h.recoverable} /> },
    { key: 'g', label: b('billedAbove'), numeric: true, part: 'amount', render: (h) => { const gap = Number(h.recovery_gap ?? 0); return gap > 0 ? <Due>{b('notYetBilled')}: <Money value={gap} /></Due> : <Money value={gap === 0 ? 0 : -gap} /> } },
  ]} />
  const history = [...(recovery ?? [])].sort((p, q) => String(q.month).localeCompare(String(p.month)))

  let content: React.ReactNode = null
  if (view === 'billing') {
    // where each part of the month stands, from the same workspace as Prepare bills
    const step = (k: string) => w?.steps.find((st) => st.step === k)
    const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10)
    const inService = (meters ?? []).filter((m) => String(m.installed_on).slice(0, 10) <= monthEnd && (!m.removed_on || String(m.removed_on).slice(0, 10) >= month))
    const read = inService.filter((m) => (readings ?? []).some((rr) => String(rr.serial) === String(m.serial))).length
    const toFix = step('meter_readings')?.blockers ?? 0
    const supplyTotal = (supply ?? []).reduce((a, s) => a + (Number(s.cost) || 0), 0), entries = (supply ?? []).length
    const blockers = (w?.steps ?? []).reduce((a, st) => a + st.blockers, 0)
    const calc = w?.water.calculation ?? (snap ? 'fresh' : 'none')
    const calcText = calc === 'published' ? b('stPublished') : calc === 'fresh' ? b('stUpToDate') : calc === 'stale' || calc === 'unknown' ? b('stOutOfDate') : b('stNotCalculated')
    const billsState = calc === 'published' ? b('stPublished') : blockers > 0 ? b('stWaiting') : calc === 'fresh' ? b('stCalculated') : calc === 'stale' || calc === 'unknown' ? b('stOutOfDate') : b('stNotCalculated')
    const href = (k: string) => `${PB}?step=${k}&month=${mk}`
    const warns = readinessItems(r, month, lang).filter((i) => !['reading_missing', 'meter_reading_missing'].includes(i.key.replace(/-\d+$/, '')))
    const flatMeters = inService.filter((m) => m.scope === 'flat').length
    content = <FitPage>
      <StepCards>
        <StepCard icon={['water', 'drop']} title={x('readings')} line={x('readingsLine')} badge={toFix ? <StatusBadge tone="warn">{b('stToFix', { n: toFix })}</StatusBadge> : undefined}
          label={x('metersRead')} value={x('nOfM', { a: read, b: inService.length })} href={href('meter_readings')} link={x('openStep', { n: 2 })} linkLabel={x('openStepOf', { n: 2, name: b('s_meter_readings') })} />
        <StepCard icon={['billing', 'truck']} title={x('bought')} line={x('boughtLine')} badge={<StatusBadge tone="neutral" plain>{entries === 1 ? b('entryOne') : b('entryMany', { n: entries })}</StatusBadge>}
          label={x('costThisMonth')} value={<Money value={supplyTotal} />} href={href('water_supply')} link={x('openStep', { n: 3 })} linkLabel={x('openStepOf', { n: 3, name: b('s_water_supply') })} />
        <StepCard icon={['other', 'calculator']} title={b('waterBills')} line={x('billsLine')} badge={<StatusBadge tone={calc === 'published' || calc === 'fresh' ? 'ok' : 'neutral'} mark={calc === 'published' || calc === 'fresh' ? undefined : 'wait'}>{calcText}</StatusBadge>}
          label={toFix ? (toFix === 1 ? x('forReadingOne') : x('forReadings', { n: toFix })) : x('billsFor', { month: monthText(month, lang) })} value={billsState} href={href('calculate')} link={x('openStep', { n: 4 })} linkLabel={x('openStepOf', { n: 4, name: b('s_calculate') })} />
      </StepCards>
      {warns.length ? <ul className={v.warns} aria-label={x('needsAttention')}>{warns.map((i) => <li key={i.key}><Icon name="alert" size={18} /><span>{i.text}</span>{i.href && i.link ? <GoLink href={i.href}>{i.link}</GoLink> : null}</li>)}</ul> : null}
      <Grow><Card icon={['other', 'history']} title={x('lastSix')} line={x('lastSixLine')} actions={<GoLink href={`${BASE}?tab=history&month=${mk}`}>{x('fullHistory')}</GoLink>}>
        {historyTable(history.slice(0, 6), x('lastSix'))}
      </Card></Grow>
      <DetailsCard icon={['water', 'clipboard']} title={x('detailsFor', { month: monthName })} summary={x('detailsLine', { f: flatMeters, r: (readings ?? []).length, m: Math.max(0, inService.length - read) })}
        actions={<Drawer quiet label={t('enterOne')}>
          <OpForm path={`${A}/enter-reading`} submit={t('saveReading')} fixed={{ month }} effect={t('oneEffect', { month: monthName })} fields={[
            { name: 'meterId', label: t('meter'), type: 'select', required: true, options: meterOpts }, { name: 'opening', label: t('openingFirst'), type: 'number', hint: t('openingHint') },
            { name: 'closing', label: t('closingReading'), type: 'number', required: true }, { name: 'date', label: t('readingDate'), type: 'date', required: true },
            { name: 'estimated', label: t('isEstimate'), type: 'checkbox' }, { name: 'note', label: t('estimateWhy') }]} />
          <p className={s.sub}><a href={`${BASE}?tab=faults&month=${mk}`}>{t('tab_faults')}</a>: {t('faultLink')}</p>
        </Drawer>}>
        {snap ? <div>
          <h3 className={v.sub}>{t('calcFor', { month: monthName })}</h3>
          <MoneyTiles>
            <MoneyTile small kind="plain" label={t('actualCost')} value={snap.total_cost} />
            <MoneyTile small kind="plain" label={t('billedFlats')} value={snap.recoverable} />
            {Number(snap.gap) > 0 ? <MoneyTile small kind="due" label={b('notYetBilled')} value={snap.gap} /> : <MoneyTile small kind="collect" label={b('billedAbove')} value={Number(snap.gap) === 0 ? 0 : -Number(snap.gap)} />}
            <MoneyTile small kind="plain" count label={t('commonUnits')} value={snap.common_units} />
          </MoneyTiles>
          <Table plain caption={t('perFlat')} rows={(snap.flat_units as unknown as { flat_no: string; units: number; weight: number }[]) ?? []} rowKey={(f) => f.flat_no} columns={[
            { key: 'f', label: t('flat'), render: (f) => f.flat_no },
            { key: 'u', label: t('unitsUsed'), numeric: true, part: 'amount', render: (f) => f.units },
            { key: 'w', label: t('weight'), numeric: true, render: (f) => f.weight },
          ]} />
        </div> : null}
        <DetailsRows><Table plain caption={t('readingsFor')} rows={readings ?? []} rowKey={(rr) => String(rr.reading_id)} empty={<Empty icon="drop" text={t('noReadings')} />} columns={[
          // one line: "Flat 404 · M-404"; a column that is empty in every row is left out
          { key: 'f', label: t('flatMeter'), render: (rr) => t('flatAndMeter', { flat: rr.flat_no ? t('flatN', { n: String(rr.flat_no) }) : rr.scope === 'common' ? t('sc_common') : t('sc_source'), meter: String(rr.serial ?? '') }) },
          ...((readings ?? []).some((rr) => rr.opening != null) ? [{ key: 'o', label: t('opening'), numeric: true, render: (rr: NonNullable<typeof readings>[number]) => rr.opening }] : []),
          { key: 'c', label: t('closing'), numeric: true, render: (rr) => rr.closing },
          { key: 'u', label: t('used'), numeric: true, part: 'amount', render: (rr) => rr.consumption },
          ...((readings ?? []).some((rr) => rr.estimated || rr.note) ? [{ key: 'e', label: t('estimate'), part: 'status' as const, render: (rr: NonNullable<typeof readings>[number]) => <>{rr.estimated ? <StatusBadge tone="warn">{t('estimated')}</StatusBadge> : null}{rr.note ? <span className={s.sub}> {rr.note}</span> : null}</> }] : []),
        ]} /></DetailsRows>
      </DetailsCard>
    </FitPage>
  } else if (view === 'history') {
    content = <Card icon={['other', 'history']} title={t('historyTitle')} help={t('gapNote')}>{historyTable(history, t('historyTitle'))}</Card>
  } else if (view === 'sources') {
    content = <Stack>
      <Card icon={['water', 'drop']} title={t('sources')} help={t('noSourcesHint')}>
        <Table plain caption={t('sources')} rows={sources} rowKey={(src) => String(src.source_id)} empty={<Empty icon="drop" text={t('noSources')} />} columns={[
          { key: 'n', label: t('name'), render: (src) => src.name },
          { key: 't', label: t('type'), part: 'status', render: (src) => kindText(src.kind) },
          { key: 'c', label: t('capacity'), numeric: true, part: 'amount', render: (src) => src.capacity_units ?? '—' },
        ]} />
      </Card>
      <Card icon={['money', 'settings']} title={t('rule')}>
        {ruleRow ? <p><StatusBadge tone="ok">{t('configured')}</StatusBadge> {ruleRow.method === 'rate' ? t('ruleRate', { rate: formatCurrency(Number(ruleRow.rate_per_unit ?? 0)), common: commonText(ruleRow.common_policy) }) : t('ruleCost', { common: commonText(ruleRow.common_policy) })}</p> : <p><StatusBadge tone="bad">{t('notConfigured')}</StatusBadge> {t('ruleMissing')}</p>}
      </Card>
    </Stack>
  } else if (view === 'tariff') content = <TariffTab apartmentId={apartment.id} month={month} tariffs={tariffs} supplyModes={supplyModes} config={wconfig} lang={lang} />
  else if (view === 'meters') content = <MetersTab apartmentId={apartment.id} flats={flats} meters={meters ?? []} modes={flatModes} exceptions={exceptions} sources={srcOpts} lang={lang} />
  else if (view === 'faults') content = <MeterFaults lang={lang} apartmentId={apartment.id} today={today} month={month} meters={meters ?? []} faults={fFaults ?? []} notices={fNotices ?? []} charges={fCharges ?? []} replacements={fReps ?? []} evidence={fEvidence ?? []} policy={([...(fPolicy ?? [])].reverse())} health={fHealth && fHealth[0] ? fHealth[0] : null} expenses={fExpenses ?? []} periodId={r.period_id} periodStatus={r.period_status}>
    <UtilityFaults lang={lang} apartmentId={apartment.id} today={today} month={month} meters={meters ?? []} faults={uFaults ?? []} />
  </MeterFaults>
  else if (view === 'approvals') content = <Card icon={['approval', 'check']} title={t('approvalsTitle')}><ChangeRequests kit apartmentId={apartment.id} changes={changes} impacts={impacts} details={details} effects={effects} kinds={WATER_KINDS} /></Card>

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'water')} help={x('waterHelp')} month={<HeaderMonth href={`${BASE}?tab=${tab}&month=`} month={mk} current={monthKey(today)} known={known} />} />
      <ViewRow actions={actions}>
        <Choices fixed label={x('waterPart')} options={partOpts} active={setup ? 'setup' : 'month'} />
        <Choices look="buttons" max={5} label={x('waterViews')} options={viewOpts} active={view} />
      </ViewRow>
      {content}
    </Kit>
  )
}
