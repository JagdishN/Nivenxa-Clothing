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
