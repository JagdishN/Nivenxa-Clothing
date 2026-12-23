'use client'
import { useT } from './LangContext'
import { COMM } from './text/community'
import s from './ui.module.scss'

/** The default empty table message, in the reader's language (the shared UI module also renders inside server components, so the hook lives here). */
export default function NothingYet() {
  const t = useT(COMM)
  return <div className={s.state} role="status"><strong>{t('nothingToShow')}</strong></div>
}
