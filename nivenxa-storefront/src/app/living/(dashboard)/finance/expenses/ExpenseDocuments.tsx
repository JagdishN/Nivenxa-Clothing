'use client'
import { useButtonClass } from '@/app/living/_ui/Kit'
import { useDayOf } from '@/app/living/_ui/ZoneContext'
import { holdWhileBusy, isDeliberate, openModal } from '@/app/living/_ui/modal'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, uploadFinanceFile } from '@/lib/living/api/clientFinance'
import { useToast } from '@/app/living/_ui/Toast'
import s from '@/app/living/_ui/ui.module.scss'
import { useT } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { EXPENSE } from '@/app/living/_ui/text/expenses'

export interface DocumentRow { document_id: string; expense_id: string; storage_path: string; mime_type: string; bytes: number | string; added_at: string }
const MAX_BYTES = 5 * 1024 * 1024
const label = (path: string) => path.split('/').pop()!.slice(37)

/** Supporting documents of one expense: download, attach more, remove (recorded with a reason; the stored object is kept for audit). Access is decided by the database and the storage policy. */
export default function ExpenseDocuments({ apartmentId, expenseId, docs, canEdit }: { apartmentId: string; expenseId: string; docs: DocumentRow[]; canEdit: boolean }) {
  const router = useRouter(); const { notify } = useToast(); const on = useDayOf(), t = useT(EXPENSE), errText = useErrorText()
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [target, setTarget] = useState<DocumentRow | null>(null), [reason, setReason] = useState('')
  const dlg = useRef<HTMLDialogElement>(null)
  const buttonClass = useButtonClass()   // the new look inside Expenses; My claims keeps its own until it is redesigned
  async function add(files: FileList | null) {
    const list = Array.from(files ?? []); if (list.length === 0) return
    setErr(null); setBusy(true)
    let okCount = 0
    for (const file of list) {
      if (file.size > MAX_BYTES) { setErr(t('tooBig', { name: file.name })); continue }
      const r = await uploadFinanceFile(`apartments/${apartmentId}/expenses/${expenseId}/documents`, file)
      if (r.ok) okCount++; else { const m = `${file.name}: ${errText(r)}`; setErr(m); notify('bad', m) }
    }
    setBusy(false)
    if (okCount > 0) { notify('ok', okCount === 1 ? t('docsAttached1') : t('docsAttached', { n: okCount })); router.refresh() }
  }
  async function remove() {
    if (!target) return
    setBusy(true); const r = await callFinance(`apartments/${apartmentId}/ops/expense/remove-document`, { documentId: target.document_id, reason }); setBusy(false)
    if (r.ok) { dlg.current?.close(); notify('ok', t('docRemoved')); setTarget(null); setReason(''); router.refresh() } else { const m = errText(r); setErr(m); notify('bad', m) }
  }
  return (
    <div>
      <h3 style={{ marginBottom: '0.25rem' }}>{t('supportingDocs')}</h3>
      {docs.length === 0 ? <p className={s.sub}>{t('noDocs')}</p> : (
        <ul style={{ paddingLeft: '1.1rem', margin: 0 }}>{docs.map((d) => (
          <li key={d.document_id} className={s.fileRow}>
            <a href={`/api/v1/living/finance/apartments/${apartmentId}/expenses/${expenseId}/documents/${d.document_id}`} download>{label(d.storage_path)}</a>
            <span className={s.sub}>{d.mime_type.replace('application/', '').replace('image/', '').toUpperCase()} · {Math.ceil(Number(d.bytes) / 1024)} KB · {on(d.added_at)}</span>
            {canEdit ? <button type="button" className={buttonClass('secondary')} aria-haspopup="dialog" onClick={() => { setTarget(d); setReason(''); openModal(dlg.current) }} aria-label={t('removeName', { name: label(d.storage_path) })}>{t('remove')}</button> : null}
          </li>))}</ul>)}
      {canEdit ? <div className={s.field} style={{ marginTop: '0.5rem' }}><label htmlFor={`add-doc-${expenseId}`}>{t('attach')}</label><input id={`add-doc-${expenseId}`} className={s.input} type="file" multiple accept="application/pdf,image/jpeg,image/png" disabled={busy} onChange={(e) => { void add(e.target.files); e.target.value = '' }} /><span className={s.sub}>{t('docHint1')}</span></div> : null}
      {err ? <p className={s.fieldError} role="alert">{err}</p> : null}
      <dialog ref={dlg} className={s.dialog} role="alertdialog" aria-labelledby={`rm-doc-${expenseId}`} aria-describedby={`rm-lead-${expenseId}`} onCancel={holdWhileBusy(busy)}>
        <h2 id={`rm-doc-${expenseId}`}>{t('removeDocTitle')}</h2><p id={`rm-lead-${expenseId}`}>{t('removeDocLead')}</p>
        <div className={s.field}><label htmlFor={`rm-reason-${expenseId}`}>{t('reason300')}</label><textarea id={`rm-reason-${expenseId}`} data-initial-focus className={s.textarea} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <div className={s.actions}><button type="button" className={buttonClass('secondary')} onClick={() => dlg.current?.close()}>{t('cancel')}</button><button type="button" className={buttonClass('danger')} disabled={busy || reason.trim().length < 3} onClick={(e) => { if (isDeliberate(e)) void remove() }}>{t('remove')}</button></div>
      </dialog>
    </div>
  )
}
