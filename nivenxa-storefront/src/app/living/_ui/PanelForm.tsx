'use client'
import type { ReactNode } from 'react'
import { buttonClass } from './Button'
import KeepForm, { type KeepResult } from './KeepForm'
import { useT } from './LangContext'
import { panelStyles, usePanel } from './SidePanel'
import { COMMON } from './text/common'
import s from './Lists.module.scss'

/**
 * A form in a side panel (docs/living-ui-rules.md, Forms in a side panel): its fields, then Cancel and the main action at the bottom of the panel. It sends the same fields to the same action as
 * the form it replaces; once that went through, the panel closes (`stay`: it stays open, for a list that is added to, such as Categories). `name` and `value`: the main button sends them, as the
 * Save button of a row did (only_row). `side`: an action about the same thing at the start of the bottom row, such as Remove, with its own confirmation.
 */
export default function PanelForm({ action, submit, children, emptyAfter, stay, name, value, side, label }: {
  action: (fd: FormData) => Promise<KeepResult>
  submit: string
  children: ReactNode
  emptyAfter?: boolean
  stay?: boolean
  name?: string
  value?: string
  side?: ReactNode
  label?: string
}) {
  const t = useT(COMMON), panel = usePanel()
  return (
    <KeepForm action={action} className={panelStyles.form} label={label ?? submit} emptyAfter={emptyAfter} onSaved={stay ? undefined : panel?.close}
      foot={<div className={panelStyles.foot}>
        {side ? <span className={s.side}>{side}</span> : null}
        <button type="button" className={buttonClass('secondary')} onClick={panel?.close}>{t('cancel')}</button>
        <button type="submit" className={buttonClass('primary')} name={name} value={value}>{submit}</button>
      </div>}>
      {children}
    </KeepForm>
  )
}

/** A field of a form in a panel: its label, the box, and a short hint under it. */
export function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return <div className={s.field}><label htmlFor={id}>{label}</label>{children}{hint ? <span className={s.hint} id={`${id}-hint`}>{hint}</span> : null}</div>
}
