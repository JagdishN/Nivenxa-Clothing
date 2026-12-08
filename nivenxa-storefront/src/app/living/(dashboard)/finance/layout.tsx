import { cssVariables } from '@nivenxa/brand-tokens'
import { ToastProvider } from './Toast'
import { syntheticUiEnabled } from '@/lib/living/syntheticUi'

// Sets the shared brand variables (--nx-*) for the finance workspaces. The values come from @nivenxa/brand-tokens, the same definitions the mobile theme uses. Scoped to this subtree: nothing else is restyled.
export default function FinanceLayout({ children }: { children: React.ReactNode }) {
  return (
    <div style={cssVariables() as React.CSSProperties}>
      {syntheticUiEnabled() ? <div role="note" style={{ background: 'var(--nx-text)', color: 'var(--nx-surface)', padding: '0.5rem 1rem', fontWeight: 600 }}>SYNTHETIC UI TEST MODE: synthetic people and data on a local database. This is not real sign-in and not Supabase.</div> : null}
      <ToastProvider>{children}</ToastProvider>
    </div>
  )
}
