'use client'
import { buttonClass } from '@/app/living/_ui/Button'
import { holdWhileBusy, isDeliberate, openModal } from '@/app/living/_ui/modal'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance } from '@/lib/living/api/clientFinance'
import { useToast } from '@/app/living/_ui/Toast'
import s from '@/app/living/_ui/ui.module.scss'
import { useT } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { EXPENSE } from '@/app/living/_ui/text/expenses'

/** Correct a recognised expense: the original is voided (its ledger entry reversed) and a replacement DRAFT is created, both on the record with the reason. Refused while payments or billed recovery exist. */
export default function ExpenseCorrection({ apartmentId, expenseId, amount, description }: { apartmentId: string; expenseId: string; amount: number; description: string }) {
  const router = useRouter(); const { notify } = useToast(); const t = useT(EXPENSE), errText = useErrorText()
  const [reason, setReason] = useState(''), [newAmount, setNewAmount] = useState(String(amount)), [newDesc, setNewDesc] = useState(description), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const dlg = useRef<HTMLDialogElement>(null)
  async function go() {
    const a = Number(newAmount)
    if (!(a > 0)) { setErr(t('e_amount')); return }
    setBusy(true); setErr(null)
    const body: Record<string, unknown> = { expenseId, reason: reason.trim() }
    if (a !== amount) body.amount = a
    if (newDesc.trim() && newDesc.trim() !== description) body.description = newDesc.trim()
    const r = await callFinance(`apartments/${apartmentId}/ops/expense/correct`, body); setBusy(false)
    if (r.ok) { dlg.current?.close(); notify('ok', t('corrected')); router.refresh() } else { const m = errText(r); setErr(m); notify('bad', m) }
  }
  return (
    <>
      <button type="button" className={buttonClass('secondary')} aria-haspopup="dialog" onClick={() => { setErr(null); openModal(dlg.current) }}>{t('correct')}</button>
      <dialog ref={dlg} className={s.dialog} aria-labelledby={`cor-${expenseId}`} onCancel={holdWhileBusy(busy)}>
        <h2 id={`cor-${expenseId}`}>{t('correct')}</h2>
        <p className={s.sub}>{t('correctLead')}</p>
        <div className={s.field}><label htmlFor={`cor-amt-${expenseId}`}>{t('correctedAmount')}</label><input id={`cor-amt-${expenseId}`} data-initial-focus className={s.input} inputMode="decimal" value={newAmount} onChange={(e) => setNewAmount(e.target.value)} /></div>
        <div className={s.field}><label htmlFor={`cor-desc-${expenseId}`}>{t('description')}</label><input id={`cor-desc-${expenseId}`} className={s.input} value={newDesc} onChange={(e) => setNewDesc(e.target.value)} /></div>
        <div className={s.field}><label htmlFor={`cor-why-${expenseId}`}>{t('correctReason')}</label><textarea id={`cor-why-${expenseId}`} className={s.textarea} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        {err ? <p className={s.fieldError} role="alert">{err}</p> : null}
        <div className={s.actions}><button type="button" className={buttonClass('secondary')} onClick={() => dlg.current?.close()}>{t('cancel')}</button><button type="button" className={buttonClass('primary')} disabled={busy || reason.trim().length < 3} onClick={(e) => { if (isDeliberate(e)) void go() }}>{t('correctBtn')}</button></div>
      </dialog>
    </>
  )
}
