import { EmptyState, StatusBadge } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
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
const ym = (x: unknown) => String(x).slice(0, 7)

/** Water configuration: effective-dated tariffs with editable slabs, how non-metered flats and common-area water are charged, and the supply mode. Every change is PROPOSED, then decided and applied under the approval rules (Approvals tab); nothing here edits a tariff directly. */
export function TariffTab({ apartmentId, month, tariffs, supplyModes, config, lang = 'en' }: { apartmentId: string; month: string; tariffs: Row[] | null; supplyModes: Row[] | null; config: Row[] | null; lang?: Lang }) {
  const t = translator(WATER, lang), w = translator(WSET, lang)
  const P = `apartments/${apartmentId}/ops`
  const opt = (k: string, xs: string[]) => xs.map((v) => ({ value: v, label: w(`${k}_${v}` as keyof typeof WSET) }))
  const W = (k: string, v: unknown) => { const key = `${k}_${String(v)}` as keyof typeof WSET; return key in WSET ? w(key) : String(v ?? '') }
  const slabText = (x: unknown) => ((x as Slab[]) ?? []).map((z) => `${n(z.from)}–${z.to === null ? t('andAbove') : n(z.to)} @ ${n(z.rate)}`).join(', ')
  const method = (m: unknown) => (m === 'cost_recovery' || m === 'rate' || m === 'slab' ? t(`m_${m}`) : String(m))
  return (
    <div>
      <div className={s.toolbar}>
        <Drawer label={t('proposeTariff')}><OpForm path={`${P}/change/propose-water-tariff`} submit={t('proposeTariff')} effect={t('proposeEffect')} fields={[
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
          { name: 'note', label: w('tariffNote') }, { name: 'changeReason', label: t('why'), required: true }]} /></Drawer>
        <Drawer quiet label={t('proposeSupply')}><OpForm path={`${P}/change/propose-supply-mode`} submit={t('proposeSupply')} effect={t('proposeEffect')} fields={[
          { name: 'effectiveFrom', label: t('effFrom'), type: 'month', required: true },
          { name: 'mode', label: w('waterIs'), type: 'select', required: true, options: [{ value: 'water_billing', label: t('sm_water') }, { value: 'maintenance_pool', label: t('sm_pool') }] },
          { name: 'reason', label: t('reason'), required: true }]} /></Drawer>
      </div>
      <h2>{t('tariffs')}</h2>
      {tariffs === null ? <EmptyState title={t('tariffsNA')} /> : tariffs.length === 0 ? <EmptyState title={t('noTariff')} hint={t('noTariffHint')} /> : (
        <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('tariffsCaption')}</caption>
          <thead><tr><th scope="col">{t('from')}</th><th scope="col">{t('indivFlats')}</th><th scope="col">{t('nonMetered')}</th><th scope="col">{t('commonWater')}</th><th scope="col">{t('status')}</th></tr></thead>
          <tbody>{[...tariffs].sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from))).map((x) => (
            <tr key={String(x.tariff_id)}>
              <td data-label={t('from')}>{ym(x.effective_from)}</td>
              <td data-label={t('indivFlats')}>{method(x.method)}{x.method === 'rate' ? ` ${t('perUnit', { r: n(x.rate_per_unit) })}` : ''}{x.method === 'slab' ? <div className={s.sub}>{W('sm', x.slab_mode)}: {slabText(x.slabs)}</div> : null}</td>
              <td data-label={t('nonMetered')}>{x.nonmetered_basis ? W('nm', x.nonmetered_basis) : '—'}{x.nonmetered_amount ? ` (${n(x.nonmetered_amount)})` : ''}</td>
              <td data-label={t('commonWater')}>{W('ct', x.common_treatment)}{x.common_treatment === 'recover' ? <div className={s.sub}>{W('cv', x.common_valuation)}{x.common_valuation === 'slabs' ? `: ${slabText(x.common_slabs)}` : x.common_valuation === 'flat_rate' ? ` (${n(x.common_rate)})` : ''}; {W('ca', x.common_allocation)}; {W('cm', x.common_meter_mode)}</div> : null}</td>
              <td data-label={t('status')}>{x.in_force ? <StatusBadge tone="ok">{t('inForce')}</StatusBadge> : null}</td>
            </tr>))}</tbody></table></div>)}
      <h2>{t('basis')}</h2>
      <p className={s.sub}>{t('basisNow', { b: W('basis', (config ?? [])[0]?.basis_now ?? 'unknown') })}</p>
      <h2>{t('supplyMode')}</h2>
      {(supplyModes ?? []).length === 0 ? <p className={s.sub}>{t('noSupplyMode')}</p> : (
        <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('supplyMode')}</caption><thead><tr><th scope="col">{t('from')}</th><th scope="col">{t('mode')}</th><th scope="col">{t('reason')}</th></tr></thead>
          <tbody>{(supplyModes ?? []).map((m) => <tr key={String(m.id ?? m.effective_from)}><td data-label={t('from')}>{ym(m.effective_from)}</td><td data-label={t('mode')}>{m.mode === 'maintenance_pool' ? t('sm_pool') : t('sm_water')}</td><td data-label={t('reason')}>{String(m.reason ?? '')}</td></tr>)}</tbody></table></div>)}
      <ChargePreview apartmentId={apartmentId} defaultMonth={month} />
    </div>
  )
}

/** Flats, meters and exceptions: a flat with one ordinary meter needs nothing here. Every form opens in a side panel. */
export function MetersTab({ apartmentId, flats, meters, modes, exceptions, sources = [], lang = 'en' }: { apartmentId: string; flats: { value: string; label: string }[]; meters: Row[]; modes: Row[] | null; exceptions: Row[] | null; sources?: { value: string; label: string }[]; lang?: Lang }) {
  const t = translator(WATER, lang), w = translator(WSET, lang)
  const P = `apartments/${apartmentId}/ops/water`
  const live = meters.filter((m) => !m.removed_on)
  const scope = (x: unknown) => (x === 'flat' ? t('sc_flat') : x === 'common' ? t('sc_common') : x === 'source' ? t('sc_source') : String(x))
  const meterOpts = live.map((m) => ({ value: String(m.id), label: `${m.serial} · ${scope(m.scope)}` }))
  const exKind = (k: unknown) => { const key = `ex_${String(k)}` as keyof typeof WSET; return key in WSET ? w(key) : String(k) }
  return (
    <div>
      <div className={s.toolbar}>
        <Drawer label={t('registerMeter')}><OpForm path={`${P}/add-meter`} submit={t('addMeter')} effect={t('meterEffect')} fields={[
          { name: 'scope', label: w('meterForQ'), type: 'select', required: true, options: [{ value: 'flat', label: t('sc_flat') }, { value: 'common', label: t('sc_common') }, { value: 'source', label: t('sc_source') }] },
          { name: 'flatId', label: t('flatMetersOnly'), type: 'select', options: flats }, { name: 'sourceId', label: w('sourceMeters'), type: 'select', options: sources }, { name: 'serial', label: t('serial'), required: true }, { name: 'installedOn', label: t('installedOn'), type: 'date', required: true }]} /></Drawer>
        <Drawer quiet label={t('secondMeter')}><OpForm path={`${P}/add-additional-meter`} submit={t('addMeter')} effect={t('meterEffect')} fields={[
          { name: 'flatId', label: t('flat'), type: 'select', required: true, options: flats }, { name: 'serial', label: t('serial'), required: true }, { name: 'installedOn', label: t('installedOn'), type: 'date', required: true }, { name: 'reason', label: t('twoWhy'), required: true }]} /></Drawer>
        <Drawer quiet label={t('mapMeter')}><OpForm path={`${P}/map-meter`} submit={t('saveException')} effect={w('mapEffect')} fields={[
          { name: 'meterId', label: t('meter'), type: 'select', required: true, options: meterOpts }, { name: 'effectiveFrom', label: t('from'), type: 'month', required: true },
          { name: 'flatId', label: t('billToFlat'), type: 'select', required: true, options: flats }, { name: 'reason', label: t('reason'), required: true }]} /></Drawer>
        <Drawer quiet label={t('unmapMeter')}><OpForm path={`${P}/unmap-meter`} submit={t('removeException')} effect={w('unmapEffect')} fields={[
          { name: 'meterId', label: t('meter'), type: 'select', required: true, options: meterOpts }, { name: 'effectiveFrom', label: t('from'), type: 'month', required: true }, { name: 'reason', label: t('reason'), required: true }]} /></Drawer>
        <Drawer quiet label={t('setFlatMode')}><OpForm path={`apartments/${apartmentId}/ops/change/propose-flat-water-mode`} submit={t('sendApproval')} effect={t('proposeEffect')} fields={[
          { name: 'flatId', label: t('flat'), type: 'select', required: true, options: flats }, { name: 'effectiveFrom', label: t('from'), type: 'month', required: true },
          { name: 'mode', label: t('mode'), type: 'select', required: true, options: [{ value: 'metered', label: t('fm_metered') }, { value: 'non_metered', label: t('fm_non_metered') }] }, { name: 'reason', label: t('reason10'), required: true }]} /></Drawer>
        <Drawer quiet label={t('commonEstimate')}><OpForm path={`${P}/set-common-estimate`} submit={t('saveEstimate')} effect={w('estEffect')} fields={[
          { name: 'month', label: t('month'), type: 'month', required: true }, { name: 'amount', label: t('estAmount'), type: 'number', required: true }, { name: 'reason', label: t('estHow'), required: true }]} /></Drawer>
      </div>
      <h2>{t('meters')}</h2>
      {live.length === 0 ? <EmptyState title={t('noMeters')} hint={t('noMetersHint')} /> : (
        <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('meters')}</caption><thead><tr><th scope="col">{t('serial')}</th><th scope="col">{t('meterForCol')}</th><th scope="col">{t('installedOn')}</th></tr></thead>
          <tbody>{live.map((m) => <tr key={String(m.id)}><td data-label={t('serial')}>{String(m.serial)}</td><td data-label={t('meterForCol')}>{scope(m.scope)}</td><td data-label={t('installedOn')}>{String(m.installed_on).slice(0, 10)}</td></tr>)}</tbody></table></div>)}
      <h2>{t('exceptions')}</h2>
      <p className={s.sub}>{t('exceptionsLead')}</p>
      {(exceptions ?? []).length === 0 ? <p className={s.sub}>{t('noExceptions')}</p> : (
        <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('exceptions')}</caption><thead><tr><th scope="col">{t('meter')}</th><th scope="col">{t('kind')}</th><th scope="col">{t('billedTo')}</th><th scope="col">{t('from')}</th><th scope="col">{t('reason')}</th></tr></thead>
          <tbody>{(exceptions ?? []).map((x, i) => <tr key={i}><td data-label={t('meter')}>{String(x.serial)}</td><td data-label={t('kind')}>{exKind(x.exception_kind)}</td><td data-label={t('billedTo')}>{String(x.billed_flat_no ?? '—')}</td><td data-label={t('from')}>{ym(x.effective_from)}</td><td data-label={t('reason')}>{String(x.reason ?? '')}</td></tr>)}</tbody></table></div>)}
      <h2>{t('flatModes')}</h2>
      {(modes ?? []).length === 0 ? <p className={s.sub}>{t('allMetered')}</p> : (
        <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('flatModes')}</caption><thead><tr><th scope="col">{t('flat')}</th><th scope="col">{t('from')}</th><th scope="col">{t('mode')}</th><th scope="col">{t('reason')}</th></tr></thead>
          <tbody>{(modes ?? []).map((x, i) => <tr key={i}><td data-label={t('flat')}>{String(x.flat_no)}</td><td data-label={t('from')}>{ym(x.effective_from)}</td><td data-label={t('mode')}>{x.mode === 'non_metered' ? t('fm_non_metered') : t('fm_metered')}</td><td data-label={t('reason')}>{String(x.reason ?? '')}</td></tr>)}</tbody></table></div>)}
    </div>
  )
}
