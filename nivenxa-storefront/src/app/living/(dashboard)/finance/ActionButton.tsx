'use client'
import { isDeliberate, openModal } from '@/app/living/_ui/modal'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { useId, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import { useT } from '@/app/living/_ui/LangContext'
import { useButtonClass } from '@/app/living/_ui/Kit'
import { COMMON } from '@/app/living/_ui/text/common'
import s from '@/app/living/_ui/ui.module.scss'
import k from '@/app/living/_ui/Kit.module.scss'

/** One-click operation (calculate, prepare, publish, close). Money-posting actions pass a key so a retry cannot post twice. A confirmation uses a real dialog (window.confirm is unreliable in this app).
 *  CR-06: focus starts on Cancel; a double click cannot confirm; while the request runs the button is aria-disabled (not disabled), so the focus the dialog returns
 *  to it is kept. */
export default function ActionButton({ path, label, body = {}, needsKey = false, quiet = false, confirm, danger = false, link = false, toggle }: { path: string; label: string; body?: Record<string, unknown>; needsKey?: boolean; quiet?: boolean; confirm?: string; danger?: boolean; /** drawn as a link, for an action in a row; its confirmation stays the same */ link?: boolean
  /** drawn as an on/off switch (a facility in Setup and facilities): `on` is what is recorded and `name` what it switches; a press asks first exactly as the button did (`confirm`), then does the same call */ toggle?: { on: boolean; name: string } }) {
  const router = useRouter(); const { notify } = useToast(); const [busy, setBusy] = useState(false), [res, setRes] = useState<{ ok: boolean; message: string } | null>(null); const [key] = useState(newIdempotencyKey)
  const dlg = useRef<HTMLDialogElement>(null); const dlgId = useId(); const t = useT(COMMON); const errText = useErrorText(), btn = useButtonClass()
  async function go() {
    dlg.current?.close(); setBusy(true); setRes(null); const r = await callFinance(path, body, needsKey ? key : undefined); setBusy(false)
    if (r.ok) { notify('ok', t('doneToast', { what: label })); setRes({ ok: true, message: t('done') }); router.refresh() } else { const m = errText(r); notify('bad', m); setRes({ ok: false, message: m }) }
  }
  return (
    <span>
      {toggle
        ? <button type="button" role="switch" aria-checked={toggle.on} aria-label={toggle.name} title={label} className={`${k.switch} ${k.quiet}`} aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => { if (busy) return; if (confirm) openModal(dlg.current); else void go() }}><span className={k.track} aria-hidden="true" /></button>
        : <button type="button" className={btn(link ? 'text' : quiet ? 'secondary' : danger ? 'danger' : 'primary')} aria-disabled={busy || undefined} aria-haspopup={confirm ? 'dialog' : undefined} onClick={() => { if (busy) return; if (confirm) openModal(dlg.current); else void go() }}>{busy ? t('working') : label}</button>}
      {res ? <span role="status"> <StatusBadge tone={res.ok ? 'ok' : 'bad'}>{res.message}</StatusBadge></span> : null}
      {confirm ? <dialog ref={dlg} className={s.dialog} role="alertdialog" aria-label={label} aria-describedby={dlgId}><p id={dlgId}>{confirm}</p><div className={s.actions}><button type="button" className={btn('secondary')} data-initial-focus onClick={() => dlg.current?.close()}>{t('cancel')}</button><button type="button" className={btn(danger ? 'danger' : 'primary')} onClick={(e) => { if (isDeliberate(e)) void go() }}>{label}</button></div></dialog> : null}
    </span>
  )
}
