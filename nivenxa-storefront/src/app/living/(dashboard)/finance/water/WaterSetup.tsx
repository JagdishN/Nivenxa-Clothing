import { EmptyState, StatusBadge } from '@/app/living/_ui/ui'
import OpForm from '../OpForm'
import s from '@/app/living/_ui/ui.module.scss'
import ChargePreview from './ChargePreview'

type Row = Record<string, string | number | boolean | null>
type Slab = { slab: number; from: number; to: number | null; rate: number }
const opt = (xs: [string, string][]) => xs.map(([value, label]) => ({ value, label }))
const METHOD = { cost_recovery: 'Recover the actual cost', rate: 'Flat rate per unit', slab: 'Slabs' } as Record<string, string>
const n = (x: unknown) => (x === null || x === undefined || x === '' ? '' : String(Number(x)))      // 150.000 shows as 150
const slabText = (x: unknown) => ((x as Slab[]) ?? []).map((z) => `${n(z.from)}–${z.to === null ? 'and above' : n(z.to)} @ ${n(z.rate)}`).join(', ')

/** Water configuration: effective-dated tariffs with editable slabs, how non-metered flats and common-area water are charged, and the supply mode. Every change is PROPOSED, then decided and applied under the approval rules (Approvals tab); nothing here edits a tariff directly. */
export function TariffTab({ apartmentId, month, tariffs, supplyModes, config }: { apartmentId: string; month: string; tariffs: Row[] | null; supplyModes: Row[] | null; config: Row[] | null }) {
  const P = `apartments/${apartmentId}/ops`
  return (
    <div className={s.layout}>
      <div>
        <h2>Tariffs</h2>
        {tariffs === null ? <EmptyState title="Tariffs are not available for this apartment yet" hint="The water extensions have not been installed." /> : tariffs.length === 0 ? <EmptyState title="No tariff yet" hint="Propose the first tariff on the right. Until one is approved and applied, water is billed by the legacy rule." /> : (
          <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Water tariffs, oldest first</caption>
            <thead><tr><th>From</th><th>Individual flats</th><th>Non-metered flats</th><th>Common-area water</th><th /></tr></thead>
            <tbody>{[...tariffs].sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from))).map((t) => (
              <tr key={String(t.tariff_id)}>
                <td>{String(t.effective_from).slice(0, 7)}</td>
                <td>{METHOD[String(t.method)] ?? String(t.method)}{t.method === 'rate' ? ` (${n(t.rate_per_unit)} per unit)` : ''}{t.method === 'slab' ? <div className={s.sub}>{String(t.slab_mode).replace('_', ' ')}: {slabText(t.slabs)}</div> : null}</td>
                <td>{t.nonmetered_basis ? String(t.nonmetered_basis) : '—'}{t.nonmetered_amount ? ` (${n(t.nonmetered_amount)})` : ''}</td>
                <td>{String(t.common_treatment).replace('_', ' ')}{t.common_treatment === 'recover' ? <div className={s.sub}>valued by {String(t.common_valuation).replace('_', ' ')}{t.common_valuation === 'slabs' ? `: ${slabText(t.common_slabs)}` : t.common_valuation === 'flat_rate' ? ` (${n(t.common_rate)})` : ''}; shared {String(t.common_allocation)}; meters {String(t.common_meter_mode)}</div> : null}</td>
                <td>{t.in_force ? <StatusBadge tone="ok">In force</StatusBadge> : null}</td>
              </tr>))}</tbody></table></div>)}
        <h2>Billing basis</h2>
        <p className={s.sub}>Currently: {String((config ?? [])[0]?.basis_now ?? 'not known')}. The tariff basis uses the tariffs above; the legacy rule is kept only for months already billed that way.</p>
        <h2>Water supply mode</h2>
        {(supplyModes ?? []).length === 0 ? <p className={s.sub}>No supply mode has been set: water is billed through water billing.</p> : (
          <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Supply modes</caption><thead><tr><th>From</th><th>Mode</th><th>Reason</th></tr></thead>
            <tbody>{(supplyModes ?? []).map((m) => <tr key={String(m.id ?? m.effective_from)}><td>{String(m.effective_from).slice(0, 7)}</td><td>{m.mode === 'maintenance_pool' ? 'Paid out of maintenance (no separate water bill)' : 'Billed as water'}</td><td>{String(m.reason ?? '')}</td></tr>)}</tbody></table></div>)}
        <ChargePreview apartmentId={apartmentId} defaultMonth={month} />
      </div>
      <div>
        <OpForm title="Propose a tariff" path={`${P}/change/propose-water-tariff`} submit="Propose tariff" fields={[
          { name: 'effectiveFrom', label: 'Effective from', type: 'month', required: true },
          { name: 'method', label: 'Individual flats are billed by', type: 'select', required: true, options: opt([['cost_recovery', 'Recovering the actual cost'], ['rate', 'A flat rate per unit'], ['slab', 'Slabs']]) },
          { name: 'rate', label: 'Rate per unit (flat rate)', type: 'number' },
          { name: 'slabMode', label: 'How slabs apply', type: 'select', options: opt([['progressive', 'Progressive: each unit at its own slab rate'], ['whole_volume', 'Whole consumption at the slab it reaches']]) },
          { name: 'slabs', label: 'Slabs', type: 'slabs' },
          { name: 'nonmeteredBasis', label: 'Flats without a meter pay', type: 'select', options: opt([['equal', 'An equal share'], ['area', 'A share by area'], ['hybrid', 'Part equal, part by area'], ['fixed', 'A fixed amount'], ['deemed', 'Deemed consumption']]) },
          { name: 'nonmeteredAmount', label: 'Fixed amount per flat (fixed)', type: 'number' },
          { name: 'hybridEqualShare', label: 'Equal share, 0 to 1 (hybrid)', type: 'number' },
          { name: 'deemedSource', label: 'Deemed consumption from', type: 'select', options: opt([['fixed_units', 'A fixed number of units'], ['metered_average', 'The average of metered flats'], ['area_rate', 'Area']]) },
          { name: 'deemedUnits', label: 'Deemed units (fixed units)', type: 'number' },
          { name: 'commonTreatment', label: 'Common-area water', type: 'select', required: true, options: opt([['not_applicable', 'Not applicable'], ['recover', 'Recover from flats (through maintenance)'], ['absorb', 'Absorbed by the apartment']]) },
          { name: 'commonValuation', label: 'Common-area units are valued by', type: 'select', required: true, options: opt([['tariff', 'The tariff above'], ['flat_rate', 'Their own flat rate'], ['slabs', 'Their own slabs']]) },
          { name: 'commonRate', label: 'Common flat rate', type: 'number' },
          { name: 'commonSlabMode', label: 'How common slabs apply', type: 'select', options: opt([['progressive', 'Progressive'], ['whole_volume', 'Whole consumption']]) },
          { name: 'commonSlabs', label: 'Common-area slabs', type: 'slabs' },
          { name: 'commonAllocation', label: 'Common water is shared', type: 'select', required: true, options: opt([['equal', 'Equally'], ['area', 'By area']]) },
          { name: 'commonMeterMode', label: 'Several common meters', type: 'select', required: true, options: opt([['consolidated', 'One consolidated total'], ['independent', 'Each valued independently']]) },
          { name: 'note', label: 'Note on the tariff' }, { name: 'changeReason', label: 'Why this change is needed', required: true }]} />
        <OpForm title="Propose a supply mode" path={`${P}/change/propose-supply-mode`} submit="Propose supply mode" fields={[
          { name: 'effectiveFrom', label: 'Effective from', type: 'month', required: true },
          { name: 'mode', label: 'Water is', type: 'select', required: true, options: opt([['water_billing', 'Billed as water'], ['maintenance_pool', 'Paid out of maintenance']]) },
          { name: 'reason', label: 'Reason', required: true }]} />
      </div>
    </div>
  )
}

/** Flats, meters and exceptions: a flat with one ordinary meter needs nothing here. */
export function MetersTab({ apartmentId, flats, meters, modes, exceptions }: { apartmentId: string; flats: { value: string; label: string }[]; meters: Row[]; modes: Row[] | null; exceptions: Row[] | null }) {
  const P = `apartments/${apartmentId}/ops/water`
  const live = meters.filter((m) => !m.removed_on)
  const meterOpts = live.map((m) => ({ value: String(m.id), label: `${m.serial} · ${m.scope}` }))
  return (
    <div className={s.layout}>
      <div>
        <h2>Meters</h2>
        {live.length === 0 ? <EmptyState title="No meters registered" hint="Add a meter for each flat, the common area and each source." /> : (
          <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Meters in service</caption><thead><tr><th>Serial</th><th>For</th><th>Installed</th></tr></thead>
            <tbody>{live.map((m) => <tr key={String(m.id)}><td>{String(m.serial)}</td><td>{String(m.scope)}</td><td>{String(m.installed_on).slice(0, 10)}</td></tr>)}</tbody></table></div>)}
        <h2>Exceptions</h2>
        <p className={s.sub}>Only exceptions appear here: a meter billed to a flat other than its own, or an extra meter. A flat with one ordinary meter never does.</p>
        {(exceptions ?? []).length === 0 ? <p className={s.sub}>No exceptions.</p> : (
          <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Meter exceptions</caption><thead><tr><th>Meter</th><th>Kind</th><th>Billed to flat</th><th>From</th><th>Reason</th></tr></thead>
            <tbody>{(exceptions ?? []).map((x, n) => <tr key={n}><td>{String(x.serial)}</td><td>{String(x.exception_kind)}</td><td>{String(x.billed_flat_no ?? '—')}</td><td>{String(x.effective_from).slice(0, 7)}</td><td>{String(x.reason ?? '')}</td></tr>)}</tbody></table></div>)}
        <h2>Metered and non-metered flats</h2>
        {(modes ?? []).length === 0 ? <p className={s.sub}>Every flat is metered unless set otherwise.</p> : (
          <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Flat water modes</caption><thead><tr><th>Flat</th><th>From</th><th>Mode</th><th>Reason</th></tr></thead>
            <tbody>{(modes ?? []).map((x, n) => <tr key={n}><td>{String(x.flat_no)}</td><td>{String(x.effective_from).slice(0, 7)}</td><td>{x.mode === 'non_metered' ? 'Non-metered' : 'Metered'}</td><td>{String(x.reason ?? '')}</td></tr>)}</tbody></table></div>)}
      </div>
      <div>
        <OpForm title="Register a meter" path={`${P}/add-meter`} submit="Add meter" fields={[
          { name: 'scope', label: 'Meter for', type: 'select', required: true, options: opt([['flat', 'A flat'], ['common', 'Common area'], ['source', 'A source']]) },
          { name: 'flatId', label: 'Flat (flat meters)', type: 'select', options: flats }, { name: 'serial', label: 'Serial number', required: true }, { name: 'installedOn', label: 'Installed on', type: 'date', required: true }]} />
        <OpForm title="Add a second meter to one flat" path={`${P}/add-additional-meter`} submit="Add meter" fields={[
          { name: 'flatId', label: 'Flat', type: 'select', required: true, options: flats }, { name: 'serial', label: 'Serial number', required: true }, { name: 'installedOn', label: 'Installed on', type: 'date', required: true }, { name: 'reason', label: 'Why the flat has two meters', required: true }]} />
        <OpForm title="Bill a meter to a different flat" path={`${P}/map-meter`} submit="Save exception" fields={[
          { name: 'meterId', label: 'Meter', type: 'select', required: true, options: meterOpts }, { name: 'effectiveFrom', label: 'From', type: 'month', required: true },
          { name: 'flatId', label: 'Bill to flat', type: 'select', required: true, options: flats }, { name: 'reason', label: 'Reason', required: true }]} />
        <OpForm title="Remove an exception" path={`${P}/unmap-meter`} submit="Remove exception" fields={[
          { name: 'meterId', label: 'Meter', type: 'select', required: true, options: meterOpts }, { name: 'effectiveFrom', label: 'From', type: 'month', required: true }, { name: 'reason', label: 'Reason', required: true }]} />
        <OpForm title="Set a flat metered or non-metered" path={`apartments/${apartmentId}/ops/change/propose-flat-water-mode`} submit="Send for approval" fields={[
          { name: 'flatId', label: 'Flat', type: 'select', required: true, options: flats }, { name: 'effectiveFrom', label: 'From', type: 'month', required: true },
          { name: 'mode', label: 'Mode', type: 'select', required: true, options: opt([['metered', 'Metered'], ['non_metered', 'Non-metered']]) }, { name: 'reason', label: 'Reason (at least 10 characters)', required: true }]} />
        <OpForm title="Common-area water without a common meter" path={`${P}/set-common-estimate`} submit="Save estimate" fields={[
          { name: 'month', label: 'Month', type: 'month', required: true }, { name: 'amount', label: 'Estimated amount', type: 'number', required: true }, { name: 'reason', label: 'How it was estimated', required: true }]} />
      </div>
    </div>
  )
}
