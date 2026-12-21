import { redirect } from 'next/navigation'
import { currentFinanceMode } from '@/lib/living/lifecycle'
import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { daysInMonth, formatCurrency, formatMonthLabel } from '@/lib/living/format'
import { tankerAndMajeeraLiters, waterSupplyCostTotal } from '@/lib/living/billing'
import {
  getBillingWaterMonth,
  getCombinedWaterRate,
  getCommonWaterCharge,
  getEffectiveSlabConfig,
  getEffectiveTankerRates,
  getFlats,
  getIncomingGap,
  getRatesForSupply,
  getReadingHistory,
  getReadingMonths,
  getTotalConsumptionForMonth,
  getWaterPricing,
  getWaterReading,
  getWaterSupplyCost,
  isCalendarMonthFinancialStatementLocked,
  setWaterChargeAdjustment,
} from '@/lib/living/queries'

/** The lock message in the signed-in person's language. */
const finalizedMessage = async () => translator(LW, await getLang())('periodLocked')
const tw = async () => { const lang = await getLang(); return { lang, t: translator(LW, lang) } }
import { writeProblem } from '@/lib/living/readOrFail'
import { formNumber } from '@/lib/living/formNumber'
import KeepForm, { type KeepResult } from '@/app/living/_ui/KeepForm'
import { GUARD } from '@/app/living/_ui/text/guard'
import type { WaterReading } from '@/lib/living/types'
import { Card } from '@/app/living/_ui/ui'
import Button from '@/app/living/_ui/Button'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop, Stack } from '@/app/living/_ui/PageTop'
import Table from '@/app/living/_ui/Table'
import MonthControl from '@/app/living/_ui/MonthControl'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { LW } from '@/app/living/_ui/text/legacyWater'
import Tabs from '../Tabs'
import ReadingsTable from './ReadingsTable'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

async function ensureReadingsAction() {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin'])
  const month = await getBillingWaterMonth(supabase, apartment.id)
  if (await isCalendarMonthFinancialStatementLocked(supabase, apartment.id, month)) {
    await setLivingError(await finalizedMessage())
    redirect('/living/water')
  }
  const flats = await getFlats(supabase, apartment.id)

  const rows: { apartment_id: string; flat_id: string; month: string; previous_reading: number | null }[] = []
  for (const flat of flats) {
    if (await getWaterReading(supabase, flat.id, month)) continue
    const history = await getReadingHistory(supabase, flat.id, 1)
    rows.push({ apartment_id: apartment.id, flat_id: flat.id, month, previous_reading: history[0]?.current_reading ?? null })
  }
  // one request: every flat's line or none
  const problem = rows.length ? writeProblem(await supabase.from('living_water_readings').insert(rows).select('id')) : null
  if (problem) await setLivingError(dbErrorText(problem, await getLang()))
  redirect('/living/water')
}

async function saveReadingsAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin'])
  const month = await getBillingWaterMonth(supabase, apartment.id)
  if (await isCalendarMonthFinancialStatementLocked(supabase, apartment.id, month)) {
    await setLivingError(await finalizedMessage())
    redirect('/living/water')
  }
  if (String(formData.get('month') ?? '') !== month) return { error: (await tw()).t('monthChanged') }
  const flats = await getFlats(supabase, apartment.id)
  const today = await getApartmentToday(supabase, apartment.id)

  const rows: Record<string, unknown>[] = []
  for (const flat of flats) {
    const reading = await getWaterReading(supabase, flat.id, month)
    if (!reading) continue

    // an empty field is "no reading"; a field that is not on the form, or holds something that is not a number, stops everything
    const typed = (name: string) => (formData.get(name) === '' ? null : formNumber(formData, name) ?? 'bad')
    const previous = typed(`previous_${flat.id}`), current = typed(`current_${flat.id}`)
    if (previous === 'bad' || current === 'bad') { const { lang, t } = await tw(); return { error: translator(GUARD, lang)('badNumber', { what: t('fieldForFlat', { field: t(previous === 'bad' ? 'previous' : 'current'), flat: flat.flat_no }) }) } }
    const flagged = formData.get(`flagged_${flat.id}`) === 'on'
    const flaggedNote = String(formData.get(`flagged_note_${flat.id}`) ?? '').trim() || null

    rows.push({
      apartment_id: apartment.id,
      flat_id: flat.id,
      month,
      previous_reading: previous,
      current_reading: current,
      flagged,
      flagged_note: flagged ? flaggedNote : null,
      flagged_since: flagged ? (reading.flagged ? reading.flagged_since : today) : null,
      updated_at: new Date().toISOString(),
    })
  }
  // one request: all readings or none, so "saved" is never said about a part of them
  const problem = rows.length ? writeProblem(await supabase.from('living_water_readings').upsert(rows, { onConflict: 'apartment_id,flat_id,month' }).select('id')) : null
  if (problem) return { error: dbErrorText(problem, await getLang()) }
  await setLivingNotice((await tw()).t('saved'))
  redirect('/living/water')
}

/**
 * The month's tankers and Majeera supply (RV-16). Every count and amount must be there as a number: an empty or unreadable one is refused, it does not become 0. An entered 0 is kept as 0. Connections need an
 * amount and an amount needs connections, because the two together give the month's rate.
 */
async function saveWaterSupplyCostAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin'])
  const month = await getBillingWaterMonth(supabase, apartment.id)
  if (await isCalendarMonthFinancialStatementLocked(supabase, apartment.id, month)) {
    await setLivingError(await finalizedMessage())
    redirect('/living/water')
  }
  const { lang, t } = await tw(), bad = (what: string) => ({ error: translator(GUARD, lang)('badNumber', { what }) })
  if (String(formData.get('month') ?? '') !== month) return { error: t('monthChanged') }
  const counts: Record<string, number> = {}
  for (const [name, label] of COUNT_FIELDS) {
    const n = formNumber(formData, name)
    if (n === null || n < 0 || !Number.isInteger(n)) return bad(t(label))
    counts[name] = n
  }
  const connections = counts.majeera_connection_count, empty = (name: string) => String(formData.get(name) ?? '').trim() === ''
  if (connections > 0 && empty('majeera_amount')) return { error: t('majeeraNeedsAmount') }
  const majeeraAmount = empty('majeera_amount') ? 0 : formNumber(formData, 'majeera_amount')
  if (majeeraAmount === null || majeeraAmount < 0) return bad(t('majeeraAmount'))
  // the extra amount goes with the Majeera supply; without one, a ticked box with nothing beside it means nothing
  const majeeraExtraEnabled = formData.get('majeera_extra_enabled') === 'on' && (connections > 0 || majeeraAmount > 0 || !empty('majeera_extra_amount'))
  const majeeraExtra = majeeraExtraEnabled ? formNumber(formData, 'majeera_extra_amount') : null
  if (majeeraExtraEnabled && (majeeraExtra === null || majeeraExtra < 0)) return bad(t('extraAmount'))
  if (connections === 0 && majeeraAmount + (majeeraExtra ?? 0) > 0) return { error: t('majeeraNeedsConnections') }

  const problem = writeProblem(await supabase.from('living_water_supply_costs').upsert(
    {
      apartment_id: apartment.id,
      month,
      ...counts,
      majeera_amount: majeeraAmount,
      majeera_extra_enabled: majeeraExtraEnabled,
      majeera_extra_amount: majeeraExtra,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'apartment_id,month' }
  ).select('id'))
  if (problem) return { error: dbErrorText(problem, lang) }
  await setLivingNotice(t('supplySaved'))
  redirect('/living/water')
}

async function adjustWaterChargeAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin'])
  const flatId = String(formData.get('flat_id'))
  const month = String(formData.get('adjustment_month'))
  const amount = formNumber(formData, 'adjustment_amount')
  const reason = String(formData.get('adjustment_reason') ?? '').trim()

  if (amount === null) { const { lang, t } = await tw(); return { error: translator(GUARD, lang)('badNumber', { what: t('adjustmentAmount') }) } }
  if (!reason) return { error: (await tw()).t('needAdjustReason') }
  if (await isCalendarMonthFinancialStatementLocked(supabase, apartment.id, month)) {
    await setLivingError(await finalizedMessage())
    redirect('/living/water')
  }

  try {
    await setWaterChargeAdjustment(supabase, apartment.id, flatId, month, amount, reason, userId)
  } catch (err) {
    const { lang, t } = await tw()
    return { error: err instanceof Error ? dbErrorText(err.message, lang) : t('couldNotAdjust') }
  }
  await setLivingNotice((await tw()).t('adjustmentSaved'))
  redirect('/living/water')
}

const COUNT_FIELDS = [['small_tanker_count', 'smallCount'], ['large_tanker_count', 'largeCount'], ['xlarge_tanker_count', 'xlargeCount'], ['govt_small_tanker_count', 'smallCount'], ['govt_large_tanker_count', 'largeCount'],
  ['majeera_connection_count', 'majeeraConnections']] as const

export default async function LivingWaterPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  if ((await currentFinanceMode()) === 'new') redirect('/living/finance/water')
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin']), getLang()])
  const t = translator(LW, lang)
  const month = await getBillingWaterMonth(supabase, apartment.id)
  const resolvedSearchParams = await searchParams
  // Which month the Readings tab is showing — defaults to the current month,
  // but an Admin can browse any past month that has at least one reading on
  // file (there was previously no way to see a past month's readings at all
  // outside the database directly). Supply Costs/Adjustments stay tied to
  // the current month regardless — only the Readings tab's own view changes.
  const viewMonth = resolvedSearchParams.month ?? month
  const isViewingCurrentMonth = viewMonth === month

  const [flats, pricing, supplyCost, ratesInForce, combinedRate, incomingGap, slab, totalConsumption, readingMonths] = await Promise.all([
    getFlats(supabase, apartment.id),
    getWaterPricing(supabase, apartment.id, month),
    getWaterSupplyCost(supabase, apartment.id, month),
    getEffectiveTankerRates(supabase, apartment.id, month),
    getCombinedWaterRate(supabase, apartment.id, month),
    getIncomingGap(supabase, apartment.id, month),
    getEffectiveSlabConfig(supabase, apartment.id, month),
    getTotalConsumptionForMonth(supabase, apartment.id, month),
    getReadingMonths(supabase, apartment.id),
  ])
  const tankerRates = supplyCost && ratesInForce ? await getRatesForSupply(supabase, apartment.id, month, supplyCost) : ratesInForce   // null: no rates, or tankers counted in a group nobody gave a rate for
  const purchasedLiters = supplyCost ? tankerAndMajeeraLiters(supplyCost, daysInMonth(month)) : 0
  const reconciliationGap = purchasedLiters - totalConsumption
  const readings = new Map<string, WaterReading>()
  for (const flat of flats) {
    const r = await getWaterReading(supabase, flat.id, viewMonth)
    if (r) readings.set(flat.id, r)
  }

  const missing = flats.filter((f) => !readings.has(f.id))
  const notStartedYet = isViewingCurrentMonth && readings.size === 0 && missing.length > 0

  // Every month that has at least one reading, plus the current month even
  // if nothing's been entered for it yet — so the picker always has
  // somewhere sensible to land.
  const monthOptions = [...new Set([month, ...readingMonths])].sort((a, b) => b.localeCompare(a))

  // The shared/common meter's own water cost — tracked here only, never split
  // across residents' maintenance bills (that used to be a "Common Water
  // Bill" line item on Maintenance; deliberately removed from there, then
  // restored per a later decision — see getCommonWaterChargeForPeriod).
  const commonFlat = flats.find((f) => f.excluded_from_billing)
  const commonWaterCharge = commonFlat ? await getCommonWaterCharge(supabase, apartment, viewMonth) : null
  const commonReading = commonFlat ? readings.get(commonFlat.id) : undefined
  const commonConsumption =
    commonReading?.current_reading != null && commonReading?.previous_reading != null
      ? commonReading.current_reading - commonReading.previous_reading
      : null

  // Nothing's been entered for the new month yet — show last month's closing
  // readings as a visible reference instead of leaving the admin looking at a
  // bare "not started" message with no way to see the data that's about to
  // carry forward. ensureReadingsAction below already carries this forward
  // automatically (previous_reading = last recorded current_reading); this is
  // just making that visible before the admin commits to starting the month.
  const lastReadings = notStartedYet
    ? await Promise.all(
        flats.map(async (flat) => {
          const history = await getReadingHistory(supabase, flat.id, 1)
          const last = history[0]
          return { flatId: flat.id, flatNo: flat.flat_no, lastReadingMonth: last?.month ?? null, lastCurrentReading: last?.current_reading ?? null }
        })
      )
    : []

  return (
    <Kit>
      {/* only the months that have readings, and the current one, can be opened; their address holds the first day of the month, as before */}
      <PageTop title={navTitle(lang, 'water')} left={<MonthControl only suffix="-01" href="/living/water?month=" month={viewMonth.slice(0, 7)} current={month.slice(0, 7)} known={monthOptions} />} line={t('waterReadingsFor', { month: formatMonthLabel(viewMonth, lang) })} />

      {!isViewingCurrentMonth && (
        <div className={theme.alertInfo} style={{ marginBottom: '1.5rem' }}>
          {t('pastMonthReadOnly')} <Link href={`/living/water?month=${month}`}>{t('backToCurrent')}</Link>.
        </div>
      )}

      {flats.length === 0 ? (
        <Empty icon="users" text={t('addFlatsFirst')} />
      ) : (
        <Tabs
          tabs={[
            {
              id: 'readings',
              label: t('readings'),
              content: (
                <Stack>
                  {commonFlat && (
                    <Card title={t('commonCharge', { month: formatMonthLabel(viewMonth, lang) })}>
                      {commonWaterCharge !== null && commonConsumption !== null ? (
                        <p className={theme.muted}>
                          {t('commonChargeDetail', { amount: formatCurrency(commonWaterCharge), litres: commonConsumption.toLocaleString('en-IN'), flat: commonFlat.flat_no })}
                        </p>
                      ) : (
                        <p className={theme.muted}>{t('noCommonReading', { flat: commonFlat.flat_no })}</p>
                      )}
                    </Card>
                  )}

                  {!isViewingCurrentMonth ? (
                    <Table caption={t('readings')} rows={flats.map((flat) => ({ flat, reading: readings.get(flat.id) }))} rowKey={({ flat }) => flat.id} columns={[
                      { key: 'f', label: t('flat'), render: ({ flat }) => flat.flat_no },
                      { key: 'p', label: t('previous'), numeric: true, render: ({ reading }) => reading?.previous_reading?.toLocaleString('en-IN') ?? '—' },
                      { key: 'c', label: t('current'), numeric: true, render: ({ reading }) => reading?.current_reading?.toLocaleString('en-IN') ?? '—' },
                      { key: 'u', label: t('consumption'), numeric: true, part: 'amount', render: ({ reading }) => (reading?.current_reading != null && reading?.previous_reading != null ? (reading.current_reading - reading.previous_reading).toLocaleString('en-IN') : '—') },
                    ]} />
                  ) : missing.length > 0 ? (
                    <Stack>
                      <Empty icon="drop" text={notStartedYet ? t('notStarted') : t('flatsNeedRow', { n: missing.length })} action={<form action={ensureReadingsAction}><Button type="submit" kind="primary">{t('startReadings')}</Button></form>} />
                      {notStartedYet && (
                        <Table caption={t('closingMeterValue')} rows={lastReadings} rowKey={(r) => r.flatId} columns={[
                          { key: 'f', label: t('flat'), render: (r) => r.flatNo },
                          { key: 'm', label: t('lastReadingMonth'), part: 'status', render: (r) => (r.lastReadingMonth ? formatMonthLabel(r.lastReadingMonth, lang) : '—') },
                          { key: 'c', label: t('closingMeterValue'), numeric: true, part: 'amount', render: (r) => (r.lastCurrentReading !== null ? r.lastCurrentReading.toLocaleString('en-IN') : t('noReadingOnRecord')) },
                        ]} />
                      )}
                    </Stack>
                  ) : (
                    <ReadingsTable
                      rows={flats.map((flat) => {
                        const reading = readings.get(flat.id)!
                        return {
                          flatId: flat.id,
                          flatNo: flat.flat_no,
                          previous: reading.previous_reading,
                          current: reading.current_reading,
                          flagged: reading.flagged,
                          flaggedNote: reading.flagged_note,
                        }
                      })}
                      month={month}
                      save={saveReadingsAction}
                    />
                  )}
                </Stack>
              ),
            },
            {
              id: 'supply',
              label: t('supplyCosts'),
              content: (
                <Stack>
                  {pricing.state === 'no_quantity' && <p role="status" className={theme.alertInfo} style={{ marginBottom: '0.75rem' }}>{t('majeeraNeedsConnections')}</p>}
                  {!tankerRates && (
                    <p className={theme.muted} style={{ marginBottom: '0.75rem' }}>
                      {t('noTankerRatesBefore')} <Link href="/living/settings/tankers">{t('setThemUp')}</Link> {t('noTankerRatesAfter')}
                    </p>
                  )}
                  <Card title={t('supplyCosts')}>
                    <KeepForm key={supplyCost?.updated_at ?? 'new'} action={saveWaterSupplyCostAction}>
                      <input type="hidden" name="month" value={month} />
              <p className={theme.label} style={{ marginBottom: '0.5rem' }}>
                {t('privateTankers')}
              </p>
              <div className={theme.field}>
                <label className={theme.label} htmlFor="small_tanker_count">
                  {t('smallCount')}
                </label>
                <input
                  id="small_tanker_count"
                  name="small_tanker_count"
                  type="number" inputMode="numeric"
                  className={theme.input}
                  defaultValue={supplyCost?.small_tanker_count ?? 0} min={0} step={1} required
                />
              </div>
              <div className={theme.field}>
                <label className={theme.label} htmlFor="large_tanker_count">
                  {t('largeCount')}
                </label>
                <input
                  id="large_tanker_count"
                  name="large_tanker_count"
                  type="number" inputMode="numeric"
                  className={theme.input}
                  defaultValue={supplyCost?.large_tanker_count ?? 0} min={0} step={1} required
                />
              </div>
              <div className={theme.field}>
                <label className={theme.label} htmlFor="xlarge_tanker_count">
                  {t('xlargeCount')}
                </label>
                <input
                  id="xlarge_tanker_count"
                  name="xlarge_tanker_count"
                  type="number" inputMode="numeric"
                  className={theme.input}
                  defaultValue={supplyCost?.xlarge_tanker_count ?? 0} min={0} step={1} required
                />
              </div>

              <p className={theme.label} style={{ marginTop: '1.25rem', marginBottom: '0.5rem' }}>
                {t('governmentTankers')}
              </p>
              <div className={theme.field}>
                <label className={theme.label} htmlFor="govt_small_tanker_count">
                  {t('smallCount')}
                </label>
                <input
                  id="govt_small_tanker_count"
                  name="govt_small_tanker_count"
                  type="number" inputMode="numeric"
                  className={theme.input}
                  defaultValue={supplyCost?.govt_small_tanker_count ?? 0} min={0} step={1} required
                />
              </div>
              <div className={theme.field}>
                <label className={theme.label} htmlFor="govt_large_tanker_count">
                  {t('largeCount')}
                </label>
                <input
                  id="govt_large_tanker_count"
                  name="govt_large_tanker_count"
                  type="number" inputMode="numeric"
                  className={theme.input}
                  defaultValue={supplyCost?.govt_large_tanker_count ?? 0} min={0} step={1} required
                />
              </div>

              <p className={theme.label} style={{ marginTop: '1.25rem', marginBottom: '0.5rem' }}>
                {t('majeera')}
              </p>
              <div className={theme.field}>
                <label className={theme.label} htmlFor="majeera_connection_count">
                  {t('majeeraConnections')}
                </label>
                <input
                  id="majeera_connection_count"
                  name="majeera_connection_count"
                  type="number" inputMode="numeric"
                  className={theme.input}
                  defaultValue={supplyCost?.majeera_connection_count ?? 0} min={0} step={1} required
                />
                <p className={theme.muted} style={{ marginTop: '0.3rem' }}>
                  {t('majeeraNorm')}
                </p>
              </div>
              <div className={theme.field}>
                <label className={theme.label} htmlFor="majeera_amount">
                  {t('majeeraAmount')}
                </label>
                <input
                  id="majeera_amount"
                  name="majeera_amount"
                  type="number" inputMode="decimal"
                  step="0.01"
                  className={theme.input}
                  min={0}
                  defaultValue={supplyCost && (supplyCost.majeera_connection_count > 0 || supplyCost.majeera_amount > 0) ? supplyCost.majeera_amount : ''}
                />
              </div>
              <div className={theme.field}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    name="majeera_extra_enabled"
                    defaultChecked={supplyCost?.majeera_extra_enabled ?? true}
                  />
                  <span className={theme.label} style={{ margin: 0 }}>
                    {t('extraToPerson')}
                  </span>
                </label>
                <input
                  name="majeera_extra_amount"
                  type="number" inputMode="decimal"
                  step="0.01"
                  className={theme.input}
                  style={{ marginTop: '0.5rem' }}
                  defaultValue={supplyCost?.majeera_extra_amount ?? ''}
                  placeholder={t('extraAmount')}
                  aria-label={t('extraAmount')}
                />
              </div>

                      <Button type="submit" kind="primary">{t('save')}</Button>
                    </KeepForm>

                    {supplyCost && tankerRates && pricing.state === 'priced' && (
                      <div style={{ marginTop: '1.25rem', borderTop: '1px solid var(--living-rule)', paddingTop: '1rem' }}>
                        <div className={homeStyles.billLine}>
                          <span>{t('totalSupplyCost')}</span>
                          <span className={theme.num}>{formatCurrency(waterSupplyCostTotal(supplyCost, tankerRates))}</span>
                        </div>
                        {incomingGap !== 0 && (
                          <div className={homeStyles.billLine}>
                            <span>{incomingGap > 0 ? t('carriedUnder') : t('carriedOver')}</span>
                            <span className={theme.num}>{formatCurrency(incomingGap)}</span>
                          </div>
                        )}
                        <div className={homeStyles.billTotal}>
                          <span>{t('combinedRate')}</span>
                          <span className={theme.num}>{t('perKl', { amount: formatCurrency(combinedRate) })}</span>
                        </div>
                        <p className={theme.muted} style={{ marginTop: '0.5rem' }}>
                          {slab?.water_billing_method === 'slab' ? t('rateNoteSlab') : t('rateNoteFlat')}
                        </p>

                        <div style={{ marginTop: '1rem', borderTop: '1px solid var(--living-rule)', paddingTop: '1rem' }}>
                          <div className={homeStyles.billLine}>
                            <span>{t('litresPurchased')}</span>
                            <span className={theme.num}>{purchasedLiters.toLocaleString('en-IN')}L</span>
                          </div>
                          <div className={homeStyles.billLine}>
                            <span>{t('litresConsumed')}</span>
                            <span className={theme.num}>{totalConsumption.toLocaleString('en-IN')}L</span>
                          </div>
                          <div className={homeStyles.billLine}>
                            <span>{t('difference')}</span>
                            <span className={theme.num}>{reconciliationGap.toLocaleString('en-IN')}L</span>
                          </div>
                          <p className={theme.muted} style={{ marginTop: '0.5rem' }}>
                            {t('gapNote')}
                          </p>
                        </div>

                        {slab?.water_billing_method === 'slab' && slab.slabs.length > 0 && (
                          <div style={{ marginTop: '1rem', borderTop: '1px solid var(--living-rule)', paddingTop: '1rem' }}>
                            <p className={theme.label} style={{ marginBottom: '0.5rem' }}>
                              {t('tierRates', { method: slab.slab_calculation_method === 'whole_consumption' ? t('slabWhole') : t('slabProgressive') })}
                            </p>
                            <Table caption={t('rate')} rows={slab.slabs.map((tier, i) => ({ ...tier, i }))} rowKey={(tier) => String(tier.i)} columns={[
                              { key: 'f', label: t('fromLitres'), render: (tier) => `${tier.from_liters.toLocaleString('en-IN')}L` },
                              { key: 't', label: t('toLitres'), part: 'status', render: (tier) => (tier.to_liters === null ? t('noUpperLimit') : `${tier.to_liters.toLocaleString('en-IN')}L`) },
                              { key: 'm', label: t('multiplier'), numeric: true, render: (tier) => `${tier.rate_multiplier}×` },
                              { key: 'r', label: t('rate'), numeric: true, part: 'amount', render: (tier) => t('perKl', { amount: formatCurrency(combinedRate * tier.rate_multiplier) }) },
                            ]} />
                          </div>
                        )}
                      </div>
                    )}
                  </Card>

                  <Card title={t('adjustTitle')}>
                    <p className={theme.muted} style={{ marginBottom: '0.75rem' }}>
                      {t('adjustIntro')}
                    </p>
                    <KeepForm emptyAfter action={adjustWaterChargeAction}>
                      <div className={homeStyles.grid}>
                        <div className={theme.field}>
                          <label className={theme.label} htmlFor="flat_id">
                            {t('flat')}
                          </label>
                          <select id="flat_id" name="flat_id" className={theme.select} required>
                            {flats.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.flat_no}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className={theme.field}>
                          <label className={theme.label} htmlFor="adjustment_month">
                            {t('month')}
                          </label>
                          <input id="adjustment_month" name="adjustment_month" type="date" className={theme.input} defaultValue={month} required />
                        </div>
                        <div className={theme.field}>
                          <label className={theme.label} htmlFor="adjustment_amount">
                            {t('adjustmentAmount')}
                          </label>
                          <input id="adjustment_amount" name="adjustment_amount" type="number" inputMode="decimal" step="0.01" className={theme.input} required />
                        </div>
                      </div>
                      <div className={theme.field}>
                        <label className={theme.label} htmlFor="adjustment_reason">
                          {t('reason')}
                        </label>
                        <input id="adjustment_reason" name="adjustment_reason" className={theme.input} required />
                      </div>
                      <Button type="submit">{t('saveAdjustment')}</Button>
                    </KeepForm>
                  </Card>
                </Stack>
              ),
            },
          ]}
        />
      )}
    </Kit>
  )
}
