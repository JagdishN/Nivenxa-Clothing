'use client'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, uploadFinanceFile } from '@/lib/living/api/clientFinance'
import { useToast } from '@/app/living/_ui/Toast'
import s from '@/app/living/_ui/ui.module.scss'

export interface DocumentRow { document_id: string; expense_id: string; storage_path: string; mime_type: string; bytes: number | string; added_at: string }
const MAX_BYTES = 5 * 1024 * 1024
const label = (path: string) => path.split('/').pop()!.slice(37)

/** Supporting documents of one expense: download, attach more, remove (recorded with a reason; the stored object is kept for audit). Access is decided by the database and the storage policy. */
export default function ExpenseDocuments({ apartmentId, expenseId, docs, canEdit }: { apartmentId: string; expenseId: string; docs: DocumentRow[]; canEdit: boolean }) {
  const router = useRouter(); const { notify } = useToast()
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [target, setTarget] = useState<DocumentRow | null>(null), [reason, setReason] = useState('')
  const dlg = useRef<HTMLDialogElement>(null)
  async function add(files: FileList | null) {
    const list = Array.from(files ?? []); if (list.length === 0) return
    setErr(null); setBusy(true)
    let okCount = 0
    for (const file of list) {
      if (file.size > MAX_BYTES) { setErr(`${file.name} is larger than 5 MB.`); continue }
      const r = await uploadFinanceFile(`apartments/${apartmentId}/expenses/${expenseId}/documents`, file)
      if (r.ok) okCount++; else { setErr(`${file.name}: ${r.message}`); notify('bad', `${file.name}: ${r.message}`) }
    }
    setBusy(false)
    if (okCount > 0) { notify('ok', `${okCount} document${okCount === 1 ? '' : 's'} attached.`); router.refresh() }
  }
  async function remove() {
    if (!target) return
    setBusy(true); const r = await callFinance(`apartments/${apartmentId}/ops/expense/remove-document`, { documentId: target.document_id, reason }); setBusy(false)
    if (r.ok) { dlg.current?.close(); notify('ok', 'Document removed. The removal is recorded.'); setTarget(null); setReason(''); router.refresh() } else { setErr(r.message); notify('bad', r.message) }
  }
  return (
    <div>
      <h3 style={{ marginBottom: '0.25rem' }}>Supporting documents</h3>
      {docs.length === 0 ? <p className={s.sub}>No documents attached.</p> : (
        <ul style={{ paddingLeft: '1.1rem', margin: 0 }}>{docs.map((d) => (
          <li key={d.document_id} className={s.fileRow}>
            <a href={`/api/v1/living/finance/apartments/${apartmentId}/expenses/${expenseId}/documents/${d.document_id}`} download>{label(d.storage_path)}</a>
            <span className={s.sub}>{d.mime_type.replace('application/', '').replace('image/', '').toUpperCase()} · {Math.ceil(Number(d.bytes) / 1024)} KB · {d.added_at.slice(0, 10)}</span>
            {canEdit ? <button type="button" className={s.btnQuiet} onClick={() => { setTarget(d); setReason(''); dlg.current?.showModal() }} aria-label={`Remove ${label(d.storage_path)}`}>Remove</button> : null}
          </li>))}</ul>)}
      {canEdit ? <div className={s.field} style={{ marginTop: '0.5rem' }}><label htmlFor={`add-doc-${expenseId}`}>Attach a document</label><input id={`add-doc-${expenseId}`} className={s.input} type="file" multiple accept="application/pdf,image/jpeg,image/png" disabled={busy} onChange={(e) => { void add(e.target.files); e.target.value = '' }} /><span className={s.sub}>PDF, JPEG or PNG, up to 5 MB.</span></div> : null}
      {err ? <p className={s.fieldError} role="alert">{err}</p> : null}
      <dialog ref={dlg} className={s.dialog} aria-labelledby={`rm-doc-${expenseId}`}>
        <h2 id={`rm-doc-${expenseId}`}>Remove this document?</h2><p>It stops being listed and can no longer be opened. The removal and your reason are kept in the audit record.</p>
        <div className={s.field}><label htmlFor={`rm-reason-${expenseId}`}>Reason (3 to 300 characters)</label><textarea id={`rm-reason-${expenseId}`} className={s.textarea} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <div className={s.actions}><button type="button" className={s.btnQuiet} onClick={() => dlg.current?.close()}>Cancel</button><button type="button" className={s.btnDanger} disabled={busy || reason.trim().length < 3} onClick={() => void remove()}>Remove</button></div>
      </dialog>
    </div>
  )
}
