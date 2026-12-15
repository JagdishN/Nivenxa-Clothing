'use client'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import { useT } from '@/app/living/_ui/LangContext'
import { COMMON } from '@/app/living/_ui/text/common'
import s from '@/app/living/_ui/ui.module.scss'

/** One-click operation (calculate, prepare, publish, close). Money-posting actions pass a key so a retry cannot post twice. A confirmation uses a real dialog (window.confirm is unreliable in this app). */
export default function ActionButton({ path, label, body = {}, needsKey = false, quiet = false, confirm }: { path: string; label: string; body?: Record<string, unknown>; needsKey?: boolean; quiet?: boolean; confirm?: string }) {
  const router = useRouter(); const { notify } = useToast(); const [busy, setBusy] = useState(false), [res, setRes] = useState<{ ok: boolean; message: string } | null>(null); const [key] = useState(newIdempotencyKey)
  const dlg = useRef<HTMLDialogElement>(null); const t = useT(COMMON); const errText = useErrorText()
  async function go() {
    dlg.current?.close(); setBusy(true); setRes(null); const r = await callFinance(path, body, needsKey ? key : undefined); setBusy(false)
    if (r.ok) { notify('ok', t('doneToast', { what: label })); setRes({ ok: true, message: t('done') }); router.refresh() } else { const m = errText(r); notify('bad', m); setRes({ ok: false, message: m }) }
  }
  return (
    <span>
      <button type="button" className={quiet ? s.btnQuiet : s.btn} disabled={busy} onClick={() => (confirm ? dlg.current?.showModal() : void go())}>{busy ? t('working') : label}</button>
      {res ? <span role="status"> <StatusBadge tone={res.ok ? 'ok' : 'bad'}>{res.message}</StatusBadge></span> : null}
      {confirm ? <dialog ref={dlg} className={s.dialog} aria-label={label}><p>{confirm}</p><div className={s.actions}><button type="button" className={s.btnQuiet} onClick={() => dlg.current?.close()}>{t('cancel')}</button><button type="button" className={s.btn} onClick={() => void go()}>{label}</button></div></dialog> : null}
    </span>
  )
}
