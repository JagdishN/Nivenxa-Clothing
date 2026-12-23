// Pure decision rule for recording consent, kept out of the 'use server' file so it can be unit-tested.
//
// An account's adult/child classification is set ONCE, at the first consent, and is never changed by the account holder. A later
// consent (a renewal after a policy change) may only refresh the consent time and policy version for the SAME classification.
// A request for a different classification is refused, not silently applied or silently ignored.

export type ChessAccountType = 'adult' | 'child'
export type ConsentDecision = 'insert' | 'renew' | 'locked' | 'invalid'

export function isAccountType(v: unknown): v is ChessAccountType {
  return v === 'adult' || v === 'child'
}

export function decideConsentWrite(existing: { account_type: string } | null, requested: unknown): ConsentDecision {
  if (!isAccountType(requested)) return 'invalid'
  if (!existing) return 'insert'
  return existing.account_type === requested ? 'renew' : 'locked'
}

/**
 * D1-R04: consent counts ONLY if the stored policy version is exactly the current one. A missing row, a missing or empty version, a stale
 * version, a version that differs in case or surrounding spaces, and a non-string are all "no consent": the person is asked again.
 */
export function isConsentCurrent(row: { consent_policy_version?: unknown } | null | undefined, currentVersion: string): boolean {
  if (typeof currentVersion !== 'string' || currentVersion.length === 0) return false
  return !!row && typeof row.consent_policy_version === 'string' && row.consent_policy_version === currentVersion
}
