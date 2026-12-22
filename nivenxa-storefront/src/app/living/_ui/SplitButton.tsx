'use client'
import { useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { buttonClass } from './Button'
import Dropdown from './Dropdown'
import { useT } from './LangContext'
import { openModal } from './modal'
import { PanelDialog } from './SidePanel'
import { COMMON } from './text/common'
import s from './Button.module.scss'

/** One action: `content` opens in a side panel under `title`, `href` leads to a page, `onSelect` runs. */
export interface SplitAction { id: string; label: string; title?: string; content?: ReactNode; href?: string; /** `href` answers with a file: a plain download link, never fetched ahead */ file?: boolean; onSelect?: () => void }
/**
 * The most common action, and an arrow that opens the related ones. Pass only the actions the reader's role can use: with one left it is a normal button, with none it is nothing.
 * Never put delete, reverse or reject first (docs/living-ui-rules.md, Buttons).
 */
export default function SplitButton({ actions, kind = 'primary' }: { actions: SplitAction[]; kind?: 'primary' | 'secondary' }) {
  const t = useT(COMMON), panels = useRef(new Map<string, HTMLDialogElement>())
  if (actions.length === 0) return null
  const [main, ...rest] = actions
  const run = (a: SplitAction) => { if (a.content !== undefined) openModal(panels.current.get(a.id) ?? null); else a.onSelect?.() }
  const first = main.href !== undefined && main.file
    ? <a className={buttonClass(kind)} href={main.href} download>{main.label}</a>
    : main.href !== undefined
    ? <Link className={buttonClass(kind)} href={main.href}>{main.label}</Link>
    : <button type="button" className={buttonClass(kind)} aria-haspopup={main.content !== undefined ? 'dialog' : undefined} onClick={() => run(main)}>{main.label}</button>
  return (
    <>
      {rest.length === 0 ? first : (
        <span className={s.split} data-split>
          {first}
          <Dropdown options={rest.map((a) => ({ id: a.id, label: a.label, href: a.href, file: a.file }))} active={null} align="end" onPick={(id) => { const a = rest.find((x) => x.id === id); if (a) run(a) }}
            className={`${buttonClass(kind)} ${s.arrow}`} name={main.label} aria-label={t('moreActions', { what: main.label })} />
        </span>
      )}
      {actions.filter((a) => a.content !== undefined).map((a) => <PanelDialog key={a.id} title={a.title ?? a.label} ref={(el) => { if (el) panels.current.set(a.id, el); else panels.current.delete(a.id) }}>{a.content}</PanelDialog>)}
    </>
  )
}
