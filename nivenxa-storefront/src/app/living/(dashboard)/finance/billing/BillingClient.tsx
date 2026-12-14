'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { formatCurrency } from '@/lib/living/format'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import { useT } from '@/app/living/_ui/LangContext'
import { BILLING } from '@/app/living/_ui/text/billing'
import { COMMON } from '@/app/living/_ui/text/common'
import s from '@/app/living/_ui/ui.module.scss'

// Interactive parts of the Monthly Billing workspace. Nothing here decides a financial figure or whether something may be published: every action is one database operation through the versioned API,
// and the database refuses what is not allowed. Every amount shown comes from the server (the consolidated preview and the adjustment preview).

/** Saves progress on a preparation step (save and resume). Completing is refused by the database while the step still has blocking items. */
export function StepMark({ apartmentId, month, step, marked, stale, blockers }: { apartmentId: string; month: string; step: string; marked: string | null; stale: boolean; blockers: number }) {
  const router = useRouter(); const { notify } = useToast(); const [busy, setBusy] = useState(false); const t = useT(BILLING)
  async function set(status: 'in_progress' | 'complete' | 'reset') {
    setBusy(true); const r = await callFinance(`apartments/${apartmentId}/ops/billing/step`, { month, step, status }); setBusy(false)
    if (r.ok) { notify('ok', status === 'complete' ? t('stepCompleted') : status === 'reset' ? t('stepReopened') : t('progressSaved')); router.refresh() } else notify('bad', r.explanation ? `${r.message} ${r.explanation}` : r.message)
  }
  return (
    <div className={s.actions} role="group" aria-label={t('stepProgress')}>
      {marked === 'complete' && !stale ? <StatusBadge tone="ok">{t('markedComplete')}</StatusBadge> : null}
      {stale ? <StatusBadge tone="warn">{t('staleAfterMark')}</StatusBadge> : null}
      <button type="button" className={s.btn} disabled={busy || blockers > 0} onClick={() => void set('complete')}>{marked === 'complete' && stale ? t('confirmComplete') : t('markComplete')}</button>
      {blockers > 0 ? <span className={s.sub}>{t('resolveFirst', { n: blockers })}</span> : null}
      {marked === 'complete' ? <button type="button" className={s.btnQuiet} disabled={busy} onClick={() => void set('reset')}>{t('reopen')}</button> : <button type="button" className={s.btnQuiet} disabled={busy || marked === 'in_progress'} onClick={() => void set('in_progress')}>{t('saveProgress')}</button>}
    </div>
  )
}

/** Calculates what is out of date. When the calculation is stale it is regenerated once on arrival, so nobody has to go back to an earlier step only to refresh dependent figures. */
export function CalculateControl({ apartmentId, month, state, canCalculate, why }: { apartmentId: string; month: string; state: 'fresh' | 'stale' | 'none' | 'published'; canCalculate: boolean; why: string | null }) {
  const router = useRouter(); const { notify } = useToast(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null); const auto = useRef(false); const t = useT(BILLING), c = useT(COMMON)
  async function run(automatic: boolean) {
    setBusy(true); const r = await callFinance(`apartments/${apartmentId}/ops/billing/calculate`, { month, kind: 'all' }); setBusy(false)
    if (r.ok) { const text = automatic ? t('autoRecalc') : t('calculated'); setMsg({ ok: true, text }); notify('ok', text); router.refresh() } else { const e = r.explanation ? `${r.message} ${r.explanation}` : r.message; setMsg({ ok: false, text: e }); notify('bad', e) }
  }
  useEffect(() => { if (state === 'stale' && canCalculate && !auto.current) { auto.current = true; void run(true) } }, [state, canCalculate]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={s.actions}>
      <button type="button" className={state === 'fresh' ? s.btnQuiet : s.btn} disabled={busy || !canCalculate || state === 'published'} onClick={() => void run(false)}>{busy ? c('working') : state === 'fresh' ? t('recalcBtn') : t('calcBtn')}</button>
      {!canCalculate && why ? <span className={s.sub}>{why}</span> : null}
      {msg ? <span role="status"><StatusBadge tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</StatusBadge></span> : null}
    </div>
  )
}

export interface PublishSummary { apartment: string; monthLabel: string; flats: number; maintenance: number; recovery: number; water: number; newCharges: number; previousDues: number; netPayable: number; creditsAvailable: number; reimbursementPending: number; faultAdjustments: number }
/** What publication will apply automatically: the totals of the per-flat amounts in the database's preview (biz_preview_bill_adjustments), added up the same way as the other review totals. */
export interface AdjustmentPreview { enabled: boolean; priority?: string; advanceUsed: number; reimbursementUsed: number }
const money = (n: number) => formatCurrency(n)
/** One Publish action for the combined month. The confirmation states what will be created and what will be applied from advances and money owed to residents;
 *  new charges are shown apart from dues that already exist. Notices go out afterwards in a separate request: if that fails nothing published is affected. */
export function PublishMonth({ apartmentId, month, summary, adjustments, enabled, why }: { apartmentId: string; month: string; summary: PublishSummary; adjustments: AdjustmentPreview | null; enabled: boolean; why: string | null }) {
  const router = useRouter(); const { notify } = useToast(); const dlg = useRef<HTMLDialogElement>(null); const [key] = useState(newIdempotencyKey); const [busy, setBusy] = useState(false); const [res, setRes] = useState<{ ok: boolean; text: string } | null>(null); const t = useT(BILLING), c = useT(COMMON)
  async function go() {
    setBusy(true); setRes(null)
    const r = await callFinance<{ maintenance_total: number; water_total: number; flats: number; replayed: boolean }>(`apartments/${apartmentId}/ops/billing/publish-month`, { month }, key)
    dlg.current?.close()
    if (!r.ok) { const e = r.explanation ? `${r.message} ${r.explanation}` : r.message; setRes({ ok: false, text: e }); notify('bad', e); setBusy(false); return }
    setRes({ ok: true, text: t('publishedFor', { n: r.data.flats }) }); notify('ok', t('monthWasPublished'))
    // notices are a separate step on purpose: a failure here leaves the publication untouched
    const n = await callFinance(`apartments/${apartmentId}/ops/notification/generate`, {})
    if (!n.ok) notify('info', t('noticesLater'))
    setBusy(false); router.refresh()
  }
  const row = (label: string, v: number, strong = false) => <tr><th scope="row">{strong ? <strong>{label}</strong> : label}</th><td className={s.num}>{strong ? <strong>{money(v)}</strong> : money(v)}</td></tr>
  return (
    <div>
      <div className={s.actions}>
        <button type="button" className={s.btn} disabled={!enabled || busy} onClick={() => dlg.current?.showModal()}>{busy ? t('publishing') : t('publishBtn')}</button>
        {!enabled && why ? <span className={s.sub}>{why}</span> : null}
        {res ? <span role="status"><StatusBadge tone={res.ok ? 'ok' : 'bad'}>{res.text}</StatusBadge></span> : null}
      </div>
      <dialog ref={dlg} className={s.dialog} aria-labelledby="publish-h">
        <h2 id="publish-h" style={{ marginTop: 0 }}>{t('confirmTitle', { month: summary.monthLabel })}</h2>
        <p className={s.sub}>{summary.apartment} · {t('confirmFlats', { n: summary.flats })}</p>
        <table className={s.table}><caption className={s.sr}>{t('willCreate')}</caption><tbody>
          {row(t('pMaint'), summary.maintenance)}
          {row(t('pRecovery'), summary.recovery)}
          {row(t('pWater'), summary.water)}
          {row(t('pNew'), summary.newCharges, true)}
          {row(t('pEarlier'), summary.previousDues)}
          {row(t('pNet'), summary.netPayable, true)}
          {adjustments?.enabled ? <>{row(t('pReimbUsed'), adjustments.reimbursementUsed)}{row(t('pAdvUsed'), adjustments.advanceUsed)}</> : null}
        </tbody></table>
        {adjustments?.enabled ? <p className={s.sub}>{t('adjAfterNote')}</p> : <p className={s.sub}>{t('pAdjOff', { adv: money(summary.creditsAvailable), reimb: money(summary.reimbursementPending) })}</p>}
        {summary.faultAdjustments !== 0 ? <p className={s.sub}>{t('pFaults', { amount: money(summary.faultAdjustments) })}</p> : null}
        <p>{t('pFinal')}</p>
        <div className={s.actions}><button type="button" className={s.btnQuiet} onClick={() => dlg.current?.close()}>{c('cancel')}</button><button type="button" className={s.btn} disabled={busy} onClick={() => void go()}>{t('publishNow')}</button></div>
      </dialog>
    </div>
  )
}
