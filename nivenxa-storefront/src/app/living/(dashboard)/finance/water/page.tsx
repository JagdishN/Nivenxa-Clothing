import { requireMembership } from '@/lib/living/auth'
import { getFlatNumbers } from '@/lib/living/queries'
import { readView, type FinanceViewName } from '@/lib/living/api/finance'
import { readiness } from '@/lib/living/api/operations'
import { getLang } from '@/lib/living/i18n'
import { formatCurrency } from '@/lib/living/format'
import { translator, LOCALE } from '@/app/living/_ui/i18n'
import { WATER } from '@/app/living/_ui/text/water'
import { EmptyState, ErrorState, Money, PageHeader, StatCard, StatusBadge } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import { MonthPicker, Readiness, Tabs, monthParam, type ReadinessResult } from '../shared'
import ChangeRequests from '../ChangeRequests'
import { MetersTab, TariffTab } from './WaterSetup'
import BulkReadings from './BulkReadings'
import MeterFaults from './MeterFaults'
import UtilityFaults from './UtilityFaults'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

// Water workspace. Routine monthly work (this month's billing, readings, supply and cost, history) is in the first group of the View dropdown; settings that are entered once or rarely
// (sources and the billing rule, tariffs, flats and meters, approvals) and meter faults are in a second group with its own heading, so the monthly work never sits among configuration forms.
// Everything is read through the caller's own client and every figure comes from the database (readiness, prepare-and-calculate, snapshots); this page computes nothing.
export const dynamic = 'force-dynamic'
const ROUTINE = ['billing', 'readings', 'supply', 'history'] as const
const SETTINGS = ['sources', 'tariff', 'meters', 'faults', 'approvals'] as const
type Row = Record<string, string | number | boolean | null>
const BASE = '/living/finance/water'
const KINDS = ['municipal', 'public_tanker', 'private_tanker', 'borewell', 'other'] as const

export default async function WaterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, userId, apartment, switched } = await requireMembership(['admin', 'treasurer'])
  const today = await getApartmentToday(supabase, apartment.id)
  const lang = await getLang(); const t = translator(WATER, lang)
  const month = monthParam(sp.month, today)
  const tab = ([...ROUTINE, ...SETTINGS] as readonly string[]).includes(String(sp.tab)) ? String(sp.tab) : 'billing'
  const rd = await readiness(supabase, 'water', apartment.id, month)
  const get = async (v: FinanceViewName, f: Record<string, string> = {}, o: { all?: boolean; order?: string } = {}) => { const r = await readView(supabase, v, apartment.id, f, o); return r.ok ? (r.value as Row[]) : null }
  const [sources, meters, rule, supply, readings, snaps, recovery] = await Promise.all([get('waterSources'), get('waterMeters', {}, { all: true, order: 'serial' }), get('waterRule'), get('waterSupply', { month }), get('waterReadings', { month }, { all: true, order: 'reading_id' }), get('waterSnapshots'), get('waterRecovery')])
  const [tariffs, supplyModes, wconfig, flatModes, exceptions, changes, impacts, details, effects] = ['tariff', 'meters', 'approvals'].includes(tab) ? await Promise.all([get('waterTariffs'), get('waterSupplyModes'), get('waterConfig'), get('waterFlatModes'), get('waterMeterExceptions'), get('changeRequests'), get('changeImpact'), get('changeDetails', {}, { all: true }), get('changeFlatEffects', {}, { all: true })]) : [null, null, null, null, null, null, null, null, null]
  const [rPhotos, rItems, rDrafts] = tab === 'readings' ? await Promise.all([get('readingPhotos', { month }, { order: 'uploaded_at' }), get('readingPhotoItems', { month }, { all: true, order: 'seq' }), get('readingDrafts', { month })]) : [null, null, null]
  const [fFaults, fNotices, fCharges, fReps, fEvidence, fPolicy, fHealth, fExpenses] = tab === 'faults' ? await Promise.all([get('meterFaults', {}, { order: 'reported_on' }), get('meterFaultNotices', {}, { order: 'due_on' }), get('meterFaultCharges', {}, { order: 'month' }), get('meterReplacements'), get('meterEvidence'), get('meterFaultPolicy', {}, { order: 'effective_from' }), get('meterHealth'), get('expenseManagement')]) : [null, null, null, null, null, null, null, null]
  const uFaults = tab === 'faults' ? await get('utilityMeterFaults', {}, { order: 'reported_on' }) : null
  const flatRows = tab === 'meters' || tab === 'readings' ? await getFlatNumbers(supabase, apartment.id, switched) : []
  const flats = flatRows.map((x) => ({ value: x.id, label: t('flatN', { n: x.flat_no }) }))
  const flatNo = new Map(flatRows.map((x) => [x.id, x.flat_no]))
  const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10)
  const bulkLines = (meters ?? []).filter((m) => String(m.installed_on).slice(0, 10) <= monthEnd && (!m.removed_on || String(m.removed_on).slice(0, 10) >= month)).map((m) => ({ serial: String(m.serial), flat_no: m.flat_id ? (flatNo.get(String(m.flat_id)) ?? '') : '', scope: String(m.scope), closing: String((readings ?? []).find((x) => String(x.serial) === String(m.serial))?.closing ?? '') }))
  if (!rd.ok || sources === null) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={navTitle(lang, 'water')} /><ErrorState title={t('notAvailable')} /></div>
  const r = rd.value as ReadinessResult
  const snap = (snaps ?? []).find((x) => String(x.month).slice(0, 7) === month.slice(0, 7))
  const kindText = (k: unknown) => ((KINDS as readonly string[]).includes(String(k)) ? t(`k_${k}` as 'k_other') : String(k))
  const srcOpts = sources.map((x) => ({ value: String(x.source_id), label: `${x.name} (${kindText(x.kind)})` }))
  const meterOpts = (meters ?? []).filter((m) => !m.removed_on).map((m) => ({ value: String(m.id), label: `${m.serial} · ${m.scope === 'flat' ? t('sc_flat') : m.scope === 'common' ? t('sc_common') : t('sc_source')}` }))
  const ruleRow = (rule ?? [])[0]
  const commonText = (c: unknown) => (c === 'pro_rata' || c === 'equal_share' || c === 'absorb' ? t(`c_${c}`) : String(c ?? ''))
  const monthName = new Date(month + 'T00:00:00Z').toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const psText = (st: unknown) => (['published', 'collection', 'calculated', 'draft', 'closed'].includes(String(st)) ? t(`ps_${st}` as 'ps_draft') : String(st ?? ''))
  const A = `apartments/${apartment.id}/ops/water`
  const tabsOf = (ids: readonly string[], group: string) => ids.map((id) => ({ id, group, label: t(`tab_${id}` as 'tab_billing') }))
  const supplyTotal = (supply ?? []).reduce((a, x) => a + (Number(x.cost) || 0), 0)
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={navTitle(lang, 'water')} sub={t('lead')} />
      <MonthPicker base={BASE} tab={tab} month={month} lang={lang} />
      <Tabs base={BASE} month={month} active={tab} tabs={[...tabsOf(ROUTINE, t('routine')), ...tabsOf(SETTINGS, t('settings'))]} lang={lang} />

      {tab === 'billing' ? <div>
        <Readiness r={r} month={month} lang={lang}>
          {r.period_id === null ? <div className={s.actions}><ActionButton path={`${A}/open-period`} body={{ month }} label={t('openPeriod')} /></div> : null}
        </Readiness>
        {r.period_id && (r.period_status === 'draft' || r.period_status === 'calculated') ? <div className={s.actions}>
          <ActionButton path={`periods/${r.period_id}/ops/period/prepare-water`} label={t('prepare')} quiet={!r.ready} />
          {snap ? <ActionButton needsKey path={`periods/${r.period_id}/publish`} label={t('publish')} confirm={t('publishConfirm')} /> : null}
        </div> : null}
        {snap ? <><h2>{t('calcFor', { month: monthName })}</h2>
          <div className={s.cards}><StatCard label={t('actualCost')} value={<Money value={snap.total_cost} />} /><StatCard label={t('billedFlats')} value={<Money value={snap.recoverable} />} /><StatCard label={t('gap')} value={<Money value={snap.gap} />} /><StatCard label={t('commonUnits')} value={String(snap.common_units)} /></div>
          <p className={s.sub}>{t('gapNote')}</p>
          <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('perFlat')}</caption><thead><tr><th scope="col">{t('flat')}</th><th scope="col" className={s.num}>{t('unitsUsed')}</th><th scope="col" className={s.num}>{t('weight')}</th></tr></thead>
            <tbody>{((snap.flat_units as unknown as { flat_no: string; units: number; weight: number }[]) ?? []).map((f) => <tr key={f.flat_no}><td data-label={t('flat')}>{f.flat_no}</td><td data-label={t('unitsUsed')} className={s.num}>{f.units}</td><td data-label={t('weight')} className={s.num}>{f.weight}</td></tr>)}</tbody></table></div></> : null}
      </div> : null}

      {tab === 'readings' ? <div>
        {meters === null || readings === null ? <ErrorState title={t('notAvailable')} /> : <BulkReadings key={`${userId}:${apartment.id}:${month}`} userId={userId} draftUnread={rDrafts === null} today={today} apartmentId={apartment.id} month={month} meters={bulkLines} photos={(rPhotos ?? []) as never} items={((rItems ?? []) as { status: string }[]).filter((i) => i.status === 'pending') as never} draft={rDrafts && rDrafts[0] ? ({ version: Number(rDrafts[0].version), rows: rDrafts[0].rows as unknown as Record<string, unknown>[], updated_at: String(rDrafts[0].updated_at) }) : null} />}
        <Readiness r={{ ...r, items: r.items.filter((i) => ['reading_missing', 'meter_reading_missing', 'no_consumption', 'estimated_readings'].includes(i.code)) }} month={month} lang={lang} />
        <div className={s.toolbar}><Drawer quiet label={t('enterOne')}>
          <OpForm path={`${A}/enter-reading`} submit={t('saveReading')} fixed={{ month }} effect={t('oneEffect', { month: monthName })} fields={[
            { name: 'meterId', label: t('meter'), type: 'select', required: true, options: meterOpts }, { name: 'opening', label: t('openingFirst'), type: 'number', hint: t('openingHint') },
            { name: 'closing', label: t('closingReading'), type: 'number', required: true }, { name: 'date', label: t('readingDate'), type: 'date', required: true },
            { name: 'estimated', label: t('isEstimate'), type: 'checkbox' }, { name: 'note', label: t('estimateWhy') }]} />
          <p className={s.sub}><a href={`${BASE}?tab=faults&month=${month.slice(0, 7)}`}>{t('tab_faults')}</a>: {t('faultLink')}</p>
        </Drawer></div>
        <h2>{t('readingsFor')}</h2>
        {(readings ?? []).length === 0 ? <EmptyState title={t('noReadings')} hint={t('noReadingsHint')} /> : (
          <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('readingsFor')}</caption><thead><tr><th scope="col">{t('flatMeter')}</th><th scope="col" className={s.num}>{t('opening')}</th><th scope="col" className={s.num}>{t('closing')}</th><th scope="col" className={s.num}>{t('used')}</th><th scope="col">{t('estimate')}</th></tr></thead>
            <tbody>{(readings ?? []).map((x) => <tr key={String(x.reading_id)}><td data-label={t('flatMeter')}>{x.flat_no ?? (x.scope === 'common' ? t('sc_common') : t('sc_source'))}<div className={s.sub}>{x.serial}</div></td><td data-label={t('opening')} className={s.num}>{x.opening}</td><td data-label={t('closing')} className={s.num}>{x.closing}</td><td data-label={t('used')} className={s.num}>{x.consumption}</td><td data-label={t('estimate')}>{x.estimated ? <StatusBadge tone="warn">{t('estimated')}</StatusBadge> : null}{x.note ? <div className={s.sub}>{x.note}</div> : null}</td></tr>)}</tbody></table></div>)}
      </div> : null}

      {tab === 'supply' ? <div>
        <div className={s.cards}><StatCard label={t('supplyTotal')} value={<Money value={supplyTotal} />} /></div>
        <div className={s.toolbar}><Drawer label={t('addSupply')}>
          <OpForm path={`${A}/add-supply`} submit={t('addSupplyBtn')} fixed={{ month }} effect={t('supplyEffect', { cost: '{cost}', month: monthName })} fields={[
            { name: 'sourceId', label: t('source'), type: 'select', required: true, options: srcOpts }, { name: 'quantity', label: t('qtyDelivered'), type: 'number', required: true }, { name: 'cost', label: t('cost'), type: 'number', required: true }, { name: 'note', label: t('note') }]} />
        </Drawer></div>
        <h2>{t('supplyTitle')}</h2>
        {sources.length === 0 ? <EmptyState title={t('noSources')} hint={t('noSourcesHint')} /> : null}
        {(supply ?? []).length === 0 ? <EmptyState title={t('noSupply')} /> : (
          <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('supplyTitle')}</caption><thead><tr><th scope="col">{t('note')}</th><th scope="col" className={s.num}>{t('quantity')}</th><th scope="col" className={s.num}>{t('cost')}</th></tr></thead>
            <tbody>{(supply ?? []).map((x) => <tr key={String(x.id)}><td data-label={t('note')}>{x.note ?? ''}</td><td data-label={t('quantity')} className={s.num}>{x.quantity}</td><td data-label={t('cost')} className={s.num}><Money value={x.cost} /></td></tr>)}</tbody></table></div>)}
      </div> : null}

      {tab === 'history' ? <div>
        <h2>{t('historyTitle')}</h2>
        {(recovery ?? []).length === 0 ? <EmptyState title={t('noHistory')} /> : (
          <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('historyTitle')}</caption><thead><tr><th scope="col">{t('month')}</th><th scope="col">{t('status')}</th><th scope="col" className={s.num}>{t('actualCost')}</th><th scope="col" className={s.num}>{t('billed')}</th><th scope="col" className={s.num}>{t('gap')}</th></tr></thead>
            <tbody>{(recovery ?? []).map((x) => <tr key={String(x.month)}><td data-label={t('month')}>{new Date(String(x.month).slice(0, 10) + 'T00:00:00Z').toLocaleDateString(LOCALE[lang], { month: 'short', year: 'numeric', timeZone: 'UTC' })}</td><td data-label={t('status')}><StatusBadge tone={x.period_status === 'published' || x.period_status === 'collection' ? 'ok' : 'warn'}>{psText(x.period_status)}</StatusBadge></td><td data-label={t('actualCost')} className={s.num}><Money value={x.total_cost} /></td><td data-label={t('billed')} className={s.num}><Money value={x.recoverable} /></td><td data-label={t('gap')} className={s.num}><Money value={x.recovery_gap} /></td></tr>)}</tbody></table></div>)}
      </div> : null}

      {tab === 'sources' ? <div>
        <div className={s.toolbar}>
          <Drawer quiet label={t('addSource')}><OpForm path={`${A}/add-source`} submit={t('addSourceBtn')} effect={t('addSourceEffect')} fields={[
            { name: 'kind', label: t('type'), type: 'select', required: true, options: KINDS.map((k) => ({ value: k, label: t(`k_${k}`) })) },
            { name: 'name', label: t('name'), required: true }, { name: 'capacity', label: t('tankerCap'), type: 'number' }, { name: 'connectionRef', label: t('connRef') }]} /></Drawer>
          <Drawer quiet label={t('setRule')}><OpForm path={`${A}/set-rule`} submit={t('saveRule')} effect={t('ruleEffect')} fields={[
            { name: 'method', label: t('method'), type: 'select', required: true, initial: String(ruleRow?.method ?? ''), options: [{ value: 'cost_recovery', label: t('m_cost_recovery') }, { value: 'rate', label: t('m_rate') }] },
            { name: 'rate', label: t('ratePerUnit'), type: 'number', initial: String(ruleRow?.rate_per_unit ?? '') },
            { name: 'commonPolicy', label: t('commonWater'), type: 'select', required: true, initial: String(ruleRow?.common_policy ?? ''), options: (['pro_rata', 'equal_share', 'absorb'] as const).map((c) => ({ value: c, label: t(`c_${c}`) })) }]} /></Drawer>
        </div>
        <h2>{t('sources')}</h2>
        {sources.length === 0 ? <EmptyState title={t('noSources')} hint={t('noSourcesHint')} /> : (
          <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('sources')}</caption><thead><tr><th scope="col">{t('name')}</th><th scope="col">{t('type')}</th><th scope="col" className={s.num}>{t('capacity')}</th></tr></thead>
            <tbody>{sources.map((x) => <tr key={String(x.source_id)}><td data-label={t('name')}>{x.name}</td><td data-label={t('type')}>{kindText(x.kind)}</td><td data-label={t('capacity')} className={s.num}>{x.capacity_units ?? '—'}</td></tr>)}</tbody></table></div>)}
        <h2>{t('rule')}</h2>
        {ruleRow ? <p><StatusBadge tone="ok">{t('configured')}</StatusBadge> {ruleRow.method === 'rate' ? t('ruleRate', { rate: formatCurrency(Number(ruleRow.rate_per_unit ?? 0)), common: commonText(ruleRow.common_policy) }) : t('ruleCost', { common: commonText(ruleRow.common_policy) })}</p> : <p><StatusBadge tone="bad">{t('notConfigured')}</StatusBadge> {t('ruleMissing')}</p>}
      </div> : null}

      {tab === 'tariff' ? <TariffTab apartmentId={apartment.id} month={month} tariffs={tariffs} supplyModes={supplyModes} config={wconfig} lang={lang} /> : null}
      {tab === 'meters' ? <MetersTab apartmentId={apartment.id} flats={flats} meters={meters ?? []} modes={flatModes} exceptions={exceptions} sources={srcOpts} lang={lang} /> : null}
      {tab === 'faults' ? <MeterFaults lang={lang} apartmentId={apartment.id} today={today} month={month} meters={meters ?? []} faults={fFaults ?? []} notices={fNotices ?? []} charges={fCharges ?? []} replacements={fReps ?? []} evidence={fEvidence ?? []} policy={([...(fPolicy ?? [])].reverse())} health={fHealth && fHealth[0] ? fHealth[0] : null} expenses={fExpenses ?? []} periodId={r.period_id} periodStatus={r.period_status} /> : null}
      {tab === 'faults' ? <UtilityFaults lang={lang} apartmentId={apartment.id} today={today} month={month} meters={meters ?? []} faults={uFaults ?? []} /> : null}
      {tab === 'approvals' ? <div><h2>{t('approvalsTitle')}</h2><ChangeRequests apartmentId={apartment.id} changes={changes} impacts={impacts} details={details} effects={effects} kinds={['water_tariff', 'water_supply_mode', 'flat_water_mode', 'water_rule', 'water_basis']} /></div> : null}
    </div>
  )
}
