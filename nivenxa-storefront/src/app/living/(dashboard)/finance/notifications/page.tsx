import { requireMembership } from '@/lib/living/auth'
import { readView } from '@/lib/living/api/finance'
import { EmptyState, ErrorState, PageHeader } from '@/app/living/_ui/ui'
import NotificationList, { type NoticeRow } from './NotificationList'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'

// Notification centre: in-app notices for the signed-in person (a resident sees their own flat's notices; managers see all). No e-mail, SMS, WhatsApp or push message is sent from here.
export const dynamic = 'force-dynamic'
export default async function NotificationsPage() {
  const { supabase, apartment, membership } = await requireMembership()
  const manager = membership.role === 'admin' || membership.role === 'treasurer'
  const r = await readView(supabase, 'myNotifications', apartment.id, {}, { all: true, order: 'created_at' })
  if (!r.ok) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Notifications" /><ErrorState title="Notifications are not available for this apartment yet." /></div>
  const rows = (r.value as NoticeRow[]).slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  const unread = rows.filter((n) => !n.acknowledged_at).length
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title="Notifications" sub={unread ? `${unread} not yet acknowledged` : 'You are up to date'} />
      {rows.length === 0 && !manager ? <EmptyState title="No notifications yet" hint="Bills, payments and meter notices for your flat appear here." /> : <NotificationList apartmentId={apartment.id} rows={rows} manager={manager} />}
    </div>
  )
}
