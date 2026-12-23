import { Card, StatusBadge } from '@/app/living/_ui/ui'
import { Empty, Stack } from '@/app/living/_ui/PageTop'
import SplitButton from '@/app/living/_ui/SplitButton'
import Table from '@/app/living/_ui/Table'
import { dayText, monthText } from '@/app/living/_ui/dates'
import { translator } from '@/app/living/_ui/i18n'
import { WATER } from '@/app/living/_ui/text/water'
import { WSET } from '@/app/living/_ui/text/waterSetup'
import type { Lang } from '@/lib/living/i18n-shared'
import OpForm from '../OpForm'
import s from '@/app/living/_ui/ui.module.scss'
import ChargePreview from './ChargePreview'

type Row = Record<string, string | number | boolean | null>
type Slab = { slab: number; from: number; to: number | null; rate: number }
const n = (x: unknown) => (x === null || x === undefined || x === '' ? '' : String(Number(x)))      // 150.000 shows as 150

/** The main action of the Tariffs view, in the row above the cards: Propose a tariff, with Propose a supply mode behind the arrow. Both open in a side panel. */
export function TariffActions({ apartmentId, lang = 'en' }: { apartmentId: string; lang?: Lang }) {
  const t = translator(WATER, lang), w = translator(WSET, lang)
  const P = `apartments/${apartmentId}/ops`
  const opt = (k: string, xs: string[]) => xs.map((v) => ({ value: v, label: w(`${k}_${v}` as keyof typeof WSET) }))
  return <SplitButton actions={[
          { id: 'tariff', label: t('proposeTariff'), content: <OpForm path={`${P}/change/propose-water-tariff`} submit={t('proposeTariff')} effect={t('proposeEffect')} fields={[
          { name: 'effectiveFrom', label: t('effFrom'), type: 'month', required: true },
          { name: 'method', label: w('methodQ'), type: 'select', required: true, options: opt('tm', ['cost_recovery', 'rate', 'slab']) },
          { name: 'rate', label: w('rateFlat'), type: 'number' },
          { name: 'slabMode', label: w('slabModeQ'), type: 'select', options: opt('sm', ['progressive', 'whole_volume']) },
          { name: 'slabs', label: t('m_slab'), type: 'slabs' },
          { name: 'nonmeteredBasis', label: w('nmQ'), type: 'select', options: opt('nm', ['equal', 'area', 'hybrid', 'fixed', 'deemed']) },
          { name: 'nonmeteredAmount', label: w('nmAmount'), type: 'number' },
          { name: 'hybridEqualShare', label: w('hybrid'), type: 'number' },
          { name: 'deemedSource', label: w('deemedQ'), type: 'select', options: opt('ds', ['fixed_units', 'metered_average', 'area_rate']) },
          { name: 'deemedUnits', label: w('deemedUnits'), type: 'number' },
          { name: 'commonTreatment', label: t('commonWater'), type: 'select', required: true, options: opt('ct', ['not_applicable', 'recover', 'absorb']) },
          { name: 'commonValuation', label: w('cvQ'), type: 'select', required: true, options: opt('cv', ['tariff', 'flat_rate', 'slabs']) },
          { name: 'commonRate', label: w('commonRate'), type: 'number' },
          { name: 'commonSlabMode', label: w('commonSlabMode'), type: 'select', options: opt('sm', ['progressive', 'whole_volume']) },
          { name: 'commonSlabs', label: w('commonSlabs'), type: 'slabs' },
          { name: 'commonAllocation', label: w('caQ'), type: 'select', required: true, options: opt('ca', ['equal', 'area']) },
          { name: 'commonMeterMode', label: w('cmQ'), type: 'select', required: true, options: opt('cm', ['consolidated', 'independent']) },
          { name: 'note', label: w('tariffNote') }, { name: 'changeReason', label: t('why'), required: true }]} /> },
          { id: 'supply', label: t('proposeSupply'), content: <OpForm path={`${P}/change/propose-supply-mode`} submit={t('proposeSupply')} effect={t('proposeEffect')} fields={[
          { name: 'effectiveFrom', label: t('effFrom'), type: 'month', required: true },
          { name: 'mode', label: w('waterIs'), type: 'select', required: true, options: [{ value: 'water_billing', label: t('sm_water') }, { value: 'maintenance_pool', label: t('sm_pool') }] },
          { name: 'reason', label: t('reason'), required: true }]} /> },
        ]} />
}

/** Water configuration: effective-dated tariffs with editable slabs, how non-metered flats and common-area water are charged, and the supply mode. Every change is PROPOSED, then decided and applied under the approval rules (Approvals tab); nothing here edits a tariff directly. */
export function TariffTab({ apartmentId, month, tariffs, supplyModes, config, lang = 'en' }: { apartmentId: string; month: string; tariffs: Row[] | null; supplyModes: Row[] | null; config: Row[] | null; lang?: Lang }) {
  const t = translator(WATER, lang), w = translator(WSET, lang)
  const W = (k: string, v: unknown) => { const key = `${k}_${String(v)}` as keyof typeof WSET; return key in WSET ? w(key) : String(v ?? '') }
  const slabText = (x: unknown) => ((x as Slab[]) ?? []).map((z) => `${n(z.from)}–${z.to === null ? t('andAbove') : n(z.to)} @ ${n(z.rate)}`).join(', ')
  const method = (m: unknown) => (m === 'cost_recovery' || m === 'rate' || m === 'slab' ? t(`m_${m}`) : String(m))
  return (
    <Stack>
      <Card icon={['water', 'drop']} title={t('tariffs')} help={t('noTariffHint')}>
        <Table caption={t('tariffsCaption')} rows={[...(tariffs ?? [])].sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from)))} rowKey={(x) => String(x.tariff_id)} empty={<Empty icon="drop" text={tariffs === null ? t('tariffsNA') : t('noTariff')} />} columns={[
          { key: 'f', label: t('from'), render: (x) => monthText(x.effective_from, lang) },
          { key: 'i', label: t('indivFlats'), render: (x) => <>{method(x.method)}{x.method === 'rate' ? ` ${t('perUnit', { r: n(x.rate_per_unit) })}` : ''}{x.method === 'slab' ? <div className={s.sub}>{W('sm', x.slab_mode)}: {slabText(x.slabs)}</div> : null}</> },
          { key: 'n', label: t('nonMetered'), render: (x) => <>{x.nonmetered_basis ? W('nm', x.nonmetered_basis) : '—'}{x.nonmetered_amount ? ` (${n(x.nonmetered_amount)})` : ''}</> },
          { key: 'c', label: t('commonWater'), render: (x) => <>{W('ct', x.common_treatment)}{x.common_treatment === 'recover' ? <div className={s.sub}>{W('cv', x.common_valuation)}{x.common_valuation === 'slabs' ? `: ${slabText(x.common_slabs)}` : x.common_valuation === 'flat_rate' ? ` (${n(x.common_rate)})` : ''}; {W('ca', x.common_allocation)}; {W('cm', x.common_meter_mode)}</div> : null}</> },
          { key: 's', label: t('status'), part: 'status', render: (x) => (x.in_force ? <StatusBadge tone="ok">{t('inForce')}</StatusBadge> : null) },
        ]} />
      </Card>
      <Card icon={['money', 'settings']} title={t('basis')}><p className={s.sub}>{t('basisNow', { b: W('basis', (config ?? [])[0]?.basis_now ?? 'unknown') })}</p></Card>
      <Card icon={['water', 'truck']} title={t('supplyMode')}>
        <Table caption={t('supplyMode')} rows={supplyModes ?? []} rowKey={(m) => String(m.id ?? m.effective_from)} empty={<Empty icon="drop" text={t('noSupplyMode')} />} columns={[
          { key: 'f', label: t('from'), render: (m) => monthText(m.effective_from, lang) },
          { key: 'm', label: t('mode'), part: 'status', render: (m) => (m.mode === 'maintenance_pool' ? t('sm_pool') : t('sm_water')) },
          { key: 'r', label: t('reason'), render: (m) => String(m.reason ?? '') },
        ]} />
      </Card>
      <ChargePreview apartmentId={apartmentId} defaultMonth={month} />
    </Stack>
  )
}

/** The main action of the Meters view: Register a meter, with the other meter forms behind the arrow, each in a side panel. */
export function MeterActions({ apartmentId, flats, meters, sources = [], lang = 'en' }: { apartmentId: string; flats: { value: string; label: string }[]; meters: Row[]; sources?: { value: string; label: string }[]; lang?: Lang }) {
  const t = translator(WATER, lang), w = translator(WSET, lang)
  const P = `apartments/${apartmentId}/ops/water`
  const scope = (x: unknown) => (x === 'flat' ? t('sc_flat') : x === 'common' ? t('sc_common') : x === 'source' ? t('sc_source') : String(x))
  const meterOpts = meters.filter((m) => !m.removed_on).map((m) => ({ value: String(m.id), label: `${m.serial} · ${scope(m.scope)}` }))
  return <SplitButton actions={[
          { id: 'meter', label: t('registerMeter'), content: <OpForm path={`${P}/add-meter`} submit={t('addMeter')} effect={t('meterEffect')} fields={[
          { name: 'scope', label: w('meterForQ'), type: 'select', required: true, options: [{ value: 'flat', label: t('sc_flat') }, { value: 'common', label: t('sc_common') }, { value: 'source', label: t('sc_source') }] },
          { name: 'flatId', label: t('flatMetersOnly'), type: 'select', options: flats }, { name: 'sourceId', label: w('sourceMeters'), type: 'select', options: sources }, { name: 'serial', label: t('serial'), required: true }, { name: 'installedOn', label: t('installedOn'), type: 'date', required: true }]} /> },
          { id: 'second', label: t('secondMeter'), content: <OpForm path={`${P}/add-additional-meter`} submit={t('addMeter')} effect={t('meterEffect')} fields={[
          { name: 'flatId', label: t('flat'), type: 'select', required: true, options: flats }, { name: 'serial', label: t('serial'), required: true }, { name: 'installedOn', label: t('installedOn'), type: 'date', required: true }, { name: 'reason', label: t('twoWhy'), required: true }]} /> },
          { id: 'map', label: t('mapMeter'), content: <OpForm path={`${P}/map-meter`} submit={t('saveException')} effect={w('mapEffect')} fields={[
          { name: 'meterId', label: t('meter'), type: 'select', required: true, options: meterOpts }, { name: 'effectiveFrom', label: t('from'), type: 'month', required: true },
          { name: 'flatId', label: t('billToFlat'), type: 'select', required: true, options: flats }, { name: 'reason', label: t('reason'), required: true }]} /> },
          { id: 'unmap', label: t('unmapMeter'), content: <OpForm path={`${P}/unmap-meter`} submit={t('removeException')} effect={w('unmapEffect')} fields={[
          { name: 'meterId', label: t('meter'), type: 'select', required: true, options: meterOpts }, { name: 'effectiveFrom', label: t('from'), type: 'month', required: true }, { name: 'reason', label: t('reason'), required: true }]} /> },
          { id: 'flat', label: t('setFlatMode'), content: <OpForm path={`apartments/${apartmentId}/ops/change/propose-flat-water-mode`} submit={t('sendApproval')} effect={t('proposeEffect')} fields={[
          { name: 'flatId', label: t('flat'), type: 'select', required: true, options: flats }, { name: 'effectiveFrom', label: t('from'), type: 'month', required: true },
          { name: 'mode', label: t('mode'), type: 'select', required: true, options: [{ value: 'metered', label: t('fm_metered') }, { value: 'non_metered', label: t('fm_non_metered') }] }, { name: 'reason', label: t('reason10'), required: true }]} /> },
          { id: 'estimate', label: t('commonEstimate'), content: <OpForm path={`${P}/set-common-estimate`} submit={t('saveEstimate')} effect={w('estEffect')} fields={[
          { name: 'month', label: t('month'), type: 'month', required: true }, { name: 'amount', label: t('estAmount'), type: 'number', required: true }, { name: 'reason', label: t('estHow'), required: true }]} /> },
        ]} />
}

/** Flats, meters and exceptions: a flat with one ordinary meter needs nothing here. Every form opens in a side panel. */
export function MetersTab({ meters, modes, exceptions, lang = 'en' }: { apartmentId: string; flats: { value: string; label: string }[]; meters: Row[]; modes: Row[] | null; exceptions: Row[] | null; sources?: { value: string; label: string }[]; lang?: Lang }) {
  const t = translator(WATER, lang), w = translator(WSET, lang)
  const live = meters.filter((m) => !m.removed_on)
  const scope = (x: unknown) => (x === 'flat' ? t('sc_flat') : x === 'common' ? t('sc_common') : x === 'source' ? t('sc_source') : String(x))
  const exKind = (k: unknown) => { const key = `ex_${String(k)}` as keyof typeof WSET; return key in WSET ? w(key) : String(k) }
  return (
    <Stack>
      <Card icon={['water', 'drop']} title={t('meters')} help={t('noMetersHint')}>
        <Table caption={t('meters')} rows={live} rowKey={(m) => String(m.id)} empty={<Empty icon="drop" text={t('noMeters')} />} columns={[
          { key: 's', label: t('serial'), render: (m) => String(m.serial) },
          { key: 'f', label: t('meterForCol'), part: 'status', render: (m) => scope(m.scope) },
          { key: 'i', label: t('installedOn'), render: (m) => dayText(m.installed_on, lang) },
        ]} />
      </Card>
      <Card icon={['water', 'clipboard']} title={t('exceptions')} help={t('exceptionsLead')}>
        <Table caption={t('exceptions')} rows={exceptions ?? []} rowKey={(x, i) => String(i)} empty={<Empty icon="drop" text={t('noExceptions')} />} columns={[
          { key: 'm', label: t('meter'), render: (x) => String(x.serial) },
          { key: 'k', label: t('kind'), part: 'status', render: (x) => exKind(x.exception_kind) },
          { key: 'b', label: t('billedTo'), render: (x) => String(x.billed_flat_no ?? '—') },
          { key: 'f', label: t('from'), render: (x) => monthText(x.effective_from, lang) },
          { key: 'r', label: t('reason'), render: (x) => String(x.reason ?? '') },
        ]} />
      </Card>
      <Card icon={['water', 'building']} title={t('flatModes')}>
        <Table caption={t('flatModes')} rows={modes ?? []} rowKey={(x, i) => String(i)} empty={<Empty icon="drop" text={t('allMetered')} />} columns={[
          { key: 'f', label: t('flat'), render: (x) => String(x.flat_no) },
          { key: 'm', label: t('from'), render: (x) => monthText(x.effective_from, lang) },
          { key: 'k', label: t('mode'), part: 'status', render: (x) => (x.mode === 'non_metered' ? t('fm_non_metered') : t('fm_metered')) },
          { key: 'r', label: t('reason'), render: (x) => String(x.reason ?? '') },
        ]} />
      </Card>
    </Stack>
  )
}
