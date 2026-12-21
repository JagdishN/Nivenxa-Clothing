import Link from 'next/link'
import { redirect } from 'next/navigation'
import { formatMonthLabel } from '@/lib/living/format'
import { requireMembership } from '@/lib/living/auth'
import { setLivingNotice } from '@/lib/living/flash'
import type { SlabConfig } from '@/lib/living/types'
import { readAll, WITH_TOTAL } from '@/lib/living/readOrFail'
import KeepForm, { type KeepResult } from '@/app/living/_ui/KeepForm'
import theme from '../../../LivingTheme.module.scss'
import homeStyles from '../../Home.module.scss'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { LSET } from '@/app/living/_ui/text/legacySettings'
import Tabs from '../../Tabs'
import BillingMethodEditor, { type TierRow } from './BillingMethodEditor'
import { getApartmentToday, monthOf } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

const METER_FIELDS = ['grace_period_days', 'escalation_cadence', 'escalation_multiplier', 'rise_threshold_percent', 'notify_admin_at_streak']

/**
 * Saves ONE form. The figures go to the database as they were typed (RV-15): it refuses an empty, unreadable or incomplete set, keeps the other form's settings (or carries them on to a new date) in the same
 * step, and knows the difference between "entered" and "never entered". Nothing about the other form is read or sent here.
 */
async function saveSettings(group: 'method' | 'meter', effectiveFrom: string, values: Record<string, unknown>): Promise<KeepResult> {
  const { supabase, apartment } = await requireMembership(['admin'])
  const lang = await getLang(), t = translator(LSET, lang)
  const { data, error } = await supabase.rpc('living_save_water_settings', { p_apartment: apartment.id, p_effective_from: effectiveFrom || null, p_group: group, p_values: values })
  if (error || !data) return { error: error?.code ? dbErrorText(error.message, lang) : t('saveUnknown') }
  const rulesMissing = group === 'method' && (data as { meter_state?: string }).meter_state === 'not_set'
  await setLivingNotice(`${t('savedFrom', { date: effectiveFrom })}${rulesMissing ? ` ${t('meterNotSet')}` : ''}`)
  redirect('/living/settings/slabs')
}

async function saveMeterRulesAction(formData: FormData): Promise<KeepResult> {
  'use server'
  return saveSettings('meter', String(formData.get('effective_from') ?? ''), Object.fromEntries(METER_FIELDS.map((f) => [f, String(formData.get(f) ?? '').trim()])))
}

async function saveBillingMethodAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const text = (name: string) => String(formData.get(name) ?? '').trim(), method = text('water_billing_method')
  // every row as typed, also an unfinished one: the database refuses it instead of leaving it out
  const slabs = Array.from({ length: Math.min(Number(text('tier_count')) || 0, 100) }, (_, i) => ({ from_liters: text(`tier_from_${i}`), to_liters: text(`tier_to_${i}`), rate_multiplier: text(`tier_multiplier_${i}`) }))
  return saveSettings('method', text('effective_from'), method === 'slab' ? { water_billing_method: method, slab_calculation_method: text('slab_calculation_method'), slabs } : { water_billing_method: method })
}

export default async function LivingSlabSettingsPage() {
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin']), getLang()])
  const t = translator(LSET, lang)

  // read completely or not at all: the forms are never filled with starting values because the settings could not be read
  const configs = await readAll<SlabConfig>('the water settings', () => supabase.from('living_slab_configs').select('*', WITH_TOTAL).eq('apartment_id', apartment.id).order('effective_from', { ascending: false }).order('id'))
  const latest = configs.at(0)
  const thisMonth = monthOf(await getApartmentToday(supabase, apartment.id))
  const rules = latest && latest.meter_state !== 'not_set' ? latest : null   // null: never entered, so the fields are empty and nothing is suggested as if it applied

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {navTitle(lang, 'waterRates')}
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
                effectiveFrom={thisMonth}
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
                {rules ? null : <p className={theme.alertInfo} style={{ marginBottom: '1rem' }}>{t('meterNotSet')}</p>}
                <KeepForm action={saveMeterRulesAction}>
                  <div className={theme.field}>
                    <label className={theme.label} htmlFor="effective_from">
                      {t('effectiveFrom')}
                    </label>
                    <input
                      id="effective_from"
                      name="effective_from"
                      type="date"
                      className={theme.input}
                      defaultValue={thisMonth}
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
                        defaultValue={rules?.grace_period_days ?? ''} min={0} required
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
                        defaultValue={rules?.escalation_cadence ?? ''} required
                      >
                        <option value="" disabled></option>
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
                        defaultValue={rules?.escalation_multiplier ?? ''} min={0} required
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
                        defaultValue={rules?.rise_threshold_percent ?? ''} min={0} required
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
                        defaultValue={rules?.notify_admin_at_streak ?? ''} min={1} required
                      />
                    </div>
                  </div>

                  <button type="submit" className={theme.button}>
                    {t('save')}
                  </button>
                </KeepForm>
              </div>
            ),
          },
          {
            id: 'history',
            label: t('tabHistory'),
            badge: configs.length,
            content: (
              <div className={theme.card}>
                {configs.length > 0 ? (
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
                            {c.meter_state === 'not_set' ? <td colSpan={5}>{t('notEntered')}</td> : <>
                            <td className={theme.num}>{c.grace_period_days}</td>
                            <td>{c.escalation_cadence === 'weekly' ? t('weekly') : c.escalation_cadence === 'monthly' ? t('monthly') : c.escalation_cadence}</td>
                            <td className={theme.num}>{c.escalation_multiplier}×</td>
                            <td className={theme.num}>{c.rise_threshold_percent}%</td>
                            <td className={theme.num}>{c.notify_admin_at_streak}</td></>}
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
