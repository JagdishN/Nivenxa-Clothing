'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, uploadFinanceFile } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import ActionButton from '../ActionButton'
import s from '@/app/living/_ui/ui.module.scss'

/** Recording the apartment's broken-meter policy (administrators only; the database refuses anyone else). The escalation schedule is typed as "cycle:multiplier" steps, for example 1:1, 2:2, 3:3: the multiplier always applies to the ORIGINAL baseline and is never compounded. */
export function PolicyForm({ apartmentId, today }: { apartmentId: string; today: string }) {
  const router = useRouter(); const { notify } = useToast()
  const [v, setV] = useState({ from: today, grace: '0', deadline: '14', reminder: '7', steps: '1:1, 2:2, 3:3', max: '3', enabled: false, assoc: false, notice: '7', note: '' })
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)
  async function go() {
    setErr(null)
    const steps = v.steps.split(',').map((x) => x.trim()).filter(Boolean).map((x) => { const [c, m] = x.split(':'); return { cycle: Number(c), multiplier: Number(m) } })
    if (!steps.length || steps.some((x) => !Number.isInteger(x.cycle) || !Number.isFinite(x.multiplier))) { setErr('Type the schedule as cycle:multiplier steps, for example 1:1, 2:2, 3:3.'); return }
    setBusy(true)
    const r = await callFinance(`apartments/${apartmentId}/ops/meter-fault/set-policy`, { effectiveFrom: v.from, graceDays: Number(v.grace), deadlineDays: Number(v.deadline), reminderDays: Number(v.reminder), escalation: steps, maxMultiplier: Number(v.max), escalationEnabled: v.enabled, associationMayReplace: v.assoc, associationNoticeDays: Number(v.notice), ...(v.note.trim() ? { note: v.note.trim() } : {}) })
    setBusy(false)
    if (!r.ok) { setErr(r.explanation ? `${r.message} ${r.explanation}` : r.message); return }
    notify('ok', 'Broken-meter policy recorded.'); router.refresh()
  }
  const set = (k: string, x: string | boolean) => setV((o) => ({ ...o, [k]: x }))
  return (
    <form className={s.panel} aria-label="Record the broken-meter policy" onSubmit={(e) => { e.preventDefault(); void go() }}>
      <h3 style={{ marginTop: 0 }}>Record a policy</h3>
      <p className={s.sub}>Escalation and the association&apos;s right to replace a meter exist only under a policy recorded here by an administrator. Without one, a confirmed fault is only estimated.</p>
      <div className={s.field}><label htmlFor="pf-from">Effective from</label><input id="pf-from" className={s.input} type="date" value={v.from} onChange={(e) => set('from', e.target.value)} /></div>
      <div className={s.field}><label htmlFor="pf-grace">Grace period (days before estimating starts)</label><input id="pf-grace" className={s.input} inputMode="numeric" value={v.grace} onChange={(e) => set('grace', e.target.value)} /></div>
      <div className={s.field}><label htmlFor="pf-deadline">Replacement deadline (days after confirmation)</label><input id="pf-deadline" className={s.input} inputMode="numeric" value={v.deadline} onChange={(e) => set('deadline', e.target.value)} /></div>
      <div className={s.field}><label htmlFor="pf-rem">Reminder every (days)</label><input id="pf-rem" className={s.input} inputMode="numeric" value={v.reminder} onChange={(e) => set('reminder', e.target.value)} /></div>
      <div className={s.field}><label htmlFor="pf-steps">Escalation schedule (cycle:multiplier)</label><input id="pf-steps" className={s.input} value={v.steps} onChange={(e) => set('steps', e.target.value)} /></div>
      <div className={s.field}><label htmlFor="pf-max">Maximum multiplier</label><input id="pf-max" className={s.input} inputMode="decimal" value={v.max} onChange={(e) => set('max', e.target.value)} /></div>
      <div className={s.field}><label className={s.check}><input type="checkbox" checked={v.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Escalate the estimate after the deadline</label></div>
      <div className={s.field}><label className={s.check}><input type="checkbox" checked={v.assoc} onChange={(e) => set('assoc', e.target.checked)} /> The association may arrange a replacement after the deadline and notice period</label></div>
      <div className={s.field}><label htmlFor="pf-notice">Notice days before the association may act</label><input id="pf-notice" className={s.input} inputMode="numeric" value={v.notice} onChange={(e) => set('notice', e.target.value)} /></div>
      <div className={s.field}><label htmlFor="pf-note">Note</label><input id="pf-note" className={s.input} value={v.note} onChange={(e) => set('note', e.target.value)} /></div>
      {err ? <p role="alert" className={s.fieldError}>{err}</p> : null}
      <div className={s.actions}><button type="submit" className={s.btn} disabled={busy}>{busy ? 'Working…' : 'Record policy'}</button></div>
    </form>
  )
}

/** Attach a photograph or invoice (JPEG, PNG, WebP or PDF) to a fault or a replacement. */
export function EvidenceUpload({ apartmentId, kind, subjectId }: { apartmentId: string; kind: 'fault' | 'replacement'; subjectId: string }) {
  const router = useRouter(); const { notify } = useToast(); const [busy, setBusy] = useState(false)
  return (
    <label>Add a photograph or invoice <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={busy} aria-label={`Add evidence to this ${kind}`} onChange={async (e) => {
      const f = e.target.files?.[0]; e.target.value = ''; if (!f) return
      setBusy(true); const r = await uploadFinanceFile(`apartments/${apartmentId}/meter-faults/${kind}/${subjectId}/evidence`, f); setBusy(false)
      if (r.ok) { notify('ok', 'Evidence added.'); router.refresh() } else notify('bad', r.message)
    }} /></label>
  )
}

interface Preview { fault_id: string; flat_no: string; cycle: number; baseline: number; multiplier: number; estimate: number; escalation: number; already_charged: boolean }
/** The estimated and escalation charges of a water period: shown first, applied (as separate ledger adjustments) only after the period is published. */
export function FaultCharges({ periodId, status, month }: { periodId: string; status: string; month: string }) {
  const [rows, setRows] = useState<Preview[] | null>(null), [err, setErr] = useState<string | null>(null)
  async function show() { setErr(null); const r = await callFinance<Preview[]>(`periods/${periodId}/ops/period/meter-fault-charges`, {}); if (r.ok) setRows(r.data); else setErr(r.message) }
  return (
    <div className={s.panel}>
      <h3 style={{ marginTop: 0 }}>Estimated charges for {month.slice(0, 7)}</h3>
      <p className={s.sub}>For each confirmed faulty meter: the estimated charge (the original baseline) and, only under a recorded policy after the deadline, a separate escalation charge. They are posted after the water period is published; no reading is invented.</p>
      <div className={s.actions}><button type="button" className={s.btnQuiet} onClick={() => void show()}>Show the charges</button>
        {['published', 'collection'].includes(status) ? <ActionButton path={`periods/${periodId}/ops/period/apply-meter-fault-charges`} label="Apply estimated charges" confirm="This posts the estimated and escalation charges of the confirmed faulty meters to their flats as separate adjustments. Charges already posted are not repeated. Apply now?" /> : <span className={s.sub}>Charges can be applied once the water period is published.</span>}</div>
      {err ? <p role="alert" className={s.fieldError}>{err}</p> : null}
      {rows ? (rows.length === 0 ? <p className={s.sub}>No faulty meter is being estimated for this month.</p> : <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Estimated charges</caption><thead><tr><th>Flat</th><th className={s.num}>Cycle</th><th className={s.num}>Baseline</th><th className={s.num}>Multiplier</th><th className={s.num}>Estimate</th><th className={s.num}>Escalation</th><th /></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.fault_id}><td>{r.flat_no}</td><td className={s.num}>{r.cycle}</td><td className={s.num}>{Number(r.baseline)}</td><td className={s.num}>{Number(r.multiplier)}×</td><td className={s.num}>{Number(r.estimate)}</td><td className={s.num}>{Number(r.escalation)}</td><td>{r.already_charged ? <StatusBadge tone="ok">Posted</StatusBadge> : null}</td></tr>)}</tbody></table></div>) : null}
    </div>
  )
}
