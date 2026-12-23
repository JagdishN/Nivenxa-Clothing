/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Sanitised connection diagnostics (NXP-027). Nothing in this module ever returns, prints or stores a password, a key, a token or a connection string.
// It reports only NON-SENSITIVE facts about a database connection configuration: project reference, host class, port, database name, user class,
// connection mode and TLS mode. Rejected values are described by their problem, never echoed.
const fs = require('fs')
const { X509Certificate } = require('crypto')
const { refOf } = require('./target-guard.cjs')

const LOOPBACK = ['localhost', '127.0.0.1', '::1', '[::1]']
const SECRET_ENV_NAMES = ['SUPABASE_DB_PASSWORD', 'SUPABASE_SECRET_KEY', 'SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'ANTHROPIC_API_KEY', 'ADMIN_TOURNAMENTS_PASSWORD', 'ADMIN_FEEDBACK_PASSWORD', 'STAGING_SUPABASE_SECRET_KEY', 'STAGING_SUPABASE_PUBLISHABLE_KEY']

/** Connection mode from host and port: session pooler (5432), transaction pooler (6543), direct, or local. */
function modeOf(host, port) {
  if (LOOPBACK.includes(host)) return 'local'
  if (/\.pooler\.supabase\.com$/i.test(host || '')) return Number(port) === 6543 ? 'transaction-pooler' : 'session-pooler'
  if (/^db\.[a-z0-9]{20}\.supabase\.co$/i.test(host || '')) return 'direct'
  return 'other'
}

/** Returns {problems: string[], info: object}. problems describe what is wrong WITHOUT quoting any value. */
function inspectDbEnv(env) {
  const problems = []
  const host = env.SUPABASE_host
  const user = env.SUPABASE_user
  const port = env.SUPABASE_port || '5432'
  const db = env.SUPABASE_database || 'postgres'
  for (const k of ['SUPABASE_host', 'SUPABASE_user', 'SUPABASE_DB_PASSWORD']) if (!env[k]) problems.push(k + ' is not set')
  if (host && !/^[A-Za-z0-9.-]+$/.test(host) && !['::1', '[::1]'].includes(host)) problems.push('SUPABASE_host must be a bare host name only (not a connection URI; no user, password, port or path). The value was rejected and is not shown. Put the user, password, port and database in their own settings')
  if (!/^\d{1,5}$/.test(String(port))) problems.push('SUPABASE_port must be a number')
  const hostOk = host && !problems.some((p) => p.startsWith('SUPABASE_host must'))
  const ref = hostOk || user ? (refOf(hostOk ? host : '') || refOf(user)) : null
  const info = { host: hostOk ? host : null, hostClass: hostOk ? modeOf(host, port) : 'invalid-or-missing', port: Number(port) || null, database: db, userClass: user ? (/^postgres\.[a-z0-9]{20}$/i.test(user) ? 'postgres.<project-ref>' : user === 'postgres' ? 'postgres' : 'other') : 'missing', projectRef: ref, passwordSet: !!env.SUPABASE_DB_PASSWORD }
  return { problems, info }
}

/** Reads and VALIDATES the CA bundle: it must exist, be non-empty PEM, contain at least one CA certificate, and none may be expired. Returns {pem, certs}. */
function loadCa(file) {
  const f = String(file).replace(/^["']|["']$/g, '')
  if (!fs.existsSync(f)) throw new Error('SUPABASE_CA_CERT_FILE points to a file that does not exist')
  const txt = fs.readFileSync(f, 'utf8')
  const blocks = txt.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) || []
  if (!txt.trim()) throw new Error('SUPABASE_CA_CERT_FILE points to an EMPTY file')
  if (!blocks.length) throw new Error('SUPABASE_CA_CERT_FILE does not contain a PEM certificate (expected -----BEGIN CERTIFICATE-----)')
  const certs = blocks.map((b) => new X509Certificate(b))
  if (!certs.some((c) => c.ca)) throw new Error('SUPABASE_CA_CERT_FILE contains no CA certificate (a server certificate cannot be a trust anchor)')
  const now = Date.now()
  if (certs.some((c) => new Date(c.validTo).getTime() < now || new Date(c.validFrom).getTime() > now)) throw new Error('SUPABASE_CA_CERT_FILE contains a certificate that is expired or not yet valid')
  return { pem: txt, certs }
}

/** Non-sensitive description of the configured CA (subject, validity and fingerprint of a PUBLIC certificate). */
function describeCa(env) {
  if (!env.SUPABASE_CA_CERT_FILE) return { configured: false }
  try {
    const { certs } = loadCa(env.SUPABASE_CA_CERT_FILE)
    return { configured: true, certificates: certs.map((c) => ({ subject: c.subject.split('\n').find((l) => l.startsWith('CN=')) || c.subject, validTo: c.validTo, sha256: c.fingerprint256 })) }
  } catch (e) { return { configured: true, problem: e.message } }
}

/** TLS options. Strict by default (certificate AND hostname verified). Supabase poolers present a chain signed by the Supabase Root 2021 CA, which system trust stores do not contain, so SUPABASE_CA_CERT_FILE is required. */
function tlsOptions(env, host) {
  if (LOOPBACK.includes(host)) return { ssl: undefined, mode: 'none (local)' }
  if (env.SUPABASE_CA_CERT_FILE) return { ssl: { ca: loadCa(env.SUPABASE_CA_CERT_FILE).pem, rejectUnauthorized: true }, mode: 'verified (custom CA file)' }
  if (env.NIVENXA_ALLOW_INSECURE_TLS === '1' && env.NIVENXA_TARGET === 'staging') return { ssl: { rejectUnauthorized: false }, mode: 'UNVERIFIED (explicit staging-only override)' }
  return { ssl: { rejectUnauthorized: true }, mode: 'verified (system trust store ONLY: SUPABASE_CA_CERT_FILE is not set)' }
}

/** Replaces every known secret value and any connection string in a message. Safe to print. */
function sanitise(msg, env = process.env) {
  let m = String(msg)
  const dynamic = Object.keys(env).filter((k) => /(PASSWORD|SECRET|TOKEN|PRIVATE|API_KEY|_KEY$|DATABASE_URL|CONNECTION)/i.test(k))
  for (const k of SECRET_ENV_NAMES.concat(['SUPABASE_host'], dynamic)) {
    const v = env[k]
    if (v && String(v).length > 3) m = m.split(String(v)).join('<' + k + ' redacted>')
  }
  const pw = env.SUPABASE_DB_PASSWORD
  if (pw && pw.length > 3) { try { m = m.split(encodeURIComponent(pw)).join('<password redacted>') } catch { /* ignore */ } }
  return m.replace(/postgres(ql)?:\/\/\S+/gi, '<connection string redacted>').replace(/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '<token redacted>').replace(/sb_(secret|publishable)_[A-Za-z0-9_-]+/g, '<key redacted>')
}

module.exports = { inspectDbEnv, tlsOptions, loadCa, describeCa, loadCa, describeCa, sanitise, modeOf, SECRET_ENV_NAMES }
