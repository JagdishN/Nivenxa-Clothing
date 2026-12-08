// Target guard: stops scripts, tests and development servers from writing to the NIVENXA PRODUCTION Supabase project by accident,
// and from writing to ANY project that has not been explicitly declared as staging (for example another client's project).
//
// The production project reference below is public (it is visible in the deployed site's JavaScript and in NEXT_PUBLIC_SUPABASE_URL);
// it is an identifier, not a secret. No key, password or token is ever read, printed or stored by this module.
//
// Purposes:
//   read         read-only queries
//   write        creates or changes data or schema (seeding, imports, migrations)
//   destructive  deletes data, truncates, resets (tests that clean up, purge scripts)
// Rules:
//   * Any Supabase reference found in the environment must be the SAME project (a staging URL with a production database
//     host, or the reverse, is refused as a mixed target).
//   * Production: read only with NIVENXA_ALLOW_PRODUCTION_READ=1. write/destructive are refused unless
//     NIVENXA_ALLOW_PRODUCTION_WRITE=I_HAVE_WRITTEN_APPROVAL AND NIVENXA_PRODUCTION_APPROVAL_REF (8+ characters) are set. Tests and the
//     development server never accept those overrides.
//   * Any non-production project: write/destructive need NIVENXA_TARGET=staging, so an unknown project is never written to.
const PRODUCTION_REFS = ['pbntpdlvaikwmqagqnyi']

const REF_PATTERNS = [/([a-z0-9]{20})\.supabase\.(?:co|in|net)/i, /^postgres\.([a-z0-9]{20})$/i, /^db\.([a-z0-9]{20})\./i]

function refOf(value) {
  if (!value) return null
  const s = String(value)
  for (const p of REF_PATTERNS) { const m = s.match(p); if (m) return m[1].toLowerCase() }
  return null
}

/** Every project reference present in the environment, by source (no values other than the reference are returned). */
function refsFromEnv(env) {
  const sources = { SUPABASE_URL: env.SUPABASE_URL, NEXT_PUBLIC_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL, SUPABASE_JWKS_URL: env.SUPABASE_JWKS_URL, SUPABASE_host: env.SUPABASE_host, SUPABASE_user: env.SUPABASE_user, STAGING_SUPABASE_URL: env.STAGING_SUPABASE_URL }
  const refs = {}
  for (const [k, v] of Object.entries(sources)) { const r = refOf(v); if (r) refs[k] = r }
  return refs
}

function evaluateTarget(env, purpose, opts = {}) {
  const refs = refsFromEnv(env)
  const distinct = [...new Set(Object.values(refs))]
  const isTestOrDev = !!opts.testOrDev
  if (distinct.length === 0) return { ok: purpose === 'read' || env.NIVENXA_TARGET === 'local', kind: 'unknown', refs, reason: 'No Supabase project reference was found in the environment, so the target cannot be classified.' }
  if (distinct.length > 1) return { ok: false, kind: 'mixed', refs, reason: `The environment mixes more than one Supabase project (${Object.entries(refs).map(([k, v]) => `${k}=${v}`).join(', ')}). Fix the environment file so every Supabase setting belongs to one project.` }
  const ref = distinct[0]
  if (PRODUCTION_REFS.includes(ref)) {
    if (purpose === 'read') {
      return env.NIVENXA_ALLOW_PRODUCTION_READ === '1' ? { ok: true, kind: 'production', refs, reason: 'production read allowed explicitly' } : { ok: false, kind: 'production', refs, reason: 'This is the PRODUCTION project. Read-only access needs NIVENXA_ALLOW_PRODUCTION_READ=1.' }
    }
    if (!isTestOrDev && env.NIVENXA_ALLOW_PRODUCTION_WRITE === 'I_HAVE_WRITTEN_APPROVAL' && String(env.NIVENXA_PRODUCTION_APPROVAL_REF || '').length >= 8) return { ok: true, kind: 'production', refs, reason: 'production write allowed by explicit approval reference' }
    return { ok: false, kind: 'production', refs, reason: `This is the PRODUCTION project and the operation is "${purpose}". ${isTestOrDev ? 'Tests and development servers can never write to production.' : 'It needs NIVENXA_ALLOW_PRODUCTION_WRITE=I_HAVE_WRITTEN_APPROVAL and NIVENXA_PRODUCTION_APPROVAL_REF set to the reference of the written approval.'}` }
  }
  if (purpose !== 'read' && env.NIVENXA_TARGET !== 'staging' && env.NIVENXA_TARGET !== 'local') return { ok: false, kind: 'undeclared', refs, reason: `Project ${ref} is not the production project but has not been declared as staging. Set NIVENXA_TARGET=staging only if this is the nivenxa-staging project.` }
  return { ok: true, kind: env.NIVENXA_TARGET === 'staging' ? 'staging' : 'other', refs, reason: 'ok' }
}

function describe(res) { return `target: ${res.kind}; project references seen: ${JSON.stringify(res.refs)}` }

/** For standalone scripts: prints a plain message and exits with code 3 when the operation is not allowed. */
function assertSafeScriptTarget({ purpose, script, env = process.env }) {
  const res = evaluateTarget(env, purpose)
  if (!res.ok) {
    console.error(`\nREFUSED by the target guard (${script || 'script'}, ${purpose}): ${res.reason}\n${describe(res)}\nNothing was run.\n`)
    process.exit(3)
  }
  console.log(`[target guard] ${script || 'script'}: ${purpose} allowed (${res.kind})`)
  return res
}

/** For tests that receive a database URL directly. Returns {kind, label}; exits when it is not a safe test target. */
function assertTestDatabaseTarget(url, env = process.env) {
  if (!url) { console.error('Set NIVENXA_TEST_DATABASE_URL to a LOCAL PostgreSQL or the STAGING project. Nothing was run.'); process.exit(2) }
  let host = ''
  try { host = new URL(url).hostname } catch { console.error('NIVENXA_TEST_DATABASE_URL is not a valid URL. Nothing was run.'); process.exit(2) }
  let user = ''
  try { user = decodeURIComponent(new URL(url).username) } catch {}
  const ref = refOf(host) || refOf(user)
  if (ref && PRODUCTION_REFS.includes(ref)) { console.error('REFUSED: the test database URL is the PRODUCTION project. Tests never run against production. Nothing was run.'); process.exit(3) }
  if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) return { kind: 'local', label: host }
  if (ref && env.NIVENXA_TARGET === 'staging') return { kind: 'staging', label: ref }
  console.error(`REFUSED: ${ref ? `project ${ref} is not declared as staging (set NIVENXA_TARGET=staging only for nivenxa-staging)` : 'the host is neither localhost nor a recognised Supabase staging project'}. Nothing was run.`)
  process.exit(3)
}

module.exports = { PRODUCTION_REFS, refOf, refsFromEnv, evaluateTarget, assertSafeScriptTarget, assertTestDatabaseTarget }
