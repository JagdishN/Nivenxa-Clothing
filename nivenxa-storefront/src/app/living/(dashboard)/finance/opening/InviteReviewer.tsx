'use client'
import { isDeliberate, useConfirmFocus } from '@/app/living/_ui/modal'
import { useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { useT } from '@/app/living/_ui/LangContext'
import { GOV } from '@/app/living/_ui/text/govern'
import { COMMON } from '@/app/living/_ui/text/common'
import s from '@/app/living/_ui/ui.module.scss'

// Invites an independent reviewer (opening/invite-reviewer). The database returns a one-time code and stores only its hash, so the link is shown here once.
// The code travels in the link fragment (after #), so it never reaches a server log. NIVENXA sends nothing: the administrator copies the link and gives it to the reviewer themselves (outbound notifications are not authorised).
export default function InviteReviewer({ path, batchId, apartmentId }: { path: string; batchId: string; apartmentId: string }) {
  const t = useT(GOV), c = useT(COMMON), errText = useErrorText(), router = useRouter(), uid = useId()
  const [v, setV] = useState({ name: '', capacity: '', email: '', days: '14', authorisedBy: '', independent: false })
  const [confirming, setConfirming] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [link, setLink] = useState(''), [copied, setCopied] = useState(false)
  const cfBox = useConfirmFocus(confirming)   // CR-06: focus moves to the effect; Confirm needs its own deliberate press
  const [key] = useState(newIdempotencyKey)
  const upd = (x: Partial<typeof v>) => { setV({ ...v, ...x }); setConfirming(false) }
  async function go() {
    setBusy(true); setErr('')
    const r = await callFinance<{ token?: string }>(path, { batchId, name: v.name, capacity: v.capacity, email: v.email, days: Number(v.days || 14), authorisedBy: v.authorisedBy, independent: v.independent }, key)
    setBusy(false); setConfirming(false)
    if (!r.ok) { setErr(errText(r)); return }
    const token = r.data && typeof r.data === 'object' ? String((r.data as Record<string, unknown>).token ?? '') : ''
    setLink(token ? `${window.location.origin}/living/review?a=${apartmentId}#${encodeURIComponent(token)}` : ''); router.refresh()
  }
  if (link) return <div className={s.confirmBox} role="status">
    <p style={{ margin: 0 }}><strong>{t('tokenOnce')}</strong></p>
    <p style={{ wordBreak: 'break-all' }}><code>{link}</code></p>
    <button type="button" className={s.btn} onClick={() => { void navigator.clipboard?.writeText(link).then(() => setCopied(true)) }}>{copied ? t('copied') : t('copy')}</button>
  </div>
  const id = (n: string) => `${uid}-${n}`.replace(/[^a-z0-9-]/gi, '-')
  return (
    <form aria-label={t('invite')} onSubmit={(e) => { e.preventDefault(); if (!confirming) setConfirming(true) }}>
      <div className={s.field}><label htmlFor={id('n')}>{t('revName')} {c('required')}</label><input id={id('n')} className={s.input} value={v.name} onChange={(e) => upd({ name: e.target.value })} /></div>
      <div className={s.field}><label htmlFor={id('c')}>{t('capacity')} {c('required')}</label>
        <select id={id('c')} className={s.select} value={v.capacity} onChange={(e) => upd({ capacity: e.target.value })}><option value="">{c('choose')}</option>{(['owner', 'accountant', 'representative'] as const).map((x) => <option key={x} value={x}>{t(`cap_${x}`)}</option>)}</select></div>
      <div className={s.field}><label htmlFor={id('e')}>{t('email')} {c('required')}</label><input id={id('e')} className={s.input} type="email" autoComplete="off" value={v.email} onChange={(e) => upd({ email: e.target.value })} /></div>
      <div className={s.field}><label htmlFor={id('d')}>{t('days')}</label><input id={id('d')} className={s.input} inputMode="numeric" value={v.days} onChange={(e) => upd({ days: e.target.value })} /></div>
      <div className={s.field}><label htmlFor={id('a')}>{t('authorisedBy')} {c('required')}</label><input id={id('a')} className={s.input} value={v.authorisedBy} onChange={(e) => upd({ authorisedBy: e.target.value })} /></div>
      <div className={s.field}><label htmlFor={id('i')} className={s.check}><input id={id('i')} type="checkbox" checked={v.independent} onChange={(e) => upd({ independent: e.target.checked })} /> {t('independent')}</label></div>
      {confirming ? <div className={s.confirmBox} ref={cfBox} tabIndex={-1} role="group" aria-labelledby={id('cf')}><p id={id('cf')} style={{ margin: 0 }}><strong>{c('confirmEffect')}</strong></p><p style={{ margin: '0.35rem 0 0' }}>{t('inviteEffect', { name: v.name, email: v.email })}</p></div> : null}
      <div className={s.actions}>
        <button type={confirming ? 'button' : 'submit'} className={s.btn} onClick={confirming ? (e) => { if (isDeliberate(e)) void go() } : undefined} disabled={busy}>{busy ? c('working') : confirming ? c('confirmGo') : t('invite')}</button>
        {confirming ? <button type="button" className={s.btnQuiet} onClick={() => setConfirming(false)}>{c('goBack')}</button> : null}
        {err ? <span role="alert" className={s.fieldError}>{err}</span> : null}
      </div>
    </form>
  )
}
