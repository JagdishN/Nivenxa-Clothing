import Link from 'next/link'
import { redirect } from 'next/navigation'
import { formatMonthLabel } from '@/lib/living/format'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import type { SlabTier } from '@/lib/living/types'
import theme from '../../../LivingTheme.module.scss'
import homeStyles from '../../Home.module.scss'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { LSET } from '@/app/living/_ui/text/legacySettings'
import Tabs from '../../Tabs'
import BillingMethodEditor, { type TierRow } from './BillingMethodEditor'
import { getApartmentToday } from '@/lib/living/today'

async function saveSlabAction(formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin'])

  const { error } = await supabase.from('living_slab_configs').upsert(
    {
      apartment_id: apartment.id,
      effective_from: String(formData.get('effective_from')),
      grace_period_days: Number(formData.get('grace_period_days') ?? 15),
      escalation_cadence: String(formData.get('escalation_cadence') ?? 'monthly'),
      escalation_multiplier: Number(formData.get('escalation_multiplier') ?? 2),
      rise_threshold_percent: Number(formData.get('rise_threshold_percent') ?? 20),
      notify_admin_at_streak: Number(formData.get('notify_admin_at_streak') ?? 3),
    },
    { onConflict: 'apartment_id,effective_from' }
  )
  if (error) {
    await setLivingError(dbErrorText(error.message, await getLang()))
    redirect('/living/settings/slabs')
  }
  await setLivingNotice(translator(LSET, await getLang())('savedFrom', { date: String(formData.get('effective_from')) }))
  redirect('/living/settings/slabs')
}

async function saveBillingMethodAction(formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin'])

  const waterBillingMethod = String(formData.get('water_billing_method') ?? 'standard')
  const slabCalculationMethod = String(formData.get('slab_calculation_method') ?? 'progressive')
  const tierCount = Number(formData.get('tier_count') ?? 0)
  const tiers: SlabTier[] = []
  if (waterBillingMethod === 'slab') {
    for (let i = 0; i < tierCount; i++) {
      const fromRaw = formData.get(`tier_from_${i}`)
      const multiplierRaw = formData.get(`tier_multiplier_${i}`)
      if (fromRaw === null || fromRaw === '' || multiplierRaw === null || multiplierRaw === '') continue
      const toRaw = formData.get(`tier_to_${i}`)
      tiers.push({
        from_liters: Number(fromRaw),
        to_liters: toRaw === null || toRaw === '' ? null : Number(toRaw),
        rate_multiplier: Number(multiplierRaw),
      })
    }
    tiers.sort((a, b) => a.from_liters - b.from_liters)
  }

  const { error } = await supabase.from('living_slab_configs').upsert(
    {
      apartment_id: apartment.id,
      effective_from: String(formData.get('effective_from')),
      water_billing_method: waterBillingMethod,
      slab_calculation_method: slabCalculationMethod,
      slabs: waterBillingMethod === 'slab' ? tiers : null,
    },
    { onConflict: 'apartment_id,effective_from' }
  )
  if (error) {
    await setLivingError(dbErrorText(error.message, await getLang()))
    redirect('/living/settings/slabs')
  }
  await setLivingNotice(translator(LSET, await getLang())('savedFrom', { date: String(formData.get('effective_from')) }))
  redirect('/living/settings/slabs')
}

export default async function LivingSlabSettingsPage() {
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin']), getLang()])
  const t = translator(LSET, lang)

  const { data: configs } = await supabase
    .from('living_slab_configs')
    .select('*')
    .eq('apartment_id', apartment.id)
    .order('effective_from', { ascending: false })

  const latest = configs?.[0]
  const today = await getApartmentToday(supabase, apartment.id)

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {t('slabTitle')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('slabIntroBefore')} <Link href="/living/water">{t('waterPage')}</Link>.
      </p>

      <Tabs
        tabs={[
          {
            id: 'method',
            label: t('tabMethod'),
            content: (
              <BillingMethodEditor
                effectiveFrom={latest?.effective_from ?? today}
                initialMethod={latest?.water_billing_method ?? 'standard'}
                initialSlabMethod={latest?.slab_calculation_method ?? 'progressive'}
                initialTiers={(latest?.slabs as TierRow[] | null) ?? []}
                save={saveBillingMethodAction}
              />
            ),
          },
          {
            id: 'rates',
            label: t('tabMeter'),
            content: (
              <div className={theme.card}>
                <form action={saveSlabAction}>
                  <div className={theme.field}>
                    <label className={theme.label} htmlFor="effective_from">
                      {t('effectiveFrom')}
                    </label>
                    <input
                      id="effective_from"
                      name="effective_from"
                      type="date"
                      className={theme.input}
                      defaultValue={latest?.effective_from ?? today}
                      required
                    />
                  </div>

                  <div className={homeStyles.grid} style={{ marginBottom: '1rem' }}>
                    <div>
                      <label className={theme.label} htmlFor="grace_period_days">
                        {t('graceDays')}
                      </label>
                      <input
                        id="grace_period_days"
                        name="grace_period_days"
                        type="number"
                        className={theme.input}
                        defaultValue={latest?.grace_period_days ?? 15}
                      />
                    </div>
                    <div>
                      <label className={theme.label} htmlFor="escalation_cadence">
                        {t('cadence')}
                      </label>
                      <select
                        id="escalation_cadence"
                        name="escalation_cadence"
                        className={theme.select}
                        defaultValue={latest?.escalation_cadence ?? 'monthly'}
                      >
                        <option value="weekly">{t('weekly')}</option>
                        <option value="monthly">{t('monthly')}</option>
                      </select>
                    </div>
                    <div>
                      <label className={theme.label} htmlFor="escalation_multiplier">
                        {t('escalationMultiplier')}
                      </label>
                      <input
                        id="escalation_multiplier"
                        name="escalation_multiplier"
                        type="number"
                        step="0.1"
                        className={theme.input}
                        defaultValue={latest?.escalation_multiplier ?? 2}
                      />
                    </div>
                  </div>

                  <div className={homeStyles.grid} style={{ marginBottom: '1.25rem' }}>
                    <div>
                      <label className={theme.label} htmlFor="rise_threshold_percent">
                        {t('riseThreshold')}
                      </label>
                      <input
                        id="rise_threshold_percent"
                        name="rise_threshold_percent"
                        type="number"
                        className={theme.input}
                        defaultValue={latest?.rise_threshold_percent ?? 20}
                      />
                    </div>
                    <div>
                      <label className={theme.label} htmlFor="notify_admin_at_streak">
                        {t('notifyAfter')}
                      </label>
                      <input
                        id="notify_admin_at_streak"
                        name="notify_admin_at_streak"
                        type="number"
                        className={theme.input}
                        defaultValue={latest?.notify_admin_at_streak ?? 3}
                      />
                    </div>
                  </div>

                  <button type="submit" className={theme.button}>
                    {t('save')}
                  </button>
                </form>
              </div>
            ),
          },
          {
            id: 'history',
            label: t('tabHistory'),
            badge: configs?.length ?? 0,
            content: (
              <div className={theme.card}>
                {configs && configs.length > 0 ? (
                  <div className={theme.tableScroll}>
                    <table className={theme.table}>
                      <thead>
                        <tr>
                          <th>{t('effectiveFrom')}</th>
                          <th>{t('method')}</th>
                          <th className={theme.num}>{t('tiers')}</th>
                          <th className={theme.num}>{t('graceShort')}</th>
                          <th>{t('cadenceShort')}</th>
                          <th className={theme.num}>{t('multiplier')}</th>
                          <th className={theme.num}>{t('riseShort')}</th>
                          <th className={theme.num}>{t('notifyShort')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {configs.map((c) => (
                          <tr key={c.id}>
                            <td>{formatMonthLabel(c.effective_from, lang)}</td>
                            <td>
                              {c.water_billing_method === 'slab'
                                ? t('methodSlab', { how: c.slab_calculation_method === 'whole_consumption' ? t('slabWhole') : t('slabProgressive') })
                                : t('methodStandard')}
                            </td>
                            <td className={theme.num}>{c.water_billing_method === 'slab' ? (c.slabs?.length ?? 0) : '—'}</td>
                            <td className={theme.num}>{c.grace_period_days}</td>
                            <td>{c.escalation_cadence === 'weekly' ? t('weekly') : c.escalation_cadence === 'monthly' ? t('monthly') : c.escalation_cadence}</td>
                            <td className={theme.num}>{c.escalation_multiplier}×</td>
                            <td className={theme.num}>{c.rise_threshold_percent}%</td>
                            <td className={theme.num}>{c.notify_admin_at_streak}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className={theme.muted}>{t('nothingYet')}</p>
                )}
              </div>
            ),
          },
        ]}
      />
    </>
  )
}
