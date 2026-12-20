import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { getApartmentRegion } from '@/lib/living/region'
import { getApartmentToday } from '@/lib/living/today'
import { formatActivityTimestamp, formatCurrency } from '@/lib/living/format'
import { getLang } from '@/lib/living/i18n'
import { getRecentActivity, type ActivityEntry } from '@/lib/living/queries'
import { translator, type T } from '@/app/living/_ui/i18n'
import { LEDGER } from '@/app/living/_ui/text/ledger'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'

type Filter = 'all' | 'payments' | 'expenses'
type Tr = T<typeof LEDGER>

function filterHref(filter: Filter): string {
  return `/living/activity?filter=${filter}`
}

/** Overview's "View All Activity" destination — the same payments+expenses union getRecentActivity feeds there, uncapped and filterable. */
export default async function LivingActivityPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const { filter: filterParam } = await searchParams
  const filter: Filter = filterParam === 'payments' || filterParam === 'expenses' ? filterParam : 'all'

  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang()])
  const today = await getApartmentToday(supabase, apartment.id), { zone } = await getApartmentRegion(supabase, apartment.id, today)
  const t = translator(LEDGER, lang)
  const activity = await getRecentActivity(supabase, apartment.id, 200)
  const visible = activity.filter((entry) => filter === 'all' || (filter === 'payments' ? entry.kind === 'payment' : entry.kind === 'expense'))

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {t('activity')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.25rem' }}>{t('activityIntro')}</p>

      <nav aria-label={t('activityFilter')} className={theme.filterBar}>
        <Link href={filterHref('all')} aria-current={filter === 'all' ? 'page' : undefined} className={filter === 'all' ? theme.filterChipActive : theme.filterChip}>
          {t('filterAll')}
        </Link>
        <Link href={filterHref('payments')} aria-current={filter === 'payments' ? 'page' : undefined} className={filter === 'payments' ? theme.filterChipActive : theme.filterChip}>
          {t('filterPayments')}
        </Link>
        <Link href={filterHref('expenses')} aria-current={filter === 'expenses' ? 'page' : undefined} className={filter === 'expenses' ? theme.filterChipActive : theme.filterChip}>
          {t('filterExpenses')}
        </Link>
      </nav>

      <div className={theme.card}>
        {visible.length === 0 && <p className={theme.muted}>{t('noActivity')}</p>}
        {visible.map((entry, i) => (
          <div key={i} className={homeStyles.activityEntry}>
            <div className={homeStyles.activityTop}>
              <span>{activityTitle(entry, t)}</span>
              <span>{formatCurrency(entry.amount)}</span>
            </div>
            <div className={homeStyles.activityTime}>{formatActivityTimestamp(entry.createdAt, lang, zone, today)}</div>
          </div>
        ))}
      </div>
    </>
  )
}

function activityTitle(entry: ActivityEntry, t: Tr): string {
  if (entry.kind === 'payment') return t('paymentReceivedFlat', { flat: entry.flatNo })
  return t('expenseAdded', { what: entry.category ?? entry.description })
}
