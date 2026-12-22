'use client'
import { isDeliberate, useConfirmFocus } from '@/app/living/_ui/modal'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, uploadFinanceFile } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import { buttonClass } from '@/app/living/_ui/Button'
import { panelStyles, usePanel } from '@/app/living/_ui/SidePanel'
import Table from '@/app/living/_ui/Table'
import { monthText } from '@/app/living/_ui/dates'
import ActionButton from '../ActionButton'
import s from '@/app/living/_ui/ui.module.scss'
import Icon from '@/app/living/_ui/Icon'
import v from './WaterViews.module.scss'
import { useLang, useT } from '@/app/living/_ui/LangContext'
import { FAULT } from '@/app/living/_ui/text/waterFaults'
import { COMMON } from '@/app/living/_ui/text/common'

/** Recording the apartment's broken-meter policy (administrators only; the database refuses anyone else). The escalation schedule is typed as "cycle:multiplier" steps, for example 1:1, 2:2, 3:3: the multiplier always applies to the ORIGINAL baseline and is never compounded. */
export function PolicyForm({ apartmentId, today }: { apartmentId: string; today: string }) {
  const router = useRouter(); const { notify } = useToast(); const errText = useErrorText(); const t = useT(FAULT), c = useT(COMMON)
  const [confirming, setConfirming] = useState(false), panel = usePanel()
  const cfBox = useConfirmFocus(confirming)   // CR-06: focus moves to the effect; Confirm needs its own deliberate press
  const [v, setV] = useState({ from: today, grace: '0', deadline: '14', reminder: '7', steps: '1:1, 2:2, 3:3', max: '3', enabled: false, assoc: false, notice: '7', note: '' })
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)
  async function go() {
    setErr(null)
    const steps = v.steps.split(',').map((x) => x.trim()).filter(Boolean).map((x) => { const [c, m] = x.split(':'); return { cycle: Number(c), multiplier: Number(m) } })
    if (!steps.length || steps.some((x) => !Number.isInteger(x.cycle) || !Number.isFinite(x.multiplier))) { setErr(t('stepsBad')); return }
    if (!confirming) { setConfirming(true); return }
    setBusy(true)
    const r = await callFinance(`apartments/${apartmentId}/ops/meter-fault/set-policy`, { effectiveFrom: v.from, graceDays: Number(v.grace), deadlineDays: Number(v.deadline), reminderDays: Number(v.reminder), escalation: steps, maxMultiplier: Number(v.max), escalationEnabled: v.enabled, associationMayReplace: v.assoc, associationNoticeDays: Number(v.notice), ...(v.note.trim() ? { note: v.note.trim() } : {}) })
    setBusy(false)
    setConfirming(false)
    if (!r.ok) { setErr(errText(r)); return }
    notify('ok', t('policySaved')); router.refresh()
  }
  const set = (k: string, x: string | boolean) => { setConfirming(false); setV((o) => ({ ...o, [k]: x })) }
  return (
    <form className={panel ? panelStyles.form : undefined} aria-label={t('recordPolicy')} onSubmit={(e) => { e.preventDefault(); if (!confirming) void go() }}>
      <p className={s.sub}>{t('policyLead')}</p>
      <div className={s.field}><label htmlFor="pf-from">{t('effFrom')}</label><input id="pf-from" className={s.input} type="date" value={v.from} onChange={(e) => set('from', e.target.value)} /></div>
      <div className={s.field}><label htmlFor="pf-grace">{t('grace')}</label><input id="pf-grace" className={s.input} inputMode="numeric" value={v.grace} onChange={(e) => set('grace', e.target.value)} /></div>
      <div className={s.field}><label htmlFor="pf-deadline">{t('deadline')}</label><input id="pf-deadline" className={s.input} inputMode="numeric" value={v.deadline} onChange={(e) => set('deadline', e.target.value)} /></div>
      <div className={s.field}><label htmlFor="pf-rem">{t('reminder')}</label><input id="pf-rem" className={s.input} inputMode="numeric" value={v.reminder} onChange={(e) => set('reminder', e.target.value)} /></div>
      <div className={s.field}><label htmlFor="pf-steps">{t('steps')}</label><input id="pf-steps" className={s.input} value={v.steps} onChange={(e) => set('steps', e.target.value)} /></div>
      <div className={s.field}><label htmlFor="pf-max">{t('maxMult')}</label><input id="pf-max" className={s.input} inputMode="decimal" value={v.max} onChange={(e) => set('max', e.target.value)} /></div>
      <div className={s.field}><label className={s.check}><input type="checkbox" checked={v.enabled} onChange={(e) => set('enabled', e.target.checked)} /> {t('escalate')}</label></div>
      <div className={s.field}><label className={s.check}><input type="checkbox" checked={v.assoc} onChange={(e) => set('assoc', e.target.checked)} /> {t('assocMay')}</label></div>
      <div className={s.field}><label htmlFor="pf-notice">{t('noticeDays')}</label><input id="pf-notice" className={s.input} inputMode="numeric" value={v.notice} onChange={(e) => set('notice', e.target.value)} /></div>
      <div className={s.field}><label htmlFor="pf-note">{t('note')}</label><input id="pf-note" className={s.input} value={v.note} onChange={(e) => set('note', e.target.value)} /></div>
      {confirming ? <div className={s.confirmBox} ref={cfBox} tabIndex={-1} role="group" aria-label={c('confirmEffect')}><p style={{ margin: 0 }}><strong>{c('confirmEffect')}</strong></p><p style={{ margin: '0.35rem 0 0' }}>{t('policyEffect')}</p></div> : null}
      {err ? <p role="alert" className={s.fieldError}>{err}</p> : null}
      <div className={panel ? panelStyles.foot : s.actions}>{panel && !confirming ? <button type="button" className={buttonClass()} onClick={panel.close}>{c('cancel')}</button> : null}<button type={confirming ? 'button' : 'submit'} className={buttonClass('primary')} onClick={confirming ? (e) => { if (isDeliberate(e)) void go() } : undefined} disabled={busy}>{busy ? t('working') : confirming ? c('confirmGo') : t('recordPolicyBtn')}</button>{confirming ? <button type="button" className={buttonClass()} onClick={() => setConfirming(false)}>{c('goBack')}</button> : null}</div>
    </form>
  )
}

/** Attach a photograph or invoice (JPEG, PNG, WebP or PDF) to a fault or a replacement. */
export function EvidenceUpload({ apartmentId, kind, subjectId }: { apartmentId: string; kind: 'fault' | 'replacement'; subjectId: string }) {
  const router = useRouter(); const { notify } = useToast(); const [busy, setBusy] = useState(false); const t = useT(FAULT), errText = useErrorText()
  return (
    <label className={`${buttonClass('text')} ${v.fileButton}`} aria-busy={busy || undefined}><Icon name="camera" size={18} />{t('addEvidence')}<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={busy} aria-label={kind === 'fault' ? t('evidenceFault') : t('evidenceRepl')} onChange={async (e) => {
      const f = e.target.files?.[0]; e.target.value = ''; if (!f) return
      setBusy(true); const r = await uploadFinanceFile(`apartments/${apartmentId}/meter-faults/${kind}/${subjectId}/evidence`, f); setBusy(false)
      if (r.ok) { notify('ok', t('evidenceAdded')); router.refresh() } else notify('bad', errText(r))
    }} /></label>
  )
}

interface Preview { fault_id: string; flat_no: string; cycle: number; baseline: number; multiplier: number; estimate: number; escalation: number; already_charged: boolean }
/** The estimated and escalation charges of a water period: shown first, applied (as separate ledger adjustments) only after the period is published. */
export function FaultCharges({ periodId, status, month, plain = false }: { periodId: string; status: string; month: string; /** inside another card (the Policy card of Meter faults): no card of its own, Show the charges as a link */ plain?: boolean }) {
  const [rows, setRows] = useState<Preview[] | null>(null), [err, setErr] = useState<string | null>(null); const t = useT(FAULT), lang = useLang(), errText = useErrorText()
  async function show() { setErr(null); const r = await callFinance<Preview[]>(`periods/${periodId}/ops/period/meter-fault-charges`, {}); if (r.ok) setRows(r.data); else setErr(errText(r)) }
  return (
    <div className={plain ? undefined : s.panel}>
      <h3>{t('chargesFor', { month: monthText(month, lang) })}</h3>
      <p className={s.sub}>{t('chargesLead')}</p>
      <div className={s.actions}><button type="button" className={buttonClass(plain ? 'text' : 'secondary')} onClick={() => void show()}>{t('showCharges')}</button>
        {['published', 'collection'].includes(status) ? <ActionButton path={`periods/${periodId}/ops/period/apply-meter-fault-charges`} label={t('applyCharges')} confirm={t('applyConfirm')} /> : <span className={s.sub}>{t('afterPublish')}</span>}</div>
      {err ? <p role="alert" className={s.fieldError}>{err}</p> : null}
      {rows ? (rows.length === 0 ? <p className={s.sub}>{t('noEstimating')}</p> : <Table caption={t('chargesFor', { month: monthText(month, lang) })} rows={rows} rowKey={(r) => r.fault_id} columns={[
        { key: 'f', label: t('flat'), render: (r) => r.flat_no }, { key: 'c', label: t('cycle'), numeric: true, render: (r) => r.cycle }, { key: 'b', label: t('baseline'), numeric: true, render: (r) => Number(r.baseline) },
        { key: 'm', label: t('multiplier'), numeric: true, render: (r) => `${Number(r.multiplier)}×` }, { key: 'e', label: t('estimate'), numeric: true, part: 'amount', render: (r) => Number(r.estimate) }, { key: 'x', label: t('escalation'), numeric: true, render: (r) => Number(r.escalation) },
        { key: 's', label: t('status'), part: 'status', render: (r) => (r.already_charged ? <StatusBadge tone="ok">{t('posted')}</StatusBadge> : null) },
      ]} />) : null}
    </div>
  )
}
