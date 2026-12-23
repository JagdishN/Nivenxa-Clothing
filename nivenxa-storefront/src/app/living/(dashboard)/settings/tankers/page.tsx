import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formatCurrency, formatMonthLabel } from '@/lib/living/format'
import ConfirmSubmitButton from '../../ConfirmSubmitButton'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import { buttonClass } from '@/app/living/_ui/Button'
import { monthRange } from '@/app/living/_ui/months'
import { monthText } from '@/app/living/_ui/dates'
import { LOCALE } from '@/app/living/_ui/i18n'
import ui from '@/app/living/_ui/ui.module.scss'
import MeterRules from '../slabs/MeterRules'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { LSET } from '@/app/living/_ui/text/legacySettings'
import Tabs from '../../Tabs'
import styles from './Tankers.module.scss'
import { getApartmentToday, monthOf } from '@/lib/living/today'
import { getTankerRateStates } from '@/lib/living/queries'
import { readAll, WITH_TOTAL, writeProblem } from '@/lib/living/readOrFail'
import type { TankerRates } from '@/lib/living/types'
import { navTitle } from '@/app/living/_ui/nav'

type Group = 'private' | 'government'
const FIELDS: Record<Group, string[]> = { private: ['rate_small_5000l', 'rate_large_10000l', 'rate_xlarge_25000l'], government: ['rate_govt_small_5000l', 'rate_govt_large_10000l'] }

/**
 * Saves the rates of ONE form. The figures go to the database as they were typed: it refuses an empty or unreadable one, keeps the other form's rates (or carries them on to a new date) in the same
 * transaction, and knows the difference between 0 and "never entered" (package 7s, RV-02). Nothing about the other form is read or sent here.
 */
async function saveRates(group: Group, formData: FormData) {
  const { supabase, apartment } = await requireMembership(['admin'])
  const lang = await getLang(), t = translator(LSET, lang)
  const effectiveFrom = String(formData.get('effective_from') ?? '')
  const { data, error } = await supabase.rpc('living_save_tanker_rates', {
    p_apartment: apartment.id,
    p_effective_from: effectiveFrom || null,
    p_group: group,
    p_rates: Object.fromEntries(FIELDS[group].map((f) => [f, String(formData.get(f) ?? '').trim()])),
  })
  const other = (data as { other_group?: string } | null)?.other_group
  if (error || !other) {
    await setLivingError(error?.code ? dbErrorText(error.message, lang) : t('saveUnknown'))
    redirect('/living/settings/tankers')
  }
  const rest = group === 'private' ? (other === 'not_set' ? 'governmentNotSet' : 'governmentKept') : other === 'not_set' ? 'privateNotSet' : 'privateKept'
  await setLivingNotice(`${t('savedFrom', { date: effectiveFrom })} ${t(rest)}`)
  redirect('/living/settings/tankers')
}

async function savePrivateRatesAction(formData: FormData) {
  'use server'
  await saveRates('private', formData)
}

async function saveGovtRatesAction(formData: FormData) {
  'use server'
  await saveRates('government', formData)
}

async function deleteRateAction(id: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin'])
  const problem = writeProblem(await supabase.from('living_tanker_rates').delete().eq('id', id).eq('apartment_id', apartment.id).select('id'))
  if (problem) {
    await setLivingError(dbErrorText(problem, await getLang()))
    redirect('/living/settings/tankers')
  }
  await setLivingNotice(translator(LSET, await getLang())('removed'))
  redirect('/living/settings/tankers')
}

export default async function LivingTankerSettingsPage() {
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin']), getLang()])
  const t = translator(LSET, lang)
  const month = monthOf(await getApartmentToday(supabase, apartment.id))

  // both reads answer completely or the page stops: a form is never filled with zeros because the rates could not be read
  const [rates, states] = await Promise.all([
    readAll<TankerRates>('the tanker rates', () => supabase.from('living_tanker_rates').select('*', WITH_TOTAL).eq('apartment_id', apartment.id).order('effective_from', { ascending: false }).order('id')),
    getTankerRateStates(supabase, apartment.id),
  ])
  const latest = rates[0]
  const isSet = (id: string, group: Group) => (group === 'private' ? states.get(id)?.private_state : states.get(id)?.government_state) !== 'not_set'
  const shown = (group: Group, value: number | undefined) => (latest && value !== undefined && isSet(latest.id, group) ? value : '')      // empty until somebody enters it

  // the months Effective from offers (a year back to a year ahead, and every month a rate was saved for); each is sent as its first day, as the date box sent this month
  const months = monthRange(rates.map((r) => r.effective_from), month.slice(0, 7), month.slice(0, 7)).map((m) => ({ id: `${m}-01`, label: monthText(m, lang, true) }))
  const money = (v: number) => <>{formatCurrency(v)}</>
  const rateBox = (group: Group, name: string, label: string, size: string, value: number | undefined) => (
    <div className={styles.rateField} key={name}>
      <label className={styles.rateLabel} htmlFor={name}><span className={styles.rateName}>{label}</span><span className={styles.rateCapacity}>{size}</span></label>
      <div className={styles.amountWrap}><span className={styles.currencySign}>₹</span>
        <input id={name} name={name} type="number" step="0.01" className={ui.input} min="0" defaultValue={shown(group, value)} required /></div>
    </div>
  )
  const big = (n: number) => `${n.toLocaleString(LOCALE[lang])} L`

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'tankers')} help={t('tankerIntro')} helpInHead />
      <Tabs
        label={t('viewsLabel')}
        tabs={[
          {
            id: 'private',
            label: t('tabPrivate'),
            content: (
              <MeterRules effectiveFrom={month} months={months} save={savePrivateRatesAction} icon={['water', 'truck']} title={t('privateRates')} line={t('pastUnchanged')}>
                <p className={styles.hint}>{t('zeroMeansFree')}</p>
                <div className={styles.rateGrid}>
                  {rateBox('private', 'rate_small_5000l', t('small'), big(5000), latest?.rate_small_5000l)}
                  {rateBox('private', 'rate_large_10000l', t('large'), big(10000), latest?.rate_large_10000l)}
                  {rateBox('private', 'rate_xlarge_25000l', t('xlarge'), big(25000), latest?.rate_xlarge_25000l)}
                </div>
              </MeterRules>
            ),
          },
          {
            id: 'govt',
            label: t('tabGovt'),
            content: (
              <MeterRules effectiveFrom={month} months={months} save={saveGovtRatesAction} icon={['water', 'truck']} title={t('govtRates')} line={t('pastUnchanged')}>
                <p className={styles.hint}>{t('zeroMeansFree')}</p>
                <div className={styles.rateGrid}>
                  {rateBox('government', 'rate_govt_small_5000l', t('small'), big(5000), latest?.rate_govt_small_5000l)}
                  {rateBox('government', 'rate_govt_large_10000l', t('large'), big(10000), latest?.rate_govt_large_10000l)}
                </div>
              </MeterRules>
            ),
          },
          {
            id: 'history',
            label: t('tabRateHistory'),
            content: (
              <Card icon={['water', 'history']} title={t('historyHeading')}>
                <Table plain caption={t('historyHeading')} rows={rates} rowKey={(r) => r.id} empty={<p className={styles.none}>{t('nothingYet')}</p>} columns={[
                  { key: 'f', label: t('effectiveFrom'), part: 'name', render: (r) => <strong>{formatMonthLabel(r.effective_from, lang)}</strong> },
                  { key: 'ps', label: t('privateSmall'), numeric: true, render: (r) => (isSet(r.id, 'private') ? money(r.rate_small_5000l) : <span className={styles.none}>{t('notSet')}</span>) },
                  { key: 'pl', label: t('privateLarge'), numeric: true, render: (r) => (isSet(r.id, 'private') ? money(r.rate_large_10000l) : <span className={styles.none}>{t('notSet')}</span>) },
                  { key: 'px', label: t('privateXlarge'), numeric: true, render: (r) => (isSet(r.id, 'private') ? money(r.rate_xlarge_25000l) : <span className={styles.none}>{t('notSet')}</span>) },
                  { key: 'gs', label: t('govtSmall'), numeric: true, render: (r) => (isSet(r.id, 'government') ? money(r.rate_govt_small_5000l) : <span className={styles.none}>{t('notSet')}</span>) },
                  { key: 'gl', label: t('govtLarge'), numeric: true, render: (r) => (isSet(r.id, 'government') ? money(r.rate_govt_large_10000l) : <span className={styles.none}>{t('notSet')}</span>) },
                  { key: 'x', label: t('deleteRate'), part: 'status', render: (r) => (
                    <ConfirmSubmitButton formAction={deleteRateAction.bind(null, r.id)} confirmMessage={t('deleteRateConfirm', { month: formatMonthLabel(r.effective_from, lang) })} className={buttonClass('text')} title={t('deleteRate')}>{t('deleteRate')}</ConfirmSubmitButton>
                  ) },
                ]} />
              </Card>
            ),
          },
        ]}
      />
    </Kit>
  )
}
