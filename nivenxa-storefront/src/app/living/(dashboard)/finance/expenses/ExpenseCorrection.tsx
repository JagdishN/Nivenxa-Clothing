'use client'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance } from '@/lib/living/api/clientFinance'
import { useToast } from '@/app/living/_ui/Toast'
import s from '@/app/living/_ui/ui.module.scss'

/** Correct a recognised expense: the original is voided (its ledger entry reversed) and a replacement DRAFT is created, both on the record with the reason. Refused while payments or billed recovery exist. */
export default function ExpenseCorrection({ apartmentId, expenseId, amount, description }: { apartmentId: string; expenseId: string; amount: number; description: string }) {
  const router = useRouter(); const { notify } = useToast()
  const [reason, setReason] = useState(''), [newAmount, setNewAmount] = useState(String(amount)), [newDesc, setNewDesc] = useState(description), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const dlg = useRef<HTMLDialogElement>(null)
  async function go() {
    const a = Number(newAmount)
    if (!(a > 0)) { setErr('Enter an amount greater than zero.'); return }
    setBusy(true); setErr(null)
    const body: Record<string, unknown> = { expenseId, reason: reason.trim() }
    if (a !== amount) body.amount = a
    if (newDesc.trim() && newDesc.trim() !== description) body.description = newDesc.trim()
    const r = await callFinance(`apartments/${apartmentId}/ops/expense/correct`, body); setBusy(false)
    if (r.ok) { dlg.current?.close(); notify('ok', 'Expense corrected. The original is voided and a replacement draft was created.'); router.refresh() } else { setErr(r.message); notify('bad', r.message) }
  }
  return (
    <>
      <button type="button" className={s.btnQuiet} onClick={() => { setErr(null); dlg.current?.showModal() }}>Correct this expense</button>
      <dialog ref={dlg} className={s.dialog} aria-labelledby={`cor-${expenseId}`}>
        <h2 id={`cor-${expenseId}`}>Correct this expense</h2>
        <p className={s.sub}>The original is voided and a new draft is created with your corrections. It then goes through approval again. Payments and billed recovery must be reversed first.</p>
        <div className={s.field}><label htmlFor={`cor-amt-${expenseId}`}>Corrected amount</label><input id={`cor-amt-${expenseId}`} className={s.input} inputMode="decimal" value={newAmount} onChange={(e) => setNewAmount(e.target.value)} /></div>
        <div className={s.field}><label htmlFor={`cor-desc-${expenseId}`}>Description</label><input id={`cor-desc-${expenseId}`} className={s.input} value={newDesc} onChange={(e) => setNewDesc(e.target.value)} /></div>
        <div className={s.field}><label htmlFor={`cor-why-${expenseId}`}>Reason for the correction (required)</label><textarea id={`cor-why-${expenseId}`} className={s.textarea} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        {err ? <p className={s.fieldError} role="alert">{err}</p> : null}
        <div className={s.actions}><button type="button" className={s.btnQuiet} onClick={() => dlg.current?.close()}>Cancel</button><button type="button" className={s.btn} disabled={busy || reason.trim().length < 3} onClick={() => void go()}>Void and create replacement</button></div>
      </dialog>
    </>
  )
}
