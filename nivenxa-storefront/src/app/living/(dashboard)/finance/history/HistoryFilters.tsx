'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import PickField from '@/app/living/_ui/PickField'
import DayField from '@/app/living/_ui/DayField'
import k from '@/app/living/_ui/Kit.module.scss'

// The Period field of Transaction history (Prompt P, owner design "Payments · Transaction history"), in the way of the Reports Period field: a list of periods, and From and To only for
// a custom range. A choice opens the page at once with the same address values as before (type, from and to, YYYY-MM-DD); there is no Show button. Each period is only a From and
// To pair the page worked out from today and the financial year; nothing is worked out here.
export interface Period { id: string; label: string; from: string; to: string }
export default function HistoryPeriod({ base, type, from, to, today, periods, labels }: { base: string; type: string; from: string; to: string; today: string; periods: Period[]; labels: { period: string; custom: string; from: string; to: string } }) {
  const router = useRouter()
  const match = periods.find((x) => x.from === from && x.to === to)
  const [custom, setCustom] = useState(!match)
  const go = (a: string, b: string) => router.push(`${base}?${new URLSearchParams({ ...(type ? { type } : {}), ...(a ? { from: a } : {}), ...(b ? { to: b } : {}) }).toString()}`)
  const pick = (id: string) => { if (id === 'custom') { setCustom(true); return } setCustom(false); const x = periods.find((y) => y.id === id); if (x) go(x.from, x.to) }
  return <>
    <PickField fit label={labels.period} value={custom ? 'custom' : match!.id} onPick={pick} options={[...periods.map((x) => ({ id: x.id, label: x.label })), { id: 'custom', label: labels.custom }]} />
    {custom ? <>
      <div className={`${k.pick} ${k.pickWide}`}><label className={k.pickLabel} htmlFor="h-from">{labels.from}</label><DayField id="h-from" value={from} start={from || today} max={to || undefined} onChange={(v) => go(v, to)} /></div>
      <div className={`${k.pick} ${k.pickWide}`}><label className={k.pickLabel} htmlFor="h-to">{labels.to}</label><DayField id="h-to" value={to} start={to || today} min={from || undefined} onChange={(v) => go(from, v)} /></div>
    </> : null}
  </>
}
