import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { currentFinanceMode } from '@/lib/living/lifecycle'
import { getLang } from '@/lib/living/i18n'
import { monthParam } from '../finance/shared'
import BillingSummary from './Summary'
import { maintenanceGrandTotal } from '@/lib/living/billing'
import { formatCurrency, formatMonthLabel } from '@/lib/living/format'
import { computeBillForFlat, duesAndAdvances, getBillableFlats, getCurrentMaintenancePeriod, getFlats, getRelevantWaterMonth, getWaterSupplyCost } from '@/lib/living/queries'
import { translator } from '@/app/living/_ui/i18n'
import { LH } from '@/app/living/_ui/text/legacyHome'
import { LM } from '@/app/living/_ui/text/legacyMoney'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import styles from './BillingOverview.module.scss'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

/**
 * "What is the status of this month's billing?" — distinct from the Bills
 * page (which is the flat-by-flat detail table). This is the guided view:
 * where the Maintenance → Water → Bills → Collections cycle stands, what
 * needs attention, and (once built) whether the month can be closed.
 */
export default async function LivingBillingOverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  // With the finance module the summary reads the published bills only (the older version below recalculates from the legacy tables).
  if ((await currentFinanceMode()) === 'new') return <BillingSummary supabase={supabase} apartmentId={apartment.id} month={monthParam((await searchParams).month, await getApartmentToday(supabase, apartment.id))} lang={await getLang()} />
  const lang = await getLang()
  const t = translator(LH, lang), tm = translator(LM, lang)
  const tick = (done: boolean) => (done ? t('done') : t('notDone'))
  const [currentPeriod, flats] = await Promise.all([getCurrentMaintenancePeriod(supabase, apartment.id), getFlats(supabase, apartment.id)])
  const month = getRelevantWaterMonth(currentPeriod, await getApartmentToday(supabase, apartment.id))
  const waterSupplyCost = await getWaterSupplyCost(supabase, apartment.id, month)
  const billableFlats = getBillableFlats(flats)
  const bills = await Promise.all(
    billableFlats.map((flat) => computeBillForFlat(supabase, apartment, flat, month, { allFlats: flats, maintenanceMonth: currentPeriod }))
  )

  const maintenanceReady = currentPeriod?.status === 'published'
  const maintenanceTotal = currentPeriod ? maintenanceGrandTotal(currentPeriod.line_items) : 0
  const waterReady = waterSupplyCost !== null
  const waterTotal = bills.reduce((sum, b) => sum + b.water_charge, 0)
  const billsGenerated = maintenanceReady ? billableFlats.length : 0
  const billsTotal = bills.reduce((sum, b) => sum + b.total_due, 0)
  const collected = bills.reduce((sum, b) => sum + b.amount_paid, 0)
  // Only sum flats that actually owe money — a flat's own advance/overpayment
  // (a negative balance_remaining) is that flat's credit, not money that
  // offsets some other flat's unpaid balance. Netting the raw sum let one
  // flat's advance hide another flat's real unpaid balance.
  const { owed: outstanding, advances } = duesAndAdvances(bills)
  const flatsPaidCount = bills.filter((b) => b.payment_status === 'paid').length
  const collectionsComplete = billableFlats.length > 0 && flatsPaidCount === billableFlats.length
  const collectionsStarted = flatsPaidCount > 0

  const flatsWithPreviousDue = billableFlats
    .map((flat, i) => ({ flat, amount: bills[i].previous_due }))
    .filter((r) => r.amount > 0.005)
  const previousDueTotal = flatsWithPreviousDue.reduce((sum, r) => sum + r.amount, 0)

  const unpaidFlats = billableFlats.map((flat, i) => ({ flat, balance: bills[i].balance_remaining })).filter((r) => r.balance > 0.005)
  const unpaidTotal = unpaidFlats.reduce((sum, r) => sum + r.balance, 0)

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
        <h1 className={theme.heading} style={{ fontSize: '1.6rem', margin: 0 }}>
          {navTitle(lang, 'billingOverview')}
        </h1>
        <p className={theme.muted}>{formatMonthLabel(month, lang)}</p>
      </div>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('billingIntro')}
      </p>

      <div className={homeStyles.grid} style={{ marginBottom: '1rem' }}>
        <div className={theme.card}>
          <div className={homeStyles.statLabel}>{tm('maintenance')}</div>
          <span className={maintenanceReady ? theme.pillOk : theme.pillBrass}>{maintenanceReady ? t('ready') : t('notStarted')}</span>
          <div className={homeStyles.statValue} style={{ marginTop: '0.4rem' }}>
            {formatCurrency(maintenanceTotal)}
          </div>
        </div>
        <div className={theme.card}>
          <div className={homeStyles.statLabel}>{tm('water')}</div>
          <span className={waterReady ? theme.pillOk : theme.pillBrass}>{waterReady ? t('ready') : t('notStarted')}</span>
          <div className={homeStyles.statValue} style={{ marginTop: '0.4rem' }}>
            {formatCurrency(waterTotal)}
          </div>
        </div>
        <div className={theme.card}>
          <div className={homeStyles.statLabel}>{tm('bills')}</div>
          <span className={maintenanceReady ? theme.pillOk : theme.pillBrass}>
            {maintenanceReady ? t('generatedN', { n: billsGenerated }) : t('notStarted')}
          </span>
          <div className={homeStyles.statValue} style={{ marginTop: '0.4rem' }}>
            {formatCurrency(billsTotal)}
          </div>
        </div>
        <div className={theme.card}>
          <div className={homeStyles.statLabel}>{t('collections')}</div>
          <span className={collectionsComplete ? theme.pillOk : collectionsStarted ? theme.pillBrass : theme.pillFlag}>
            {t('paidOf', { paid: flatsPaidCount, total: billableFlats.length })}
          </span>
          <div className={homeStyles.statValue} style={{ marginTop: '0.4rem' }}>
            {formatCurrency(collected)}
          </div>
        </div>
      </div>

      <div className={theme.card} style={{ marginBottom: '1.5rem', textAlign: 'center' }}>
        <div className={homeStyles.statLabel}>{t('outstanding')}</div>
        <div className={`${homeStyles.statValue} ${outstanding > 0 ? theme.warnText : ''}`} style={{ fontSize: '2.2rem' }}>
          {formatCurrency(outstanding)}
        </div>
        {advances > 0 && <p className={theme.muted} style={{ margin: '0.4rem 0 0' }}>{tm('advancesHeldLine', { amount: formatCurrency(advances) })}</p>}
      </div>

      <h2 className={homeStyles.sectionTitle}>{t('billingFor', { month: formatMonthLabel(month, lang) })}</h2>
      <div className={styles.steps}>
        <div className={styles.step}>
          <div className={maintenanceReady ? styles.stepNumberDone : styles.stepNumber}>1</div>
          <div className={styles.stepTitle}>{tm('maintenance')}</div>
          <div className={styles.stepStatus}>{maintenanceReady ? t('complete') : currentPeriod ? t('draft') : t('notStarted')}</div>
          <div className={styles.stepAmount}>{formatCurrency(maintenanceTotal)}</div>
          <Link href="/living/maintenance" className={theme.buttonGhost}>
            {tm('view')}
          </Link>
        </div>
        <div className={styles.step}>
          <div className={waterReady ? styles.stepNumberDone : styles.stepNumber}>2</div>
          <div className={styles.stepTitle}>{tm('water')}</div>
          <div className={styles.stepStatus}>{waterReady ? t('complete') : t('notStarted')}</div>
          <div className={styles.stepAmount}>{formatCurrency(waterTotal)}</div>
          <Link href="/living/water" className={theme.buttonGhost}>
            {tm('view')}
          </Link>
        </div>
        <div className={styles.step}>
          <div className={maintenanceReady ? styles.stepNumberDone : styles.stepNumber}>3</div>
          <div className={styles.stepTitle}>{tm('bills')}</div>
          <div className={styles.stepStatus}>{maintenanceReady ? t('billsGeneratedN', { n: billsGenerated }) : t('notStarted')}</div>
          <div className={styles.stepAmount}>{formatCurrency(billsTotal)}</div>
          <Link href="/living/bills" className={theme.buttonGhost}>
            {t('viewBills')}
          </Link>
        </div>
        <div className={styles.step}>
          <div className={collectionsComplete ? styles.stepNumberDone : styles.stepNumber}>4</div>
          <div className={styles.stepTitle}>{t('collections')}</div>
          <div className={styles.stepStatus}>{collectionsComplete ? t('complete') : collectionsStarted ? t('inProgress') : t('notStarted')}</div>
          <div className={styles.stepAmount}>
            {t('paidOf', { paid: flatsPaidCount, total: billableFlats.length })}
          </div>
          <Link href="/living/payments" className={theme.buttonGhost}>
            {tm('payments')}
          </Link>
        </div>
      </div>

      <h2 className={homeStyles.sectionTitle}>{t('needsAttention')}</h2>
      <div className={homeStyles.rowList} style={{ marginBottom: '1.5rem' }}>
        {flatsWithPreviousDue.length > 0 && (
          <div className={homeStyles.row}>
            <span>{t('flatsPreviousDue', { n: flatsWithPreviousDue.length })}</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <strong className={theme.warnText}>{formatCurrency(previousDueTotal)}</strong>
              <Link href="/living/bills?filter=due">{t('viewAll')}</Link>
            </span>
          </div>
        )}
        {unpaidFlats.length > 0 && (
          <div className={homeStyles.row}>
            <span>{t('flatsNotFullyPaid', { n: unpaidFlats.length })}</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <strong className={theme.warnText}>{formatCurrency(unpaidTotal)}</strong>
              <Link href="/living/bills?filter=unpaid">{t('viewAll')}</Link>
            </span>
          </div>
        )}
        {flatsWithPreviousDue.length === 0 && unpaidFlats.length === 0 && (
          <div className={homeStyles.row}>
            <span className={theme.muted}>{t('nothingOutstanding')}</span>
          </div>
        )}
      </div>

      <h2 className={homeStyles.sectionTitle}>{t('statusFor', { month: formatMonthLabel(month, lang) })}</h2>
      <div className={theme.card}>
        <div className={styles.checklist}>
          <div className={styles.checklistItem}>
            <span className={maintenanceReady ? styles.checkDone : styles.checkOpen} role="img" aria-label={tick(maintenanceReady)}>{maintenanceReady ? '✓' : '○'}</span>
            <span>{t('maintenanceEntered')}</span>
          </div>
          <div className={styles.checklistItem}>
            <span className={waterReady ? styles.checkDone : styles.checkOpen} role="img" aria-label={tick(waterReady)}>{waterReady ? '✓' : '○'}</span>
            <span>{t('waterEntered')}</span>
          </div>
          <div className={styles.checklistItem}>
            <span className={maintenanceReady ? styles.checkDone : styles.checkOpen} role="img" aria-label={tick(maintenanceReady)}>{maintenanceReady ? '✓' : '○'}</span>
            <span>{t('billsGenerated')}</span>
          </div>
          <div className={styles.checklistItem}>
            <span className={collectionsComplete ? styles.checkDone : styles.checkOpen} role="img" aria-label={tick(collectionsComplete)}>{collectionsComplete ? '✓' : '○'}</span>
            <span>{collectionsComplete ? t('allCollected') : t('flatsStillToPay', { n: billableFlats.length - flatsPaidCount })}</span>
          </div>
        </div>
        <Link href="/living/statements" className={theme.buttonGhost}>
          {t('reviewStatement')}
        </Link>
      </div>
    </>
  )
}
