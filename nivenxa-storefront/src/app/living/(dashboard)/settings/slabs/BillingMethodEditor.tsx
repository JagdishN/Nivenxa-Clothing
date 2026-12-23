'use client'
import { useState } from 'react'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { LSET } from '@/app/living/_ui/text/legacySettings'
import KeepForm, { type KeepResult } from '@/app/living/_ui/KeepForm'
import { Card } from '@/app/living/_ui/Page'
import { Buttons, buttonClass } from '@/app/living/_ui/Button'
import PickField from '@/app/living/_ui/PickField'
import Icon from '@/app/living/_ui/Icon'
import ui from '@/app/living/_ui/ui.module.scss'
import s from './Water.module.scss'

export interface TierRow {
  from_liters: number
  to_liters: number | null
  rate_multiplier: number
}
export interface MonthOption { id: string; label: string }

/** The rows hold what is typed. An emptied field stays empty; it does not turn into 0 (RV-15). */
interface TypedRow { from: string; to: string; multiplier: string }
const typed = (r: TierRow): TypedRow => ({ from: String(r.from_liters), to: r.to_liters === null ? '' : String(r.to_liters), multiplier: String(r.rate_multiplier) })
const FIRST: TypedRow = { from: '0', to: '', multiplier: '1' }

/**
 * The Billing method card (owner design "Configuration · Water rates", 23 Dec): Effective from as a month list, the four choices as radio cards in one row (the method, then how a slab is worked
 * out, which only applies to slab-based billing), the bands, and Cancel and Save in the card's header. It sends the same fields as before: effective_from (the first day of the month),
 * water_billing_method, slab_calculation_method (only for slab-based), tier_count and the tier_from_, tier_to_ and tier_multiplier_ fields of each band.
 */
export default function BillingMethodEditor({ effectiveFrom, months, initialMethod, initialSlabMethod, initialTiers, save }: {
  effectiveFrom: string
  months: MonthOption[]
  initialMethod: 'standard' | 'slab'
  initialSlabMethod: 'progressive' | 'whole_consumption'
  initialTiers: TierRow[]
  save: (formData: FormData) => Promise<KeepResult>
}) {
  const t = translator(LSET, useLang())
  const start = () => (initialTiers.length > 0 ? initialTiers.map(typed) : [FIRST])
  const [month, setMonth] = useState(effectiveFrom)
  const [method, setMethod] = useState(initialMethod)
  const [slabMethod, setSlabMethod] = useState(initialSlabMethod)
  const [tiers, setTiers] = useState<TypedRow[]>(start)
  const slab = method === 'slab'

  const updateTier = (i: number, field: keyof TypedRow, raw: string) => setTiers((prev) => prev.map((r, k) => (k === i ? { ...r, [field]: raw } : r)))
  const addTier = () => setTiers((prev) => [...prev, { from: prev[prev.length - 1]?.to ?? '', to: '', multiplier: '' }])
  const removeTier = (i: number) => setTiers((prev) => (prev.length === 1 ? prev : prev.filter((_, idx) => idx !== i)))
  // Cancel: back to what is saved, nothing is sent
  const cancel = () => { setMonth(effectiveFrom); setMethod(initialMethod); setSlabMethod(initialSlabMethod); setTiers(start()) }

  const choice = (name: string, value: string, checked: boolean, pick: () => void, title: string, line: string, off = false) => (
    <label className={s.radio} data-on={checked || undefined} data-off={off || undefined}>
      <input type="radio" name={name} value={value} checked={checked} disabled={off} onChange={pick} />
      <span><strong>{title}</strong><small>{line}</small></span>
    </label>
  )

  return (
    <KeepForm action={save}>
      <Card icon={['water', 'drop']} title={t('billingMethod')} line={t('appliesFrom')}
        actions={<Buttons><button type="button" className={buttonClass('secondary')} onClick={cancel}>{t('cancel')}</button><button type="submit" className={buttonClass('primary')}>{t('save')}</button></Buttons>}>
        <PickField label={t('effectiveFrom')} value={month} onPick={setMonth} name="effective_from" wide options={months.some((m) => m.id === month) ? months : [{ id: month, label: month }, ...months]} />
        <div className={s.radios}>
          <div role="radiogroup" aria-label={t('billingMethod')} className={s.group}>
            {choice('water_billing_method', 'standard', method === 'standard', () => setMethod('standard'), t('optStandard'), t('optStandardLine'))}
            {choice('water_billing_method', 'slab', slab, () => setMethod('slab'), t('optSlab'), t('optSlabLine'))}
          </div>
          {/* how a slab is worked out: only sent for slab-based billing, as before */}
          <div role="radiogroup" aria-label={t('slabCalculation')} aria-describedby={slab ? undefined : 'slab-only'} className={s.group}>
            {choice('slab_calculation_method', 'progressive', slab && slabMethod === 'progressive', () => setSlabMethod('progressive'), t('optProgressive'), t('optProgressiveLine'), !slab)}
            {choice('slab_calculation_method', 'whole_consumption', slab && slabMethod === 'whole_consumption', () => setSlabMethod('whole_consumption'), t('optWhole'), t('optWholeLine'), !slab)}
          </div>
        </div>
        {slab ? null : <p id="slab-only" className={s.hint}>{t('slabOnly')}</p>}

        {slab && (
          <>
            <input type="hidden" name="tier_count" value={tiers.length} />
            <table className={s.bands}>
              <caption className={ui.sr}>{t('bands')}</caption>
              <thead><tr><th scope="col">{t('fromLitres')}</th><th scope="col">{t('toLitres')}</th><th scope="col" className={s.num}>{t('multiplier')}</th><th aria-label={t('actions')} /></tr></thead>
              <tbody>
                {tiers.map((tier, i) => (
                  <tr key={i}>
                    <td><input name={`tier_from_${i}`} aria-label={t('tierField', { field: t('fromLitres'), n: i + 1 })} className={`${ui.input} ${s.box}`} type="number" value={tier.from} min={0} required onChange={(e) => updateTier(i, 'from', e.target.value)} /></td>
                    <td><input name={`tier_to_${i}`} aria-label={t('tierField', { field: t('toLitres'), n: i + 1 })} className={`${ui.input} ${s.box}`} type="number" placeholder={i === tiers.length - 1 ? t('noUpperLimit') : undefined} value={tier.to} min={0} onChange={(e) => updateTier(i, 'to', e.target.value)} /></td>
                    <td className={s.num}><span className={s.times}><span aria-hidden="true">×</span><input name={`tier_multiplier_${i}`} aria-label={t('tierField', { field: t('multiplier'), n: i + 1 })} className={`${ui.input} ${s.mult}`} type="number" step="0.1" value={tier.multiplier} min={0} required onChange={(e) => updateTier(i, 'multiplier', e.target.value)} /></span></td>
                    <td className={s.end}>{i > 0 ? <button type="button" className={buttonClass('text')} onClick={() => removeTier(i)}>{t('remove')}</button> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className={s.hint}>{t('tiersNote')}</p>
            <button type="button" className={s.add} onClick={addTier}>{t('addTier')}<Icon name="chevronRight" size={16} /></button>
          </>
        )}
      </Card>
    </KeepForm>
  )
}
