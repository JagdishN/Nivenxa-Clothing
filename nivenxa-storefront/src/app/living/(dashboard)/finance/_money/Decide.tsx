'use client'
import { useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import { isDeliberate, useConfirmFocus } from '@/app/living/_ui/modal'
import { callFinance } from '@/lib/living/api/clientFinance'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { useToast } from '@/app/living/_ui/Toast'
import { useT } from '@/app/living/_ui/LangContext'
import { buttonClass } from '@/app/living/_ui/Button'
import { panelStyles, usePanel } from '@/app/living/_ui/SidePanel'
import { StatusBadge } from '@/app/living/_ui/ui'
import { COMMON } from '@/app/living/_ui/text/common'
import s from '@/app/living/_ui/ui.module.scss'

/**
 * "Your decision" in a side panel (Prompt P, 23 Dec): a note, then Reject and Approve side by side at the bottom. It sends exactly what the two forms it replaces sent: the fixed
 * values, `approve` true or false, and the note when one is written, to the same address. Like them it shows what will happen and waits for a deliberate Confirm.
 */
export default function Decide({ path, fixed, effect, labels }: { path: string; fixed: Record<string, unknown>; effect: string; labels: { note: string; approve: string; reject: string } }) {
  const router = useRouter(), { notify } = useToast(), t = useT(COMMON), errText = useErrorText(), panel = usePanel(), id = useId()
  const [note, setNote] = useState(''), [choice, setChoice] = useState<'approve' | 'reject' | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const cfBox = useConfirmFocus(choice !== null)
  async function go(approve: boolean) {
    setBusy(true); setErr('')
    const r = await callFinance(path, { ...fixed, approve, ...(note.trim() ? { note } : {}) })
    setBusy(false); setChoice(null)
    if (r.ok) { notify('ok', t('savedToast', { what: approve ? labels.approve : labels.reject })); setNote(''); panel?.close(); router.refresh() } else { const m = errText(r); setErr(m); notify('bad', m) }
  }
  return (
    <form className={panel ? panelStyles.form : undefined} onSubmit={(e) => e.preventDefault()} aria-label={`${labels.approve} / ${labels.reject}`}>
      <div className={s.field}><label htmlFor={`${id}-n`}>{labels.note}</label><input id={`${id}-n`} className={s.input} value={note} onChange={(e) => { setNote(e.target.value); setChoice(null) }} /></div>
      {choice ? <div className={s.confirmBox} ref={cfBox} tabIndex={-1} role="group" aria-labelledby={`${id}-cf`}><p id={`${id}-cf`} style={{ margin: 0 }}><strong>{t('confirmEffect')}</strong></p><p style={{ margin: '0.35rem 0 0' }}>{effect}</p></div> : null}
      {err ? <span role="status"><StatusBadge tone="bad">{err}</StatusBadge></span> : null}
      <div className={panel ? panelStyles.foot : s.actions}>
        {choice ? <>
          <button type="button" className={buttonClass('secondary')} onClick={() => setChoice(null)}>{t('goBack')}</button>
          <button type="button" className={buttonClass(choice === 'reject' ? 'danger' : 'primary')} disabled={busy} onClick={(e) => { if (isDeliberate(e)) void go(choice === 'approve') }}>{busy ? t('working') : t('confirmGo')}</button>
        </> : <>
          <button type="button" className={buttonClass('danger')} onClick={() => setChoice('reject')}>{labels.reject}</button>
          <button type="button" className={buttonClass('primary')} onClick={() => setChoice('approve')}>{labels.approve}</button>
        </>}
      </div>
    </form>
  )
}
