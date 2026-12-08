'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { StatusBadge } from './ui'
import { useToast } from './Toast'
import s from './ui.module.scss'

export interface OpField { name: string; label: string; type?: 'text' | 'number' | 'date' | 'select' | 'checkbox'; options?: { value: string; label: string }[]; required?: boolean; hint?: string; initial?: string }
/** A form that performs ONE finance API operation. It validates nothing the server does not also validate; it shows the server's refusal against the field it names. */
export default function OpForm({ title, path, fields, submit, needsKey = false, fixed = {}, compact = false }: { title?: string; path: string; fields: OpField[]; submit: string; needsKey?: boolean; fixed?: Record<string, unknown>; compact?: boolean }) {
  const router = useRouter(); const { notify } = useToast()
  const [v, setV] = useState<Record<string, string | boolean>>(() => Object.fromEntries(fields.map((f) => [f.name, f.type === 'checkbox' ? false : (f.initial ?? '')])))
  const [busy, setBusy] = useState(false), [res, setRes] = useState<{ ok: boolean; message: string; field?: string } | null>(null)
  const [key] = useState(newIdempotencyKey)   // one key per form instance: a double click or a retry cannot post twice
  async function go() {
    setBusy(true); setRes(null)
    const body: Record<string, unknown> = { ...fixed }
    for (const f of fields) { const x = v[f.name]; if (x === '' || x === undefined) continue; body[f.name] = f.type === 'number' ? Number(x) : x }
    const r = await callFinance(path, body, needsKey ? key : undefined)
    setBusy(false)
    if (r.ok) { notify('ok', `${submit}: saved.`); setRes({ ok: true, message: 'Saved.' }); setV(Object.fromEntries(fields.map((x) => [x.name, x.type === 'checkbox' ? false : (x.initial ?? '')]))); router.refresh() } else { setRes({ ok: false, message: r.message, field: r.field }); if (!r.field) notify('bad', r.message) }
  }
  return (
    <form className={compact ? undefined : s.panel} onSubmit={(e) => { e.preventDefault(); void go() }} aria-label={title ?? submit}>
      {title ? <h3 style={{ marginTop: 0 }}>{title}</h3> : null}
      {fields.map((f) => { const id = `${path}-${f.name}`.replace(/[^a-z0-9-]/gi, '-'); return (
        <div className={s.field} key={f.name}>
          {f.type === 'checkbox'
            ? <label htmlFor={id} className={s.check}><input id={id} type="checkbox" checked={!!v[f.name]} onChange={(e) => setV({ ...v, [f.name]: e.target.checked })} /> {f.label}</label>
            : <label htmlFor={id}>{f.label}{f.required ? ' (required)' : ''}</label>}
          {f.type === 'select'
            ? <select id={id} className={s.select} value={String(v[f.name])} onChange={(e) => setV({ ...v, [f.name]: e.target.value })}><option value="">Choose…</option>{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            : f.type === 'checkbox' ? null
            : <input id={id} className={s.input} type={f.type === 'date' ? 'date' : 'text'} inputMode={f.type === 'number' ? 'decimal' : undefined} value={String(v[f.name])} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} aria-describedby={f.hint ? id + '-h' : undefined} aria-invalid={res?.field === f.name || undefined} />}
          {f.hint ? <span id={id + '-h'} className={s.sub}>{f.hint}</span> : null}
          {res && !res.ok && res.field === f.name ? <span className={s.fieldError} role="alert">{res.message}</span> : null}
        </div>) })}
      <div className={s.actions}>
        <button type="submit" className={s.btn} disabled={busy}>{busy ? 'Working…' : submit}</button>
        {res && (res.ok || !res.field) ? <span role="status"><StatusBadge tone={res.ok ? 'ok' : 'bad'}>{res.message}</StatusBadge></span> : null}
      </div>
    </form>
  )
}
