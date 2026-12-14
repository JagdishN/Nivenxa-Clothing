'use client'
import { useState } from 'react'
import { callFinance } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import s from '@/app/living/_ui/ui.module.scss'

/** What would this many units cost in a month under the tariff in force then? The figure comes from the database's own slab calculation (nothing is computed here). */
export default function ChargePreview({ apartmentId, defaultMonth }: { apartmentId: string; defaultMonth: string }) {
  const [month, setMonth] = useState(defaultMonth.slice(0, 7)), [units, setUnits] = useState(''), [busy, setBusy] = useState(false)
  const [res, setRes] = useState<{ ok: boolean; text: string } | null>(null)
  async function go() {
    setBusy(true); setRes(null)
    const r = await callFinance<unknown>(`apartments/${apartmentId}/ops/water/preview-charge`, { month: month + '-01', units: Number(units) })
    setBusy(false)
    if (!r.ok) return setRes({ ok: false, text: r.message })
    const v = (r.data as { result?: unknown } | number | null)
    const n = typeof v === 'number' ? v : v && typeof v === 'object' && 'result' in v ? Number(v.result) : Number(v)
    setRes(Number.isFinite(n) ? { ok: true, text: `${units} units cost ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} for one metered flat.` } : { ok: false, text: 'No per-unit tariff is in force for that month (cost recovery has no unit price).' })
  }
  return (
    <form className={s.panel} onSubmit={(e) => { e.preventDefault(); void go() }} aria-label="Preview a charge">
      <h3 style={{ marginTop: 0 }}>Try the tariff</h3>
      <div className={s.field}><label htmlFor="pv-month">Month</label><input id="pv-month" className={s.input} type="text" inputMode="numeric" placeholder="YYYY-MM" value={month} onChange={(e) => setMonth(e.target.value)} /></div>
      <div className={s.field}><label htmlFor="pv-units">Units used</label><input id="pv-units" className={s.input} inputMode="decimal" value={units} onChange={(e) => setUnits(e.target.value)} /></div>
      <div className={s.actions}><button type="submit" className={s.btn} disabled={busy || units === ''}>{busy ? 'Working…' : 'Show the charge'}</button>{res ? <span role="status"><StatusBadge tone={res.ok ? 'ok' : 'warn'}>{res.text}</StatusBadge></span> : null}</div>
    </form>
  )
}
