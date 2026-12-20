'use client'
import { useDayOf } from '@/app/living/_ui/ZoneContext'
import { openModal } from '@/app/living/_ui/modal'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, uploadFinanceFile } from '@/lib/living/api/clientFinance'
import { EmptyState, Money, Notice, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import { useT, useLang } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { CLAIMS } from '@/app/living/_ui/text/claims'
import { COMMON } from '@/app/living/_ui/text/common'
import { expenseCategoryName } from '@/lib/living/messages'
import { formatCurrency } from '@/lib/living/format'
import ExpenseDocuments, { type DocumentRow } from '../expenses/ExpenseDocuments'
import s from '@/app/living/_ui/ui.module.scss'

// The resident's claims: the list, a new claim (saved as a draft with its bill or receipt, then submitted), and each claim's details: its history, documents, what has been
// paid back and what is still owed. A returned claim opens for correction and is submitted again as the same claim. Every change is one call to the expense API; the
// database decides what the caller may do and refuses anything else, so nothing here is a permission check.
export interface ClaimRow {
  expense_id: string; flat_id: string; flat_no: string; category_code: string; vendor_name: string | null; description: string; amount: number | string; expense_date: string
  status: string; claim_round: number; under_review: boolean; previous_claim_id: string | null; returned_reason: string | null; rejected_reason: string | null
  made_by_me: boolean; documents: number; reimbursed: number | string; adjusted_against_bills: number | string; outstanding: number | string; recognised_at: string | null
}
export interface SettlementRow { settlement_id: string; expense_id: string; kind: string; amount: number | string; paid_date: string; status: string }
export interface ClaimEventRow { event_id: number; expense_id: string; round: number; action: string; reason: string | null; at: string }
type TC = ReturnType<typeof useT<typeof CLAIMS>>
const TONE: Record<string, Tone> = { draft: 'neutral', submitted: 'warn', returned: 'warn', approved: 'info', recognised: 'ok', rejected: 'bad', voided: 'bad' }
const STATES = ['draft', 'submitted', 'returned', 'approved', 'recognised', 'rejected', 'voided'] as const
const stateText = (t: TC, st: string) => ((STATES as readonly string[]).includes(st) ? t(`s_${st}` as 's_draft') : st)
const EVENTS = ['submitted', 'resubmitted', 'returned', 'claim_updated', 'approved', 'rejected', 'duplicate_flagged', 'duplicate_cleared', 'document_reused'] as const
const eventText = (t: TC, a: string) => ((EVENTS as readonly string[]).includes(a) ? t(`ev_${a}` as 'ev_submitted') : a)
const num = (v: unknown) => Number(v ?? 0) || 0
const editable = (st: string) => st === 'draft' || st === 'returned'

function SideDrawer({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  const d = useRef<HTMLDialogElement>(null); const c = useT(COMMON)
  useEffect(() => { const el = d.current; if (!el) return; if (open && !el.open) openModal(el); if (!open && el.open) el.close() }, [open])
  // React passes a nested dialog's close event up to this one: only the drawer's own close may close it (not the Return, Review or document dialogs inside)
  return <dialog ref={d} className={s.drawer} aria-label={title} onClose={(e) => { if (e.target === e.currentTarget) onClose() }}>
    <div className={s.drawerHead}><h2>{title}</h2><button type="button" className={s.btnQuiet} onClick={onClose}>{c('close')}</button></div>
    <div className={s.drawerBody}>{open ? children : null}</div></dialog>
}

export default function ClaimsWorkspace({ today, apartmentId, flats, categories, claims, settlements, events, documents }: { today: string; apartmentId: string; flats: { id: string; flat_no: string }[]; categories: { code: string; name: string }[]; claims: ClaimRow[]; settlements: SettlementRow[]; events: ClaimEventRow[]; documents: DocumentRow[] }) {
  const t = useT(CLAIMS), lang = useLang()
  const [sel, setSel] = useState<string | null>(null), [creating, setCreating] = useState(false)
  const current = claims.find((r) => r.expense_id === sel) ?? null
  return (
    <>
      {flats.length === 0 ? <Notice tone="info">{t('noFlat')}</Notice> : <div className={s.toolbar}><button type="button" className={s.btn} aria-haspopup="dialog" onClick={() => { setCreating(true); setSel(null) }} data-claim-new>{t('newClaim')}</button></div>}
      {claims.length === 0 ? <EmptyState title={t('none')} hint={flats.length ? t('noneHint') : undefined} /> : (
        <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`} data-claims>
          <caption className={s.sr}>{t('title')}</caption>
          <thead><tr><th scope="col">{t('date')}</th><th scope="col">{t('description')}</th><th scope="col">{t('status')}</th><th scope="col" className={s.num}>{t('amount')}</th><th scope="col" className={s.num}>{t('outstanding')}</th></tr></thead>
          <tbody>{claims.map((r) => (
            <tr key={r.expense_id} data-claim={r.expense_id}>
              <td data-label={t('date')}>{r.expense_date}</td>
              <td data-label={t('description')}><button type="button" className={s.linkBtn} aria-haspopup="dialog" onClick={() => { setSel(r.expense_id); setCreating(false) }} aria-label={t('open', { what: r.description })}>{r.description}</button>
                <div className={s.sub}>{expenseCategoryName(r.category_code, r.category_code, lang)} · {t('flat')} {r.flat_no}{r.made_by_me ? '' : ` · ${t('madeBy')}`}</div></td>
              <td data-label={t('status')}><StatusBadge tone={TONE[r.status] ?? 'neutral'}>{stateText(t, r.status)}</StatusBadge>{r.under_review ? <div className={s.sub}>{t('underReview')}</div> : null}</td>
              <td data-label={t('amount')} className={s.num}><Money value={r.amount} /></td>
              <td data-label={t('outstanding')} className={s.num}><Money value={r.outstanding} /></td>
            </tr>))}</tbody>
        </table></div>)}
      <SideDrawer open={creating} title={t('newClaim')} onClose={() => setCreating(false)}>
        <ClaimForm today={today} apartmentId={apartmentId} flats={flats} categories={categories} earlier={claims.filter((c) => c.status === 'rejected' || c.status === 'voided')} onDone={() => setCreating(false)} />
      </SideDrawer>
      <SideDrawer open={!!current} title={current?.description ?? t('details')} onClose={() => setSel(null)}>
        {current ? <ClaimDetail today={today} apartmentId={apartmentId} r={current} categories={categories} earlier={claims.filter((c) => (c.status === 'rejected' || c.status === 'voided') && c.expense_id !== current.expense_id)}
          events={events.filter((e) => e.expense_id === current.expense_id)} settlements={settlements.filter((x) => x.expense_id === current.expense_id)} docs={documents.filter((d) => d.expense_id === current.expense_id)} /> : null}
      </SideDrawer>
    </>
  )
}

/** A new claim: saved as a draft with its document; "Save and submit" also submits it. If the document cannot be attached the draft stays, and says why. */
function ClaimForm({ today, apartmentId, flats, categories, earlier, onDone }: { today: string; apartmentId: string; flats: { id: string; flat_no: string }[]; categories: { code: string; name: string }[]; earlier: ClaimRow[]; onDone: () => void }) {
  const t = useT(CLAIMS), lang = useLang(), errText = useErrorText(), router = useRouter(), { notify } = useToast()
  const [flat, setFlat] = useState(flats[0]?.id ?? ''), [amount, setAmount] = useState(''), [date, setDate] = useState(today), [category, setCategory] = useState(categories.find((c) => c.code === 'MAINTENANCE_REPAIR')?.code ?? categories[0]?.code ?? '')
  const [vendor, setVendor] = useState(''), [what, setWhat] = useState(''), [file, setFile] = useState<File | null>(null), [prev, setPrev] = useState('')
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)
  const ok = !!flat && Number(amount) > 0 && !!date && date <= today && !!category && what.trim().length > 0 && !!file
  async function save(submit: boolean) {
    setBusy(true); setErr(null)
    const made = await callFinance<{ id: string }>(`apartments/${apartmentId}/expenses`, { category, description: what.trim(), amount: Number(amount), expenseDate: date, recognitionDate: date, funding: 'resident', paidByFlatId: flat, ...(vendor.trim() ? { vendorName: vendor.trim() } : {}) })
    if (!made.ok) { setBusy(false); const m = errText(made); setErr(m); notify('bad', m); return }
    const id = made.data.id
    if (prev) await callFinance(`expenses/${id}/update`, { previousClaimId: prev })
    const up = await uploadFinanceFile(`apartments/${apartmentId}/expenses/${id}/documents`, file as File)
    if (!up.ok) { setBusy(false); const m = t('savedNoDoc', { why: errText(up) }); setErr(m); notify('bad', m); router.refresh(); return }
    if (submit) { const r = await callFinance(`expenses/${id}/submit`, {}); setBusy(false); if (!r.ok) { const m = errText(r); setErr(m); notify('bad', m); router.refresh(); return } notify('ok', t('done_submitted')) }
    else { setBusy(false); notify('ok', t('done_created')) }
    onDone(); router.refresh()
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(true) }} aria-label={t('newClaim')} data-claim-form>
      {flats.length > 1 ? <div className={s.field}><label htmlFor="cl-flat">{t('flat')}</label><select id="cl-flat" className={s.select} value={flat} onChange={(e) => setFlat(e.target.value)}>{flats.map((f) => <option key={f.id} value={f.id}>{f.flat_no}</option>)}</select></div> : null}
      <div className={s.field}><label htmlFor="cl-amount">{t('amount')}</label><input id="cl-amount" name="amount" className={s.input} inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      <div className={s.field}><label htmlFor="cl-date">{t('date')}</label><input id="cl-date" name="date" className={s.input} type="date" max={today} required value={date} onChange={(e) => setDate(e.target.value)} /></div>
      <div className={s.field}><label htmlFor="cl-cat">{t('category')}</label><select id="cl-cat" name="category" className={s.select} value={category} onChange={(e) => setCategory(e.target.value)}>{categories.map((c) => <option key={c.code} value={c.code}>{expenseCategoryName(c.code, c.name, lang)}</option>)}</select></div>
      <div className={s.field}><label htmlFor="cl-vendor">{t('vendor')}</label><input id="cl-vendor" name="vendor" className={s.input} maxLength={200} value={vendor} onChange={(e) => setVendor(e.target.value)} /></div>
      <div className={s.field}><label htmlFor="cl-what">{t('description')}</label><textarea id="cl-what" name="description" className={s.textarea} maxLength={500} required value={what} onChange={(e) => setWhat(e.target.value)} /></div>
      {earlier.length > 0 ? <div className={s.field}><label htmlFor="cl-prev">{t('earlierClaim')}</label><select id="cl-prev" className={s.select} value={prev} onChange={(e) => setPrev(e.target.value)}><option value="">{t('noEarlier')}</option>{earlier.map((c) => <option key={c.expense_id} value={c.expense_id}>{c.expense_date} · {c.description} · {formatCurrency(num(c.amount))}</option>)}</select></div> : null}
      <div className={s.field}><label htmlFor="cl-file">{t('receipt')}</label><input id="cl-file" name="file" className={s.input} type="file" accept="application/pdf,image/jpeg,image/png" required onChange={(e) => setFile(e.target.files?.[0] ?? null)} />{!file ? <small className={s.sub}>{t('receiptNeeded')}</small> : null}</div>
      {err ? <p className={s.fieldError} role="alert">{err}</p> : null}
      <div className={s.actions}>
        <button type="submit" className={s.btn} disabled={busy || !ok}>{t('saveSubmit')}</button>
        <button type="button" className={s.btnQuiet} disabled={busy || !ok} onClick={() => void save(false)}>{t('saveDraft')}</button>
        <button type="button" className={s.btnQuiet} onClick={onDone}>{t('cancel')}</button>
      </div>
    </form>
  )
}

function ClaimDetail({ today, apartmentId, r, categories, earlier, events, settlements, docs }: { today: string; apartmentId: string; r: ClaimRow; categories: { code: string; name: string }[]; earlier: ClaimRow[]; events: ClaimEventRow[]; settlements: SettlementRow[]; docs: DocumentRow[] }) {
  const on = useDayOf(), t = useT(CLAIMS), lang = useLang(), errText = useErrorText(), router = useRouter(), { notify } = useToast()
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)
  const [amount, setAmount] = useState(String(r.amount)), [date, setDate] = useState(r.expense_date), [category, setCategory] = useState(r.category_code), [vendor, setVendor] = useState(r.vendor_name ?? ''), [what, setWhat] = useState(r.description), [prev, setPrev] = useState(r.previous_claim_id ?? '')
  const paid = settlements.filter((x) => x.status === 'posted').reduce((a, x) => a + num(x.amount), 0)
  const changed = { ...(Number(amount) !== num(r.amount) ? { amount: Number(amount) } : {}), ...(date !== r.expense_date ? { expenseDate: date } : {}), ...(category !== r.category_code ? { category } : {}), ...(vendor.trim() !== (r.vendor_name ?? '') ? { vendorName: vendor.trim() } : {}), ...(what.trim() !== r.description ? { description: what.trim() } : {}), ...(prev && prev !== (r.previous_claim_id ?? '') ? { previousClaimId: prev } : {}) }
  async function call(path: string, body: Record<string, unknown>, done: string) {
    setBusy(true); setErr(null); const x = await callFinance(path, body); setBusy(false)
    if (x.ok) { notify('ok', done); router.refresh() } else { const m = errText(x); setErr(m); notify('bad', m) }
    return x.ok
  }
  return (
    <div aria-label={t('details')} data-claim-detail={r.expense_id}>
      <p><StatusBadge tone={TONE[r.status] ?? 'neutral'}>{stateText(t, r.status)}</StatusBadge></p>
      {r.under_review ? <Notice tone="info">{t('underReview')}</Notice> : null}
      {r.status === 'returned' && r.returned_reason ? <Notice tone="warn" title={t('returnedWhy', { reason: r.returned_reason })}>{t('returnedHint')}</Notice> : null}
      {r.status === 'rejected' && r.rejected_reason ? <Notice tone="bad">{t('rejectedWhy', { reason: r.rejected_reason })}</Notice> : null}
      {r.previous_claim_id ? <p className={s.sub}>{t('linkedEarlier')}</p> : null}
      <p>{t('summary', { amount: formatCurrency(num(r.amount)), paid: formatCurrency(paid), owed: formatCurrency(num(r.outstanding)) })}</p>
      <dl>
        <dt>{t('date')}</dt><dd>{r.expense_date}</dd>
        <dt>{t('category')}</dt><dd>{expenseCategoryName(r.category_code, r.category_code, lang)}</dd>
        {r.vendor_name ? <><dt>{t('vendor')}</dt><dd>{r.vendor_name}</dd></> : null}
        <dt>{t('flat')}</dt><dd>{r.flat_no}</dd>
      </dl>
      {editable(r.status) && r.made_by_me ? (
        <form aria-label={t('edit')} onSubmit={(e) => { e.preventDefault(); void call(`expenses/${r.expense_id}/update`, changed, t('done_updated')) }} data-claim-edit>
          <h3 style={{ marginBottom: '0.25rem' }}>{t('edit')}</h3>
          <div className={s.field}><label htmlFor="ce-amount">{t('amount')}</label><input id="ce-amount" className={s.input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
          <div className={s.field}><label htmlFor="ce-date">{t('date')}</label><input id="ce-date" className={s.input} type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div className={s.field}><label htmlFor="ce-cat">{t('category')}</label><select id="ce-cat" className={s.select} value={category} onChange={(e) => setCategory(e.target.value)}>{categories.map((c) => <option key={c.code} value={c.code}>{expenseCategoryName(c.code, c.name, lang)}</option>)}</select></div>
          <div className={s.field}><label htmlFor="ce-vendor">{t('vendor')}</label><input id="ce-vendor" className={s.input} maxLength={200} value={vendor} onChange={(e) => setVendor(e.target.value)} /></div>
          <div className={s.field}><label htmlFor="ce-what">{t('description')}</label><textarea id="ce-what" className={s.textarea} maxLength={500} value={what} onChange={(e) => setWhat(e.target.value)} /></div>
          {earlier.length > 0 ? <div className={s.field}><label htmlFor="ce-prev">{t('earlierClaim')}</label><select id="ce-prev" className={s.select} value={prev} onChange={(e) => setPrev(e.target.value)}><option value="">{t('noEarlier')}</option>{earlier.map((c) => <option key={c.expense_id} value={c.expense_id}>{c.expense_date} · {c.description} · {formatCurrency(num(c.amount))}</option>)}</select></div> : null}
          <div className={s.actions}><button type="submit" className={s.btnQuiet} disabled={busy || Object.keys(changed).length === 0 || !(Number(amount) > 0) || !what.trim()}>{t('saveChanges')}</button></div>
        </form>) : null}
      <ExpenseDocuments apartmentId={apartmentId} expenseId={r.expense_id} docs={docs} canEdit={editable(r.status) && r.made_by_me} />
      {editable(r.status) && r.made_by_me ? <div className={s.actions}>
        <button type="button" className={s.btn} disabled={busy || docs.length === 0 || Object.keys(changed).length > 0} onClick={() => void call(`expenses/${r.expense_id}/submit`, {}, t('done_submitted'))} data-claim-submit>{r.status === 'returned' ? t('resubmit') : t('submit')}</button>
        {docs.length === 0 ? <small className={s.sub}>{t('submitNeedsDoc')}</small> : null}</div> : null}
      {err ? <p className={s.fieldError} role="alert">{err}</p> : null}
      <h3 style={{ marginBottom: '0.25rem' }}>{t('settlements')}</h3>
      {settlements.length === 0 ? <p className={s.sub}>{t('noSettlements')}</p> : <ul style={{ paddingLeft: '1.1rem', margin: 0 }}>{settlements.map((x) => <li key={x.settlement_id}>{x.paid_date} · <Money value={x.amount} /> · {x.kind === 'bill_adjustment' ? t('k_bill_adjustment') : t('k_direct_reimbursement')}{x.status !== 'posted' ? ` (${t('reversedTag')})` : ''}</li>)}</ul>}
      <h3 style={{ marginBottom: '0.25rem' }}>{t('history')}</h3>
      <ol style={{ paddingLeft: '1.1rem', margin: 0 }} data-claim-history>{events.map((e) => <li key={e.event_id}>{e.at.slice(0, 10)} · {eventText(t, e.action)}{e.round > 1 ? ` (${t('round', { n: e.round })})` : ''}{e.reason ? `: ${e.reason}` : ''}</li>)}
        {r.recognised_at ? <li>{on(r.recognised_at)} · {t('ev_recognised')}</li> : null}</ol>
    </div>
  )
}
