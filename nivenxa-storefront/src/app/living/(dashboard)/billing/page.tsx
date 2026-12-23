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
import { Card, CardGrid, Section, StatusBadge } from '@/app/living/_ui/ui'
import { ButtonLink } from '@/app/living/_ui/Button'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop, Stack } from '@/app/living/_ui/PageTop'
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
  if ((await currentFinanceMode()) === 'new') {
    const today = await getApartmentToday(supabase, apartment.id)
    return <BillingSummary supabase={supabase} apartmentId={apartment.id} month={monthParam((await searchParams).month, today)} today={today} lang={await getLang()} />
  }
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
    <Kit>
      <PageTop title={navTitle(lang, 'billingOverview')} line={formatMonthLabel(month, lang)} help={t('billingIntro')} />

      <Stack>
      <CardGrid>
        <Card><div className={homeStyles.statLabel}>{tm('maintenance')}</div><StatusBadge tone={maintenanceReady ? 'ok' : 'warn'}>{maintenanceReady ? t('ready') : t('notStarted')}</StatusBadge><div className={homeStyles.statValue}>{formatCurrency(maintenanceTotal)}</div></Card>
        <Card><div className={homeStyles.statLabel}>{tm('water')}</div><StatusBadge tone={waterReady ? 'ok' : 'warn'}>{waterReady ? t('ready') : t('notStarted')}</StatusBadge><div className={homeStyles.statValue}>{formatCurrency(waterTotal)}</div></Card>
        <Card><div className={homeStyles.statLabel}>{tm('bills')}</div><StatusBadge tone={maintenanceReady ? 'ok' : 'warn'}>{maintenanceReady ? t('generatedN', { n: billsGenerated }) : t('notStarted')}</StatusBadge><div className={homeStyles.statValue}>{formatCurrency(billsTotal)}</div></Card>
        <Card><div className={homeStyles.statLabel}>{t('collections')}</div><StatusBadge tone={collectionsComplete ? 'ok' : 'warn'}>{t('paidOf', { paid: flatsPaidCount, total: billableFlats.length })}</StatusBadge><div className={homeStyles.statValue}>{formatCurrency(collected)}</div></Card>
      </CardGrid>

      <Card>
        <div className={homeStyles.statLabel}>{t('outstanding')}</div>
        <div className={`${homeStyles.statValue} ${outstanding > 0 ? theme.warnText : ''}`}>
          {formatCurrency(outstanding)}
        </div>
        {advances > 0 && <p className={theme.muted} style={{ margin: '0.4rem 0 0' }}>{tm('advancesHeldLine', { amount: formatCurrency(advances) })}</p>}
      </Card>

      <Section title={t('billingFor', { month: formatMonthLabel(month, lang) })}>
      <div className={styles.steps}>
        <div className={styles.step}>
          <div className={maintenanceReady ? styles.stepNumberDone : styles.stepNumber}>1</div>
          <div className={styles.stepTitle}>{tm('maintenance')}</div>
          <div className={styles.stepStatus}>{maintenanceReady ? t('complete') : currentPeriod ? t('draft') : t('notStarted')}</div>
          <div className={styles.stepAmount}>{formatCurrency(maintenanceTotal)}</div>
          <ButtonLink href="/living/maintenance">{tm('view')}</ButtonLink>
        </div>
        <div className={styles.step}>
          <div className={waterReady ? styles.stepNumberDone : styles.stepNumber}>2</div>
          <div className={styles.stepTitle}>{tm('water')}</div>
          <div className={styles.stepStatus}>{waterReady ? t('complete') : t('notStarted')}</div>
          <div className={styles.stepAmount}>{formatCurrency(waterTotal)}</div>
          <ButtonLink href="/living/water">{tm('view')}</ButtonLink>
        </div>
        <div className={styles.step}>
          <div className={maintenanceReady ? styles.stepNumberDone : styles.stepNumber}>3</div>
          <div className={styles.stepTitle}>{tm('bills')}</div>
          <div className={styles.stepStatus}>{maintenanceReady ? t('billsGeneratedN', { n: billsGenerated }) : t('notStarted')}</div>
          <div className={styles.stepAmount}>{formatCurrency(billsTotal)}</div>
          <ButtonLink href="/living/bills">{t('viewBills')}</ButtonLink>
        </div>
        <div className={styles.step}>
          <div className={collectionsComplete ? styles.stepNumberDone : styles.stepNumber}>4</div>
          <div className={styles.stepTitle}>{t('collections')}</div>
          <div className={styles.stepStatus}>{collectionsComplete ? t('complete') : collectionsStarted ? t('inProgress') : t('notStarted')}</div>
          <div className={styles.stepAmount}>
            {t('paidOf', { paid: flatsPaidCount, total: billableFlats.length })}
          </div>
          <ButtonLink href="/living/payments">{tm('payments')}</ButtonLink>
        </div>
      </div>

      </Section>

      <Section title={t('needsAttention')}>
      <div className={homeStyles.rowList}>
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
          <Empty icon="check" text={t('nothingOutstanding')} />
        )}
      </div>

      </Section>

      <Card title={t('statusFor', { month: formatMonthLabel(month, lang) })}>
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
        <ButtonLink href="/living/statements">{t('reviewStatement')}</ButtonLink>
      </Card>
      </Stack>
    </Kit>
  )
}
