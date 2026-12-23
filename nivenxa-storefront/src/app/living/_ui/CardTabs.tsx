'use client'
import { useId, useState, type ReactNode } from 'react'
import Choices from './Choices'
import s from './Lists.module.scss'

export interface CardTab { id: string; label: string; badge?: number; content: ReactNode }
/**
 * Choices inside a card (docs/living-ui-rules.md, Tabs of a section): underlined line tabs with counts at the top of the card (Open 2, Resolved 1, All 3), and the list of the chosen one.
 * They only show part of what the page already has; they have no address of their own and send nothing.
 */
export default function CardTabs({ label, tabs, start }: { label: string; tabs: CardTab[]; start?: string }) {
  const [active, setActive] = useState(start ?? tabs[0]?.id), panel = useId()
  const current = tabs.find((x) => x.id === active) ?? tabs[0]
  return (
    <>
      <div className={s.cardTabs}><Choices look="tabs" label={label} options={tabs.map(({ id, label: l, badge }) => ({ id, label: l, badge }))} active={current?.id ?? ''} onPick={setActive} panel={panel} /></div>
      <div role="tabpanel" id={panel} aria-label={current?.label}>{current?.content}</div>
    </>
  )
}
