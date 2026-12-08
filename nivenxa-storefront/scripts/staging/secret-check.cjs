/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// READ-ONLY verification of the staging API SECRET key.  npm run staging:secret-check
// It performs ONE supported read-only Auth Admin operation (auth.admin.listUsers with a page size of 1) and nothing else: it never creates, updates or deletes anything.
// FAILS CLOSED. Before any network call it requires that:
//   * the staging project reference below (a committed constant, independent of any environment file) is the ONLY project reference found in every configured address and identity
//     (SUPABASE_URL, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_JWKS_URL, the database host/user), and that the API address and the database user name the SAME project;
//   * the reference is not a production reference, and the API host is exactly <reference>.supabase.co over https;
//   * a secret key is present.
// It prints ONLY: the operation, the project reference, and PASS or FAIL with a generic reason. Never a credential, token, user record, count of users or raw response body.
const STAGING_PROJECT_REF = 'ynmqvpkkygbekowbodun'
const { PRODUCTION_REFS, refsFromEnv } = require('../lib/target-guard.cjs')

/** Pure decision: does the environment identify exactly the expected staging project? Returns { ok, reason, ref }. No network. */
function checkIdentity(env) {
  const refs = refsFromEnv(env)
  const found = Object.entries(refs).filter(([, v]) => v)
  if (!env.SUPABASE_URL) return { ok: false, reason: 'SUPABASE_URL is not set' }
  if (!refs.SUPABASE_URL) return { ok: false, reason: 'the API address does not identify a Supabase project' }
  if (!refs.SUPABASE_host && !refs.SUPABASE_user) return { ok: false, reason: 'the database identity does not identify a Supabase project' }
  for (const [, v] of found) if (PRODUCTION_REFS.includes(v)) return { ok: false, reason: 'a configured address or identity is the PRODUCTION project' }
  const distinct = [...new Set(found.map(([, v]) => v))]
  if (distinct.length !== 1) return { ok: false, reason: 'the API and database configuration refer to different projects' }
  if (distinct[0] !== STAGING_PROJECT_REF) return { ok: false, reason: 'the configured project is not the expected staging project' }
  let u; try { u = new URL(env.SUPABASE_URL) } catch { return { ok: false, reason: 'the API address is not a valid URL' } }
  if (u.protocol !== 'https:' || u.hostname !== `${STAGING_PROJECT_REF}.supabase.co`) return { ok: false, reason: 'the API address is not exactly https://<staging reference>.supabase.co' }
  if (!env.SUPABASE_SECRET_KEY || env.SUPABASE_SECRET_KEY === env.SUPABASE_PUBLISHABLE_KEY) return { ok: false, reason: 'no distinct secret key is configured' }
  return { ok: true, ref: distinct[0] }
}

/** Runs the check. `createClient` is injectable so tests never touch the network. Returns { ok, reason, ref, operation }. */
async function verify(env, createClient) {
  const id = checkIdentity(env)
  const base = { operation: 'auth.admin.listUsers (read-only, page size 1)', ref: id.ref || null }
  if (!id.ok) return { ...base, ok: false, reason: id.reason }
  try {
    const sb = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
    const { error } = await sb.auth.admin.listUsers({ page: 1, perPage: 1 })
    if (error) { const s = Number(error.status); return { ...base, ok: false, reason: s === 401 || s === 403 ? 'the secret key was rejected (authentication failure)' : 'the operation failed' } }
    return { ...base, ok: true, reason: 'the secret key is accepted by the expected staging project' }
  } catch {
    return { ...base, ok: false, reason: 'the operation could not be completed (network or TLS failure)' }
  }
}

module.exports = { STAGING_PROJECT_REF, checkIdentity, verify }

if (require.main === module) {
  verify(process.env, require('@supabase/supabase-js').createClient).then((r) => {
    console.log(`operation: ${r.operation}`)
    console.log(`project:   ${r.ref || '(not verified)'}`)
    console.log(`result:    ${r.ok ? 'PASS' : 'FAIL'}  ${r.reason}`)
    process.exitCode = r.ok ? 0 : 1
  })
}
