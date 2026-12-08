'use server'
import { getSupabaseAdmin } from './supabase'
import { getChessSession } from './chessAuth'
import { CHESS_CONSENT_POLICY_VERSION } from './chessConsentVersion'
import { decideConsentWrite, isConsentCurrent, type ChessAccountType } from './consentRules'

export type { ChessAccountType } from './consentRules'

/**
 * True once the signed-in user has a consent row on file for the CURRENT
 * policy version — false for a guest (no session), an account that
 * predates this feature, or one whose consent_policy_version is stale
 * (e.g. every account that consented before Terms of Use existed), so a
 * Terms/Privacy change that bumps CHESS_CONSENT_POLICY_VERSION makes
 * existing users see the consent step once more on their next login.
 */
export async function hasChessConsent(): Promise<boolean> {
  const session = await getChessSession()
  if (!session) return false
  const supabase = getSupabaseAdmin()
  const { data, error } = await supabase
    .from('chess_profiles')
    .select('consent_policy_version')
    .eq('user_id', session.userId)
    .maybeSingle()
  if (error) {
    console.error('hasChessConsent: select failed —', error.message)
    return false
  }
  return isConsentCurrent(data, CHESS_CONSENT_POLICY_VERSION)
}

export type RecordConsentResult = { ok: true } | { ok: false; reason: 'not_signed_in' | 'invalid_type' | 'classification_locked' | 'failed' }

/**
 * Call only once a session exists (after a successful OTP verify). The account always comes from the SERVER session, never from the
 * request. The first consent fixes the account's adult/child classification; a later consent can only renew the consent time and
 * policy version for that same classification. Changing the classification is not possible from here (and the database refuses it
 * too: see the chess_profiles_protect trigger in 20261203100000_d1_security_containment.sql).
 */
export async function recordChessConsent(accountType: ChessAccountType): Promise<RecordConsentResult> {
  const session = await getChessSession()
  if (!session) return { ok: false, reason: 'not_signed_in' }
  const supabase = getSupabaseAdmin()
  const now = new Date().toISOString()

  const read = async () => supabase.from('chess_profiles').select('account_type').eq('user_id', session.userId).maybeSingle()
  const first = await read()
  if (first.error) {
    console.error('recordChessConsent: select failed —', first.error.message)
    return { ok: false, reason: 'failed' }
  }

  let decision = decideConsentWrite(first.data, accountType)
  if (decision === 'invalid') return { ok: false, reason: 'invalid_type' }
  if (decision === 'locked') return { ok: false, reason: 'classification_locked' }

  if (decision === 'insert') {
    const { error } = await supabase.from('chess_profiles').insert({ user_id: session.userId, account_type: accountType, consent_at: now, consent_policy_version: CHESS_CONSENT_POLICY_VERSION })
    if (!error) return { ok: true }
    if (error.code !== '23505') {
      console.error('recordChessConsent: insert failed —', error.message)
      return { ok: false, reason: 'failed' }
    }
    // A parallel request created the row first: decide again against what is now stored.
    const second = await read()
    if (second.error) return { ok: false, reason: 'failed' }
    decision = decideConsentWrite(second.data, accountType)
    if (decision === 'locked') return { ok: false, reason: 'classification_locked' }
    if (decision !== 'renew') return { ok: false, reason: 'failed' }
  }

  // Renewal: only the consent fields are written; account_type is not part of this update.
  const { error } = await supabase.from('chess_profiles').update({ consent_at: now, consent_policy_version: CHESS_CONSENT_POLICY_VERSION }).eq('user_id', session.userId)
  if (error) {
    console.error('recordChessConsent: update failed —', error.message)
    return { ok: false, reason: 'failed' }
  }
  return { ok: true }
}
