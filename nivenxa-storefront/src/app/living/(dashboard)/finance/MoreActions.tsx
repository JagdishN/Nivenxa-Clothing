'use client'
import { isDeliberate, openModal } from '@/app/living/_ui/modal'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { useId, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import { useT } from '@/app/living/_ui/LangContext'
import { useButtonClass } from '@/app/living/_ui/Kit'
import Dropdown from '@/app/living/_ui/Dropdown'
import { PanelDialog } from '@/app/living/_ui/SidePanel'
import { COMMON } from '@/app/living/_ui/text/common'
import s from '@/app/living/_ui/ui.module.scss'

/** One action of the list: an operation (`path`, the same call as ActionButton, with its confirmation and its key where it has one), or a form (`content`) that opens in a side panel. */
export interface MoreAction { id: string; label: string; path?: string; body?: Record<string, unknown>; needsKey?: boolean; confirm?: string; danger?: boolean; content?: ReactNode; title?: string; /** starts the second group, after a thin line */ divider?: boolean }

/**
 * "More actions": a button that only opens a list (docs/living-ui-rules.md, Views of a page). Everyday actions first; after a line, the ones that publish or close. None of them is the main part of a
 * button. Each runs exactly as its own button did: the same call, the same confirmation (focus on Cancel; a double click cannot confirm), the same key, so a retry cannot post twice. A press is never
 * repeated automatically.
 */
export default function MoreActions({ label, actions }: { label: string; actions: MoreAction[] }) {
  const router = useRouter(); const { notify } = useToast(); const t = useT(COMMON); const errText = useErrorText(), btn = useButtonClass()
  const [keys] = useState(() => Object.fromEntries(actions.map((a) => [a.id, newIdempotencyKey()])))
  const [busy, setBusy] = useState<string | null>(null), [res, setRes] = useState<{ ok: boolean; message: string } | null>(null)
  const dialogs = useRef(new Map<string, HTMLDialogElement>()), id = useId()
  if (actions.length === 0) return null
  async function go(a: MoreAction) {
    dialogs.current.get(a.id)?.close(); setBusy(a.id); setRes(null)
    const r = await callFinance(a.path as string, a.body ?? {}, a.needsKey ? keys[a.id] : undefined); setBusy(null)
    if (r.ok) { notify('ok', t('doneToast', { what: a.label })); setRes({ ok: true, message: t('done') }); router.refresh() } else { const m = errText(r); notify('bad', m); setRes({ ok: false, message: m }) }
  }
  function pick(choice: string) {
    const a = actions.find((x) => x.id === choice); if (!a || busy) return
    if (a.content !== undefined || a.confirm) openModal(dialogs.current.get(a.id) ?? null); else void go(a)
  }
  const keep = (a: MoreAction) => (el: HTMLDialogElement | null) => { if (el) dialogs.current.set(a.id, el); else dialogs.current.delete(a.id) }
  return (
    <span>
      <Dropdown options={actions.map((a) => ({ id: a.id, label: a.label, divider: a.divider }))} active={null} align="end" onPick={pick} className={btn('secondary')} name={label} aria-label={label}>
        {busy ? t('working') : label}
      </Dropdown>
      {res ? <span role="status"> <StatusBadge tone={res.ok ? 'ok' : 'bad'}>{res.message}</StatusBadge></span> : null}
      {actions.map((a) => a.content !== undefined
        ? <PanelDialog key={a.id} title={a.title ?? a.label} ref={keep(a)}>{a.content}</PanelDialog>
        : a.confirm ? <dialog key={a.id} ref={keep(a)} className={s.dialog} role="alertdialog" aria-label={a.label} aria-describedby={`${id}-${a.id}`}><p id={`${id}-${a.id}`}>{a.confirm}</p><div className={s.actions}>
            <button type="button" className={btn('secondary')} data-initial-focus onClick={() => dialogs.current.get(a.id)?.close()}>{t('cancel')}</button>
            <button type="button" className={btn(a.danger ? 'danger' : 'primary')} onClick={(e) => { if (isDeliberate(e)) void go(a) }}>{a.label}</button></div></dialog>
        : null)}
    </span>
  )
}
