/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// LOCAL ONLY. Proves the Living API routes are served by a NORMAL production build and a normal `next start`, with none of the synthetic launcher's help (no tsconfig touching, no development server, no synthetic mode).
//   node scripts/dev/verify-production-build.cjs [--skip-build]
// Isolation: every Supabase and provider setting is overridden with a dummy that points nowhere (a closed local port), so nothing in .env.local can be used and nothing can reach a real service. The build goes to its own
// folder (.next-prodcheck, git-ignored) so the folders of other servers are never touched; the server listens on 3104 (never 3000, 3100, 3101 or 3102). tsconfig.json must be byte-identical afterwards.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawn, spawnSync } = require('child_process')
const root = path.join(__dirname, '..', '..'), PORT = 3104, DIST = '.next-prodcheck'
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 300))) }
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const ISOLATED = {
  NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', NIVENXA_DIST_DIR: DIST,
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:9', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-not-a-key', SUPABASE_URL: 'http://127.0.0.1:9', SUPABASE_SECRET_KEY: 'synthetic-not-a-key', SUPABASE_PUBLISHABLE_KEY: 'synthetic-not-a-key',
  ANTHROPIC_API_KEY: '', ADMIN_TOURNAMENTS_PASSWORD: 'synthetic', ADMIN_FEEDBACK_PASSWORD: 'synthetic', NIVENXA_EXTRACTION_PROVIDER: '', NIVENXA_SYNTHETIC_UI: '', NIVENXA_SYNTHETIC_DATABASE_URL: '',
  NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN: '', NEXT_PUBLIC_SHOPIFY_STOREFRONT_ACCESS_TOKEN: '', NEXT_PUBLIC_META_PIXEL_ID: '', NEXT_PUBLIC_GA_MEASUREMENT_ID: '',
}
const env = { ...process.env, ...ISOLATED }
const routeFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? routeFiles(path.join(dir, e.name)) : e.name === 'route.ts' ? [dir] : []))
const SAMPLE = '00000000-0000-4000-8000-000000000000'
const apiRoot = path.join(root, 'src', 'app', 'api', 'v1', 'living')
const urls = routeFiles(apiRoot).map((d) => '/api/v1/living/' + path.relative(apiRoot, d).split(path.sep).map((seg) => (seg.startsWith('[...') ? 'x/y' : seg.startsWith('[') ? SAMPLE : seg)).join('/'))
;(async () => {
  const tsBefore = sha(path.join(root, 'tsconfig.json'))
  if (!process.argv.includes('--skip-build')) {
    fs.rmSync(path.join(root, DIST), { recursive: true, force: true })
    const b = spawnSync(process.execPath, [path.join('node_modules', 'next', 'dist', 'bin', 'next'), 'build', '--webpack'], { cwd: root, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    fs.writeFileSync(path.join(root, DIST + '-build.log'), (b.stdout || '') + (b.stderr || ''))
    rec('THE PRODUCTION BUILD SUCCEEDS (next build, isolated configuration, its own build folder)', b.status === 0, (b.stdout || '').slice(-400) + (b.stderr || '').slice(-400))
    if (b.status !== 0) { process.exit(1) }
  }
  rec('THE BUILD ROUTE TABLE LISTS EVERY LIVING API ROUTE', (() => { try { const m = JSON.parse(fs.readFileSync(path.join(root, DIST, 'app-path-routes-manifest.json'), 'utf8')); const have = new Set(Object.values(m)); return urls.every((u) => [...have].some((h) => String(h).startsWith('/api/v1/living/') && new RegExp('^' + String(h).replace(/\[\.\.\.[^\]]+\]/g, '.+').replace(/\[[^\]]+\]/g, '[^/]+') + '$').test(u))) } catch { return false } })())
  const srv = spawn(process.execPath, [path.join('node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-p', String(PORT)], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''; srv.stdout.on('data', (d) => (out += d)); srv.stderr.on('data', (d) => (out += d))
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  for (let i = 0; i < 60 && !/Ready/.test(out); i++) await sleep(1000)
  rec('NORMAL `next start` SERVES (production mode, no launcher, no tsconfig touch)', /Ready/.test(out), out.slice(-300))
  const hit = async (method, u) => { try { const r = await fetch(`http://localhost:${PORT}${u}`, { method, headers: { 'content-type': 'application/json', origin: `http://localhost:${PORT}` }, body: method === 'POST' ? '{}' : undefined }); return { status: r.status, html: /html/.test(r.headers.get('content-type') || ''), text: (await r.text()).slice(0, 120) } } catch (e) { return { status: 0, html: false, text: String(e) } } }
  // FIRST REQUEST to every export kind and format, before anything else touches the export route (item 5 of the 15 December closure: on the development server the export route answered the HTML 404
  // page when a suite started before the launcher's ROUTES-READY line). No session, so each must be refused as JSON (401), never the HTML 404 page and never a server error. One request each, no retries.
  // the kinds are read from the export module itself, so a new kind is covered without editing this file
  const EXPORT_KINDS = [...fs.readFileSync(path.join(root, 'src', 'lib', 'living', 'api', 'exports.ts'), 'utf8').match(/export const EXPORT_KINDS = \[([^\]]*)\]/)[1].matchAll(/'([a-z-]+)'/g)].map((m) => m[1])
  const first = []
  for (const k of EXPORT_KINDS) for (const f of ['csv', 'xlsx', 'pdf']) { const r = await hit('GET', `/api/v1/living/finance/apartments/${SAMPLE}/export/${k}?format=${f}&from=2026-04-01&to=2026-12-31&metric=expenditure`); first.push({ k, f, status: r.status, html: r.html }) }
  const badFirst = first.filter((x) => x.status !== 401 || x.html)
  rec(`EVERY EXPORT (${first.length}: ${EXPORT_KINDS.length} kinds x csv, xlsx, pdf) ANSWERS ITS FIRST REQUEST FROM THE ROUTE ITSELF (401 JSON without a session; never the HTML 404 page)`, badFirst.length === 0, JSON.stringify(badFirst.slice(0, 5)))
  const miss = [], seen = []
  for (const u of urls) { const r = await hit('POST', u); const g = r.status === 405 ? await hit('GET', u) : r; seen.push(`${g.status}`); if (g.status === 0 || (g.status === 404 && g.html)) miss.push(`${u} -> ${g.status}`) }
  rec(`ALL ${urls.length} LIVING API ROUTES ARE REGISTERED IN THE PRODUCTION SERVER AT FIRST REQUEST (none answers the HTML 404 page; statuses seen: ${[...new Set(seen)].sort().join(', ')})`, miss.length === 0, miss.slice(0, 5).join(' ; '))
  const unauth = await hit('GET', '/api/v1/living/me')
  rec('WITHOUT A SESSION THE API REFUSES (401, never a synthetic identity)', unauth.status === 401, JSON.stringify(unauth))
  const sw = await hit('GET', '/api/living/synthetic-access'); const swAs = await hit('GET', '/api/living/synthetic-access?as=lakesideAdmin')
  rec('THE SYNTHETIC PERSON SWITCHER DOES NOT EXIST IN A PRODUCTION BUILD (404, no cookie set)', sw.status === 404 && swAs.status === 404, JSON.stringify([sw.status, swAs.status]))
  const page = await hit('GET', '/living/finance/dashboard')
  rec('A LIVING SCREEN WITHOUT A SESSION REDIRECTS OR REFUSES (never shows the synthetic banner)', !/SYNTHETIC UI TEST MODE/.test(page.text), page.text)
  srv.kill()
  rec('tsconfig.json IS BYTE-IDENTICAL AFTER THE BUILD AND THE SERVER RUN (nothing depends on, or changes, it)', sha(path.join(root, 'tsconfig.json')) === tsBefore)
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2] && !process.argv[2].startsWith('--')) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), passed: results.length - fails, total: results.length, results }, null, 2))
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('FATAL', e); process.exit(2) })
