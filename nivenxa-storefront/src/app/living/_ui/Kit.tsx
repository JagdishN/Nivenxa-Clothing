'use client'
import { createContext, useContext, type ReactNode } from 'react'
import { buttonClass, type ButtonKind } from './Button'
import ui from './ui.module.scss'
import s from './Kit.module.scss'

// The root of a page that has the shared components (docs/living-ui-rules.md). The forms and buttons that other sections use too (OpForm, ActionButton, Drawer) look for it: inside it they
// take the new look, elsewhere they stay as they are until that section is redesigned.
const In = createContext(false)
export const useKit = () => useContext(In)
export default function Kit({ children }: { children: ReactNode }) {
  return <In.Provider value={true}><div className={`${ui.root} ${s.kit}`} data-kit>{children}</div></In.Provider>
}
const EARLIER: Record<ButtonKind, string> = { primary: ui.btn, secondary: ui.btnQuiet, text: ui.linkBtn, danger: ui.btnDanger }
/** The class of a button in a component that is used by pages with and without the new look. */
export function useButtonClass() {
  const kit = useKit()
  return (kind: ButtonKind) => (kit ? buttonClass(kind) : EARLIER[kind])
}
