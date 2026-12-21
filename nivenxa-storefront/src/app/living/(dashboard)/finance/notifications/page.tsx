import { requireMembership } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { translator } from '@/app/living/_ui/i18n'
import { LEDGER } from '@/app/living/_ui/text/ledger'
import { readView } from '@/lib/living/api/finance'
import { EmptyState, ErrorState, PageHeader } from '@/app/living/_ui/ui'
import NotificationList, { type NoticeRow } from './NotificationList'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Notification centre: in-app notices for the signed-in person (a resident sees their own flat's notices; managers see all). No e-mail, SMS, WhatsApp or push message is sent from here.
export const dynamic = 'force-dynamic'
export default async function NotificationsPage() {
  const [{ supabase, apartment, membership }, lang] = await Promise.all([requireMembership(), getLang()])
  const t = translator(LEDGER, lang)
  const manager = membership.role === 'admin' || membership.role === 'treasurer'
  const r = await readView(supabase, 'myNotifications', apartment.id, {}, { all: true, order: 'created_at' })
  if (!r.ok) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={navTitle(lang, 'notifications')} /><ErrorState title={t('notificationsUnavailable')} /></div>
  const rows = (r.value as NoticeRow[]).slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  const unread = rows.filter((n) => !n.acknowledged_at).length
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={navTitle(lang, 'notifications')} sub={unread ? t('notYetAcknowledged', { n: unread }) : t('upToDate')} />
      {rows.length === 0 && !manager ? <EmptyState title={t('noNotifications')} hint={t('noNotificationsHint')} /> : <NotificationList apartmentId={apartment.id} rows={rows} manager={manager} />}
    </div>
  )
}
