/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Starts the Next.js development server for SYNTHETIC UI TEST MODE on a local database, with a CLEAN build folder every time.
//   node scripts/dev/start-synthetic-server.cjs --port 3101 --db nivenxa_synthetic_auto [--provider simulated]
//
// KNOWN LIMITATION OF THE DEVELOPMENT SERVER (Next.js 16.2.6, webpack, Windows), and what this launcher does about it. After a restart the dev server answers EVERY nested API route with the HTML 404 page until a watched
// source file changes once (measured: a clean build folder, a reused one, the persistent webpack cache switched off and file polling all behave the same; what flips it is any file event after start-up, for example the
// tsconfig.json rewrite Next.js performs when it meets a new build folder, or touching one route file). Pages are unaffected. The production build is not affected (no on-demand registration).
// So the launcher does the one thing that fixes it, once, where it belongs: when the server says Ready it refreshes the modification time of tsconfig.json (no content change, nothing for git to see) and then probes an
// API route until it answers JSON instead of the HTML 404, and only then prints ROUTES-READY. Tests wait for that line; no test touches files.
// The database must be local and synthetic.
const fs = require('fs'), path = require('path'), { spawn } = require('child_process')
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > -1 ? process.argv[i + 1] : d }
const port = Number(arg('port', '3101')), db = arg('db', 'nivenxa_synthetic_auto'), provider = arg('provider', 'simulated')
const DIST = { 3101: '.next-synthetic-auto', 3102: '.next-synthetic-accept' }   // 3101 = automated tests, 3102 = a future separate acceptance server; never 3000 (other applications) or 3100 (the owner's server and build folder)
if (!DIST[port]) { console.error('Only ports 3101 and 3102 may be used by this launcher (never 3000 or 3100).'); process.exit(3) }
if (!/^nivenxa_synthetic_[a-z0-9_]{1,30}$/.test(db)) { console.error('The database must be a synthetic one (nivenxa_synthetic_...).'); process.exit(3) }
const url = process.env.NIVENXA_TEST_DATABASE_URL || process.env.NIVENXA_SYNTHETIC_ADMIN_URL
if (!url) { console.error('Set NIVENXA_TEST_DATABASE_URL to the local admin connection (the database name is replaced).'); process.exit(3) }
const u = new URL(url); if (!/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) { console.error('The database must be local.'); process.exit(3) }
u.pathname = '/' + db
const root = path.resolve(__dirname, '..', '..')
const dist = DIST[port]   // both folders are listed in tsconfig.json, so Next.js never rewrites that file
const distAbs = path.join(root, dist)
if (path.dirname(distAbs) !== root || !/^\.next-synthetic-(auto|accept)$/.test(path.basename(distAbs))) { console.error('Refusing to clear an unexpected folder.'); process.exit(3) }
fs.rmSync(distAbs, { recursive: true, force: true })
const env = { ...process.env, NODE_ENV: 'development', NIVENXA_SYNTHETIC_UI: '1', NIVENXA_EXTRACTION_PROVIDER: provider, NIVENXA_DB_SSL: '0', NIVENXA_SYNTHETIC_DATABASE_URL: u.toString(), NIVENXA_DIST_DIR: dist }
const child = spawn(process.execPath, [path.join('node_modules', 'next', 'dist', 'bin', 'next'), 'dev', '--webpack', '-p', String(port)], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
let ready = false
child.stdout.on('data', (b) => { process.stdout.write(b); if (!ready && /Ready in/.test(String(b))) { ready = true; void gate() } })
child.on('exit', (c) => process.exit(c || 0))
// Readiness is deterministic: EVERY API route file under src/app/api/v1/living must answer (a registered route never answers with the HTML 404 page; an unknown id gives a JSON 404, a wrong method gives 405).
const routeFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? routeFiles(path.join(dir, e.name)) : e.name === 'route.ts' ? [dir] : []))
const apiRoot = path.join(root, 'src', 'app', 'api', 'v1', 'living')
const SAMPLE = '00000000-0000-4000-8000-000000000000'
const routeUrls = routeFiles(apiRoot).map((d) => '/api/v1/living/' + path.relative(apiRoot, d).split(path.sep).map((seg) => (seg.startsWith('[...') ? 'x/y' : seg.startsWith('[') ? SAMPLE : seg)).join('/'))
routeUrls.push('/api/living/synthetic-access')   // the development-only person switcher (404 unless the synthetic mode is on, which it is here)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const probeOnce = async (url) => { try { const r = await fetch(`http://localhost:${port}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: `http://localhost:${port}` }, body: '{}' }); return { status: r.status, html: /html/.test(r.headers.get('content-type') || '') } } catch { return { status: 0, html: false } } }
// A route is ready when it answers with anything except the HTML 404 page (not registered yet), a server error (still compiling) or no answer. Each route gets a few attempts (the first request compiles it) before it counts as missing.
const missingRoutes = async () => { const miss = []; for (const u of routeUrls) { let r = { status: 0, html: false }; for (let k = 0; k < 4; k++) { r = await probeOnce(u); if (r.status !== 0 && r.status < 500 && !(r.status === 404 && r.html)) break; await sleep(1500) } if (r.status === 0 || r.status >= 500 || (r.status === 404 && r.html)) miss.push(`${u} (${r.status}${r.html ? ' html' : ''})`) } return miss }
async function gate() {
  const tsconfig = path.join(root, 'tsconfig.json')
  for (let i = 1; i <= 8; i++) {
    const now = new Date(); fs.utimesSync(tsconfig, now, now)      // once per round, never while routes are being probed
    await sleep(2500)
    const miss = await missingRoutes()
    if (miss.length === 0) { console.log(`ROUTES-READY (${routeUrls.length} API routes answer) on port ${port} (after ${i} refresh${i === 1 ? '' : 'es'})`); return }
    console.log(`routes not ready after round ${i}: ${miss.length} of ${routeUrls.length}: ${miss.slice(0, 3).join('; ')}`)
  }
  console.error('ROUTES-NOT-READY: the API routes still do not all answer after 8 rounds; stop the server and start it again.')
}
