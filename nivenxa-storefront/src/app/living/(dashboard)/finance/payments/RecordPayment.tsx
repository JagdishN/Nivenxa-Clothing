'use client'
import { isDeliberate, useConfirmFocus } from '@/app/living/_ui/modal'
import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { Money, StatusBadge } from '@/app/living/_ui/ui'
import { useT } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { MONEY } from '@/app/living/_ui/text/money'
import { COMMON } from '@/app/living/_ui/text/common'
import { formatCurrency } from '@/lib/living/format'
import s from '@/app/living/_ui/ui.module.scss'

export interface OpenBill { bill_id: string; flat_id: string; flat_no: string; month: string; period_kind: string; outstanding: string | number }
const METHODS = ['bank_transfer', 'upi', 'cash', 'cheque', 'other'] as const
type Plan = { other_dues: number | string; late_charges: number | string; advance: number | string; unapplied: number | string; left: number | string }
type Preview = { remainder: number | string; recommended: string[]; why: string; options: Record<string, Plan> }
type Choice = 'other_dues' | 'late_charges' | 'advance' | 'unapplied'
const CONFIRMATIONS = [['manager_confirmed_bank_statement', 'c_bank'], ['manager_confirmed_cash_receipt', 'c_cash'], ['manager_confirmed_cheque_cleared', 'c_cheque']] as const

/** Records a payment a manager has CONFIRMED. A payment is never confirmed by opening a payment app or by a screenshot: the confirmation choices are the only evidence the system accepts. */
export default function RecordPayment({ apartmentId, flats, bills }: { apartmentId: string; flats: { id: string; flat_no: string }[]; bills: OpenBill[] }) {
  const router = useRouter(); const t = useT(MONEY), c = useT(COMMON), errText = useErrorText()
  const [confirming, setConfirming] = useState(false)
  const cfBox = useConfirmFocus(confirming)   // CR-06: focus moves to the effect; Confirm needs its own deliberate press
  const [flat, setFlat] = useState(''), [mode, setMode] = useState<'auto' | 'select'>('auto'), [amount, setAmount] = useState('')
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10)), [into, setInto] = useState('BANK'), [method, setMethod] = useState('bank_transfer'), [confirmation, setConfirmation] = useState('manager_confirmed_bank_statement'), [reference, setReference] = useState('')
  const [pick, setPick] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false), [res, setRes] = useState<{ ok: boolean; message: string; field?: string } | null>(null)
  const [key] = useState(newIdempotencyKey)
  const [preview, setPreview] = useState<{ sig: string; data: Preview } | null>(null), [choice, setChoice] = useState<string>('')
  const open = useMemo(() => bills.filter((b) => b.flat_id === flat && Number(b.outstanding) > 0).sort((a, b) => a.month.localeCompare(b.month)), [bills, flat])
  const picked = open.map((b) => ({ bill: b.bill_id, amount: Number(pick[b.bill_id] || 0) })).filter((x) => x.amount > 0)
  const picksTotal = picked.reduce((a, x) => a + x.amount, 0)
  const leftover = mode === 'select' ? Math.round((Number(amount) - picksTotal) * 100) / 100 : 0
  const sig = JSON.stringify([flat, amount, picked, date, into, method])
  if (confirming && preview && preview.sig !== sig) setConfirming(false)
  const current = preview && preview.sig === sig ? preview.data : null
  // The choices offered: the recommendation first, then each single choice that uses the whole remainder. Amounts are the server's own figures.
  const choices: { id: string; list: string[]; plan: Plan }[] = current ? [
    ...(current.recommended.length ? [{ id: 'recommended', list: current.recommended, plan: current.options.recommended }] : []),
    ...(['other_dues', 'late_charges', 'advance', 'unapplied'] as const).filter((c) => current.options[c] && Number(current.options[c].left) === 0 && !(current.recommended.length === 1 && current.recommended[0] === c)).map((c) => ({ id: c, list: [c], plan: current.options[c] })),
  ] : []
  const chosen = choices.find((c) => c.id === choice)
  async function seeRest() {
    setRes(null)
    const r = await callFinance<Preview>(`apartments/${apartmentId}/ops/payment/preview-remainder`, { flatId: flat, amount: Number(amount), allocations: picked })
    if (r.ok) { setPreview({ sig, data: r.data }); setChoice('') } else setRes({ ok: false, message: errText(r), field: r.field })
  }
  async function go() {
    setBusy(true); setRes(null); setConfirming(false)
    const body: Record<string, unknown> = { flatId: flat, date, amount: Number(amount), into, method, confirmation, ...(reference ? { reference } : {}) }
    if (mode === 'select') body.allocations = picked
    if (mode === 'select' && leftover > 0 && chosen) body.remainder = chosen.list
    const r = await callFinance<{ unallocated?: number | string; allocated?: number | string; to_advance?: number | string; unapplied?: number | string }>(`apartments/${apartmentId}/ops/payment/record`, body, key)
    setBusy(false)
    if (r.ok) { const held = Number(r.data?.unapplied ?? 0), adv = r.data?.to_advance !== undefined ? Number(r.data.to_advance) : Number(r.data?.unallocated ?? 0) - held
      setRes({ ok: true, message: [t('recorded'), adv > 0 ? t('keptAdvance', { amount: formatCurrency(adv) }) : '', held > 0 ? t('heldBack', { amount: formatCurrency(held) }) : ''].filter(Boolean).join(' ') }); setPreview(null); setChoice(''); router.refresh() } else setRes({ ok: false, message: errText(r), field: r.field })
  }
  const err = (f: string) => (res && !res.ok && res.field === f ? <span className={s.fieldError} role="alert">{res.message}</span> : null)
  return (
    <form className={s.panel} aria-label={t('recTitle')} onSubmit={(e) => { e.preventDefault(); if (!confirming) setConfirming(true) }}>
      <h3 style={{ marginTop: 0 }}>{t('recTitle')}</h3>
      <p className={s.sub}>{t('recLead')}</p>
      <div className={s.field}><label htmlFor="pay-flat">{t('flat')}</label><select id="pay-flat" className={s.select} value={flat} onChange={(e) => { setFlat(e.target.value); setPick({}) }}><option value="">{t('chooseFlat')}</option>{flats.map((f) => <option key={f.id} value={f.id}>{f.flat_no}</option>)}</select>{err('flatId')}</div>
      <div className={s.field}><label htmlFor="pay-amount">{t('amountReceived')}</label><input id="pay-amount" className={s.input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />{err('amount')}</div>
      <div className={s.field}><label htmlFor="pay-date">{t('dateReceived')}</label><input id="pay-date" type="date" className={s.input} value={date} onChange={(e) => setDate(e.target.value)} />{err('date')}</div>
      <div className={s.field}><label htmlFor="pay-method">{t('method')}</label><select id="pay-method" className={s.select} value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map((v) => <option key={v} value={v}>{t(`m_${v}`)}</option>)}</select>{err('method')}</div>
      <div className={s.field}><label htmlFor="pay-into">{t('receivedInto')}</label><select id="pay-into" className={s.select} value={into} onChange={(e) => setInto(e.target.value)}><option value="BANK">{t('intoBank')}</option><option value="CASH">{t('intoCash')}</option></select></div>
      <div className={s.field}><label htmlFor="pay-conf">{t('howConfirmed')}</label><select id="pay-conf" className={s.select} value={confirmation} onChange={(e) => setConfirmation(e.target.value)}>{CONFIRMATIONS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}</select>{err('confirmation')}</div>
      <div className={s.field}><label htmlFor="pay-ref">{t('refLabel')}</label><input id="pay-ref" className={s.input} value={reference} onChange={(e) => setReference(e.target.value)} />{err('reference')}</div>
      <fieldset style={{ border: 0, padding: 0, margin: '0 0 0.75rem' }}>
        <legend style={{ fontSize: '0.85rem' }}>{t('whichBills')}</legend>
        <label className={s.check}><input type="radio" name="pay-mode" checked={mode === 'auto'} onChange={() => setMode('auto')} /> {t('oldestFirst')}</label>
        <label className={s.check}><input type="radio" name="pay-mode" checked={mode === 'select'} onChange={() => setMode('select')} /> {t('chooseBills')}</label>
      </fieldset>
      {mode === 'select' ? (flat === '' ? <p className={s.sub}>{t('pickFlatFirst')}</p> : open.length === 0 ? <p className={s.sub}>{t('noOpenBills')}</p> : (
        <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>{t('unpaidBills')}</caption><thead><tr><th scope="col">{t('bill')}</th><th scope="col" className={s.num}>{t('owed')}</th><th scope="col" className={s.num}>{t('payNow')}</th></tr></thead>
          <tbody>{open.map((b) => <tr key={b.bill_id}><td>{b.month.slice(0, 7)} · {b.period_kind === 'water' ? t('kWater') : t('kMaint')}</td><td className={s.num}><Money value={b.outstanding} /></td>
            <td className={s.num}><label className={s.sr} htmlFor={`pick-${b.bill_id}`}>{t('amountFor', { month: b.month.slice(0, 7) })}</label><input id={`pick-${b.bill_id}`} className={s.input} style={{ width: '8rem' }} inputMode="decimal" value={pick[b.bill_id] ?? ''} onChange={(e) => setPick({ ...pick, [b.bill_id]: e.target.value })} /></td></tr>)}</tbody></table></div>)) : null}
      {mode === 'select' && Number(amount) > 0 ? <p className={s.sub}>{t('selectedOf', { a: formatCurrency(picksTotal), b: formatCurrency(Number(amount)) })} {leftover > 0 ? t('chooseRest') : ''}{err('allocations')}</p> : null}
      {mode === 'select' && leftover > 0 && picked.length > 0 && picksTotal <= Number(amount) ? (!current ? <div className={s.actions}><button type="button" className={s.btn} onClick={() => void seeRest()}>{t('seeRest', { amount: formatCurrency(leftover) })}</button></div> : (
        <fieldset style={{ border: 0, padding: 0, margin: '0 0 0.75rem' }}>
          <legend style={{ fontSize: '0.85rem' }}>{t('whatRest', { amount: formatCurrency(Number(current.remainder)) })}</legend>
          {current.why ? <p className={s.sub}>{current.why}</p> : null}
          {choices.map((c) => <label key={c.id} className={s.check}><input type="radio" name="pay-rest" checked={choice === c.id} onChange={() => setChoice(c.id)} /> {c.list.map((x) => t(`ch_${x as Choice}`)).join(t('thenWord'))}{c.id === 'recommended' ? ` ${t('recommended')}` : ''}
            <span className={s.sub}> — {(['other_dues', 'late_charges', 'advance', 'unapplied'] as const).filter((k) => Number(c.plan[k]) > 0).map((k) => <span key={k}>{t(`pl_${k}`)} <Money value={c.plan[k]} /> </span>)}</span></label>)}
          {err('remainder')}
        </fieldset>)) : null}
      {confirming ? <div className={s.confirmBox} ref={cfBox} tabIndex={-1} role="group" aria-labelledby="pay-cf"><p id="pay-cf" style={{ margin: 0 }}><strong>{c('confirmEffect')}</strong></p>
        <p style={{ margin: '0.35rem 0 0' }}>{t('recordEffect', { amount: formatCurrency(Number(amount)), flat: flats.find((f) => f.id === flat)?.flat_no ?? '', date, into: into === 'CASH' ? t('intoCash') : t('intoBank') })}</p></div> : null}
      <div className={s.actions}><button type={confirming ? 'button' : 'submit'} className={s.btn} onClick={confirming ? (e) => { if (isDeliberate(e)) void go() } : undefined} disabled={busy || !flat || !(Number(amount) > 0) || (mode === 'select' && (picked.length === 0 || picksTotal > Number(amount) || (leftover > 0 && !chosen)))}>{busy ? c('working') : confirming ? c('confirmGo') : t('recordPay')}</button>
        {confirming ? <button type="button" className={s.btnQuiet} onClick={() => setConfirming(false)}>{c('goBack')}</button> : null}
        {res && (res.ok || !res.field) ? <span role="status"><StatusBadge tone={res.ok ? 'ok' : 'bad'}>{res.message}</StatusBadge></span> : null}</div>
    </form>
  )
}
