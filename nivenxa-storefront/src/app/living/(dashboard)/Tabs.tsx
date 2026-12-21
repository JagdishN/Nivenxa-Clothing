'use client'
import { useId, useState, type ReactNode } from 'react'
import Choices from '../_ui/Choices'
import { useT } from '../_ui/LangContext'
import { COMMON } from '../_ui/text/common'

export interface TabDef {
  id: string
  label: string
  badge?: number | string
  content: ReactNode
}

/**
 * The choices inside one of the earlier pages: a small switch, or the "View" dropdown when there are more than four or they do not fit (Choices.tsx).
 *
 * Plain client-side state, not a ?tab= query param: switching is purely a display concern here, not something that needs its own URL (and query-string tab state was explicitly unwanted
 * on these pages). The page does all its data fetching once, server-side, before handing pre-rendered content for every tab to this component; nothing here refetches on a switch.
 */
export default function Tabs({ tabs, defaultTab }: { tabs: TabDef[]; defaultTab?: string }) {
  const t = useT(COMMON)
  const [active, setActive] = useState(defaultTab ?? tabs[0]?.id), panel = useId()
  const activeTab = tabs.find((x) => x.id === active) ?? tabs[0]
  return (
    <div>
      <Choices label={t('sections')} options={tabs.map(({ id, label: l, badge }) => ({ id, label: l, badge }))} active={activeTab?.id ?? ''} onPick={setActive} panel={panel} />
      <div role="tabpanel" id={panel} aria-label={activeTab?.label}>{activeTab?.content}</div>
    </div>
  )
}
