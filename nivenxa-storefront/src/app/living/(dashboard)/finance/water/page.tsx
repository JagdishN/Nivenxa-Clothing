import { requireMembership } from '@/lib/living/auth'
import { readView, type FinanceViewName } from '@/lib/living/api/finance'
import { readiness } from '@/lib/living/api/operations'
import { EmptyState, ErrorState, Money, PageHeader, StatCard, StatusBadge } from '@/app/living/_ui/ui'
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

// Unified water workspace: Supply, Readings, Billing, History. Everything shown is read through the caller's own client (the database decides what they may see) and every figure comes from the database
// (readiness, prepare-and-calculate, snapshots); this page computes nothing. If the financial migrations are not applied the page says so and touches no legacy table.
export const dynamic = 'force-dynamic'
const TABS = [{ id: 'supply', label: 'Supply' }, { id: 'readings', label: 'Readings' }, { id: 'billing', label: 'Billing' }, { id: 'history', label: 'History' }, { id: 'tariff', label: 'Tariff' }, { id: 'meters', label: 'Flats and meters' }, { id: 'approvals', label: 'Approvals' }, { id: 'faults', label: 'Meter faults' }]
type Row = Record<string, string | number | boolean | null>
const BASE = '/living/finance/water'

export default async function WaterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const month = monthParam(sp.month), tab = TABS.some((t) => t.id === sp.tab) ? String(sp.tab) : 'billing'
  const rd = await readiness(supabase, 'water', apartment.id, month)
  const get = async (v: FinanceViewName, f: Record<string, string> = {}, o: { all?: boolean; order?: string } = {}) => { const r = await readView(supabase, v, apartment.id, f, o); return r.ok ? (r.value as Row[]) : null }
  const [sources, meters, rule, supply, readings, snaps, recovery] = await Promise.all([get('waterSources'), get('waterMeters', {}, { all: true, order: 'serial' }), get('waterRule'), get('waterSupply', { month }), get('waterReadings', { month }, { all: true, order: 'reading_id' }), get('waterSnapshots'), get('waterRecovery')])
  const [tariffs, supplyModes, wconfig, flatModes, exceptions, changes, impacts, details, effects] = ['tariff', 'meters', 'approvals'].includes(tab) ? await Promise.all([get('waterTariffs'), get('waterSupplyModes'), get('waterConfig'), get('waterFlatModes'), get('waterMeterExceptions'), get('changeRequests'), get('changeImpact'), get('changeDetails', {}, { all: true }), get('changeFlatEffects', {}, { all: true })]) : [null, null, null, null, null, null, null, null, null]
  const [rPhotos, rItems, rDrafts] = tab === 'readings' ? await Promise.all([get('readingPhotos', { month }, { order: 'uploaded_at' }), get('readingPhotoItems', { month }, { all: true, order: 'seq' }), get('readingDrafts', { month })]) : [null, null, null]
  const [fFaults, fNotices, fCharges, fReps, fEvidence, fPolicy, fHealth, fExpenses] = tab === 'faults' ? await Promise.all([get('meterFaults', {}, { order: 'reported_on' }), get('meterFaultNotices', {}, { order: 'due_on' }), get('meterFaultCharges', {}, { order: 'month' }), get('meterReplacements'), get('meterEvidence'), get('meterFaultPolicy', {}, { order: 'effective_from' }), get('meterHealth'), get('expenseManagement')]) : [null, null, null, null, null, null, null, null]
  const uFaults = tab === 'faults' ? await get('utilityMeterFaults', {}, { order: 'reported_on' }) : null
  const flatRows = tab === 'meters' || tab === 'readings' ? ((await supabase.from('living_flats').select('id, flat_no').eq('apartment_id', apartment.id).order('flat_no')).data ?? []) as { id: string; flat_no: string }[] : []
  const flats = flatRows.map((x) => ({ value: x.id, label: `Flat ${x.flat_no}` }))
  const flatNo = new Map(flatRows.map((x) => [x.id, x.flat_no]))
  const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10)
  const bulkLines = (meters ?? []).filter((m) => String(m.installed_on).slice(0, 10) <= monthEnd && (!m.removed_on || String(m.removed_on).slice(0, 10) >= month)).map((m) => ({ serial: String(m.serial), flat_no: m.flat_id ? (flatNo.get(String(m.flat_id)) ?? '') : '', scope: String(m.scope), closing: String((readings ?? []).find((x) => String(x.serial) === String(m.serial))?.closing ?? '') }))
  if (!rd.ok || sources === null) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Water" /><ErrorState title="The water ledger is not available for this apartment yet." hint="Your existing water pages are unaffected. Ask your administrator when the new ledger will be enabled." /></div>
  const r = rd.value as ReadinessResult
  const snap = (snaps ?? []).find((x) => String(x.month).slice(0, 7) === month.slice(0, 7))
  const srcOpts = sources.map((x) => ({ value: String(x.source_id), label: `${x.name} (${String(x.kind).replace('_', ' ')})` }))
  const meterOpts = (meters ?? []).filter((m) => !m.removed_on).map((m) => ({ value: String(m.id), label: `${m.serial} · ${m.scope}` }))
  const ruleRow = (rule ?? [])[0]
  const A = `apartments/${apartment.id}/ops/water`
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title="Water" sub="Supply, readings and billing for one month in one place. Persistent settings are entered once." />
      <MonthPicker base={BASE} tab={tab} month={month} />
      <Tabs base={BASE} month={month} active={tab} tabs={TABS} />

      {tab === 'supply' ? <div className={s.layout}>
        <div>
          <h2>Sources</h2>
          {sources.length === 0 ? <EmptyState title="No water sources yet" hint="Add the municipal connection, tankers or borewell below. They are kept for every month." /> : (
            <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Water sources</caption><thead><tr><th>Name</th><th>Type</th><th className={s.num}>Capacity</th></tr></thead>
              <tbody>{sources.map((x) => <tr key={String(x.source_id)}><td>{x.name}</td><td>{String(x.kind).replace('_', ' ')}</td><td className={s.num}>{x.capacity_units ?? '—'}</td></tr>)}</tbody></table></div>)}
          <h2>Billing rule</h2>
          {ruleRow ? <p><StatusBadge tone="ok">Configured</StatusBadge> {ruleRow.method === 'rate' ? `Per-unit rate ${ruleRow.rate_per_unit}` : 'Recover the actual cost'}; common area: {String(ruleRow.common_policy).replace('_', ' ')}.</p> : <p><StatusBadge tone="bad">Not configured</StatusBadge> Water billing cannot be prepared without a rule.</p>}
          <h2>Supply and cost for the month</h2>
          {(supply ?? []).length === 0 ? <EmptyState title="No supply recorded for this month" /> : (
            <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Supply entries</caption><thead><tr><th>Note</th><th className={s.num}>Quantity</th><th className={s.num}>Cost</th></tr></thead>
              <tbody>{(supply ?? []).map((x) => <tr key={String(x.id)}><td>{x.note ?? ''}</td><td className={s.num}>{x.quantity}</td><td className={s.num}><Money value={x.cost} /></td></tr>)}</tbody></table></div>)}
        </div>
        <div>
          <OpForm title="Add a water source" path={`${A}/add-source`} submit="Add source" fields={[
            { name: 'kind', label: 'Type', type: 'select', required: true, options: [{ value: 'municipal', label: 'Municipal supply' }, { value: 'public_tanker', label: 'Public tanker' }, { value: 'private_tanker', label: 'Private tanker' }, { value: 'borewell', label: 'Borewell' }, { value: 'other', label: 'Other' }] },
            { name: 'name', label: 'Name', required: true }, { name: 'capacity', label: 'Tanker capacity (units)', type: 'number' }, { name: 'connectionRef', label: 'Connection number (municipal)' }]} />
          <OpForm title="Billing rule" path={`${A}/set-rule`} submit="Save rule" fields={[
            { name: 'method', label: 'Method', type: 'select', required: true, initial: String(ruleRow?.method ?? ''), options: [{ value: 'cost_recovery', label: 'Recover the actual cost' }, { value: 'rate', label: 'Per-unit rate' }] },
            { name: 'rate', label: 'Rate per unit (rate method)', type: 'number', initial: String(ruleRow?.rate_per_unit ?? '') },
            { name: 'commonPolicy', label: 'Common-area water', type: 'select', required: true, initial: String(ruleRow?.common_policy ?? ''), options: [{ value: 'pro_rata', label: 'Shared in proportion to use' }, { value: 'equal_share', label: 'Shared equally' }, { value: 'absorb', label: 'Absorbed by the apartment' }] }]} />
          <OpForm title="Record supply for this month" path={`${A}/add-supply`} submit="Add supply" fixed={{ month }} fields={[
            { name: 'sourceId', label: 'Source', type: 'select', required: true, options: srcOpts }, { name: 'quantity', label: 'Quantity delivered', type: 'number', required: true }, { name: 'cost', label: 'Cost', type: 'number', required: true }, { name: 'note', label: 'Note' }]} />
          <OpForm title="Add a meter" path={`${A}/add-meter`} submit="Add meter" fields={[
            { name: 'scope', label: 'Meter for', type: 'select', required: true, options: [{ value: 'flat', label: 'A flat' }, { value: 'common', label: 'Common area' }, { value: 'source', label: 'A source' }] },
            { name: 'flatId', label: 'Flat id (flat meters)' }, { name: 'sourceId', label: 'Source', type: 'select', options: srcOpts }, { name: 'serial', label: 'Serial number', required: true }, { name: 'installedOn', label: 'Installed on', type: 'date', required: true }]} />
        </div></div> : null}

      {tab === 'readings' ? <div><BulkReadings key={month} apartmentId={apartment.id} month={month} meters={bulkLines} photos={(rPhotos ?? []) as never} items={((rItems ?? []) as { status: string }[]).filter((i) => i.status === 'pending') as never} draft={rDrafts && rDrafts[0] ? ({ version: Number(rDrafts[0].version), rows: rDrafts[0].rows as unknown as Record<string, unknown>[], updated_at: String(rDrafts[0].updated_at) }) : null} /><div className={s.layout}>
        <div>
          <Readiness r={{ ...r, items: r.items.filter((i) => ['reading_missing', 'meter_reading_missing', 'no_consumption', 'estimated_readings'].includes(i.code)) }} month={month} />
          <h2>Readings for the month</h2>
          {(readings ?? []).length === 0 ? <EmptyState title="No readings entered for this month" hint="Opening readings carry forward from the previous closing reading." /> : (
            <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Readings</caption><thead><tr><th>Flat / meter</th><th className={s.num}>Opening</th><th className={s.num}>Closing</th><th className={s.num}>Used</th><th>Estimate</th></tr></thead>
              <tbody>{(readings ?? []).map((x) => <tr key={String(x.reading_id)}><td>{x.flat_no ?? x.scope}<div className={s.sub}>{x.serial}</div></td><td className={s.num}>{x.opening}</td><td className={s.num}>{x.closing}</td><td className={s.num}>{x.consumption}</td><td>{x.estimated ? <StatusBadge tone="warn">Estimated</StatusBadge> : null}{x.note ? <div className={s.sub}>{x.note}</div> : null}</td></tr>)}</tbody></table></div>)}
        </div>
        <div>
          <OpForm title="Enter a reading" path={`${A}/enter-reading`} submit="Save reading" fixed={{ month }} fields={[
            { name: 'meterId', label: 'Meter', type: 'select', required: true, options: meterOpts }, { name: 'opening', label: 'Opening (first reading only)', type: 'number', hint: 'Leave empty to carry forward the previous closing reading.' },
            { name: 'closing', label: 'Closing reading', type: 'number', required: true }, { name: 'date', label: 'Reading date', type: 'date', required: true },
            { name: 'estimated', label: 'This is an estimate (broken or unreadable meter)', type: 'checkbox' }, { name: 'note', label: 'Reason for the estimate' }]} />
          <p className={s.sub}>A faulty or old meter is replaced from <a href={`${BASE}?tab=faults&month=${month}`}>Meter faults</a>, where the replacement is recorded with its reason, costs and evidence.</p>
        </div></div></div> : null}

      {tab === 'billing' ? <div>
        <Readiness r={r} month={month}>
          {r.period_id === null ? <div className={s.actions}><ActionButton path={`${A}/open-period`} body={{ month }} label="Open water billing for this month" /></div> : null}
        </Readiness>
        {r.period_id && (r.period_status === 'draft' || r.period_status === 'calculated') ? <div className={s.actions}>
          <ActionButton path={`periods/${r.period_id}/ops/period/prepare-water`} label="Prepare and calculate" quiet={!r.ready} />
          {snap ? <ActionButton needsKey path={`periods/${r.period_id}/publish`} label="Publish water bills" confirm="Publishing creates the water bills for every flat. Published bills cannot be edited; later corrections are adjustments. Publish now?" /> : null}
        </div> : null}
        {snap ? <><h2>Calculation for {String(snap.month).slice(0, 7)}</h2>
          <div className={s.cards}><StatCard label="Actual water cost" value={<Money value={snap.total_cost} />} /><StatCard label="Billed to flats" value={<Money value={snap.recoverable} />} /><StatCard label="Unbilled recovery gap" value={<Money value={snap.gap} />} /><StatCard label="Common-area units" value={String(snap.common_units)} /></div>
          <p className={s.sub}>The unbilled recovery gap is cost that has not been billed. It is separate from dues that have been billed and not yet paid.</p>
          <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Units and weights per flat</caption><thead><tr><th>Flat</th><th className={s.num}>Units used</th><th className={s.num}>Billing weight</th></tr></thead>
            <tbody>{((snap.flat_units as unknown as { flat_no: string; units: number; weight: number }[]) ?? []).map((f) => <tr key={f.flat_no}><td>{f.flat_no}</td><td className={s.num}>{f.units}</td><td className={s.num}>{f.weight}</td></tr>)}</tbody></table></div></> : null}
      </div> : null}

      {tab === 'tariff' ? <TariffTab apartmentId={apartment.id} month={month} tariffs={tariffs} supplyModes={supplyModes} config={wconfig} /> : null}
      {tab === 'meters' ? <MetersTab apartmentId={apartment.id} flats={flats} meters={meters ?? []} modes={flatModes} exceptions={exceptions} /> : null}
      {tab === 'faults' ? <MeterFaults apartmentId={apartment.id} today={new Date().toISOString().slice(0, 10)} month={month} meters={meters ?? []} faults={fFaults ?? []} notices={fNotices ?? []} charges={fCharges ?? []} replacements={fReps ?? []} evidence={fEvidence ?? []} policy={([...(fPolicy ?? [])].reverse())} health={fHealth && fHealth[0] ? fHealth[0] : null} expenses={fExpenses ?? []} periodId={r.period_id} periodStatus={r.period_status} /> : null}
      {tab === 'faults' ? <UtilityFaults apartmentId={apartment.id} today={new Date().toISOString().slice(0, 10)} month={month} meters={meters ?? []} faults={uFaults ?? []} /> : null}
      {tab === 'approvals' ? <div><h2>Water changes waiting for a decision</h2><ChangeRequests apartmentId={apartment.id} changes={changes} impacts={impacts} details={details} effects={effects} kinds={['water_tariff', 'water_supply_mode', 'flat_water_mode', 'water_rule', 'water_basis']} /></div> : null}

      {tab === 'history' ? <div>
        <h2>Water cost, billing and recovery gap by month</h2>
        {(recovery ?? []).length === 0 ? <EmptyState title="No water billing has been published yet" /> : (
          <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Water history</caption><thead><tr><th>Month</th><th>Status</th><th className={s.num}>Actual cost</th><th className={s.num}>Billed</th><th className={s.num}>Unbilled gap</th></tr></thead>
            <tbody>{(recovery ?? []).map((x) => <tr key={String(x.month)}><td>{String(x.month).slice(0, 7)}</td><td><StatusBadge tone={x.period_status === 'published' ? 'ok' : 'warn'}>{String(x.period_status)}</StatusBadge></td><td className={s.num}><Money value={x.total_cost} /></td><td className={s.num}><Money value={x.recoverable} /></td><td className={s.num}><Money value={x.recovery_gap} /></td></tr>)}</tbody></table></div>)}
      </div> : null}
    </div>
  )
}
