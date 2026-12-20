// Bumped whenever the Privacy Policy changes in a way that needs fresh
// consent (see src/data/livingPrivacyPolicy.ts's "Changes to this policy").
// Kept out of consentActions.ts because a 'use server' file may only export
// async functions, not a plain constant.
export const LIVING_CONSENT_POLICY_VERSION = '2026-10-22-terms'

/** The language of the legal texts people are shown and agree to. They are published in English only, whatever the language of the screens: the consent record says so (package 7r). */
export const LIVING_CONSENT_LANGUAGE = 'en'
