'use client'
import { useState } from 'react'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { LSET } from '@/app/living/_ui/text/legacySettings'
import theme from '../../../LivingTheme.module.scss'

export interface TierRow {
  from_liters: number
  to_liters: number | null
  rate_multiplier: number
}

const EMPTY_TIER: TierRow = { from_liters: 0, to_liters: null, rate_multiplier: 1 }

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
  save: (formData: FormData) => void
}) {
  const t = translator(LSET, useLang())
  const [method, setMethod] = useState(initialMethod)
  const [slabMethod, setSlabMethod] = useState(initialSlabMethod)
  const [tiers, setTiers] = useState<TierRow[]>(initialTiers.length > 0 ? initialTiers : [EMPTY_TIER])

  function updateTier(i: number, field: keyof TierRow, raw: string) {
    setTiers((prev) => {
      const next = [...prev]
      const value = raw === '' ? null : Number(raw)
      next[i] = { ...next[i], [field]: field === 'to_liters' ? value : (value ?? 0) }
      return next
    })
  }

  function addTier() {
    setTiers((prev) => {
      const last = prev[prev.length - 1]
      return [...prev, { from_liters: last?.to_liters ?? 0, to_liters: null, rate_multiplier: 1 }]
    })
  }

  function removeTier(i: number) {
    setTiers((prev) => (prev.length === 1 ? prev : prev.filter((_, idx) => idx !== i)))
  }

  return (
    <form action={save}>
      <input type="hidden" name="effective_from" value={effectiveFrom} />
      <div className={theme.card}>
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
                          value={tier.from_liters}
                          onChange={(e) => updateTier(i, 'from_liters', e.target.value)}
                        />
                      </td>
                      <td>
                        <input
                          name={`tier_to_${i}`}
                          aria-label={t('tierField', { field: t('toLitres'), n: i + 1 })}
                          className={theme.input}
                          type="number"
                          placeholder={t('noUpperLimit')}
                          value={tier.to_liters ?? ''}
                          onChange={(e) => updateTier(i, 'to_liters', e.target.value)}
                        />
                      </td>
                      <td>
                        <input
                          name={`tier_multiplier_${i}`}
                          aria-label={t('tierField', { field: t('multiplier'), n: i + 1 })}
                          className={theme.input}
                          type="number"
                          step="0.1"
                          value={tier.rate_multiplier}
                          onChange={(e) => updateTier(i, 'rate_multiplier', e.target.value)}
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
    </form>
  )
}
