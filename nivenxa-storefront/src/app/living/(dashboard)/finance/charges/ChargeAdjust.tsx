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
import { buttonClass } from '@/app/living/_ui/Button'
import PickField from '@/app/living/_ui/PickField'
import { panelStyles, usePanel } from '@/app/living/_ui/SidePanel'
import p from '../_money/Pay.module.scss'
import s from '@/app/living/_ui/ui.module.scss'

/** Records a charge or a credit for one flat in a published month (biz_post_adjustment). The database refuses months that are not published and applies the approval rule. */
export default function ChargeAdjust({ periods, flats }: { periods: { id: string; label: string }[]; flats: { id: string; flat_no: string }[] }) {
  const router = useRouter(); const t = useT(MONEY), c = useT(COMMON), errText = useErrorText(), panel = usePanel()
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
  if (!periods.length) return <p className={p.lead}>{t('noOpenMonth')}</p>
  const flatNo = flats.find((f) => f.id === flat)?.flat_no ?? ''
  return (
    // in a side panel (Prompt P): month and flat as Living lists, Charge and Credit as radio cards, Cancel and the main button at the bottom; the same values are sent
    <form className={panel ? panelStyles.form : undefined} aria-label={t('newCharge')} onSubmit={(e) => { e.preventDefault(); if (!confirming) setConfirming(true) }}>
      <div className={s.field}><PickField className={p.full} label={t('forMonth')} value={pid} onPick={(v) => edit(() => setPid(v))} options={periods.map((x) => ({ id: x.id, label: x.label }))} /></div>
      <div className={s.field}><PickField className={p.full} label={t('flat')} value={flat} onPick={(v) => edit(() => setFlat(v))} options={[{ id: '', label: t('chooseFlat') }, ...flats.map((f) => ({ id: f.id, label: `${t('flat')} ${f.flat_no}` }))]} /></div>
      <fieldset className={p.radios}><legend>{t('colKind')}</legend><div className={p.radioCards}>
        {(['charge', 'credit'] as const).map((k) => <label key={k} className={p.radioCard} data-on={dir === k || undefined}><span><input type="radio" name="ch-dir" checked={dir === k} onChange={() => edit(() => setDir(k))} /> {t(`dir_${k}`)}</span><span className={p.sub}>{t(k === 'charge' ? 'chargeHint' : 'creditHint')}</span></label>)}
      </div></fieldset>
      <div className={s.field}><label htmlFor="ch-a">{t('amount')}</label><span className={panelStyles.prefixed}><span aria-hidden="true">₹</span><input id="ch-a" className={s.input} inputMode="decimal" value={amount} onChange={(e) => edit(() => setAmount(e.target.value))} aria-invalid={res?.field === 'amount' || undefined} /></span></div>
      <div className={s.field}><label htmlFor="ch-r">{t('reason')} {c('required')}</label><input id="ch-r" className={s.input} value={reason} onChange={(e) => edit(() => setReason(e.target.value))} aria-invalid={res?.field === 'reason' || undefined} /></div>
      {confirming ? <div className={s.confirmBox} ref={cfBox} tabIndex={-1} role="group" aria-labelledby="ch-cf"><p id="ch-cf" style={{ margin: 0 }}><strong>{c('confirmEffect')}</strong></p>
        <p style={{ margin: '0.35rem 0 0' }}>{t('chargeEffect', { dir: dir === 'charge' ? t('dir_charge') : t('dir_credit'), amount: formatCurrency(Number(amount || 0)), flat: flatNo })}</p></div> : null}
      {res ? <span role="status"><StatusBadge tone={res.ok ? 'ok' : 'bad'}>{res.message}</StatusBadge></span> : null}
      <div className={panel ? panelStyles.foot : s.actions}>
        {confirming ? <button type="button" className={buttonClass('secondary')} onClick={() => setConfirming(false)}>{c('goBack')}</button> : panel ? <button type="button" className={buttonClass('secondary')} onClick={() => panel.close()}>{c('cancel')}</button> : null}
        <button type={confirming ? 'button' : 'submit'} className={buttonClass('primary')} onClick={confirming ? (e) => { if (isDeliberate(e)) void go() } : undefined} disabled={busy || !pid || !flat || !(Number(amount) > 0) || reason.trim().length < 3}>{busy ? c('working') : confirming ? c('confirmGo') : t('newCharge')}</button>
      </div>
    </form>
  )
}
