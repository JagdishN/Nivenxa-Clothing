'use client'
import { buttonClass } from '@/app/living/_ui/Button'
import { holdWhileBusy, isDeliberate, openModal } from '@/app/living/_ui/modal'
import { useRef, useState } from 'react'
import { Notice } from '@/app/living/_ui/ui'
import { useLang, useT } from '@/app/living/_ui/LangContext'
import { dayText } from '@/app/living/_ui/dates'
import { CLAIMS } from '@/app/living/_ui/text/claims'
import { formatCurrency } from '@/lib/living/format'
import s from '@/app/living/_ui/ui.module.scss'

// The managers' view of one resident claim (R55, package 7l), from biz_v_expense_claim_review: whether the reader may decide it and why not, the similar claims and expenses
// that flagged it, the earlier claim it follows with that claim's history, and the two claim actions (return for correction, review a possible duplicate).
// The database refuses every action the reader may not take; the disabled buttons only say so in advance.
export interface ClaimReviewRow {
  expense_id: string; flat_id: string; status: string; claim_round: number; suspected_duplicate: boolean; review_decision: string | null; review_needed: boolean
  matches: { expense_id: string; rule: string; status: string; amount: number | string; expense_date: string; flat_id: string | null; vendor_name: string | null; rejected_reason: string | null }[]
  previous_claim: { expense_id: string; status: string; amount: number | string; expense_date: string; description: string; rejected_reason: string | null; history: { round: number; action: string; reason: string | null; at: string }[] } | null
  history: { round: number; action: string; reason: string | null; at: string }[]
  decision: { may_decide: boolean; reason: string | null; eligible_deciders: number } | null
}
const RULES = ['same_flat_amount_7d', 'same_vendor_amount_7d', 'same_document', 'previous_claim'] as const
const STATES = ['draft', 'submitted', 'returned', 'approved', 'recognised', 'rejected', 'voided'] as const

export default function ClaimReview({ row, flatNo, busy, act }: { row: ClaimReviewRow; flatNo: (id: string | null) => string; busy: boolean; act: (expenseId: string, action: string, body?: Record<string, unknown>) => Promise<boolean> }) {
  const t = useT(CLAIMS), lang = useLang()
  // the steps of an earlier claim in words (Prompt E: no internal names on screen); one the wording does not know yet is written out without underscores
  const step = (a: string) => (`ev_${a}` in CLAIMS ? t(`ev_${a}` as 'ev_submitted') : a.replace(/_/g, ' '))
  const dlg = useRef<HTMLDialogElement>(null), [mode, setMode] = useState<'return' | 'review'>('return'), [reason, setReason] = useState(''), [decision, setDecision] = useState<'not_duplicate' | 'duplicate'>('not_duplicate')
  const may = row.decision?.may_decide ?? false
  const st = (x: string) => ((STATES as readonly string[]).includes(x) ? t(`s_${x}` as 's_draft') : x)
  const open = (m: 'return' | 'review') => { setMode(m); setReason(''); setDecision('not_duplicate'); openModal(dlg.current) }
  return (
    <section aria-label={t('claimBy', { flat: flatNo(row.flat_id) })} data-claim-review={row.expense_id}>
      <p><strong>{t('claimBy', { flat: flatNo(row.flat_id) })}</strong></p>
      {row.decision && !row.decision.may_decide && row.decision.reason ? <Notice tone="warn">{t('mayNot', { reason: row.decision.reason })}</Notice> : null}
      {row.status === 'submitted' && row.decision && row.decision.eligible_deciders === 0 ? <Notice tone="warn">{t('waitingOutside')}</Notice> : null}
      {row.review_needed ? <Notice tone="warn">{t('reviewNeeded')}</Notice> : row.suspected_duplicate && row.review_decision === 'not_duplicate' ? <p className={s.sub}>{t('reviewedOk')}</p> : null}
      {row.matches.length > 0 ? <div><h3 style={{ marginBottom: '0.25rem' }}>{t('matches')}</h3><ul style={{ paddingLeft: '1.1rem', margin: 0 }}>{row.matches.map((m, i) => (
        <li key={i}>{dayText(m.expense_date, lang)} · {formatCurrency(Number(m.amount))} · {st(m.status)}{m.flat_id ? ` · ${t('flat')} ${flatNo(m.flat_id)}` : ''}{m.vendor_name ? ` · ${m.vendor_name}` : ''} · {(RULES as readonly string[]).includes(m.rule) ? t(`m_${m.rule}` as 'm_same_document') : m.rule}{m.rejected_reason ? ` · ${m.rejected_reason}` : ''}</li>))}</ul></div> : null}
      {row.previous_claim ? <div><p>{t('earlierHistory', { status: st(row.previous_claim.status), amount: formatCurrency(Number(row.previous_claim.amount)), date: dayText(row.previous_claim.expense_date, lang) })}</p>
        {row.previous_claim.rejected_reason ? <p className={s.sub}>{t('earlierReason', { reason: row.previous_claim.rejected_reason })}</p> : null}
        {row.previous_claim.history.length > 0 ? <ol style={{ paddingLeft: '1.1rem', margin: 0 }}>{row.previous_claim.history.map((h, i) => <li key={i}>{dayText(h.at, lang)} · {step(h.action)}{h.reason ? `: ${h.reason}` : ''}</li>)}</ol> : null}</div> : null}
      {row.status === 'submitted' ? <div className={s.actions}>
        <button type="button" className={buttonClass('secondary')} disabled={busy || !may} onClick={() => open('return')} data-claim-return>{t('returnBtn')}</button>
        {row.review_needed ? <button type="button" className={buttonClass('primary')} disabled={busy || !may} onClick={() => open('review')} data-claim-review-btn>{t('reviewBtn')}</button> : null}
      </div> : null}
      <dialog ref={dlg} className={s.dialog} aria-labelledby={`cr-${row.expense_id}`} aria-describedby={`cr-e-${row.expense_id}`} onCancel={holdWhileBusy(busy)}>
        <h2 id={`cr-${row.expense_id}`}>{mode === 'return' ? t('returnTitle') : t('reviewTitle')}</h2>
        <p id={`cr-e-${row.expense_id}`}>{mode === 'return' ? t('returnEffect') : t('reviewEffect')}</p>
        {mode === 'review' ? <fieldset className={s.field}><legend className={s.sr}>{t('reviewTitle')}</legend>
          <label><input type="radio" name={`cr-d-${row.expense_id}`} checked={decision === 'not_duplicate'} onChange={() => setDecision('not_duplicate')} /> {t('notDuplicate')}</label>
          <label><input type="radio" name={`cr-d-${row.expense_id}`} checked={decision === 'duplicate'} onChange={() => setDecision('duplicate')} /> {t('isDuplicate')}</label></fieldset> : null}
        <div className={s.field}><label htmlFor={`cr-r-${row.expense_id}`}>{t('reason10')}</label><textarea id={`cr-r-${row.expense_id}`} data-initial-focus className={s.textarea} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <div className={s.actions}>
          <button type="button" className={buttonClass('secondary')} onClick={() => dlg.current?.close()}>{t('cancel')}</button>
          <button type="button" className={buttonClass(mode === 'review' && decision === 'duplicate' ? 'danger' : 'primary')} disabled={busy || reason.trim().length < 10} onClick={async (e) => { if (!isDeliberate(e)) return
            const ok = mode === 'return' ? await act(row.expense_id, 'return', { reason: reason.trim() }) : await act(row.expense_id, 'review-duplicate', { duplicateDecision: decision, reason: reason.trim() })
            if (ok) dlg.current?.close() }}>{t('confirm')}</button>
        </div>
      </dialog>
    </section>
  )
}
