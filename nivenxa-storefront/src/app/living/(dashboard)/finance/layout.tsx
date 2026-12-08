import { cssVariables } from '@nivenxa/brand-tokens'

// Sets the shared brand variables (--nx-*) for the finance workspaces. The values come from @nivenxa/brand-tokens, the same definitions the mobile theme uses. Scoped to this subtree: nothing else is restyled.
export default function FinanceLayout({ children }: { children: React.ReactNode }) {
  return <div style={cssVariables() as React.CSSProperties}>{children}</div>
}
