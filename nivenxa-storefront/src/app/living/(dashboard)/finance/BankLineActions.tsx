'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import s from '@/app/living/_ui/ui.module.scss'

interface Cand { txn_id: string; date?: string; description?: string; remaining?: number; flat_no?: string; reference?: string }
interface Flat { value: string; label: string }
/** For one bank statement line: ask for suggested book items, confirm a match by hand, or record the payment from the line (manager confirmed against the bank statement). A UPI screenshot is not a confirmation. */
export default function BankLineActions({ apartmentId, lineId, remaining, direction, flats }: { apartmentId: string; lineId: string; remaining: number; direction: string; flats: Flat[] }) {
  const router = useRouter(); const { notify } = useToast()
  const [open, setOpen] = useState(false), [cands, setCands] = useState<Cand[]>([]), [pick, setPick] = useState<Record<string, string>>({}), [msg, setMsg] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const [flat, setFlat] = useState(''), [ack, setAck] = useState(false); const [key] = useState(newIdempotencyKey)
  const op = (o: string) => `apartments/${apartmentId}/ops/${o}`
  const fail = (r: { message: string; explanation?: string }) => setMsg(r.explanation ? `${r.message} ${r.explanation}` : r.message)
  async function suggest() {
    setBusy(true); setMsg(null); const r = await callFinance<{ single?: Cand[] | null; combined_pairs?: unknown }>(op('bank/suggest'), { lineId }); setBusy(false)
    if (!r.ok) return fail(r)
    const single = Array.isArray(r.data.single) ? r.data.single : []
    setCands(single); setOpen(true); if (single.length === 0) setMsg('No single book item matches. You can record the payment from this line.')
  }
  async function match() {
    const items = Object.entries(pick).filter(([, a]) => a && Number(a) > 0).map(([txnId, a]) => ({ txn: txnId, amount: Number(a) }))
    if (!items.length) { setMsg('Enter an amount against at least one item.'); return }
    setBusy(true); const r = await callFinance(op('bank/match'), { lineId, items }, key); setBusy(false)
    if (!r.ok) return fail(r)
    notify('ok', 'Matched.'); router.refresh()
  }
  async function record() {
    if (!flat) { setMsg('Choose the flat this payment is for.'); return }
    setBusy(true); const r = await callFinance(op('bank/record-from-line'), { lineId, splits: [{ flat, amount: remaining }], acknowledgeDuplicate: ack }, key); setBusy(false)
    if (!r.ok) return fail(r)
    notify('ok', 'Payment recorded and matched.'); router.refresh()
  }
  return (
    <div>
      <button type="button" className={s.btnQuiet} disabled={busy} onClick={() => void suggest()}>{busy ? 'Working…' : 'Find matches'}</button>
      {open ? (
        <div className={s.panel}>
          {cands.length ? <ul>{cands.map((c) => <li key={c.txn_id}>{c.date} {c.description} {c.flat_no ? `(flat ${c.flat_no})` : ''} — open {c.remaining} <label>Amount to match <input className={s.input} inputMode="decimal" aria-label={`Amount to match for ${c.description ?? c.txn_id}`} value={pick[c.txn_id] ?? ''} onChange={(e) => setPick({ ...pick, [c.txn_id]: e.target.value })} /></label></li>)}</ul> : null}
          {cands.length ? <button type="button" className={s.btn} disabled={busy} onClick={() => void match()}>Confirm match</button> : null}
          {direction === 'credit' ? (<div className={s.field}><label htmlFor={`fl-${lineId}`}>Record as a resident payment (remaining {remaining})</label>
            <select id={`fl-${lineId}`} className={s.select} value={flat} onChange={(e) => setFlat(e.target.value)}><option value="">Choose flat…</option>{flats.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}</select>
            <label className={s.check}><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I have checked this is not a duplicate of a payment already recorded</label>
            <button type="button" className={s.btn} disabled={busy} onClick={() => void record()}>Record payment from this line</button></div>) : null}
        </div>) : null}
      {msg ? <p role="alert"><StatusBadge tone="warn">{msg}</StatusBadge></p> : null}
    </div>
  )
}
