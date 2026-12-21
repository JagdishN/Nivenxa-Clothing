import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formatCurrency, formatMonthLabel } from '@/lib/living/format'
import ConfirmSubmitButton from '../../ConfirmSubmitButton'
import MaterialIcon from '../../../MaterialIcon'
import theme from '../../../LivingTheme.module.scss'
import homeStyles from '../../Home.module.scss'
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

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {navTitle(lang, 'tankers')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('tankerIntro')}
      </p>

      <Tabs
        tabs={[
          {
            id: 'private',
            label: t('tabPrivate'),
            content: (
              <div className={theme.card}>
                <form action={savePrivateRatesAction}>
                  <div className={styles.effectiveField}>
                    <label className={theme.label} htmlFor="effective_from">
                      {t('effectiveFrom')}
                    </label>
                    <input id="effective_from" name="effective_from" type="date" className={theme.input} defaultValue={month} required />
                    <p className={theme.muted} style={{ marginTop: '0.3rem' }}>
                      {t('pastUnchanged')}
                    </p>
                  </div>

                  <h2 className={styles.subheading}>{t('privateRates')}</h2>
                  <p className={theme.muted}>{t('zeroMeansFree')}</p>
                  <div className={styles.rateGrid}>
                    <div className={styles.rateField}>
                      <label className={styles.rateLabel} htmlFor="rate_small_5000l">
                        <span className={styles.rateName}>{t('small')}</span>
                        <span className={styles.rateCapacity}>5,000 L</span>
                      </label>
                      <div className={styles.amountWrap}>
                        <span className={styles.currencySign}>₹</span>
                        <input
                          id="rate_small_5000l"
                          name="rate_small_5000l"
                          type="number"
                          step="0.01"
                          className={theme.input}
                          min="0"
                          defaultValue={shown('private', latest?.rate_small_5000l)}
                          required
                        />
                      </div>
                    </div>
                    <div className={styles.rateField}>
                      <label className={styles.rateLabel} htmlFor="rate_large_10000l">
                        <span className={styles.rateName}>{t('large')}</span>
                        <span className={styles.rateCapacity}>10,000 L</span>
                      </label>
                      <div className={styles.amountWrap}>
                        <span className={styles.currencySign}>₹</span>
                        <input
                          id="rate_large_10000l"
                          name="rate_large_10000l"
                          type="number"
                          step="0.01"
                          className={theme.input}
                          min="0"
                          defaultValue={shown('private', latest?.rate_large_10000l)}
                          required
                        />
                      </div>
                    </div>
                    <div className={styles.rateField}>
                      <label className={styles.rateLabel} htmlFor="rate_xlarge_25000l">
                        <span className={styles.rateName}>{t('xlarge')}</span>
                        <span className={styles.rateCapacity}>25,000 L</span>
                      </label>
                      <div className={styles.amountWrap}>
                        <span className={styles.currencySign}>₹</span>
                        <input
                          id="rate_xlarge_25000l"
                          name="rate_xlarge_25000l"
                          type="number"
                          step="0.01"
                          className={theme.input}
                          min="0"
                          defaultValue={shown('private', latest?.rate_xlarge_25000l)}
                          required
                        />
                      </div>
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
            id: 'govt',
            label: t('tabGovt'),
            content: (
              <div className={theme.card}>
                <form action={saveGovtRatesAction}>
                  <div className={styles.effectiveField}>
                    <label className={theme.label} htmlFor="effective_from_govt">
                      {t('effectiveFrom')}
                    </label>
                    <input id="effective_from_govt" name="effective_from" type="date" className={theme.input} defaultValue={month} required />
                    <p className={theme.muted} style={{ marginTop: '0.3rem' }}>
                      {t('pastUnchanged')}
                    </p>
                  </div>

                  <h2 className={styles.subheading}>{t('govtRates')}</h2>
                  <p className={theme.muted}>{t('zeroMeansFree')}</p>
                  <div className={styles.rateGrid}>
                    <div className={styles.rateField}>
                      <label className={styles.rateLabel} htmlFor="rate_govt_small_5000l">
                        <span className={styles.rateName}>{t('small')}</span>
                        <span className={styles.rateCapacity}>5,000 L</span>
                      </label>
                      <div className={styles.amountWrap}>
                        <span className={styles.currencySign}>₹</span>
                        <input
                          id="rate_govt_small_5000l"
                          name="rate_govt_small_5000l"
                          type="number"
                          step="0.01"
                          className={theme.input}
                          min="0"
                          defaultValue={shown('government', latest?.rate_govt_small_5000l)}
                          required
                        />
                      </div>
                    </div>
                    <div className={styles.rateField}>
                      <label className={styles.rateLabel} htmlFor="rate_govt_large_10000l">
                        <span className={styles.rateName}>{t('large')}</span>
                        <span className={styles.rateCapacity}>10,000 L</span>
                      </label>
                      <div className={styles.amountWrap}>
                        <span className={styles.currencySign}>₹</span>
                        <input
                          id="rate_govt_large_10000l"
                          name="rate_govt_large_10000l"
                          type="number"
                          step="0.01"
                          className={theme.input}
                          min="0"
                          defaultValue={shown('government', latest?.rate_govt_large_10000l)}
                          required
                        />
                      </div>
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
            label: t('tabRateHistory'),
            badge: rates.length,
            content: (
              <div className={theme.card}>
                <h2 className={homeStyles.sectionTitle}>{t('historyHeading')}</h2>
                {rates.length > 0 ? (
                  <div className={theme.tableScroll}>
                    <table className={theme.table}>
                      <thead>
                        <tr>
                          <th>{t('effectiveFrom')}</th>
                          <th className={theme.num}>{t('privateSmall')}</th>
                          <th className={theme.num}>{t('privateLarge')}</th>
                          <th className={theme.num}>{t('privateXlarge')}</th>
                          <th className={theme.num}>{t('govtSmall')}</th>
                          <th className={theme.num}>{t('govtLarge')}</th>
                          <th aria-label={t('deleteRate')}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {rates.map((r) => (
                          <tr key={r.id}>
                            <td>{formatMonthLabel(r.effective_from, lang)}</td>
                            <td className={theme.num}>{isSet(r.id, 'private') ? formatCurrency(r.rate_small_5000l) : t('notSet')}</td>
                            <td className={theme.num}>{isSet(r.id, 'private') ? formatCurrency(r.rate_large_10000l) : t('notSet')}</td>
                            <td className={theme.num}>{isSet(r.id, 'private') ? formatCurrency(r.rate_xlarge_25000l) : t('notSet')}</td>
                            <td className={theme.num}>{isSet(r.id, 'government') ? formatCurrency(r.rate_govt_small_5000l) : t('notSet')}</td>
                            <td className={theme.num}>{isSet(r.id, 'government') ? formatCurrency(r.rate_govt_large_10000l) : t('notSet')}</td>
                            <td>
                              <ConfirmSubmitButton
                                formAction={deleteRateAction.bind(null, r.id)}
                                confirmMessage={t('deleteRateConfirm', { month: formatMonthLabel(r.effective_from, lang) })}
                                className={theme.iconButtonDanger}
                                title={t('deleteRate')}
                                aria-label={t('deleteRate')}
                              >
                                <MaterialIcon name="delete" size={18} />
                              </ConfirmSubmitButton>
                            </td>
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
