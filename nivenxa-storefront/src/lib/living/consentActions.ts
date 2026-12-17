'use server'
import { createLivingServerClient } from './supabaseServer'
import { LIVING_CONSENT_POLICY_VERSION } from './consentVersion'

/**
 * Records consent for the CURRENT session's own user — living_record_consent()
 * is SECURITY DEFINER and scoped to auth.uid() internally (see
 * supabase/migrations/20261022090100_living_consent.sql), which is what lets this run through
 * the normal RLS-governed client even for an Owner/Treasurer who can't
 * otherwise UPDATE their own living_memberships row directly.
 */
export async function recordLivingConsent(): Promise<void> {
  const supabase = await createLivingServerClient()
  const { error } = await supabase.rpc('living_record_consent', { p_policy_version: LIVING_CONSENT_POLICY_VERSION })
  if (error) throw new Error(`recordLivingConsent: rpc failed — ${error.message}`)
}

/**
 * PG-D3: the same call, but the caller decides what to tell the person. Sign-up and the consent screen use this, so a consent that could not be recorded
 * is reported and offered again, never passed over (an unrecorded consent holds the person at the consent screen on their next page).
 */
export async function tryRecordLivingConsent(): Promise<{ ok: true } | { ok: false; code: string | null }> {
  const supabase = await createLivingServerClient()
  const { error } = await supabase.rpc('living_record_consent', { p_policy_version: LIVING_CONSENT_POLICY_VERSION })
  if (error) { console.error('[living] consent not recorded', error.code); return { ok: false, code: error.code ?? null } }
  return { ok: true }
}
