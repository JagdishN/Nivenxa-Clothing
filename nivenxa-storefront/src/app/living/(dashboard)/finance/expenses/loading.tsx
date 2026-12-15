import { getLang } from '@/lib/living/i18n'
import { translator } from '@/app/living/_ui/i18n'
import { EXPENSE } from '@/app/living/_ui/text/expenses'
import s from '@/app/living/_ui/ui.module.scss'
export default async function Loading() { const t = translator(EXPENSE, await getLang()); return <div className={s.root} role="status" aria-live="polite"><p className={s.sub}>{t('loading')}</p></div> }
