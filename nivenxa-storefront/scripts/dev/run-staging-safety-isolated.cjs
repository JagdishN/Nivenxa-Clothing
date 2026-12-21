/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Runs tests/staging-safety-test.cjs UNCHANGED against a throw-away PostgreSQL of its own that really checks passwords (scram-sha-256, a random password, 127.0.0.1 only, its own folder and port).
// The shared local test server accepts any password for local connections, so "wrong password" cannot be tested there. No setting of any existing server, of staging or of production is touched or read: the baseline is built from the files of the repository.
//   PG_BIN=<folder with initdb and pg_ctl>  node scripts/dev/run-staging-safety-isolated.cjs <results.json>
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), crypto = require('crypto'), { spawnSync } = require('child_process'), { Client } = require('pg')
const BIN = process.env.PG_BIN, TEMPLATE = 'nivenxa_baseline_production'
if (!BIN) { console.error('Set PG_BIN. Nothing was run.'); process.exit(2) }
const exe = (n) => path.join(BIN, process.platform === 'win32' ? n + '.exe' : n)
const run = (n, a, o = {}) => { const r = spawnSync(exe(n), a, { encoding: 'utf8', maxBuffer: 1 << 28, ...o }); if (r.status !== 0) throw new Error(`${n} failed (${r.status}): ${String(r.stderr || '').split('\n').slice(0, 3).join(' ')}`); return r.stdout }
const free = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)) }) })
;(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-safety-pg-')), data = path.join(dir, 'data'), pw = crypto.randomBytes(24).toString('hex'), pwFile = path.join(dir, 'pw'), port = await free(); let code = 2, started = false
  try {
    fs.writeFileSync(pwFile, pw); run('initdb', ['-D', data, '-U', 'postgres', '-A', 'scram-sha-256', `--pwfile=${pwFile}`, '-E', 'UTF8', '--locale=C']); fs.rmSync(pwFile)
    run('pg_ctl', ['start', '-D', data, '-w', '-l', path.join(dir, 'log'), '-o', `-p ${port} -c listen_addresses=127.0.0.1`], { stdio: 'ignore' }); started = true
    const url = (p, db) => `postgres://postgres:${p}@127.0.0.1:${port}/${db}`, tryIn = async (p) => { const c = new Client({ connectionString: url(p, 'postgres'), ssl: false }); try { await c.connect(); await c.end(); return 'accepted' } catch (e) { return e.code } }
    const proof = { right: await tryIn(pw), wrong: await tryIn('not-the-password') }
    if (proof.right !== 'accepted' || proof.wrong !== '28P01') throw new Error('this server does not check passwords: ' + JSON.stringify(proof))
    console.log('isolated server: the right password is accepted, a wrong one is refused by the server (28P01)')
    const root = path.join(__dirname, '..', '..'), b = spawnSync(process.execPath, [path.join(root, 'scripts', 'staging', 'build-baseline-local.cjs'), '--state', 'production', '--out', path.join(dir, 'catalogue.json')], { encoding: 'utf8', env: { ...process.env, NIVENXA_DB_SSL: '0', NIVENXA_TEST_DATABASE_URL: url(pw, 'postgres') } })
    if (b.status !== 0) throw new Error('the baseline could not be built: ' + String(b.stderr || b.stdout).slice(0, 300))
    const t = spawnSync(process.execPath, [path.join(root, 'tests', 'staging-safety-test.cjs'), ...process.argv.slice(2, 3)], { stdio: 'inherit', env: { ...process.env, NIVENXA_TEST_PG_ADMIN_URL: url(pw, 'postgres'), NIVENXA_TEMPLATE_DB: TEMPLATE } }); code = t.status ?? 2
  } catch (e) { console.error('NOT RUN:', String(e.message).replaceAll(pw, '***')) } finally { if (started) try { run('pg_ctl', ['stop', '-D', data, '-m', 'fast', '-w'], { stdio: 'ignore' }) } catch { /* reported by the port check */ } fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }) }
  process.exit(code)
})()
