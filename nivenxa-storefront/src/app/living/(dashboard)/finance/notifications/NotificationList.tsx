'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import s from '@/app/living/_ui/ui.module.scss'

export interface NoticeRow { source: 'notification' | 'fault'; id: string; flat_no: string | null; kind: string; title: string; body: string; created_at: string; read_at: string | null; acknowledged_at: string | null }
/** In-app notices only. Opening a notice marks it read; "Acknowledge" records that this person has seen and understood it. Nothing is sent outside the app. */
export default function NotificationList({ apartmentId, rows, manager }: { apartmentId: string; rows: NoticeRow[]; manager: boolean }) {
  const router = useRouter(); const { notify } = useToast(); const [busy, setBusy] = useState<string | null>(null)
  async function mark(n: NoticeRow, acknowledge: boolean) {
    setBusy(n.id); const r = await callFinance(`apartments/${apartmentId}/ops/notification/mark`, { source: n.source, id: n.id, acknowledge }); setBusy(null)
    if (r.ok) router.refresh(); else notify('bad', r.message)
  }
  async function generate() {
    setBusy('gen'); const r = await callFinance<{ bills: number; payments: number; overdue: number; reimbursements: number }>(`apartments/${apartmentId}/ops/notification/generate`, {}); setBusy(null)
    if (r.ok) { notify('ok', `Created ${r.data.bills + r.data.payments + r.data.overdue + r.data.reimbursements} notice(s).`); router.refresh() } else notify('bad', r.message)
  }
  return (
    <div>
      {manager ? <div className={s.actions}><button type="button" className={s.btnQuiet} disabled={busy === 'gen'} onClick={() => void generate()}>Create missing notices</button><span className={s.sub}>Bills, payments, overdue dues and reimbursements each produce one notice per flat. Running this twice creates nothing twice.</span></div> : null}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>{rows.map((n) => (
        <li key={`${n.source}-${n.id}`} style={{ padding: '0.75rem 0', borderBottom: '1px solid var(--nx-border)' }}>
          <div className={s.actions}><strong>{n.title}</strong>{n.flat_no ? <span className={s.sub}>Flat {n.flat_no}</span> : null}<span className={s.sub}>{String(n.created_at).slice(0, 10)}</span>
            {n.acknowledged_at ? <StatusBadge tone="ok">Acknowledged</StatusBadge> : n.read_at ? <StatusBadge tone="info">Read</StatusBadge> : <StatusBadge tone="warn">New</StatusBadge>}</div>
          <p style={{ margin: '0.25rem 0' }}>{n.body}</p>
          <div className={s.actions}>
            {!n.read_at && n.source === 'notification' ? <button type="button" className={s.btnQuiet} disabled={busy === n.id} onClick={() => void mark(n, false)}>Mark as read</button> : null}
            {!n.acknowledged_at ? <button type="button" className={s.btn} disabled={busy === n.id} onClick={() => void mark(n, true)}>Acknowledge</button> : null}
          </div>
        </li>))}</ul>
    </div>
  )
}
