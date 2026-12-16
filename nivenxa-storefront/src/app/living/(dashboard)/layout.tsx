import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { createLivingServerClient } from '@/lib/living/supabaseServer'
import { setLivingFlash, setLivingNotice } from '@/lib/living/flash'
import { getLang } from '@/lib/living/i18n'
import AppFooter from '@/components/global/AppFooter/AppFooter'
import SessionTimeout from './SessionTimeout'
import { syntheticUiEnabled } from '@/lib/living/syntheticUi'
import { currentFinanceMode, currentLifecycle } from '@/lib/living/lifecycle'
import LifecycleNotice from './LifecycleNotice'
import AppShell, { NAV_COOKIE } from '../_ui/AppShell'
import { ToastProvider } from '../_ui/Toast'
import { LangProvider } from '../_ui/LangContext'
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
    await setLivingFlash('error', "We couldn't sign you out. Check your connection and try again.")
    redirect('/living/home')
  }
  await setLivingNotice("You've been signed out.")
  redirect('/living')
}

export default async function LivingAppLayout({ children }: { children: React.ReactNode }) {
  const { userId, email, membership, apartment } = await requireMembership()
  const [lang, jar, mode, lifecycle] = await Promise.all([getLang(), cookies(), currentFinanceMode(), currentLifecycle()])
  return (
    <>
      {syntheticUiEnabled() ? <div role="note" data-synthetic-banner style={{ background: '#1f1f1f', color: '#fff', padding: '0.5rem 1rem', fontWeight: 600 }}>SYNTHETIC UI TEST MODE: synthetic people and data on a local database. This is not real sign-in and not Supabase.</div> : null}
      <LangProvider lang={lang}>
      <ToastProvider>
        <AppShell role={membership.role} financeModule={mode === 'new'} apartmentName={apartment.name} lang={lang} initialMini={jar.get(NAV_COOKIE)?.value === 'mini'}
          userId={userId} email={email} onSignOut={signOutAction} footer={<AppFooter app="living" wide />}>
          <div className={theme.pageShell}>{mode === 'migrating' ? <LifecycleNotice mode={mode} lifecycle={lifecycle} manager={membership.role === 'admin' || membership.role === 'treasurer'} lang={lang} /> : null}{children}</div>
        </AppShell>
      </ToastProvider>
      </LangProvider>
      <SessionTimeout onSignOut={signOutAction} />
    </>
  )
}
