// Stops a LOCAL DEVELOPMENT server (next dev) from talking to the PRODUCTION Supabase project by accident.
// Active only when NODE_ENV === 'development', so deployed builds (including staging deploys, which run in production mode) are unaffected.
// The production project reference is public (it appears in the deployed site's JavaScript); it is an identifier, not a secret.
// Keep PRODUCTION_PROJECT_REFS equal to PRODUCTION_REFS in scripts/lib/target-guard.cjs (a unit test enforces it).
export const PRODUCTION_PROJECT_REFS = ['pbntpdlvaikwmqagqnyi'] as const

export function projectRefOf(value: string | undefined): string | null {
  const m = String(value ?? '').match(/([a-z0-9]{20})\.supabase\.(?:co|in|net)/i)
  return m ? m[1].toLowerCase() : null
}

export function isProductionProjectUrl(value: string | undefined): boolean {
  const ref = projectRefOf(value)
  return !!ref && (PRODUCTION_PROJECT_REFS as readonly string[]).includes(ref)
}

export function assertNotProductionInDevelopment(urls: (string | undefined)[], env: Record<string, string | undefined> = process.env): void {
  if (env.NODE_ENV !== 'development') return
  if (env.NIVENXA_ALLOW_PRODUCTION_IN_DEV === '1') return
  if (!urls.some(isProductionProjectUrl)) return
  throw new Error(
    'This development server is configured for the PRODUCTION Supabase project, which development must not use. ' +
      'Run `npm run dev:staging` (needs .env.staging.local: see docs/staging-setup.md), or, only if you accept the risk, set NIVENXA_ALLOW_PRODUCTION_IN_DEV=1.'
  )
}
