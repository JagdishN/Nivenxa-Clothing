/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Regression tests for the staging TLS incident (SELF_SIGNED_CERT_IN_CHAIN): configuration delivery, CA validation, and real strict verification
// against a LOCAL TLS server with throw-away certificates (OpenSSL CLI). No network, no Supabase, no credentials.
//   node tests/tls-config-test.cjs [results.json]
const fs = require('fs')
const os = require('os')
const net = require('net')
const tls = require('tls')
const path = require('path')
const { spawnSync } = require('child_process')
const { Client } = require('pg')
const lib = require('../scripts/lib/conn-diagnostics.cjs')

const ROOT = path.resolve(__dirname, '..')
const LAUNCHER = path.join(ROOT, 'scripts', 'ops', 'with-env.cjs')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nxtls-'))
const results = []
let pass = 0
let fail = 0
let skipped = 0
function check(name, ok, detail) { results.push({ name, ok: !!ok, detail: ok ? undefined : detail }); if (ok) pass++; else { fail++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) } }
const CERT_ERR = /SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|CERT_|ALTNAME|HAS_EXPIRED|DEPTH_ZERO/
const ossl = (args, cwd = tmp) => spawnSync('openssl', args, { cwd, encoding: 'utf8' })
const have = ossl(['version']).status === 0

function makeCa(name, extra = []) {
  const r = ossl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', name + '.key', '-out', name + '.crt', '-days', '30', '-subj', '/CN=' + name, '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign', ...extra])
  return r.status === 0
}
function makeLeaf(name, caName, san) {
  ossl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', name + '.key', '-out', name + '.csr', '-subj', '/CN=' + san.replace(/^DNS:/, '')])
  fs.writeFileSync(path.join(tmp, name + '.ext'), 'subjectAltName=' + san + '\n')
  return ossl(['x509', '-req', '-in', name + '.csr', '-CA', caName + '.crt', '-CAkey', caName + '.key', '-CAcreateserial', '-out', name + '.crt', '-days', '30', '-extfile', name + '.ext']).status === 0
}
const read = (f) => fs.readFileSync(path.join(tmp, f), 'utf8')

/** A PostgreSQL-flavoured TLS server: answers the SSLRequest with 'S' and then does a real TLS handshake, then closes. */
function tlsServer(keyFile, certFile) {
  const server = net.createServer((sock) => {
    sock.on('error', () => {})
    sock.once('data', () => {
      sock.write('S')
      const t = new tls.TLSSocket(sock, { isServer: true, key: read(keyFile), cert: read(certFile) })
      t.on('error', () => {})
      t.once('secure', () => setTimeout(() => t.destroy(), 50))
    })
  })
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res({ server, port: server.address().port })))
}
async function pgAttempt(host, port, ssl) {
  const c = new Client({ host, port, user: 'u', password: 'x', database: 'd', ssl, connectionTimeoutMillis: 5000 })
  try { await c.connect(); return { code: 'CONNECTED' } } catch (e) { return { code: e.code || '', msg: String(e.message) } } finally { await c.end().catch(() => {}) }
}
function handshake(port, host, opts) {
  return new Promise((resolve) => {
    const s = net.connect(port, host)
    const done = (r) => { try { s.destroy() } catch { /* closed */ } resolve(r) }
    s.setTimeout(5000, () => done({ code: 'TIMEOUT' }))
    s.on('error', (e) => done({ code: e.code }))
    s.once('connect', () => s.write(Buffer.from([0, 0, 0, 8, 4, 210, 22, 47])))
    s.once('data', (d) => { if (d[0] !== 0x53) return done({ code: 'NO_TLS' }); const t = tls.connect({ socket: s, ...opts }); t.once('secureConnect', () => done({ ok: true })); t.once('error', (e) => done({ code: e.code })) })
  })
}
const launch = (envText, siblingTemplate, childSrc) => {
  const dir = fs.mkdtempSync(path.join(tmp, 'l-'))
  fs.writeFileSync(path.join(dir, '.env.staging.local'), envText)
  if (siblingTemplate !== undefined) fs.writeFileSync(path.join(dir, '.env.staging.example'), siblingTemplate)
  const child = path.join(dir, 'child.cjs'); fs.writeFileSync(child, childSrc)
  return spawnSync('node', [LAUNCHER, path.join(dir, '.env.staging.local'), '--purpose', 'read', '--', 'node', child], { cwd: ROOT, encoding: 'utf8' })
}
const STG = 'NIVENXA_TARGET=staging\nSUPABASE_URL=https://abcdefghijklmnopqrst.supabase.co\nNEXT_PUBLIC_SUPABASE_URL=https://abcdefghijklmnopqrst.supabase.co\n'
const CHILD = "console.log('CA_SET=' + Boolean(process.env.SUPABASE_CA_CERT_FILE) + ' VALUE_HAS_QUOTES=' + /^[\"']|[\"']$/.test(process.env.SUPABASE_CA_CERT_FILE || ''))\n"

;(async () => {
  // ── delivery: the exact defect (the setting sat in .env.staging.example, which the launcher never reads) ──
  let r = launch(STG + 'SUPABASE_CA_CERT_FILE="D:/x/ca.crt"\n', undefined, CHILD)
  check('launcher passes SUPABASE_CA_CERT_FILE from .env.staging.local to the child (quotes removed)', /CA_SET=true VALUE_HAS_QUOTES=false/.test(r.stdout), { o: r.stdout, e: r.stderr.slice(0, 200) })
  r = launch(STG, 'SUPABASE_CA_CERT_FILE="D:/x/ca.crt"\nSUPABASE_DB_PASSWORD=SentinelPw_7c41e2b9\n', CHILD)
  check('REGRESSION: a CA setting placed ONLY in .env.staging.example is NOT delivered to the child', /CA_SET=false/.test(r.stdout), { o: r.stdout })
  check('REGRESSION: the launcher WARNS (names only) that the template holds values the launcher does not read', /WARNING: \.env\.staging\.example/.test(r.stderr) && /SUPABASE_CA_CERT_FILE/.test(r.stderr) && /SUPABASE_DB_PASSWORD/.test(r.stderr) && !/SentinelPw|D:\/x\/ca\.crt/.test(r.stderr), { e: r.stderr.slice(0, 300) })
  r = launch(STG, 'SUPABASE_CA_CERT_FILE=\nSUPABASE_DB_PASSWORD=\n', CHILD)
  check('no warning when the template holds names only', !/WARNING/.test(r.stderr), { e: r.stderr.slice(0, 200) })

  // ── tlsOptions: shape and fail-closed defaults (no files needed) ──
  const noCa = lib.tlsOptions({ NIVENXA_TARGET: 'staging' }, 'aws-1-x.pooler.supabase.com')
  check('without a CA the mode says plainly that ONLY the system trust store is used (verification stays on)', noCa.ssl.rejectUnauthorized === true && /system trust store ONLY/.test(noCa.mode), noCa)
  check('rejectUnauthorized can never be false unless the explicit STAGING-only override is set (and never for any other target)', lib.tlsOptions({ NIVENXA_ALLOW_INSECURE_TLS: '1' }, 'h.example').ssl.rejectUnauthorized === true && lib.tlsOptions({ NIVENXA_ALLOW_INSECURE_TLS: '1', NIVENXA_TARGET: 'local' }, 'h.example').ssl.rejectUnauthorized === true)

  if (!have) { skipped = 1; console.log('SKIPPED: OpenSSL CLI not available, so the certificate-based tests did not run (this is NOT a pass).') } else {
    check('(setup) test CA, wrong CA, leaf and expired CA generated', makeCa('rootA') && makeCa('rootB') && makeLeaf('leafA', 'rootA', 'DNS:localhost') && makeLeaf('leafOther', 'rootA', 'DNS:other.example'))
    const expiredOk = makeCa('expiredCa', ['-not_before', '20200101000000Z', '-not_after', '20200102000000Z'])
    // ── CA file validation ──
    const bad = (file, re, label) => { let m = ''; try { lib.tlsOptions({ SUPABASE_CA_CERT_FILE: file }, 'x.pooler.supabase.com') } catch (e) { m = e.message } check('CA file validation: ' + label, re.test(m), m) }
    bad(path.join(tmp, 'missing.crt'), /does not exist/, 'a missing file is rejected with a clear message')
    fs.writeFileSync(path.join(tmp, 'empty.crt'), ''); bad(path.join(tmp, 'empty.crt'), /EMPTY/, 'an empty file is rejected')
    fs.writeFileSync(path.join(tmp, 'notpem.crt'), 'this is not a certificate'); bad(path.join(tmp, 'notpem.crt'), /does not contain a PEM certificate/, 'a non-PEM file is rejected')
    bad(path.join(tmp, 'leafA.crt'), /no CA certificate/, 'a server (leaf) certificate is rejected as a trust anchor')
    if (expiredOk) bad(path.join(tmp, 'expiredCa.crt'), /expired/, 'an expired CA is rejected'); else { skipped++; console.log('SKIPPED: this OpenSSL cannot create an expired test certificate') }
    const q = lib.tlsOptions({ SUPABASE_CA_CERT_FILE: '"' + path.join(tmp, 'rootA.crt') + '"' }, 'x.pooler.supabase.com')
    check('a quoted path is accepted and the CERTIFICATE CONTENT (not the path) reaches the pg ssl.ca with rejectUnauthorized true', q.ssl.rejectUnauthorized === true && q.ssl.ca === read('rootA.crt') && /BEGIN CERTIFICATE/.test(q.ssl.ca), { mode: q.mode })
    const d = lib.describeCa({ SUPABASE_CA_CERT_FILE: path.join(tmp, 'rootA.crt') })
    check('describeCa reports subject, expiry and SHA-256 of the public CA only', d.configured && d.certificates[0].subject === 'CN=rootA' && /^[0-9A-F:]{95}$/.test(d.certificates[0].sha256), d)

    // ── real strict verification against a local TLS server ──
    const { server, port } = await tlsServer('leafA.key', 'leafA.crt')
    try {
      const good = { ca: read('rootA.crt'), rejectUnauthorized: true }
      let a = await pgAttempt('localhost', port, good)
      check('pg + RIGHT CA + right host name: TLS handshake accepted (no certificate error)', !CERT_ERR.test(a.code + a.msg), a)
      a = await pgAttempt('localhost', port, { ca: read('rootB.crt'), rejectUnauthorized: true })
      check('pg + WRONG CA: rejected with a certificate error', CERT_ERR.test(a.code), a)
      a = await pgAttempt('localhost', port, { rejectUnauthorized: true })
      check('pg + NO CA (system trust only): rejected (the SELF_SIGNED_CERT_IN_CHAIN situation)', CERT_ERR.test(a.code), a)
      const other = await tlsServer('leafOther.key', 'leafOther.crt')
      try {
        a = await pgAttempt('localhost', other.port, good)
        check('pg + RIGHT CA but the certificate is for a DIFFERENT host name (other.example): rejected (host name verification is on)', /ALTNAME/.test(a.code), a)
      } finally { other.server.close() }
      a = await pgAttempt('127.0.0.1', port, good)
      check('NOTE pg quirk: connecting by IP makes pg check the certificate against the default name "localhost", not the IP (so production config must always use the host NAME)', !CERT_ERR.test(a.code + a.msg), a)
      let h = await handshake(port, '127.0.0.1', { ca: read('rootA.crt'), servername: 'localhost', rejectUnauthorized: true })
      check('TLS layer: right CA + right server name: accepted', h.ok === true, h)
      h = await handshake(port, '127.0.0.1', { ca: read('rootA.crt'), servername: 'wrong.example.com', rejectUnauthorized: true })
      check('TLS layer: right CA + WRONG server name: rejected (host name verification is on)', /ALTNAME/.test(h.code || ''), h)
      h = await handshake(port, '127.0.0.1', { ca: read('rootB.crt'), servername: 'localhost', rejectUnauthorized: true })
      check('TLS layer: wrong CA: rejected', CERT_ERR.test(h.code || ''), h)
    } finally { server.close() }
  }

  fs.rmSync(tmp, { recursive: true, force: true })
  console.log(`\ntls-config tests: ${pass} passed, ${fail} failed${skipped ? `, ${skipped} skipped` : ''}`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), pass, fail, skipped, results }, null, 2))
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error('TEST HARNESS ERROR', e); process.exit(2) })
