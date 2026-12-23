'use client'
import { useState } from 'react'
import PickField from '@/app/living/_ui/PickField'
import Switch from '@/app/living/_ui/Switch'
import { buttonClass } from '@/app/living/_ui/Button'
import f from '@/app/living/_ui/MonthField.module.scss'
import k from '@/app/living/_ui/Kit.module.scss'
import c from './reports.module.scss'

// The report's filter row (owner review 10c, 23 Dec): one Period field, From and To with a small "Month by month | Quarter by quarter" switch only for a custom range, Compare as a
// switch, and Show report on the right. A period is only a From, To and Show by the page already accepts: the page works each one out (this month, last month, the last six months,
// this and last financial year) and the field fills the same three values; no date is worked out here. The names and the values sent are the same as before: g, from and to
// (YYYY-MM-DD), and cmp (0 or 1).
export interface MonthChoice { value: string; label: string }
export interface Preset { id: string; label: string; from: string; to: string; g: string }
export default function RangeFields({ g, from, to, cmp, presets, starts, ends, labels }: {
  g: string; from: string; to: string; cmp: boolean; presets: Preset[]; starts: MonthChoice[]; ends: MonthChoice[]
  labels: { period: string; custom: string; split: string; byMonth: string; byQuarter: string; from: string; to: string; compare: string; show: string }
}) {
  const match = presets.find((p) => p.from === from && p.to === to && p.g === g)
  const [period, setPeriod] = useState(match?.id ?? 'custom'), [kind, setKind] = useState(g), [on, setOn] = useState(cmp)
  const [a, setA] = useState(from), [b, setB] = useState(to)
  const pick = (id: string) => { setPeriod(id); const p = presets.find((x) => x.id === id); if (p) { setA(p.from); setB(p.to); setKind(p.g) } }
  const custom = period === 'custom'
  const withValue = (list: MonthChoice[], v: string) => list.some((m) => m.value === v) ? list : [{ value: v, label: v }, ...list]
  return <>
    <PickField label={labels.period} value={period} onPick={pick} className={c.period} options={[...presets.map((p) => ({ id: p.id, label: p.label })), { id: 'custom', label: labels.custom }]} />
    {custom ? <>
      {kind === 'custom'
        // a range from the address that starts and ends on any day keeps its two date fields, in the same field look
        ? <>
          <div className={`${k.pick} ${k.pickWide}`}><label className={k.pickLabel} htmlFor="rp-f">{labels.from}</label><input id="rp-f" type="date" className={f.field} value={a} onChange={(e) => setA(e.target.value)} required /></div>
          <div className={`${k.pick} ${k.pickWide}`}><label className={k.pickLabel} htmlFor="rp-t">{labels.to}</label><input id="rp-t" type="date" className={f.field} value={b} onChange={(e) => setB(e.target.value)} required /></div>
        </>
        : <>
          <PickField narrow label={labels.from} value={a} onPick={setA} options={withValue(starts, a).map((m) => ({ id: m.value, label: m.label }))} />
          <PickField narrow label={labels.to} value={b} onPick={setB} options={withValue(ends, b).map((m) => ({ id: m.value, label: m.label }))} />
        </>}
      <div className={c.split} role="group" aria-label={labels.split}>
        {([['monthly', labels.byMonth], ['quarterly', labels.byQuarter]] as const).map(([v, l]) =>
          <button key={v} type="button" className={c.splitPart} aria-pressed={kind === v} onClick={() => setKind(v)}>{l}</button>)}
      </div>
    </> : null}
    <input type="hidden" name="g" value={kind} />
    <input type="hidden" name="from" value={a} />
    <input type="hidden" name="to" value={b} />
    <input type="hidden" name="cmp" value={on ? '1' : '0'} />
    <div className={c.toggle}><Switch quiet on={on} label={labels.compare} onToggle={setOn} /></div>
    <div className={c.show}><button type="submit" className={buttonClass('primary')}>{labels.show}</button></div>
  </>
}
