'use client'
import { isDeliberate, useConfirmFocus } from '@/app/living/_ui/modal'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { Money, StatusBadge } from '@/app/living/_ui/ui'
import { useT } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { MONEY } from '@/app/living/_ui/text/money'
import { COMMON } from '@/app/living/_ui/text/common'
import { formatCurrency } from '@/lib/living/format'
import s from '@/app/living/_ui/ui.module.scss'

export interface HeldBill { bill_id: string; month: string; period_kind: string; outstanding: string | number }
/** Uses money held back from one payment: amounts against chosen bills and/or an amount made an advance. The database checks the bills, the amounts and the held balance. */
export default function ApplyHeld({ apartmentId, paymentId, flatNo, held, bills }: { apartmentId: string; paymentId: string; flatNo: string; held: number; bills: HeldBill[] }) {
  const router = useRouter(); const t = useT(MONEY), c = useT(COMMON), errText = useErrorText()
  const [pick, setPick] = useState<Record<string, string>>({}), [adv, setAdv] = useState(''), [reason, setReason] = useState('')
  const [confirming, setConfirming] = useState(false), [busy, setBusy] = useState(false), [res, setRes] = useState<{ ok: boolean; message: string; field?: string } | null>(null)
  const cfBox = useConfirmFocus(confirming)   // CR-06: focus moves to the effect; Confirm needs its own deliberate press
  const [key] = useState(newIdempotencyKey)
  const sel = bills.map((b) => ({ bill: b.bill_id, amount: Number(pick[b.bill_id] || 0) })).filter((x) => x.amount > 0)
  const dues = Math.round(sel.reduce((a, x) => a + x.amount, 0) * 100) / 100, toAdv = Number(adv || 0), left = Math.round((held - dues - toAdv) * 100) / 100
  const edit = (f: () => void) => { f(); setConfirming(false) }
  async function go() {
    setBusy(true); setRes(null); setConfirming(false)
    const r = await callFinance(`apartments/${apartmentId}/ops/payment/apply-unapplied`, { paymentId, ...(sel.length ? { allocate: sel } : {}), ...(toAdv > 0 ? { toAdvance: toAdv } : {}), reason }, key)
    setBusy(false)
    if (r.ok) { setRes({ ok: true, message: c('saved') }); router.refresh() } else setRes({ ok: false, message: errText(r), field: r.field })
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!confirming) setConfirming(true) }} aria-label={t('decideHeldTitle', { flat: flatNo })}>
      <p>{t('colHeldNow')}: <strong><Money value={held} /></strong></p>
      <p className={s.sub}>{t('toDuesHint')}</p>
      {bills.length ? <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>{t('unpaidBills')}</caption>
        <thead><tr><th scope="col">{t('bill')}</th><th scope="col" className={s.num}>{t('owed')}</th><th scope="col" className={s.num}>{t('payNow')}</th></tr></thead>
        <tbody>{bills.map((b) => <tr key={b.bill_id}><td>{b.month.slice(0, 7)} · {b.period_kind === 'water' ? t('kWater') : t('kMaint')}</td><td className={s.num}><Money value={b.outstanding} /></td>
          <td className={s.num}><label className={s.sr} htmlFor={`h-${b.bill_id}`}>{t('amountFor', { month: b.month.slice(0, 7) })}</label><input id={`h-${b.bill_id}`} className={s.input} style={{ width: '8rem' }} inputMode="decimal" value={pick[b.bill_id] ?? ''} onChange={(e) => edit(() => setPick({ ...pick, [b.bill_id]: e.target.value }))} /></td></tr>)}</tbody></table></div> : null}
      <div className={s.field}><label htmlFor={`h-adv-${paymentId}`}>{t('toAdvanceAmount')}</label><input id={`h-adv-${paymentId}`} className={s.input} inputMode="decimal" value={adv} onChange={(e) => edit(() => setAdv(e.target.value))} aria-invalid={res?.field === 'toAdvance' || undefined} /></div>
      <div className={s.field}><label htmlFor={`h-r-${paymentId}`}>{t('reason')} {c('required')}</label><input id={`h-r-${paymentId}`} className={s.input} value={reason} onChange={(e) => edit(() => setReason(e.target.value))} aria-invalid={res?.field === 'reason' || undefined} /></div>
      <p className={s.sub} aria-live="polite">{t('heldLeft', { amount: formatCurrency(Math.max(left, 0)) })}</p>
      {confirming ? <div className={s.confirmBox} ref={cfBox} tabIndex={-1} role="group" aria-labelledby={`h-cf-${paymentId}`}><p id={`h-cf-${paymentId}`} style={{ margin: 0 }}><strong>{c('confirmEffect')}</strong></p>
        <p style={{ margin: '0.35rem 0 0' }}>{t('decideHeldEffect', { flat: flatNo, dues: formatCurrency(dues), adv: formatCurrency(toAdv), left: formatCurrency(Math.max(left, 0)) })}</p></div> : null}
      <div className={s.actions}>
        <button type={confirming ? 'button' : 'submit'} className={s.btn} onClick={confirming ? (e) => { if (isDeliberate(e)) void go() } : undefined} disabled={busy || dues + toAdv <= 0 || left < 0 || reason.trim().length < 3}>{busy ? c('working') : confirming ? c('confirmGo') : t('decideHeldBtn')}</button>
        {confirming ? <button type="button" className={s.btnQuiet} onClick={() => setConfirming(false)}>{c('goBack')}</button> : null}
        {res ? <span role="status"><StatusBadge tone={res.ok ? 'ok' : 'bad'}>{res.message}</StatusBadge></span> : null}
      </div>
    </form>
  )
}
