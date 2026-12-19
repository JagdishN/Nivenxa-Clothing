'use client'
import { isDeliberate, useConfirmFocus } from '@/app/living/_ui/modal'
import { useId, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { useT } from '@/app/living/_ui/LangContext'
import { GOV } from '@/app/living/_ui/text/govern'
import { COMMON } from '@/app/living/_ui/text/common'
import s from '@/app/living/_ui/ui.module.scss'

// Accepts a reviewer invitation. The code arrives in the link fragment (never sent to a server by the browser) or is typed in.
// The database checks the code's hash, its expiry, that the signed-in email is the invited one, and that the person is independent.
const onHash = (cb: () => void) => { window.addEventListener('hashchange', cb); return () => window.removeEventListener('hashchange', cb) }
const readHash = () => { try { return decodeURIComponent(window.location.hash.slice(1)) } catch { return '' } }
export default function AcceptReview({ apartmentId }: { apartmentId: string }) {
  const t = useT(GOV), c = useT(COMMON), errText = useErrorText(), router = useRouter(), uid = useId()
  const hash = useSyncExternalStore(onHash, readHash, () => '')
  const [typed, setTyped] = useState<string | null>(null), [confirming, setConfirming] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const cfBox = useConfirmFocus(confirming)   // CR-06: focus moves to the effect; Confirm needs its own deliberate press
  const [key] = useState(newIdempotencyKey)
  const token = typed ?? hash
  async function go() {
    setBusy(true); setErr('')
    const r = await callFinance(`apartments/${apartmentId}/ops/review/accept`, { token: token.trim() }, key)
    setBusy(false); setConfirming(false)
    if (!r.ok) { setErr(errText(r)); return }
    history.replaceState(null, '', window.location.pathname + window.location.search); router.refresh()
  }
  const id = `${uid}-tok`.replace(/[^a-z0-9-]/gi, '-')
  return (
    <form className={s.panel} aria-label={t('rvAccept')} onSubmit={(e) => { e.preventDefault(); if (!confirming) setConfirming(true) }}>
      <div className={s.field}><label htmlFor={id}>{t('rvToken')} {c('required')}</label><input id={id} className={s.input} autoComplete="off" value={token} onChange={(e) => { setTyped(e.target.value); setConfirming(false) }} /></div>
      {confirming ? <div className={s.confirmBox} ref={cfBox} tabIndex={-1} role="group" aria-labelledby={id + '-cf'}><p id={id + '-cf'} style={{ margin: 0 }}><strong>{c('confirmEffect')}</strong></p><p style={{ margin: '0.35rem 0 0' }}>{t('rvAcceptEffect')}</p></div> : null}
      <div className={s.actions}>
        <button type={confirming ? 'button' : 'submit'} className={s.btn} onClick={confirming ? (e) => { if (isDeliberate(e)) void go() } : undefined} disabled={busy || !token.trim()}>{busy ? c('working') : confirming ? c('confirmGo') : t('rvAccept')}</button>
        {confirming ? <button type="button" className={s.btnQuiet} onClick={() => setConfirming(false)}>{c('goBack')}</button> : null}
        {err ? <span role="alert" className={s.fieldError}>{err}</span> : null}
      </div>
    </form>
  )
}
