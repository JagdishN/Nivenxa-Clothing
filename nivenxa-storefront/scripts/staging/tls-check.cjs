/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Read-only proof that TLS verification on the staging database is REALLY strict (certificate AND host name). Run through the launcher:
//   npm run staging:tls
// It sends no credentials in the negative tests (the handshake is refused before any startup packet), never disables verification, and prints
// codes and pass/fail only. The one positive connection runs `select 1`-style read-only queries.
//   P  right CA + right host name           -> must connect
//   N1 wrong CA (an unrelated public root)  -> must be rejected
//   N2 no CA (system trust store only)      -> must be rejected
//   N3 right CA, connect by IP address      -> must be rejected (host name does not match)
//   N4 right CA, wrong server name (SNI/identity) at the TLS layer -> must be rejected
const net = require('net')
const tls = require('tls')
const dns = require('dns').promises
const { Client } = require('pg')
const { tlsOptions, sanitise, inspectDbEnv } = require('../lib/conn-diagnostics.cjs')
const { markValidated } = require('../lib/validation-marker.cjs')

const e = process.env
if (e.NIVENXA_TARGET !== 'staging') { console.error('Run through the launcher: npm run staging:tls. Nothing was run.'); process.exit(3) }
const cfg = inspectDbEnv(e)
if (cfg.problems.length) { console.error('Invalid staging database configuration (no connection was attempted):\n - ' + cfg.problems.join('\n - ')); process.exit(2) }
if (['localhost', '127.0.0.1'].includes(e.SUPABASE_host)) { console.error('This probe is for a remote Supabase host. Nothing was run.'); process.exit(2) }

const CERT_ERRORS = /SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|CERT_|ALTNAME|HAS_EXPIRED|DEPTH_ZERO/
let failures = 0
const line = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : '')); if (!ok) failures++ }

/** Negotiates PostgreSQL's SSLRequest, then a TLS handshake with the given options. Resolves with {ok} or {code}. */
function handshake(host, tlsOpts) {
  return new Promise((resolve) => {
    const s = net.connect(Number(e.SUPABASE_port), host)
    const done = (r) => { try { s.destroy() } catch { /* closed */ } resolve(r) }
    s.setTimeout(15000, () => done({ code: 'TIMEOUT' }))
    s.on('error', (err) => done({ code: err.code || 'ERR' }))
    s.once('connect', () => s.write(Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]))) // SSLRequest
    s.once('data', (d) => {
      if (d[0] !== 0x53) return done({ code: 'SERVER_REFUSED_TLS' })
      const t = tls.connect({ socket: s, ...tlsOpts })
      t.once('secureConnect', () => done({ ok: true }))
      t.once('error', (err) => done({ code: err.code || 'ERR' }))
    })
  })
}

;(async () => {
  const good = tlsOptions(e, e.SUPABASE_host)
  line('configured TLS is strict (rejectUnauthorized true) and uses the configured CA file', good.ssl && good.ssl.rejectUnauthorized === true && !!good.ssl.ca, good.mode)
  const c = new Client({ host: e.SUPABASE_host, port: Number(e.SUPABASE_port), database: e.SUPABASE_database || 'postgres', user: e.SUPABASE_user, password: e.SUPABASE_DB_PASSWORD, ssl: good.ssl, connectionTimeoutMillis: 15000 })
  try { await c.connect(); await c.query('begin read only'); const r = await c.query("select current_database() d, split_part(version(), ' ', 2) v"); await c.query('rollback'); line('P  right CA + right host name: connected, read-only query ran', true, 'postgres ' + r.rows[0].v) } catch (err) { line('P  right CA + right host name: connected', false, (err.code || '?') + ' ' + sanitise(err.message).slice(0, 80)) } finally { await c.end().catch(() => {}) }
  const ca = good.ssl.ca
  const r1 = await handshake(e.SUPABASE_host, { servername: e.SUPABASE_host, ca: tls.rootCertificates[0], rejectUnauthorized: true })
  line('N1 wrong CA is rejected', !r1.ok && CERT_ERRORS.test(r1.code || ''), r1.code)
  const r2 = await handshake(e.SUPABASE_host, { servername: e.SUPABASE_host, rejectUnauthorized: true })
  line('N2 no CA configured (system trust only) is rejected', !r2.ok && CERT_ERRORS.test(r2.code || ''), r2.code)
  const ip = (await dns.lookup(e.SUPABASE_host)).address
  const r3 = await handshake(ip, { ca, rejectUnauthorized: true })
  line('N3 right CA but connecting by IP address (host name mismatch) is rejected', !r3.ok && /ALTNAME/.test(r3.code || ''), r3.code)
  const r4 = await handshake(e.SUPABASE_host, { ca, servername: 'wrong.example.com', rejectUnauthorized: true })
  line('N4 right CA but the wrong server name is rejected', !r4.ok && /ALTNAME/.test(r4.code || ''), r4.code)
  const r5 = await handshake(e.SUPABASE_host, { ca, servername: e.SUPABASE_host, rejectUnauthorized: true })
  line('P2 right CA + right server name at the TLS layer is accepted', r5.ok === true, r5.code)
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nTLS verification is strict: right trust is accepted, wrong CA / no CA / wrong host name / wrong server name are all rejected')
  if (!failures) markValidated('tls-check', { checks: 7 })
  process.exit(failures ? 1 : 0)
})().catch((err) => { console.error('ERR', sanitise(err && err.message)); process.exit(2) })
