'use client'
import { usePathname } from 'next/navigation'
import { pathOpenDuringMigration } from '@/lib/living/lifecycleRules'

// While an apartment moves from its earlier records (package 7k), a MANAGER sees only the opening balances and the earlier records among the finance screens; the member-area
// frame shows the status and the links. The server layout already gives other members nothing; the database refuses every write the lifecycle does not allow, whatever is shown.
export default function MigrationGate({ children }: { children: React.ReactNode }) {
  return pathOpenDuringMigration(usePathname()) ? <>{children}</> : null
}
