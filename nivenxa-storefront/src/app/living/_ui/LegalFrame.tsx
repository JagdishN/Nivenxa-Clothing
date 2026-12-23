import type { ReactNode } from 'react'
import Link from 'next/link'
import { getLang } from '@/lib/living/i18n'
import LivingFooter from './LivingFooter'
import Mark from './Mark'
import s from './Public.module.scss'
import legal from './Legal.module.scss'

/** Terms and Privacy in Living's look: white header, slim footer. The words of the policies, and the shared components that lay them out, are not changed. */
export default async function LegalFrame({ children }: { children: ReactNode }) {
  return (
    <div className={`${s.page} ${legal.frame}`}>
      <header className={s.header}><div className={s.headerLine}>
        <Link href="/living" className={s.logo} aria-label="Nivenxa Living"><Mark className={s.mark} /><span>Nivenxa <b>Living</b></span></Link>
      </div></header>
      {/* The legal texts exist in English only: declared as English so a screen reader set to Telugu or Hindi reads them correctly (PG-D5). */}
      <main id="main" lang="en" className={legal.main}>{children}</main>
      <LivingFooter lang={await getLang()} apps />
    </div>
  )
}
