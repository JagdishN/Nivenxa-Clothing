/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// LOCAL ONLY. The owner's UI/UX review environment of NIVENXA Living: a NORMAL production build on http://localhost:3105 with synthetic people and data. It has its own PostgreSQL cluster (port 54335, database
// nivenxa_synthetic_review), its own stand-in for the sign-in, data and file services (port 55335), its own build folder (.next-review) and its own folder for files and logs. It shares nothing with ports 3000, 3100,
// 3101, 3102, 3104 or 3107. Every service setting is overridden, so nothing in a local .env file is used and nothing real can be reached. NOT Supabase. The sign-in code is fixed and works here only.
//   node scripts/dev/owner-review-env.cjs start | stop | status | build | serve
//     start    starts the database and the application when they are stopped; it never seeds or resets anything      stop   stops both      build   makes the production build (the application must be stopped)
//     serve    runs the application in this window (used by start)
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawn, spawnSync } = require('child_process')
const HOME = process.env.REVIEW_HOME || 'D:\\NIVENXA-Backups\\Living\\UIUX-Review', BIN = process.env.PG_BIN || 'D:\\NIVENXA-Backups\\Living\\Manual-Acceptance\\pg-runtime\\bin'
const APP = 3105, SERVICE = 55335, PG = 54335, DB = 'nivenxa_synthetic_review', DIST = '.next-review', CODE = '123456'
const root = path.join(__dirname, '..', '..'), LOGS = path.join(HOME, 'logs'), DATA = path.join(HOME, 'pgdata'), LOG = path.join(LOGS, 'app-3105.log'), next = path.join('node_modules', 'next', 'dist', 'bin', 'next')
const url = () => `postgres://postgres:${encodeURIComponent(fs.readFileSync(path.join(HOME, '.secret', 'pg-password.txt'), 'utf8').trim())}@localhost:${PG}/${DB}`
const at = `http://127.0.0.1:${SERVICE}`
const env = () => ({ ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', NIVENXA_DIST_DIR: DIST, NIVENXA_FINANCE_MODULE: '1', NEXT_PUBLIC_SUPABASE_URL: at, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'local-not-a-key', SUPABASE_URL: at,
  SUPABASE_SECRET_KEY: 'local-not-a-key', SUPABASE_PUBLISHABLE_KEY: 'local-not-a-key', ANTHROPIC_API_KEY: '', ADMIN_TOURNAMENTS_PASSWORD: crypto.randomBytes(12).toString('hex'), ADMIN_FEEDBACK_PASSWORD: crypto.randomBytes(12).toString('hex'),
  NIVENXA_EXTRACTION_PROVIDER: '', NIVENXA_SYNTHETIC_UI: '', NIVENXA_SYNTHETIC_DATABASE_URL: '', NIVENXA_TEST_DATABASE_URL: '', NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN: '', NEXT_PUBLIC_SHOPIFY_STOREFRONT_ACCESS_TOKEN: '', NEXT_PUBLIC_META_PIXEL_ID: '', NEXT_PUBLIC_GA_MEASUREMENT_ID: '' })
const pgCtl = (...a) => spawnSync(path.join(BIN, 'pg_ctl.exe'), a, { windowsHide: true, stdio: 'ignore' }).status   // never a pipe: the server would keep it open
const dbRunning = () => pgCtl('status', '-D', DATA) === 0
const listener = (port) => { const m = String(spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true }).stdout).split('\n').find((l) => l.includes('LISTENING') && l.includes(`:${port} `)); return m ? Number(m.trim().split(/\s+/).pop()) : 0 }
const answers = async () => { try { return (await fetch(`http://localhost:${APP}/living`)).status === 200 } catch { return false } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const commands = {
  build() {
    if (listener(APP)) throw new Error('Stop the review application first.')
    const file = path.join(root, 'tsconfig.json'), before = fs.readFileSync(file, 'utf8')
    fs.rmSync(path.join(root, DIST), { recursive: true, force: true })
    const b = spawnSync(process.execPath, [next, 'build', '--webpack'], { cwd: root, env: env(), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); fs.writeFileSync(path.join(root, DIST + '-build.log'), (b.stdout || '') + (b.stderr || ''))
    console.log(b.status === 0 ? 'BUILD OK' : 'BUILD FAILED\n' + String(b.stdout).slice(-1500) + String(b.stderr).slice(-1500)); console.log('tsconfig.json ' + (fs.readFileSync(file, 'utf8') === before ? 'unchanged' : 'CHANGED')); process.exitCode = b.status ? 1 : 0
  },
  async serve() {
    const { startLocalService } = require('./lib/local-service.cjs')
    const service = await startLocalService({ databaseUrl: url(), port: SERVICE, reviewCode: CODE, filesDir: path.join(HOME, 'files', 'uploaded') })
    const srv = spawn(process.execPath, [next, 'start', '-H', 'localhost', '-p', String(APP)], { cwd: root, env: env(), stdio: 'inherit', windowsHide: true })
    const end = async () => { srv.kill(); await service.stop().catch(() => undefined); process.exit(0) }; process.on('SIGINT', end); process.on('SIGTERM', end); srv.on('exit', (c) => process.exit(c || 0))
  },
  async start() {
    fs.mkdirSync(LOGS, { recursive: true })
    if (!dbRunning() && pgCtl('start', '-D', DATA, '-w', '-t', '120', '-l', path.join(LOGS, 'postgres.log')) !== 0) throw new Error('The database did not start; see ' + path.join(LOGS, 'postgres.log'))
    if (!listener(APP)) { const fd = fs.openSync(LOG, 'a'); spawn(process.execPath, [__filename, 'serve'], { cwd: root, detached: true, windowsHide: true, stdio: ['ignore', fd, fd], env: process.env }).unref() }
    for (let i = 0; i < 60; i++) { if (await answers()) { console.log(`READY: http://localhost:${APP}/living   (sign-in code ${CODE})`); return } await sleep(1000) }
    throw new Error('The application did not answer; see ' + LOG)
  },
  stop() { const id = listener(SERVICE); if (id) spawnSync('taskkill', ['/T', '/F', '/PID', String(id)], { windowsHide: true }); if (dbRunning()) pgCtl('stop', '-D', DATA, '-m', 'fast', '-w'); console.log('stopped') },
  async status() { console.log(`database ${dbRunning() ? 'running' : 'stopped'} (port ${PG}); application ${(await answers()) ? 'answers' : 'does not answer'} (port ${APP})`) },
}
const run = commands[process.argv[2]]
if (!run) { console.error('Use: start | stop | status | build | serve'); process.exit(2) }
Promise.resolve().then(run).catch((e) => { console.error('ERROR: ' + e.message); process.exit(1) })
