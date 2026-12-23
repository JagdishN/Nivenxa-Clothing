import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { Notice, PageHeader } from '@/app/living/_ui/ui'
import { START } from '@/app/living/_ui/text/start'
import { translator } from '@/app/living/_ui/i18n'
import s from '@/app/living/_ui/ui.module.scss'
import { currentFinanceMode, currentLifecycle } from '@/lib/living/lifecycle'
import MigrationGate from './MigrationGate'
import LifecycleNotice from '../LifecycleNotice'

// The finance workspaces share the member-area frame ((dashboard)/layout.tsx): brand variables, notifications and the synthetic-mode banner are set there once.
// Financial work stays closed while an apartment's money records are not open (an apartment registered by the older two-step path whose second step failed).
// The database refuses money operations without the records anyway; this only says so plainly and points the administrator to the safe retry on Getting started.
// If the set-up view cannot be read, nothing is hidden: the database remains the guard.
export default async function FinanceLayout({ children }: { children: React.ReactNode }) {
  const { supabase, apartment, membership } = await requireMembership()
  // the apartment's lifecycle (package 7k), from the database: while it moves from its earlier records only the opening balances and the history open, for managers;
  // an apartment still on its earlier records sees why. The database refuses the same writes whatever is shown here.
  const mode = await currentFinanceMode()
  if (mode !== 'new') {
    const lang = await getLang(), lifecycle = await currentLifecycle(), manager = membership.role === 'admin' || membership.role === 'treasurer'
    // while migrating, the member-area frame already shows the status and the two open screens; an apartment on its earlier records is told here
    if (mode === 'migrating') return manager ? <MigrationGate>{children}</MigrationGate> : null
    return <div><LifecycleNotice mode={mode} lifecycle={lifecycle} manager={manager} lang={lang} /></div>
  }
  const { data, error } = await supabase.from('biz_v_apartment_setup').select('regional_settings').eq('apartment_id', apartment.id).maybeSingle()
  // Residents cannot read the set-up view (no row comes back): for them nothing is gated here, and the database still refuses what they may not do.
  if (error || !data || (data as { regional_settings: boolean }).regional_settings) return children
  const t = translator(START, await getLang())
  const admin = membership.role === 'admin'
  return (
    <div>
      <PageHeader title={t('gateTitle')} />
      <Notice tone="warn">{admin ? t('gateLeadAdmin') : t('gateLeadMember')}</Notice>
      {admin ? <p><Link className={s.btn} href="/living/start">{t('sRecordsFix')}</Link></p> : null}
    </div>
  )
}
