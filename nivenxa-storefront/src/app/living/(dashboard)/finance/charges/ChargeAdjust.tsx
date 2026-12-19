'use client'
import { isDeliberate, useConfirmFocus } from '@/app/living/_ui/modal'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useT } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { MONEY } from '@/app/living/_ui/text/money'
import { COMMON } from '@/app/living/_ui/text/common'
import { formatCurrency } from '@/lib/living/format'
import s from '@/app/living/_ui/ui.module.scss'

/** Records a charge or a credit for one flat in a published month (biz_post_adjustment). The database refuses months that are not published and applies the approval rule. */
export default function ChargeAdjust({ periods, flats }: { periods: { id: string; label: string }[]; flats: { id: string; flat_no: string }[] }) {
  const router = useRouter(); const t = useT(MONEY), c = useT(COMMON), errText = useErrorText()
  const [pid, setPid] = useState(periods[0]?.id ?? ''), [flat, setFlat] = useState(''), [dir, setDir] = useState<'charge' | 'credit'>('charge'), [amount, setAmount] = useState(''), [reason, setReason] = useState('')
  const [confirming, setConfirming] = useState(false), [busy, setBusy] = useState(false), [res, setRes] = useState<{ ok: boolean; message: string; field?: string } | null>(null), [key, setKey] = useState(newIdempotencyKey)
  const cfBox = useConfirmFocus(confirming)   // CR-06: focus moves to the effect; Confirm needs its own deliberate press
  const edit = (f: () => void) => { f(); setConfirming(false) }
  async function go() {
    setBusy(true); setRes(null); setConfirming(false)
    const r = await callFinance(`periods/${pid}/ops/period/adjust`, { flatId: flat, direction: dir, amount: Number(amount), reason }, key)
    setBusy(false)
    if (r.ok) { setRes({ ok: true, message: c('saved') }); setAmount(''); setReason(''); setKey(newIdempotencyKey()); router.refresh() } else setRes({ ok: false, message: errText(r), field: r.field })
  }
  if (!periods.length) return <p className={s.sub}>{t('noOpenMonth')}</p>
  const flatNo = flats.find((f) => f.id === flat)?.flat_no ?? ''
  return (
    <form aria-label={t('newCharge')} onSubmit={(e) => { e.preventDefault(); if (!confirming) setConfirming(true) }}>
      <div className={s.field}><label htmlFor="ch-p">{t('forMonth')}</label><select id="ch-p" className={s.select} value={pid} onChange={(e) => edit(() => setPid(e.target.value))}>{periods.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></div>
      <div className={s.field}><label htmlFor="ch-f">{t('flat')}</label><select id="ch-f" className={s.select} value={flat} onChange={(e) => edit(() => setFlat(e.target.value))}><option value="">{t('chooseFlat')}</option>{flats.map((f) => <option key={f.id} value={f.id}>{f.flat_no}</option>)}</select></div>
      <fieldset style={{ border: 0, padding: 0, margin: '0 0 0.75rem' }}><legend style={{ fontSize: '0.85rem' }}>{t('colKind')}</legend>
        <label className={s.check}><input type="radio" name="ch-dir" checked={dir === 'charge'} onChange={() => edit(() => setDir('charge'))} /> {t('dir_charge')}</label>
        <label className={s.check}><input type="radio" name="ch-dir" checked={dir === 'credit'} onChange={() => edit(() => setDir('credit'))} /> {t('dir_credit')}</label></fieldset>
      <div className={s.field}><label htmlFor="ch-a">{t('amount')}</label><input id="ch-a" className={s.input} inputMode="decimal" value={amount} onChange={(e) => edit(() => setAmount(e.target.value))} aria-invalid={res?.field === 'amount' || undefined} /></div>
      <div className={s.field}><label htmlFor="ch-r">{t('reason')} {c('required')}</label><input id="ch-r" className={s.input} value={reason} onChange={(e) => edit(() => setReason(e.target.value))} aria-invalid={res?.field === 'reason' || undefined} /></div>
      {confirming ? <div className={s.confirmBox} ref={cfBox} tabIndex={-1} role="group" aria-labelledby="ch-cf"><p id="ch-cf" style={{ margin: 0 }}><strong>{c('confirmEffect')}</strong></p>
        <p style={{ margin: '0.35rem 0 0' }}>{t('chargeEffect', { dir: dir === 'charge' ? t('dir_charge') : t('dir_credit'), amount: formatCurrency(Number(amount || 0)), flat: flatNo })}</p></div> : null}
      <div className={s.actions}>
        <button type={confirming ? 'button' : 'submit'} className={s.btn} onClick={confirming ? (e) => { if (isDeliberate(e)) void go() } : undefined} disabled={busy || !pid || !flat || !(Number(amount) > 0) || reason.trim().length < 3}>{busy ? c('working') : confirming ? c('confirmGo') : t('newCharge')}</button>
        {confirming ? <button type="button" className={s.btnQuiet} onClick={() => setConfirming(false)}>{c('goBack')}</button> : null}
        {res ? <span role="status"><StatusBadge tone={res.ok ? 'ok' : 'bad'}>{res.message}</StatusBadge></span> : null}
      </div>
    </form>
  )
}
