'use client'
import { isDeliberate, useConfirmFocus } from '@/app/living/_ui/modal'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { Money, Notice, StatusBadge } from '@/app/living/_ui/ui'
import { useT } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { MONEY } from '@/app/living/_ui/text/money'
import { COMMON } from '@/app/living/_ui/text/common'
import { formatCurrency } from '@/lib/living/format'
import { buttonClass } from '@/app/living/_ui/Button'
import DayField from '@/app/living/_ui/DayField'
import PickField from '@/app/living/_ui/PickField'
import { panelStyles, usePanel } from '@/app/living/_ui/SidePanel'
import p from '../_money/Pay.module.scss'
import s from '@/app/living/_ui/ui.module.scss'

type Preview = { from_flat: string; to_flat: string; available: number; from_advance_before: number; from_advance_after: number; to_advance_before: number; to_advance_after: number; from_owes: number; to_owes: number; ok: boolean; needs_second_person: boolean }
const CONSENT = ['written', 'email', 'in_person', 'other'] as const
/** Moves an advance between flats. The balances before and after come from the database's own preview (biz_preview_advance_transfer); the transfer re-checks everything. */
export default function TransferAdvance({ apartmentId, flats, today }: { apartmentId: string; flats: { id: string; flat_no: string }[]; today: string }) {
  const router = useRouter(); const t = useT(MONEY), c = useT(COMMON), errText = useErrorText(), panel = usePanel()
  const [from, setFrom] = useState(''), [to, setTo] = useState(''), [amount, setAmount] = useState(''), [reason, setReason] = useState(''), [consent, setConsent] = useState(''), [consentRef, setConsentRef] = useState(''), [date, setDate] = useState(today)
  const [pv, setPv] = useState<{ sig: string; data: Preview } | null>(null), [confirming, setConfirming] = useState(false), [busy, setBusy] = useState(false)
  const cfBox = useConfirmFocus(confirming)   // CR-06: focus moves to the effect; Confirm needs its own deliberate press
  const [res, setRes] = useState<{ ok: boolean; message: string } | null>(null), [key, setKey] = useState(newIdempotencyKey)
  const sig = JSON.stringify([from, to, amount]), cur = pv && pv.sig === sig ? pv.data : null
  const n = (x: unknown) => Number(x ?? 0)
  async function check() {
    setRes(null); setConfirming(false)
    const r = await callFinance<Preview>(`apartments/${apartmentId}/ops/advance/transfer-preview`, { fromFlatId: from, toFlatId: to, amount: Number(amount) })
    if (r.ok) setPv({ sig, data: r.data }); else setRes({ ok: false, message: errText(r) })
  }
  async function go() {
    setBusy(true); setRes(null); setConfirming(false)
    const r = await callFinance(`apartments/${apartmentId}/ops/advance/transfer`, { date, fromFlatId: from, toFlatId: to, amount: Number(amount), reason, ...(consent ? { consent } : {}), ...(consentRef ? { consentReference: consentRef } : {}) }, key)
    setBusy(false)
    if (r.ok) { setRes({ ok: true, message: t('transferSent') }); setPv(null); setAmount(''); setReason(''); setKey(newIdempotencyKey()); router.refresh() } else setRes({ ok: false, message: errText(r) })
  }
  // in a side panel (Prompt P): the Living list fields, the day picker, and Cancel with the main button at the bottom; the same values are sent
  const sel = (_id: string, label: string, v: string, set: (x: string) => void) => <div className={s.field}><PickField className={p.full} label={label} value={v} onPick={(x) => { set(x); setConfirming(false) }} options={[{ id: '', label: t('chooseFlat') }, ...flats.map((f) => ({ id: f.id, label: `${t('flat')} ${f.flat_no}` }))]} /></div>
  return (
    <form className={panel ? panelStyles.form : undefined} aria-label={t('newTransfer')} onSubmit={(e) => { e.preventDefault(); if (!cur) void check(); else if (!confirming) setConfirming(true) }}>
      <p className={s.sub}>{t('trLead')}</p>
      {sel('tr-from', t('fromFlat'), from, setFrom)}
      {sel('tr-to', t('toFlat'), to, setTo)}
      <div className={s.field}><label htmlFor="tr-amt">{t('amount')}</label><span className={panelStyles.prefixed}><span aria-hidden="true">₹</span><input id="tr-amt" className={s.input} inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setConfirming(false) }} /></span></div>
      {cur ? <>
        <div className={s.tableWrap}><table className={s.table}><caption>{t('checkTransfer')}</caption>
          <thead><tr><th scope="col">{t('flat')}</th><th scope="col" className={s.num}>{t('before')}</th><th scope="col" className={s.num}>{t('after')}</th></tr></thead>
          <tbody><tr><th scope="row">{t('advanceOf', { flat: cur.from_flat })}</th><td className={s.num}><Money value={cur.from_advance_before} /></td><td className={s.num}><strong><Money value={cur.from_advance_after} /></strong></td></tr>
            <tr><th scope="row">{t('advanceOf', { flat: cur.to_flat })}</th><td className={s.num}><Money value={cur.to_advance_before} /></td><td className={s.num}><strong><Money value={cur.to_advance_after} /></strong></td></tr></tbody></table></div>
        {Number(amount) > n(cur.available) ? <Notice tone="bad">{t('wAvail', { flat: cur.from_flat, amount: formatCurrency(n(cur.available)) })}</Notice> : null}
        {n(cur.from_owes) > 0 ? <Notice tone="warn">{t('wFromOwes', { flat: cur.from_flat, amount: formatCurrency(n(cur.from_owes)) })}</Notice> : null}
        {n(cur.to_owes) > 0 ? <Notice tone="info">{t('wToOwes', { flat: cur.to_flat, amount: formatCurrency(n(cur.to_owes)) })}</Notice> : null}
        {cur.needs_second_person ? <Notice tone="info">{t('needsSecond')}</Notice> : null}
        <div className={s.field}><label htmlFor="tr-date">{t('date')}</label><DayField id="tr-date" value={date} start={today} onChange={(v) => { setDate(v); setConfirming(false) }} /></div>
        <div className={s.field}><label htmlFor="tr-reason">{t('reason')} {c('required')}</label><input id="tr-reason" className={s.input} value={reason} onChange={(e) => { setReason(e.target.value); setConfirming(false) }} /></div>
        <div className={s.field}><PickField className={p.full} label={t('consent')} value={consent} onPick={setConsent} options={[{ id: '', label: c('choose') }, ...CONSENT.map((k) => ({ id: k, label: t(`cs_${k}`) }))]} /></div>
        <div className={s.field}><label htmlFor="tr-cref">{t('consentRef')}</label><input id="tr-cref" className={s.input} value={consentRef} onChange={(e) => setConsentRef(e.target.value)} /></div>
        {confirming ? <div className={s.confirmBox} ref={cfBox} tabIndex={-1} role="group" aria-labelledby="tr-cf"><p id="tr-cf" style={{ margin: 0 }}><strong>{c('confirmEffect')}</strong></p>
          <p style={{ margin: '0.35rem 0 0' }}>{t('transferEffect', { from: cur.from_flat, to: cur.to_flat, fb: formatCurrency(n(cur.from_advance_before)), fa: formatCurrency(n(cur.from_advance_after)), tb: formatCurrency(n(cur.to_advance_before)), ta: formatCurrency(n(cur.to_advance_after)) })}</p></div> : null}
      </> : null}
      {res ? <span role="status"><StatusBadge tone={res.ok ? 'ok' : 'bad'}>{res.message}</StatusBadge></span> : null}
      <div className={panel ? panelStyles.foot : s.actions}>
        {confirming ? <button type="button" className={buttonClass('secondary')} onClick={() => setConfirming(false)}>{c('goBack')}</button> : panel ? <button type="button" className={buttonClass('secondary')} onClick={() => panel.close()}>{c('cancel')}</button> : null}
        <button type={confirming ? 'button' : 'submit'} className={buttonClass('primary')} onClick={confirming ? (e) => { if (isDeliberate(e)) void go() } : undefined} disabled={busy || !from || !to || !(Number(amount) > 0) || (!!cur && (!cur.ok || reason.trim().length < 3))}>{busy ? c('working') : !cur ? t('checkTransfer') : confirming ? c('confirmGo') : t('transferBtn')}</button>
      </div>
    </form>
  )
}
