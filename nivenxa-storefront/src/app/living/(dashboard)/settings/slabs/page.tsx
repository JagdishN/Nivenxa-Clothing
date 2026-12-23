import type React from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { formatMonthLabel } from '@/lib/living/format'
import { requireMembership } from '@/lib/living/auth'
import { setLivingNotice } from '@/lib/living/flash'
import type { SlabConfig } from '@/lib/living/types'
import { readAll, WITH_TOTAL } from '@/lib/living/readOrFail'
import type { KeepResult } from '@/app/living/_ui/KeepForm'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import { monthRange } from '@/app/living/_ui/months'
import { monthText } from '@/app/living/_ui/dates'
import ui from '@/app/living/_ui/ui.module.scss'
import MeterRules from './MeterRules'
import w from './Water.module.scss'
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

  // the months Effective from offers: a year back to a year ahead of this month, and every month a setting was saved for; each is sent as its first day, as the date field sent it
  const months = monthRange(configs.map((c) => c.effective_from), thisMonth.slice(0, 7), thisMonth.slice(0, 7)).map((m) => ({ id: `${m}-01`, label: monthText(m, lang, true) }))
  const dash = <span className={w.none}>—</span>
  const field = (id: string, label: string, input: React.ReactNode) => <div className={w.field}><label htmlFor={id}>{label}</label>{input}</div>

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'waterRates')} help={<p>{t('slabIntroBefore')} <Link href="/living/water">{t('waterPage')}</Link>.</p>} helpInHead />
      <Tabs
        tabs={[
          {
            id: 'method',
            label: t('tabMethod'),
            content: (
              <BillingMethodEditor
                effectiveFrom={thisMonth}
                months={months}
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
              <MeterRules effectiveFrom={thisMonth} months={months} save={saveMeterRulesAction}>
                {rules ? null : <p className={w.info}>{t('meterNotSet')}</p>}
                <div className={w.grid}>
                  {field('grace_period_days', t('graceDays'), <input id="grace_period_days" name="grace_period_days" type="number" className={ui.input} defaultValue={rules?.grace_period_days ?? ''} min={0} required />)}
                  {field('escalation_cadence', t('cadence'), <select id="escalation_cadence" name="escalation_cadence" className={ui.select} defaultValue={rules?.escalation_cadence ?? ''} required>
                    <option value="" disabled></option><option value="weekly">{t('weekly')}</option><option value="monthly">{t('monthly')}</option></select>)}
                  {field('escalation_multiplier', t('escalationMultiplier'), <input id="escalation_multiplier" name="escalation_multiplier" type="number" step="0.1" className={ui.input} defaultValue={rules?.escalation_multiplier ?? ''} min={0} required />)}
                  {field('rise_threshold_percent', t('riseThreshold'), <input id="rise_threshold_percent" name="rise_threshold_percent" type="number" className={ui.input} defaultValue={rules?.rise_threshold_percent ?? ''} min={0} required />)}
                  {field('notify_admin_at_streak', t('notifyAfter'), <input id="notify_admin_at_streak" name="notify_admin_at_streak" type="number" className={ui.input} defaultValue={rules?.notify_admin_at_streak ?? ''} min={1} required />)}
                </div>
              </MeterRules>
            ),
          },
          {
            id: 'history',
            label: t('tabHistory'),
            content: (
              <Card icon={['water', 'history']} title={t('tabHistory')} line={t('historyLine')}>
                <Table plain caption={t('historyTable')} rows={configs} rowKey={(c) => c.id} empty={<p className={w.none}>{t('nothingYet')}</p>} columns={[
                  { key: 'from', label: t('effectiveFrom'), part: 'name', render: (c) => <strong>{formatMonthLabel(c.effective_from, lang)}</strong> },
                  { key: 'method', label: t('method'), part: 'status', render: (c) => (c.water_billing_method === 'slab' ? t('methodSlab', { how: c.slab_calculation_method === 'whole_consumption' ? t('slabWhole') : t('slabProgressive') }) : t('methodStandard')) },
                  { key: 'tiers', label: t('bands'), numeric: true, render: (c) => (c.water_billing_method === 'slab' ? (c.slabs?.length ?? 0) : dash) },
                  { key: 'grace', label: t('graceShort'), numeric: true, render: (c) => (c.meter_state === 'not_set' ? t('notEntered') : c.grace_period_days) },
                  { key: 'cadence', label: t('cadenceShort'), render: (c) => (c.meter_state === 'not_set' ? dash : c.escalation_cadence === 'weekly' ? t('weekly') : c.escalation_cadence === 'monthly' ? t('monthly') : c.escalation_cadence) },
                  { key: 'mult', label: t('multiplier'), numeric: true, render: (c) => (c.meter_state === 'not_set' ? dash : `${c.escalation_multiplier}×`) },
                  { key: 'rise', label: t('riseShort'), numeric: true, render: (c) => (c.meter_state === 'not_set' ? dash : `${c.rise_threshold_percent}%`) },
                  { key: 'notify', label: t('notifyShort'), numeric: true, render: (c) => (c.meter_state === 'not_set' ? dash : c.notify_admin_at_streak) },
                ]} />
              </Card>
            ),
          },
        ]}
      />
    </Kit>
  )
}
