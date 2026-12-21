'use client'
import { useState } from 'react'
import { callFinance } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { buttonClass } from '@/app/living/_ui/Button'
import MonthField from '@/app/living/_ui/MonthField'
import s from '@/app/living/_ui/ui.module.scss'
import { useT } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { WATER } from '@/app/living/_ui/text/water'
import { formatCurrency } from '@/lib/living/format'

/** What would this many units cost in a month under the tariff in force then? The figure comes from the database's own slab calculation (nothing is computed here). */
export default function ChargePreview({ apartmentId, defaultMonth }: { apartmentId: string; defaultMonth: string }) {
  const [month, setMonth] = useState(defaultMonth.slice(0, 7)), [units, setUnits] = useState(''), [busy, setBusy] = useState(false)
  const t = useT(WATER), errText = useErrorText()
  const [res, setRes] = useState<{ ok: boolean; text: string } | null>(null)
  async function go() {
    setBusy(true); setRes(null)
    const r = await callFinance<unknown>(`apartments/${apartmentId}/ops/water/preview-charge`, { month: month + '-01', units: Number(units) })
    setBusy(false)
    if (!r.ok) return setRes({ ok: false, text: errText(r) })
    const v = (r.data as { result?: unknown } | number | null)
    const n = typeof v === 'number' ? v : v && typeof v === 'object' && 'result' in v ? Number(v.result) : Number(v)
    setRes(Number.isFinite(n) ? { ok: true, text: t('chargeIs', { u: units, c: formatCurrency(n) }) } : { ok: false, text: t('noUnitPrice') })
  }
  return (
    <form className={s.panel} onSubmit={(e) => { e.preventDefault(); void go() }} aria-label={t('tryTariff')}>
      <h3>{t('tryTariff')}</h3>
      <div className={s.field}><label htmlFor="pv-month">{t('month')}</label><MonthField id="pv-month" value={month} onChange={setMonth} /></div>
      <div className={s.field}><label htmlFor="pv-units">{t('unitsUsedQ')}</label><input id="pv-units" className={s.input} inputMode="decimal" value={units} onChange={(e) => setUnits(e.target.value)} /></div>
      <div className={s.actions}><button type="submit" className={buttonClass()} disabled={busy || units === ''}>{busy ? t('working') : t('showCharge')}</button>{res ? <span role="status"><StatusBadge tone={res.ok ? 'ok' : 'warn'}>{res.text}</StatusBadge></span> : null}</div>
    </form>
  )
}
