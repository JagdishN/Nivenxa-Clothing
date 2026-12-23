'use client'
import { isDeliberate, useConfirmFocus } from '@/app/living/_ui/modal'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { formatCurrency } from '@/lib/living/format'
import { useToast } from '@/app/living/_ui/Toast'
import { useLang, useT } from '@/app/living/_ui/LangContext'
import { useButtonClass, useKit } from '@/app/living/_ui/Kit'
import MonthField from '@/app/living/_ui/MonthField'
import { panelStyles, usePanel } from '@/app/living/_ui/SidePanel'
import { dayText, monthText } from '@/app/living/_ui/dates'
import { COMMON } from '@/app/living/_ui/text/common'
import s from '@/app/living/_ui/ui.module.scss'

export interface OpField { name: string; label: string; type?: 'text' | 'number' | 'date' | 'month' | 'select' | 'checkbox' | 'slabs' | 'note'; options?: { value: string; label: string }[]; required?: boolean; hint?: string; initial?: string; list?: boolean; when?: { field: string; is: string[] }; missing?: string; /** shown inside the box before the value, such as ₹ */ prefix?: string; /** the first, empty choice of a list */ placeholder?: string; /** another label (and missing text) while that choice has one of these values; the name and the value sent stay the same */ labelWhen?: { field: string; is: string[]; label: string; hint?: string; missing?: string } }
// list: the chosen value "a,b" is sent as ["a", "b"]. when: shown only while that choice has one of these values; emptied when it is hidden, so it is never sent. missing: what to say beside the field when it
// is empty (or not a number) on sending; nothing is sent then. type 'note': no field, a remark (its label) for a choice.
/** A form that performs ONE finance API operation. It validates nothing the server does not also validate; it shows the server's refusal against the field it names. */
interface Slab { from: string; to: string; rate: string }
/** Editable slab table: a slab runs from one unit to the next; the last may be open-ended (leave "to" empty). The server validates contiguity and rates. */
function SlabEditor({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  const t = useT(COMMON), btn = useButtonClass()
  const rows: Slab[] = value ? JSON.parse(value) : []
  const set = (next: Slab[]) => onChange(next.length ? JSON.stringify(next) : '')
  const edit = (i: number, k: keyof Slab, x: string) => set(rows.map((r, j) => (j === i ? { ...r, [k]: x } : r)))
  return (
    <fieldset className={s.field} style={{ border: 0, padding: 0, margin: 0 }}>
      <legend>{label}</legend>
      {rows.map((r, i) => (
        <div key={i} className={s.actions}>
          <input aria-label={t('slabFromLabel', { n: i + 1 })} className={s.input} inputMode="decimal" placeholder={t('slabFrom')} value={r.from} onChange={(e) => edit(i, 'from', e.target.value)} />
          <input aria-label={t('slabToLabel', { n: i + 1 })} className={s.input} inputMode="decimal" placeholder={t('slabTo')} value={r.to} onChange={(e) => edit(i, 'to', e.target.value)} />
          <input aria-label={t('slabRateLabel', { n: i + 1 })} className={s.input} inputMode="decimal" placeholder={t('slabRate')} value={r.rate} onChange={(e) => edit(i, 'rate', e.target.value)} />
          <button type="button" className={btn('secondary')} aria-label={t('removeSlab', { n: i + 1 })} onClick={() => set(rows.filter((_, j) => j !== i))}>{t('remove')}</button>
        </div>))}
      <div className={s.actions}><button id={id} type="button" className={btn('secondary')} onClick={() => set([...rows, { from: rows.length ? rows[rows.length - 1].to : '0', to: '', rate: '' }])}>{t('addSlab')}</button></div>
    </fieldset>
  )
}
/** effect: what the operation will do, in plain words. When given, the form asks for confirmation with that explanation before anything is sent (every financial confirmation explains its effect).
 *  {name} in it is replaced by the value entered in that field (a choice by its label, a number field as money), so the explanation names the flat and the amount. */
export default function OpForm({ title, path, fields, submit, needsKey = false, fixed = {}, compact = false, effect, closeAfter = false }: { title?: string; path: string; fields: OpField[]; submit: string; needsKey?: boolean; fixed?: Record<string, unknown>; compact?: boolean; effect?: string; /** in a side panel: it closes when the entry is saved */ closeAfter?: boolean }) {
  const router = useRouter(); const { notify } = useToast(); const uid = useId(); const t = useT(COMMON); const errText = useErrorText()
  const lang = useLang(), kit = useKit(), panel = usePanel(), btn = useButtonClass()   // the new look on a page with the shared components; in a side panel the buttons stand at its bottom
  const [v, setV] = useState<Record<string, string | boolean>>(() => Object.fromEntries(fields.map((f) => [f.name, f.type === 'checkbox' ? f.initial === 'true' : (f.initial ?? '')])))
  const [busy, setBusy] = useState(false), [res, setRes] = useState<{ ok: boolean; message: string; field?: string } | null>(null)
  const [confirming, setConfirming] = useState(false), [missing, setMissing] = useState<string[]>([])
  const named = (f: OpField): OpField => (f.labelWhen && f.labelWhen.is.includes(String(v[f.labelWhen.field])) ? { ...f, label: f.labelWhen.label, hint: f.labelWhen.hint ?? f.hint, missing: f.labelWhen.missing ?? f.missing } : f)
  const seen = (f: OpField, x: Record<string, string | boolean>) => !f.when || f.when.is.includes(String(x[f.when.field]))
  const id = (name: string) => `${uid}-${name}`.replace(/[^a-z0-9-]/gi, '-')
  /** The fields that must be filled in first; the first one gets the focus. */
  function complete() {
    const out = fields.filter((f) => f.missing && seen(f, v) && (String(v[f.name]).trim() === '' || (f.type === 'number' && !Number.isFinite(Number(v[f.name]))))).map((f) => f.name)
    setMissing(out); if (out.length) { setRes(null); document.getElementById(id(out[0]))?.focus() }
    return out.length === 0
  }
  const cfBox = useConfirmFocus(confirming)   // CR-06: focus moves to the effect; Confirm needs its own deliberate press
  const upd = (x: Record<string, string | boolean>) => { setV(fields.some((f) => f.when) ? Object.fromEntries(Object.entries(x).map(([k, y]) => { const f = fields.find((g) => g.name === k); return [k, f && !seen(f, x) ? '' : y] })) : x); setMissing((m) => (m.length ? m.filter((k) => x[k] === v[k] && fields.some((f) => f.name === k && seen(f, x))) : m)); setConfirming(false) }   // a changed value must be confirmed again
  const [key] = useState(newIdempotencyKey)   // one key per form instance: a double click or a retry cannot post twice
  const explain = (text: string) => text.replace(/\{(\w+)\}/g, (m, k: string) => { const f = fields.find((x) => x.name === k); if (!f) return m; const x = v[k]
    if (f.type === 'select') return f.options?.find((o) => o.value === x)?.label ?? String(x ?? '')
    if (f.type === 'number') return formatCurrency(Number(x || 0))
    if (kit && x && f.type === 'month') return monthText(x, lang)
    if (kit && x && f.type === 'date') return dayText(x, lang)
    return String(x ?? '') })
  async function go() {
    setBusy(true); setRes(null); setConfirming(false)
    const body: Record<string, unknown> = { ...fixed }
    for (const f of fields) { const x = v[f.name]; if (f.type === 'note' || !seen(f, v) || x === '' || x === undefined) continue; if (f.type === 'slabs') { body[f.name] = (JSON.parse(String(x)) as Slab[]).map((r) => ({ from: Number(r.from), to: r.to === '' ? null : Number(r.to), rate: Number(r.rate) })); continue }
      if (f.list) { body[f.name] = String(x).split(',').filter(Boolean); continue }
      body[f.name] = f.type === 'number' ? Number(x) : f.type === 'month' ? (String(x).length === 7 ? x + '-01' : x) : x }
    const r = await callFinance(path, body, needsKey ? key : undefined)
    setBusy(false)
    if (r.ok) { notify('ok', t('savedToast', { what: submit })); setRes(closeAfter ? null : { ok: true, message: t('saved') }); if (closeAfter) panel?.close(); setV(Object.fromEntries(fields.map((x) => [x.name, x.type === 'checkbox' ? x.initial === 'true' : (x.initial ?? '')]))); router.refresh() } else { const m = errText(r); setRes({ ok: false, message: m, field: r.field }); if (!r.field) notify('bad', m) }
  }
  const back = <button type="button" className={btn('secondary')} onClick={() => setConfirming(false)}>{t('goBack')}</button>
  const status = res && (res.ok || !res.field) ? <span role="status"><StatusBadge tone={res.ok ? 'ok' : 'bad'}>{res.message}</StatusBadge></span> : null
  return (
    <form className={panel ? panelStyles.form : compact ? undefined : s.panel} onSubmit={(e) => { e.preventDefault(); if (!complete()) return; if (effect && !confirming) setConfirming(true); else if (!effect) void go() }} aria-label={title ?? submit}>
      {title ? <h3 style={{ marginTop: 0 }}>{title}</h3> : null}
      {fields.map(named).map((f) => { if (!seen(f, v)) return null; if (f.type === 'note') return <p key={f.name} className={s.notice} role="note" style={{ marginTop: 0 }}>{f.label}</p>; const lacks = missing.includes(f.name), wrong = lacks || (!!res && !res.ok && res.field === f.name), described = [f.hint ? id(f.name) + '-h' : '', wrong ? id(f.name) + '-e' : ''].filter(Boolean).join(' ') || undefined; return (
        <div className={s.field} key={f.name}>
          {f.type === 'slabs' ? null : f.type === 'checkbox'
            ? <label htmlFor={id(f.name)} className={s.check}><input id={id(f.name)} type="checkbox" checked={!!v[f.name]} onChange={(e) => upd({ ...v, [f.name]: e.target.checked })} /> {f.label}</label>
            : <label htmlFor={id(f.name)}>{f.label}{f.required ? ` ${t('required')}` : ''}</label>}
          {f.type === 'slabs' ? <SlabEditor id={id(f.name)} label={f.label} value={String(v[f.name])} onChange={(x) => upd({ ...v, [f.name]: x })} /> : null}
          {f.type === 'select'
            ? <select id={id(f.name)} className={s.select} aria-describedby={described} aria-invalid={wrong || undefined} value={String(v[f.name])} onChange={(e) => upd({ ...v, [f.name]: e.target.value })}><option value="">{f.placeholder ?? t('choose')}</option>{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            : f.type === 'checkbox' || f.type === 'slabs' ? null
            : f.type === 'month' && kit ? <MonthField id={id(f.name)} value={String(v[f.name])} clear={!f.required} onChange={(x) => upd({ ...v, [f.name]: x })} describedBy={described} invalid={wrong} />
            : f.prefix ? <span className={panelStyles.prefixed}><span aria-hidden="true">{f.prefix}</span><input id={id(f.name)} className={s.input} type="text" inputMode={f.type === 'number' ? 'decimal' : undefined} value={String(v[f.name])} onChange={(e) => upd({ ...v, [f.name]: e.target.value })} aria-describedby={described} aria-invalid={wrong || undefined} /></span>
            : <input id={id(f.name)} className={s.input} type={f.type === 'date' ? 'date' : 'text'} inputMode={f.type === 'number' ? 'decimal' : f.type === 'month' ? 'numeric' : undefined} placeholder={f.type === 'month' ? t('monthHint') : undefined} value={String(v[f.name])} onChange={(e) => upd({ ...v, [f.name]: e.target.value })} aria-describedby={described} aria-invalid={wrong || undefined} />}
          {f.hint ? <span id={id(f.name) + '-h'} className={s.sub}>{f.hint}</span> : null}
          {wrong ? <span id={id(f.name) + '-e'} className={s.fieldError} role="alert">{lacks ? f.missing : res?.message}</span> : null}
        </div>) })}
      {confirming && effect ? <div className={s.confirmBox} ref={cfBox} tabIndex={-1} role="group" aria-labelledby={`${uid}-cf`}>
        <p id={`${uid}-cf`} style={{ margin: 0 }}><strong>{t('confirmEffect')}</strong></p>
        <p style={{ margin: '0.35rem 0 0' }}>{explain(effect)}</p>
      </div> : null}
      <div className={panel ? panelStyles.foot : s.actions}>
        {panel ? <>{status}{confirming ? back : <button type="button" className={btn('secondary')} onClick={panel.close}>{t('cancel')}</button>}</> : null}
        <button type={confirming ? 'button' : 'submit'} className={btn('primary')} onClick={confirming ? (e) => { if (isDeliberate(e)) void go() } : undefined} disabled={busy}>{busy ? t('working') : confirming ? t('confirmGo') : submit}</button>
        {panel ? null : <>{confirming ? back : null}{status}</>}
      </div>
    </form>
  )
}
