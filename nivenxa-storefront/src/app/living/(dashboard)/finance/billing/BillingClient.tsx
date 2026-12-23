'use client'
import { holdWhileBusy, isDeliberate, openModal } from '@/app/living/_ui/modal'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { formatCurrency } from '@/lib/living/format'
import { StatusBadge } from '@/app/living/_ui/ui'
import { buttonClass } from '@/app/living/_ui/Button'
import StepBar, { Locked, Why } from '@/app/living/_ui/StepBar'
import Table from '@/app/living/_ui/Table'
import SplitButton, { type SplitAction } from '@/app/living/_ui/SplitButton'
import { useToast } from '@/app/living/_ui/Toast'
import { useT } from '@/app/living/_ui/LangContext'
import { BILLING } from '@/app/living/_ui/text/billing'
import { COMMON } from '@/app/living/_ui/text/common'
import s from '@/app/living/_ui/ui.module.scss'

// Interactive parts of the Monthly Billing workspace. Nothing here decides a financial figure or whether something may be published: every action is one database operation through the versioned API,
// and the database refuses what is not allowed. Every amount shown comes from the server (the consolidated preview and the adjustment preview).

/** Saves, completes or reopens a preparation step through the versioned API. Completing is refused by the database while the step still has blocking items. */
export function useStepMark(apartmentId: string, month: string, step: string) {
  const router = useRouter(); const { notify } = useToast(); const [busy, setBusy] = useState(false); const t = useT(BILLING); const errText = useErrorText()
  async function set(status: 'in_progress' | 'complete' | 'reset') {
    setBusy(true); const r = await callFinance(`apartments/${apartmentId}/ops/billing/step`, { month, step, status }); setBusy(false)
    if (r.ok) { notify('ok', status === 'complete' ? t('stepCompleted') : status === 'reset' ? t('stepReopened') : t('progressSaved')); router.refresh() } else notify('bad', errText(r))
  }
  return { busy, set }
}

/** The buttons of a preparation step. `bar` (where the reader is, the step's name and status): they stand in the row of the step under the tabs (docs/living-ui-rules.md, Steps):
 *  Mark step complete as the primary, Save progress as the secondary; a completed step offers only Reopen, and, when something changed afterwards, the warning and the button to confirm it again.
 *  Without `bar` (a step with another main action) they stay inside the step. */
export function StepMark({ apartmentId, month, step, marked, stale, blockers, bar, why: whyText }: { apartmentId: string; month: string; step: string; marked: string | null; stale: boolean; blockers: number; bar?: { where: string; name: string; status: string }; /** why it cannot be completed yet, when there is a better sentence than the count */ why?: string }) {
  const { busy, set } = useStepMark(apartmentId, month, step); const t = useT(BILLING); const whyId = useId()
  if (!bar) {
    const state = <>{marked === 'complete' && !stale ? <StatusBadge tone="ok">{t('markedComplete')}</StatusBadge> : null}{stale ? <StatusBadge tone="warn">{t('staleAfterMark')}</StatusBadge> : null}</>
    const first = blockers > 0 ? <span className={s.sub}>{blockers === 1 ? t('resolveFirstOne') : t('resolveFirst', { n: blockers })}</span> : null
    const complete = <button type="button" className={buttonClass('primary')} disabled={busy || blockers > 0} onClick={() => void set('complete')}>{marked === 'complete' && stale ? t('confirmComplete') : t('markComplete')}</button>
    const other = marked === 'complete' ? <button type="button" className={buttonClass()} disabled={busy} onClick={() => void set('reset')}>{t('reopen')}</button> : <button type="button" className={buttonClass()} disabled={busy || marked === 'in_progress'} onClick={() => void set('in_progress')}>{t('saveProgress')}</button>
    return <div className={s.actions} role="group" aria-label={t('stepProgress')}>{state}{complete}{first}{other}</div>
  }
  const reopen = <button type="button" className={buttonClass()} disabled={busy} onClick={() => void set('reset')}>{t('reopen')}</button>
  let buttons: ReactNode
  if (marked === 'complete' && !stale) buttons = reopen
  else if (marked === 'complete') buttons = <><Why id={whyId}>{t('staleAfterMark')}</Why>{reopen}<button type="button" className={buttonClass('primary')} disabled={busy || blockers > 0} aria-describedby={whyId} onClick={() => void set('complete')}>{t('confirmComplete')}</button></>
  else {
    const why = blockers > 0 ? (whyText ?? (blockers === 1 ? t('resolveFirstOne') : t('resolveFirst', { n: blockers }))) : null
    buttons = <>{why ? <Why id={whyId}>{why}</Why> : null}<button type="button" className={buttonClass()} disabled={busy || marked === 'in_progress'} onClick={() => void set('in_progress')}>{t('saveProgress')}</button>
      <button type="button" className={buttonClass('primary')} disabled={busy || blockers > 0} aria-describedby={why ? whyId : undefined} onClick={() => void set('complete')}>{blockers > 0 ? <Locked /> : null}{t('markComplete')}</button></>
  }
  return <StepBar where={bar.where} name={bar.name} status={bar.status} label={t('stepProgress')}>{buttons}</StepBar>
}

/** Calculates what is out of date. When the calculation is stale it is regenerated once on arrival, so nobody has to go back to an earlier step only to refresh dependent figures. */
export function CalculateControl({ apartmentId, month, state, canCalculate, why, bar }: { apartmentId: string; month: string; state: 'fresh' | 'stale' | 'none' | 'published'; canCalculate: boolean; why: string | null; /** shown in the row of the step under the tabs */ bar?: { where: string; name: string; status: string } }) {
  const router = useRouter(); const { notify } = useToast(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null); const auto = useRef(false); const t = useT(BILLING); const errText = useErrorText(), c = useT(COMMON)
  async function run(automatic: boolean) {
    setBusy(true); const r = await callFinance(`apartments/${apartmentId}/ops/billing/calculate`, { month, kind: 'all' }); setBusy(false)
    if (r.ok) { const text = automatic ? t('autoRecalc') : t('calculated'); setMsg({ ok: true, text }); notify('ok', text); router.refresh() } else { const e = errText(r); setMsg({ ok: false, text: e }); notify('bad', e) }
  }
  useEffect(() => { if (state === 'stale' && canCalculate && !auto.current) { auto.current = true; void run(true) } }, [state, canCalculate]) // eslint-disable-line react-hooks/exhaustive-deps
  const whyId = useId(), locked = !canCalculate
  const button = <button type="button" className={buttonClass(state === 'fresh' ? 'secondary' : 'primary')} disabled={busy || !canCalculate || state === 'published'} aria-describedby={locked && why ? whyId : undefined} onClick={() => void run(false)}>{bar && locked && state !== 'fresh' && state !== 'published' ? <Locked /> : null}{busy ? c('working') : state === 'fresh' ? t('recalcBtn') : t('calcBtn')}</button>
  const result = msg ? <span role="status"><StatusBadge tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</StatusBadge></span> : null
  if (bar) return <StepBar where={bar.where} name={bar.name} status={bar.status} label={t('stepProgress')}>{result}{locked && why ? <Why id={whyId}>{why}</Why> : null}{button}</StepBar>
  return (
    <div className={s.actions}>
      {button}
      {locked && why ? <span className={s.sub} id={whyId}>{why}</span> : null}
      {result}
    </div>
  )
}

export interface PublishSummary { apartment: string; monthLabel: string; flats: number; maintenance: number; recovery: number; water: number; newCharges: number; previousDues: number; netPayable: number; creditsAvailable: number; reimbursementPending: number; faultAdjustments: number }
/** What publication will apply automatically: the totals of the per-flat amounts in the database's preview (biz_preview_bill_adjustments), added up the same way as the other review totals. */
export interface AdjustmentPreview { enabled: boolean; priority?: string; advanceUsed: number; reimbursementUsed: number; fingerprint?: string | null; flats?: PlanFlat[] }
/** One flat in the database's adjustment plan (biz_i_adjustment_plan). The same plan is re-derived and compared at publication. */
export interface PlanFlat { flat_id: string; flat_no: string; reimbursement_adjustment?: number; advance_adjustment?: number; final_payable?: number; reimbursement_used?: number; advance_used?: number; left_to_pay?: number }
interface PlanResult { enabled: boolean; priority?: string; fingerprint?: string; flats: PlanFlat[] }
const n0 = (v: unknown) => Number(v ?? 0) || 0
const rAdj = (f: PlanFlat) => n0(f.reimbursement_adjustment ?? f.reimbursement_used)
const aAdj = (f: PlanFlat) => n0(f.advance_adjustment ?? f.advance_used)
const fin = (f: PlanFlat) => n0(f.final_payable ?? f.left_to_pay)
/** Per flat, what moved between the reviewed plan and the plan the database holds now. */
function planChanges(before: PlanFlat[], after: PlanFlat[]) {
  const was = new Map(before.map((f) => [String(f.flat_id), f]))
  const out: { flat: string; what: 'r' | 'a' | 'f'; was: number; now: number }[] = []
  for (const f of after) {
    const b = was.get(String(f.flat_id)); was.delete(String(f.flat_id))
    const pairs: ['r' | 'a' | 'f', number, number][] = [['r', b ? rAdj(b) : 0, rAdj(f)], ['a', b ? aAdj(b) : 0, aAdj(f)], ['f', b ? fin(b) : 0, fin(f)]]
    for (const [what, x, y] of pairs) if (Math.abs(x - y) >= 0.005) out.push({ flat: String(f.flat_no), what, was: x, now: y })
  }
  for (const b of was.values()) for (const [what, x] of [['r', rAdj(b)], ['a', aAdj(b)], ['f', fin(b)]] as ['r' | 'a' | 'f', number][]) if (x !== 0) out.push({ flat: String(b.flat_no), what, was: x, now: 0 })
  return out
}
const money = (n: number) => formatCurrency(n)
/** One Publish action for the combined month. The confirmation states what will be created and what will be applied from advances and money owed to residents;
 *  new charges are shown apart from dues that already exist. Notices go out afterwards in a separate request: if that fails nothing published is affected. */
export function PublishMonth({ apartmentId, month, summary, adjustments, enabled, why, bar, download }: { apartmentId: string; month: string; summary: PublishSummary; adjustments: AdjustmentPreview | null; enabled: boolean; why: string | null; /** in the row of the step under the tabs, with the downloads beside it */ bar?: { where: string; name: string; status: string }; download?: SplitAction[] }) {
  const router = useRouter(); const { notify } = useToast(); const dlg = useRef<HTMLDialogElement>(null); const [key] = useState(newIdempotencyKey); const [busy, setBusy] = useState(false); const [res, setRes] = useState<{ ok: boolean; text: string } | null>(null); const t = useT(BILLING); const errText = useErrorText(), c = useT(COMMON)
  // The fingerprint names the adjustment plan that was reviewed. Publication re-derives the plan under the posting lock and refuses (40001) if it differs; nothing is published then.
  const [plan, setPlan] = useState<{ fp: string | null; flats: PlanFlat[] }>({ fp: adjustments?.fingerprint ?? null, flats: adjustments?.flats ?? [] })
  const [stale, setStale] = useState<ReturnType<typeof planChanges> | null>(null)
  async function go() {
    setBusy(true); setRes(null)
    const r = plan.fp
      ? await callFinance<{ maintenance_total: number; water_total: number; flats: number; replayed: boolean }>(`apartments/${apartmentId}/ops/billing/publish-month-confirmed`, { month, expectedAdjustments: plan.fp }, key)
      : await callFinance<{ maintenance_total: number; water_total: number; flats: number; replayed: boolean }>(`apartments/${apartmentId}/ops/billing/publish-month`, { month }, key)
    if (!r.ok && r.reason === 'stale_calculation' && plan.fp) {
      // Re-read the plan from the database (no browser arithmetic), show what changed and ask again. The dialog stays open.
      const p = await callFinance<PlanResult>(`apartments/${apartmentId}/ops/adjustment/preview`, { month })
      setBusy(false)
      if (p.ok) { setStale(planChanges(plan.flats, p.data.flats ?? [])); setPlan({ fp: p.data.fingerprint ?? null, flats: p.data.flats ?? [] }); router.refresh(); return }
    }
    dlg.current?.close()
    if (!r.ok) { const e = errText(r); setRes({ ok: false, text: e }); notify('bad', e); setBusy(false); return }
    setStale(null)
    setRes({ ok: true, text: t('publishedFor', { n: r.data.flats }) }); notify('ok', t('monthWasPublished'))
    // notices are a separate step on purpose: a failure here leaves the publication untouched
    const n = await callFinance(`apartments/${apartmentId}/ops/notification/generate`, {})
    if (!n.ok) notify('info', t('noticesLater'))
    setBusy(false); router.refresh()
  }
  const whatLabel = (w: 'r' | 'a' | 'f') => (w === 'r' ? t('colRAdj') : w === 'a' ? t('colAAdj') : t('colFinal'))
  const whyId = useId()
  const row = (label: string, v: number, strong = false) => <tr><th scope="row">{strong ? <strong>{label}</strong> : label}</th><td className={s.num}>{strong ? <strong>{money(v)}</strong> : money(v)}</td></tr>
  const result = res ? <span role="status"><StatusBadge tone={res.ok ? 'ok' : 'bad'}>{res.text}</StatusBadge></span> : null
  const dialog = (
      <dialog ref={dlg} className={s.dialog} role="alertdialog" aria-labelledby="publish-h" onCancel={holdWhileBusy(busy)}>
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
        {stale ? <div role="alert" className={s.notice}>
          <h3 style={{ marginTop: 0 }}>{t('staleTitle')}</h3><p>{t('staleLead')}</p>
          {stale.length === 0 ? <p className={s.sub}>{t('staleNoChange')}</p> : <Table caption={t('staleTitle')} rows={stale} rowKey={(x, i) => String(i)} columns={[
            { key: 'f', label: t('flat'), render: (x) => x.flat },
            { key: 'w', label: t('colWhat'), part: 'status', render: (x) => whatLabel(x.what) },
            { key: 'b', label: t('colWas'), numeric: true, render: (x) => money(x.was) },
            { key: 'n', label: t('colNow'), numeric: true, part: 'amount', render: (x) => <strong>{money(x.now)}</strong> },
          ]} />}
        </div> : null}
        <p>{t('pFinal')}</p>
        <div className={s.actions}><button type="button" className={buttonClass()} data-initial-focus disabled={busy} onClick={() => { dlg.current?.close(); if (stale) router.refresh() }}>{c('cancel')}</button><button type="button" className={buttonClass('primary')} aria-disabled={busy || undefined} onClick={(e) => { if (!busy && isDeliberate(e)) void go() }}>{stale ? t('confirmAgain') : t('publishNow')}</button></div>
      </dialog>
  )
  if (bar) return (
    <StepBar where={bar.where} name={bar.name} status={bar.status} label={t('stepProgress')}>
      {result}{download?.length ? <SplitButton kind="secondary" actions={download} /> : null}{!enabled && why ? <Why id={whyId}>{why}</Why> : null}
      <button type="button" className={buttonClass('primary')} disabled={!enabled || busy} aria-describedby={!enabled && why ? whyId : undefined} onClick={() => openModal(dlg.current)} aria-haspopup="dialog">{!enabled ? <Locked /> : null}{busy ? t('publishing') : t('publishBtn')}</button>
      {dialog}
    </StepBar>
  )
  return (
    <div>
      <div className={s.actions}>
        <button type="button" className={buttonClass('primary')} disabled={!enabled || busy} onClick={() => openModal(dlg.current)} aria-haspopup="dialog">{busy ? t('publishing') : t('publishBtn')}</button>
        {!enabled && why ? <span className={s.sub}>{why}</span> : null}
        {result}
      </div>
      {dialog}
    </div>
  )
}
