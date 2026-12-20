'use server'
import { createLivingServerClient } from './supabaseServer'
import { LIVING_CONSENT_LANGUAGE, LIVING_CONSENT_POLICY_VERSION } from './consentVersion'

/**
 * Records that the signed-in person agrees to the current Terms of Use and Privacy Policy. The database keeps every agreement (which texts, in which language, when);
 * agreeing twice adds nothing, and only the current version is accepted (package 7r, living_accept_terms).
 *
 * PG-D3: the caller decides what to tell the person. Sign-up and the consent screen use this, so a consent that could not be recorded is reported and offered again,
 * never passed over (an unrecorded consent holds the person at the consent screen on their next page).
 */
export async function tryRecordLivingConsent(): Promise<{ ok: true } | { ok: false; code: string | null }> {
  const supabase = await createLivingServerClient()
  const { error } = await supabase.rpc('living_accept_terms', { p_version: LIVING_CONSENT_POLICY_VERSION, p_language: LIVING_CONSENT_LANGUAGE })
  if (error) { console.error('[living] consent not recorded', error.code); return { ok: false, code: error.code ?? null } }
  return { ok: true }
}
