'use client'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import { useLang, useT } from '@/app/living/_ui/LangContext'
import { BANK } from '@/app/living/_ui/text/bank'
import { COMMON } from '@/app/living/_ui/text/common'
import { formatCurrency } from '@/lib/living/format'
import { systemLabel } from '@/lib/living/systemText'
import { buttonClass } from '@/app/living/_ui/Button'
import PickField from '@/app/living/_ui/PickField'
import { PanelDialog } from '@/app/living/_ui/SidePanel'
import { openModal } from '@/app/living/_ui/modal'
import p from './_money/Pay.module.scss'
import s from '@/app/living/_ui/ui.module.scss'

interface Cand { txn_id: string; date?: string; description?: string; remaining?: number; flat_no?: string; reference?: string }
interface Flat { value: string; label: string }
/** For one bank statement line: ask for suggested book items, confirm a match by hand, or record the payment from the line (manager confirmed against the bank statement). A UPI screenshot is not a confirmation.
 *  Matching and recording each show their effect first and need a second press.
 *  Look (Prompt P, owner design "Payments · Bank matching"): Find matches is a row link; what it finds opens in a side panel (`sub`: the line it is for). The same requests are sent. */
export default function BankLineActions({ apartmentId, lineId, remaining, direction, flats, sub }: { apartmentId: string; lineId: string; remaining: number; direction: string; flats: Flat[]; sub?: string }) {
  const panel = useRef<HTMLDialogElement>(null)
  const router = useRouter(); const { notify } = useToast(); const errText = useErrorText(); const t = useT(BANK), c = useT(COMMON), lang = useLang()
  const [open, setOpen] = useState(false), [cands, setCands] = useState<Cand[]>([]), [pick, setPick] = useState<Record<string, string>>({}), [msg, setMsg] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const [flat, setFlat] = useState(''), [ack, setAck] = useState(false); const [key] = useState(newIdempotencyKey)
  const [confirming, setConfirming] = useState<'match' | 'record' | null>(null)
  const op = (o: string) => `apartments/${apartmentId}/ops/${o}`
  const fail = (r: { message: string; explanation?: string }) => setMsg(errText(r))
  async function suggest() {
    setBusy(true); setMsg(null); const r = await callFinance<{ single?: Cand[] | null; combined_pairs?: unknown }>(op('bank/suggest'), { lineId }); setBusy(false)
    openModal(panel.current)
    if (!r.ok) return fail(r)
    const single = Array.isArray(r.data.single) ? r.data.single : []
    setCands(single); setOpen(true); if (single.length === 0) setMsg(direction === 'credit' ? t('noSingle') : t('noSingleOut'))
  }
  async function match() {
    const items = Object.entries(pick).filter(([, a]) => a && Number(a) > 0).map(([txnId, a]) => ({ txn: txnId, amount: Number(a) }))
    if (!items.length) { setMsg(t('enterOne')); return }
    if (confirming !== 'match') { setConfirming('match'); return }
    setBusy(true); const r = await callFinance(op('bank/match'), { lineId, items }, key); setBusy(false); setConfirming(null)
    if (!r.ok) return fail(r)
    notify('ok', t('matchedOk')); router.refresh()
  }
  async function record() {
    if (!flat) { setMsg(t('chooseFlatMsg')); return }
    if (confirming !== 'record') { setConfirming('record'); return }
    setBusy(true); const r = await callFinance(op('bank/record-from-line'), { lineId, splits: [{ flat, amount: remaining }], acknowledgeDuplicate: ack }, key); setBusy(false); setConfirming(null)
    if (!r.ok) return fail(r)
    notify('ok', t('recordedOk')); router.refresh()
  }
  const effect = (text: string) => <div className={s.confirmBox} role="group" aria-label={c('confirmEffect')}><p style={{ margin: 0 }}><strong>{c('confirmEffect')}</strong></p><p style={{ margin: '0.35rem 0 0' }}>{text}</p></div>
  return (
    <>
      <button type="button" className={buttonClass('text')} disabled={busy} aria-haspopup="dialog" onClick={() => void suggest()}>{busy ? t('working') : t('findMatches')}</button>
      <PanelDialog ref={panel} title={t('findMatches')} sub={sub}>
      {open ? (
        <div>
          {cands.length ? <ul className={s.plainList}>{cands.map((x) => <li key={x.txn_id}>{x.date} {systemLabel(x.description, lang)} {x.flat_no ? `(${t('flatN', { n: x.flat_no })})` : ''} — {t('openAmt', { a: formatCurrency(Number(x.remaining ?? 0)) })} <label>{t('amtToMatch')} <input className={s.input} inputMode="decimal" aria-label={t('amtToMatchFor', { what: x.description ? systemLabel(x.description, lang) : x.txn_id })} value={pick[x.txn_id] ?? ''} onChange={(e) => { setConfirming(null); setPick({ ...pick, [x.txn_id]: e.target.value }) }} /></label></li>)}</ul> : null}
          {cands.length ? <>{confirming === 'match' ? effect(t('matchEffect')) : null}<div className={s.actions}><button type="button" className={buttonClass('primary')} disabled={busy} onClick={() => void match()}>{confirming === 'match' ? c('confirmGo') : t('confirmMatch')}</button>{confirming === 'match' ? <button type="button" className={buttonClass('secondary')} onClick={() => setConfirming(null)}>{c('goBack')}</button> : null}</div></> : null}
          {direction === 'credit' ? (<div className={s.field}>
            <PickField className={p.full} label={t('recordAs', { a: formatCurrency(remaining) })} value={flat} onPick={(v) => { setConfirming(null); setFlat(v) }} options={[{ id: '', label: t('chooseFlat') }, ...flats.map((f) => ({ id: f.value, label: t('flatN', { n: f.label }) }))]} />
            <label className={s.check}><input type="checkbox" checked={ack} onChange={(e) => { setConfirming(null); setAck(e.target.checked) }} /> {t('notDuplicate')}</label>
            {confirming === 'record' ? effect(t('recordEffect', { a: formatCurrency(remaining) })) : null}
            <div className={s.actions}><button type="button" className={buttonClass('primary')} disabled={busy} onClick={() => void record()}>{confirming === 'record' ? c('confirmGo') : t('recordFromLine')}</button>{confirming === 'record' ? <button type="button" className={buttonClass('secondary')} onClick={() => setConfirming(null)}>{c('goBack')}</button> : null}</div></div>) : null}
        </div>) : null}
      {msg ? <p role="alert"><StatusBadge tone="warn">{msg}</StatusBadge></p> : null}
      </PanelDialog>
    </>
  )
}
