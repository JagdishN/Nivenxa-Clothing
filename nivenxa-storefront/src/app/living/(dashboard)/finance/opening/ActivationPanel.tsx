import Drawer from '@/app/living/_ui/Drawer'
import { ErrorState, Notice, Section, StatusBadge } from '@/app/living/_ui/ui'
import { translator } from '@/app/living/_ui/i18n'
import { LIFECYCLE } from '@/app/living/_ui/text/lifecycle'
import { requireMembership } from '@/lib/living/auth'
import { currentLifecycle } from '@/lib/living/lifecycle'
import type { Lang } from '@/lib/living/i18n'
import OpForm from '../OpForm'
import s from '@/app/living/_ui/ui.module.scss'

// Package 7k: after the opening balances are posted, the ADMINISTRATOR activates the apartment. The figures shown come from the database's own preview (the stored
// reconciliation, run by the database); the button sends only a note and an explicit confirmation, never a result. The three outcomes are shown apart and never merged:
// this apartment, the checks shared by all apartments, and the whole system (other apartments not ready do not stop this one, and are not called ready by it).
interface Preview { apartment?: { result?: string; reasons?: string[]; state?: string }; shared_integrity?: string; environment?: { overall?: string; not_ready_elsewhere?: string[] } }

export default async function ActivationPanel({ apiBase, lang }: { apiBase: string; lang: Lang }) {
  const { supabase, apartment, membership } = await requireMembership()
  if (membership.role !== 'admin') return null
  const t = translator(LIFECYCLE, lang)
  const lc = await currentLifecycle()
  if (lc?.state === 'active') return lc.activatedAt ? <Section title={t('actTitle')}><p><StatusBadge tone="ok">{t('actDone', { date: lc.activatedAt.slice(0, 10) })}</StatusBadge></p></Section> : null
  if (lc?.state !== 'openings_posted') return null
  const { data, error } = await supabase.rpc('biz_activation_preview', { p_apartment: apartment.id })
  if (error || !data) return <Section title={t('actTitle')}><ErrorState title={t('actUnavailable')} /></Section>
  const p = data as Preview
  const ready = p.apartment?.result === 'READY'
  const badge = (ok: boolean, yes: string, no: string) => <StatusBadge tone={ok ? 'ok' : 'bad'}>{ok ? yes : no}</StatusBadge>
  return (
    <Section title={t('actTitle')} actions={ready ? <Drawer label={t('actButton')}>
      <OpForm compact path={`${apiBase}/opening/activate`} submit={t('actButton')} effect={t('actEffect')} fields={[{ name: 'note', label: t('actNote'), required: true }, { name: 'confirm', label: t('actConfirm'), type: 'checkbox' }]} />
    </Drawer> : null}>
      <p>{t('actLead')}</p>
      <ul className={s.plainList}>
        <li>{t('actApartment')}: {badge(ready, t('ready'), t('notReady'))}</li>
        <li>{t('actShared')}: {badge(p.shared_integrity === 'PASS', t('pass'), t('fail'))}</li>
        <li>{t('actEnvironment')}: {badge(p.environment?.overall === 'PASS', t('ready'), t('notReady'))}{p.environment?.overall !== 'PASS' ? <span className={s.sub}> {t('actEnvNote')}</span> : null}</li>
      </ul>
      {!ready && p.apartment?.reasons?.length ? <Notice tone="warn" title={t('actReasons')}><ul>{p.apartment.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul></Notice> : null}
    </Section>
  )
}
