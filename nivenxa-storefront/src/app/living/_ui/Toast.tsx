'use client'
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import s from './ui.module.scss'
import { useT } from './LangContext'
import { COMM } from './text/community'

// Application-wide notifications for the finance workspaces. A toast is shown ONLY after the server has answered. Success disappears by itself; a failure stays until dismissed. It never replaces inline
// validation or critical warnings (those stay in the page). Screen readers hear it through a live region (polite for success, assertive for failure).
export type ToastKind = 'ok' | 'bad' | 'info'
interface Item { id: number; kind: ToastKind; text: string }
interface Api { notify: (kind: ToastKind, text: string) => void }
const Ctx = createContext<Api>({ notify: () => undefined })
export const useToast = (): Api => useContext(Ctx)
const GLYPH: Record<ToastKind, string> = { ok: '✓', bad: '✕', info: 'i' }

export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useT(COMM)
  const [items, setItems] = useState<Item[]>([])
  const next = useRef(1)
  const dismiss = useCallback((id: number) => setItems((x) => x.filter((i) => i.id !== id)), [])
  const notify = useCallback((kind: ToastKind, text: string) => {
    const id = next.current++
    setItems((x) => [...x.slice(-3), { id, kind, text }])
    if (kind !== 'bad') setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 6000)
  }, [])
  const api = useMemo(() => ({ notify }), [notify])
  return (
    <Ctx.Provider value={api}>
      {children}
      <div className={s.toasts}>
        <div aria-live="polite" role="status">{items.filter((i) => i.kind !== 'bad').map((i) => <div key={i.id} className={`${s.toast} ${s['toast_' + i.kind]}`}><span aria-hidden="true">{GLYPH[i.kind]}</span><span>{i.text}</span><button type="button" className={s.toastClose} onClick={() => dismiss(i.id)} aria-label={t('dismissNotification')}>×</button></div>)}</div>
        <div aria-live="assertive" role="alert">{items.filter((i) => i.kind === 'bad').map((i) => <div key={i.id} className={`${s.toast} ${s.toast_bad}`}><span aria-hidden="true">{GLYPH.bad}</span><span>{i.text}</span><button type="button" className={s.toastClose} onClick={() => dismiss(i.id)} aria-label={t('dismissNotification')}>×</button></div>)}</div>
      </div>
    </Ctx.Provider>
  )
}
