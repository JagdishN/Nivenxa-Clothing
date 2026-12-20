'use client'
import { useState } from 'react'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { LSET } from '@/app/living/_ui/text/legacySettings'
import KeepForm, { type KeepResult } from '@/app/living/_ui/KeepForm'
import theme from '../../../LivingTheme.module.scss'

export interface TierRow {
  from_liters: number
  to_liters: number | null
  rate_multiplier: number
}

/** The rows hold what is typed. An emptied field stays empty; it does not turn into 0 (RV-15). */
interface TypedRow { from: string; to: string; multiplier: string }
const typed = (r: TierRow): TypedRow => ({ from: String(r.from_liters), to: r.to_liters === null ? '' : String(r.to_liters), multiplier: String(r.rate_multiplier) })
const FIRST: TypedRow = { from: '0', to: '', multiplier: '1' }

export default function BillingMethodEditor({
  effectiveFrom,
  initialMethod,
  initialSlabMethod,
  initialTiers,
  save,
}: {
  effectiveFrom: string
  initialMethod: 'standard' | 'slab'
  initialSlabMethod: 'progressive' | 'whole_consumption'
  initialTiers: TierRow[]
  save: (formData: FormData) => Promise<KeepResult>
}) {
  const t = translator(LSET, useLang())
  const [method, setMethod] = useState(initialMethod)
  const [slabMethod, setSlabMethod] = useState(initialSlabMethod)
  const [tiers, setTiers] = useState<TypedRow[]>(initialTiers.length > 0 ? initialTiers.map(typed) : [FIRST])

  const updateTier = (i: number, field: keyof TypedRow, raw: string) => setTiers((prev) => prev.map((r, k) => (k === i ? { ...r, [field]: raw } : r)))

  function addTier() {
    setTiers((prev) => {
      const last = prev[prev.length - 1]
      return [...prev, { from: last?.to ?? '', to: '', multiplier: '' }]
    })
  }

  function removeTier(i: number) {
    setTiers((prev) => (prev.length === 1 ? prev : prev.filter((_, idx) => idx !== i)))
  }

  return (
    <KeepForm action={save}>
      <div className={theme.card}>
        <div className={theme.field}>
          <label className={theme.label} htmlFor="method_from">{t('effectiveFrom')}</label>
          <input id="method_from" name="effective_from" type="date" className={theme.input} defaultValue={effectiveFrom} required />
        </div>
        <p id="billing-method-label" className={theme.label} style={{ marginBottom: '0.5rem' }}>
          {t('billingMethod')}
        </p>
        <div role="radiogroup" aria-labelledby="billing-method-label" style={{ display: 'flex', gap: '1.5rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
            <input type="radio" name="water_billing_method" value="standard" checked={method === 'standard'} onChange={() => setMethod('standard')} />
            {t('standardOption')}
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
            <input type="radio" name="water_billing_method" value="slab" checked={method === 'slab'} onChange={() => setMethod('slab')} />
            {t('slabOption')}
          </label>
        </div>

        {method === 'slab' && (
          <>
            <p id="slab-calc-label" className={theme.label} style={{ marginBottom: '0.5rem' }}>
              {t('slabCalculation')}
            </p>
            <div role="radiogroup" aria-labelledby="slab-calc-label" style={{ display: 'flex', gap: '1.5rem', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="slab_calculation_method"
                  value="progressive"
                  checked={slabMethod === 'progressive'}
                  onChange={() => setSlabMethod('progressive')}
                />
                {t('progressiveOption')}
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="slab_calculation_method"
                  value="whole_consumption"
                  checked={slabMethod === 'whole_consumption'}
                  onChange={() => setSlabMethod('whole_consumption')}
                />
                {t('wholeOption')}
              </label>
            </div>

            <p className={theme.label} style={{ marginBottom: '0.5rem' }}>
              {t('tiersNote')}
            </p>
            <input type="hidden" name="tier_count" value={tiers.length} />
            <div className={theme.tableScroll} style={{ marginBottom: '0.75rem' }}>
              <table className={theme.table}>
                <thead>
                  <tr>
                    <th>{t('fromLitres')}</th>
                    <th>{t('toLitres')}</th>
                    <th>{t('multiplier')}</th>
                    <th aria-label={t('actions')}></th>
                  </tr>
                </thead>
                <tbody>
                  {tiers.map((tier, i) => (
                    <tr key={i}>
                      <td>
                        <input
                          name={`tier_from_${i}`}
                          aria-label={t('tierField', { field: t('fromLitres'), n: i + 1 })}
                          className={theme.input}
                          type="number"
                          value={tier.from} min={0} required
                          onChange={(e) => updateTier(i, 'from', e.target.value)}
                        />
                      </td>
                      <td>
                        <input
                          name={`tier_to_${i}`}
                          aria-label={t('tierField', { field: t('toLitres'), n: i + 1 })}
                          className={theme.input}
                          type="number"
                          placeholder={t('noUpperLimit')}
                          value={tier.to} min={0}
                          onChange={(e) => updateTier(i, 'to', e.target.value)}
                        />
                      </td>
                      <td>
                        <input
                          name={`tier_multiplier_${i}`}
                          aria-label={t('tierField', { field: t('multiplier'), n: i + 1 })}
                          className={theme.input}
                          type="number"
                          step="0.1"
                          value={tier.multiplier} min={0} required
                          onChange={(e) => updateTier(i, 'multiplier', e.target.value)}
                        />
                      </td>
                      <td>
                        {tiers.length > 1 && (
                          <button type="button" className={theme.buttonGhost} onClick={() => removeTier(i)}>
                            {t('remove')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button type="button" className={theme.buttonGhost} style={{ marginBottom: '1.25rem' }} onClick={addTier}>
              {t('addTier')}
            </button>
          </>
        )}

        <div>
          <button type="submit" className={theme.button}>
            {t('save')}
          </button>
        </div>
      </div>
    </KeepForm>
  )
}
