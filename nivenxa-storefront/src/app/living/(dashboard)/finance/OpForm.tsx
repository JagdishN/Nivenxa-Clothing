'use client'
import { useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import { useT } from '@/app/living/_ui/LangContext'
import { COMMON } from '@/app/living/_ui/text/common'
import s from '@/app/living/_ui/ui.module.scss'

export interface OpField { name: string; label: string; type?: 'text' | 'number' | 'date' | 'month' | 'select' | 'checkbox' | 'slabs'; options?: { value: string; label: string }[]; required?: boolean; hint?: string; initial?: string }
/** A form that performs ONE finance API operation. It validates nothing the server does not also validate; it shows the server's refusal against the field it names. */
interface Slab { from: string; to: string; rate: string }
/** Editable slab table: a slab runs from one unit to the next; the last may be open-ended (leave "to" empty). The server validates contiguity and rates. */
function SlabEditor({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  const t = useT(COMMON)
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
          <button type="button" className={s.btnQuiet} aria-label={t('removeSlab', { n: i + 1 })} onClick={() => set(rows.filter((_, j) => j !== i))}>{t('remove')}</button>
        </div>))}
      <div className={s.actions}><button id={id} type="button" className={s.btnQuiet} onClick={() => set([...rows, { from: rows.length ? rows[rows.length - 1].to : '0', to: '', rate: '' }])}>{t('addSlab')}</button></div>
    </fieldset>
  )
}
export default function OpForm({ title, path, fields, submit, needsKey = false, fixed = {}, compact = false }: { title?: string; path: string; fields: OpField[]; submit: string; needsKey?: boolean; fixed?: Record<string, unknown>; compact?: boolean }) {
  const router = useRouter(); const { notify } = useToast(); const uid = useId(); const t = useT(COMMON)
  const [v, setV] = useState<Record<string, string | boolean>>(() => Object.fromEntries(fields.map((f) => [f.name, f.type === 'checkbox' ? false : (f.initial ?? '')])))
  const [busy, setBusy] = useState(false), [res, setRes] = useState<{ ok: boolean; message: string; field?: string } | null>(null)
  const [key] = useState(newIdempotencyKey)   // one key per form instance: a double click or a retry cannot post twice
  async function go() {
    setBusy(true); setRes(null)
    const body: Record<string, unknown> = { ...fixed }
    for (const f of fields) { const x = v[f.name]; if (x === '' || x === undefined) continue; if (f.type === 'slabs') { body[f.name] = (JSON.parse(String(x)) as Slab[]).map((r) => ({ from: Number(r.from), to: r.to === '' ? null : Number(r.to), rate: Number(r.rate) })); continue }
      body[f.name] = f.type === 'number' ? Number(x) : f.type === 'month' ? (String(x).length === 7 ? x + '-01' : x) : x }
    const r = await callFinance(path, body, needsKey ? key : undefined)
    setBusy(false)
    if (r.ok) { notify('ok', t('savedToast', { what: submit })); setRes({ ok: true, message: t('saved') }); setV(Object.fromEntries(fields.map((x) => [x.name, x.type === 'checkbox' ? false : (x.initial ?? '')]))); router.refresh() } else { const m = r.explanation ? `${r.message} ${r.explanation}` : r.message; setRes({ ok: false, message: m, field: r.field }); if (!r.field) notify('bad', m) }
  }
  return (
    <form className={compact ? undefined : s.panel} onSubmit={(e) => { e.preventDefault(); void go() }} aria-label={title ?? submit}>
      {title ? <h3 style={{ marginTop: 0 }}>{title}</h3> : null}
      {fields.map((f) => { const id = `${uid}-${f.name}`.replace(/[^a-z0-9-]/gi, '-'); return (
        <div className={s.field} key={f.name}>
          {f.type === 'slabs' ? null : f.type === 'checkbox'
            ? <label htmlFor={id} className={s.check}><input id={id} type="checkbox" checked={!!v[f.name]} onChange={(e) => setV({ ...v, [f.name]: e.target.checked })} /> {f.label}</label>
            : <label htmlFor={id}>{f.label}{f.required ? ` ${t('required')}` : ''}</label>}
          {f.type === 'slabs' ? <SlabEditor id={id} label={f.label} value={String(v[f.name])} onChange={(x) => setV({ ...v, [f.name]: x })} /> : null}
          {f.type === 'select'
            ? <select id={id} className={s.select} value={String(v[f.name])} onChange={(e) => setV({ ...v, [f.name]: e.target.value })}><option value="">{t('choose')}</option>{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            : f.type === 'checkbox' || f.type === 'slabs' ? null
            : <input id={id} className={s.input} type={f.type === 'date' ? 'date' : 'text'} inputMode={f.type === 'number' ? 'decimal' : f.type === 'month' ? 'numeric' : undefined} placeholder={f.type === 'month' ? t('monthHint') : undefined} value={String(v[f.name])} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} aria-describedby={f.hint ? id + '-h' : undefined} aria-invalid={res?.field === f.name || undefined} />}
          {f.hint ? <span id={id + '-h'} className={s.sub}>{f.hint}</span> : null}
          {res && !res.ok && res.field === f.name ? <span className={s.fieldError} role="alert">{res.message}</span> : null}
        </div>) })}
      <div className={s.actions}>
        <button type="submit" className={s.btn} disabled={busy}>{busy ? t('working') : submit}</button>
        {res && (res.ok || !res.field) ? <span role="status"><StatusBadge tone={res.ok ? 'ok' : 'bad'}>{res.message}</StatusBadge></span> : null}
      </div>
    </form>
  )
}
