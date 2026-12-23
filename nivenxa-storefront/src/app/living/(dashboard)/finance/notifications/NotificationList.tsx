'use client'
import { useDayOf } from '@/app/living/_ui/ZoneContext'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import { useLang } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { translator } from '@/app/living/_ui/i18n'
import { LEDGER } from '@/app/living/_ui/text/ledger'
import s from '@/app/living/_ui/ui.module.scss'

export interface NoticeRow { source: 'notification' | 'fault'; id: string; flat_no: string | null; kind: string; title: string; body: string; created_at: string; read_at: string | null; acknowledged_at: string | null }
/** In-app notices only. Opening a notice marks it read; "Acknowledge" records that this person has seen and understood it. Nothing is sent outside the app. */
export default function NotificationList({ apartmentId, rows, manager }: { apartmentId: string; rows: NoticeRow[]; manager: boolean }) {
  const on = useDayOf()
  const router = useRouter(); const { notify } = useToast(); const [busy, setBusy] = useState<string | null>(null)
  const t = translator(LEDGER, useLang()); const errText = useErrorText()
  async function mark(n: NoticeRow, acknowledge: boolean) {
    setBusy(n.id); const r = await callFinance(`apartments/${apartmentId}/ops/notification/mark`, { source: n.source, id: n.id, acknowledge }); setBusy(null)
    if (r.ok) router.refresh(); else notify('bad', errText(r))
  }
  async function generate() {
    setBusy('gen'); const r = await callFinance<{ bills: number; payments: number; overdue: number; reimbursements: number }>(`apartments/${apartmentId}/ops/notification/generate`, {}); setBusy(null)
    if (r.ok) { notify('ok', t('createdNotices', { n: r.data.bills + r.data.payments + r.data.overdue + r.data.reimbursements })); router.refresh() } else notify('bad', errText(r))
  }
  return (
    <div>
      {manager ? <div className={s.actions}><button type="button" className={s.btnQuiet} disabled={busy === 'gen'} onClick={() => void generate()}>{t('createMissing')}</button><span className={s.sub}>{t('createMissingHint')}</span></div> : null}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>{rows.map((n) => (
        <li key={`${n.source}-${n.id}`} style={{ padding: '0.75rem 0', borderBottom: '1px solid var(--nx-border)' }}>
          <div className={s.actions}><strong>{n.title}</strong>{n.flat_no ? <span className={s.sub}>{t('flat', { flat: n.flat_no })}</span> : null}<span className={s.sub}>{on(n.created_at)}</span>
            {n.acknowledged_at ? <StatusBadge tone="ok">{t('acknowledged')}</StatusBadge> : n.read_at ? <StatusBadge tone="info">{t('read')}</StatusBadge> : <StatusBadge tone="warn">{t('isNew')}</StatusBadge>}</div>
          <p style={{ margin: '0.25rem 0' }}>{n.body}</p>
          <div className={s.actions}>
            {!n.read_at && n.source === 'notification' ? <button type="button" className={s.btnQuiet} disabled={busy === n.id} onClick={() => void mark(n, false)}>{t('markAsRead')}</button> : null}
            {!n.acknowledged_at ? <button type="button" className={s.btn} disabled={busy === n.id} onClick={() => void mark(n, true)}>{t('acknowledge')}</button> : null}
          </div>
        </li>))}</ul>
    </div>
  )
}
