import Link from 'next/link'
import { Notice } from '@/app/living/_ui/ui'
import { translator } from '@/app/living/_ui/i18n'
import { LIFECYCLE } from '@/app/living/_ui/text/lifecycle'
import type { ApartmentLifecycle, FinanceMode } from '@/lib/living/lifecycle'
import type { Lang } from '@/lib/living/i18n'
import s from '@/app/living/_ui/ui.module.scss'

// The status of an apartment moving from its earlier records (package 7k), from the database's lifecycle of THIS apartment. Managers get the two screens that stay open.
export default function LifecycleNotice({ mode, lifecycle, manager, lang }: { mode: FinanceMode; lifecycle: ApartmentLifecycle | null; manager: boolean; lang: Lang }) {
  if (mode === 'new') return null
  const t = translator(LIFECYCLE, lang)
  const posted = lifecycle?.state === 'openings_posted'
  const title = mode === 'legacy' ? t('legacyTitle') : posted ? t('postedTitle') : t('migTitle')
  const lead = mode === 'legacy' ? t('legacyLead') : posted ? t('postedLead') : t('migLead')
  return (
    <div data-lifecycle={lifecycle?.state ?? 'unknown'}>
      <Notice tone="info" title={title}>
        <p>{lead}{lifecycle?.cutoverDate && mode === 'migrating' ? <> {t('cutoverOn', { date: lifecycle.cutoverDate.slice(0, 10) })}</> : null}</p>
        {manager && mode === 'migrating' ? <p className={s.actions}><Link className={s.btn} href="/living/finance/opening">{t('openOpening')}</Link> <Link className={s.btnQuiet} href="/living/finance/history">{t('openHistory')}</Link></p> : null}
      </Notice>
    </div>
  )
}
