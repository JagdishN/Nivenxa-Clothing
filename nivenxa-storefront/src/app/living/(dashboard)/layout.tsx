import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { createLivingServerClient } from '@/lib/living/supabaseServer'
import { setLivingFlash, setLivingNotice } from '@/lib/living/flash'
import { getLang } from '@/lib/living/i18n'
import LivingFooter from '../_ui/LivingFooter'
import SessionTimeout from './SessionTimeout'
import { syntheticUiEnabled } from '@/lib/living/syntheticUi'
import { currentFinanceMode, currentLifecycle } from '@/lib/living/lifecycle'
import LifecycleNotice from './LifecycleNotice'
import ApartmentGuard from './ApartmentGuard'
import ActionGuard from './ActionGuard'
import AppShell from '../_ui/AppShell'
import { NAV_COOKIE } from '../_ui/nav'
import { ToastProvider } from '../_ui/Toast'
import { getZoneForDisplay } from '@/lib/living/region'
import { ZoneProvider } from '../_ui/ZoneContext'
import { LangProvider } from '../_ui/LangContext'
import { translator } from '../_ui/i18n'
import { COMM } from '../_ui/text/community'
import { START } from '../_ui/text/start'
import theme from '../LivingTheme.module.scss'

// One noindex for the whole member-only dashboard subtree rather than one per page — every one of them requires `requireMembership()`
// below and is private, per-apartment data. follow: false too: there's nothing on these pages worth a crawler following onward into.
// This layout wraps only the (dashboard) route group — NOT living/page.tsx or living/layout.tsx, which stay indexable.
export const metadata: Metadata = { robots: { index: false, follow: false } }

async function signOutAction() {
  'use server'
  const supabase = await createLivingServerClient()
  const { error } = await supabase.auth.signOut()
  if (error) {
    // Still signed in: say so (a confirmation here would be false) and stay inside the app.
    await setLivingFlash('error', translator(COMM, await getLang())('couldNotSignOut'))
    redirect('/living/home')
  }
  await setLivingNotice(translator(START, await getLang())('signedOut'))
  redirect('/living')
}

export default async function LivingAppLayout({ children }: { children: React.ReactNode }) {
  const { supabase, userId, email, membership, apartment, chosenApartment } = await requireMembership()
  const [lang, jar, mode, lifecycle, zone] = await Promise.all([getLang(), cookies(), currentFinanceMode(), currentLifecycle(), getZoneForDisplay(supabase, apartment.id)])
  return (
    <>
      {syntheticUiEnabled() ? <div role="note" data-synthetic-banner style={{ background: 'var(--nx-active)', color: 'var(--nx-on-active)', padding: '0.5rem 1rem', fontWeight: 600 }}>SYNTHETIC UI TEST MODE: synthetic people and data on a local database. This is not real sign-in and not Supabase.</div> : null}
      <LangProvider lang={lang}>
      <ZoneProvider zone={zone}>
      <ToastProvider>
        {/* PG-D2: a tab rendered for one apartment is stopped (made inert, with a Reload dialog) once the person switches apartment in another tab. */}
        <ActionGuard apartmentId={apartment.id} />
        <ApartmentGuard renderedChoice={chosenApartment} apartmentName={apartment.name} />
        <div id="nx-living-app">
        <AppShell role={membership.role} financeModule={mode === 'new'} apartmentName={apartment.name} lang={lang} initialMini={jar.get(NAV_COOKIE)?.value === 'mini'}
          userId={userId} email={email} onSignOut={signOutAction} footer={<LivingFooter lang={lang} />}>
          <div className={theme.pageShell}>{mode === 'migrating' ? <LifecycleNotice mode={mode} lifecycle={lifecycle} manager={membership.role === 'admin' || membership.role === 'treasurer'} lang={lang} /> : null}{children}</div>
        </AppShell>
        </div>
      </ToastProvider>
      </ZoneProvider>
      </LangProvider>
      <SessionTimeout onSignOut={signOutAction} />
    </>
  )
}
