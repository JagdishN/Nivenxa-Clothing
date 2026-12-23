/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// LOCAL TESTS ONLY. A NORMAL production build and a normal `next start` (port 3104) with signed-in people, on the automated synthetic database: the application talks to scripts/dev/lib/local-service.cjs (port 55321)
// instead of Supabase. Every service setting is overridden, so nothing in a local .env file can be used and nothing real can be reached. Not for port 3000, 3100, 3102 or 3107. NOT Supabase.
//   NIVENXA_TEST_DATABASE_URL=... node scripts/dev/start-production-check-server.cjs [--skip-build]
// Prints PRODUCTION-READY when the application answers. Stop it with its process id; both servers end together.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawn, spawnSync } = require('child_process')
const { startLocalService } = require('./lib/local-service.cjs')
const root = path.join(__dirname, '..', '..'), PORT = 3104, SERVICE = 55321, DIST = '.next-prodcheck', next = path.join('node_modules', 'next', 'dist', 'bin', 'next')
const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); if (!/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) { console.error('Local PostgreSQL only.'); process.exit(3) } u.pathname = '/nivenxa_synthetic_auto'
const at = `http://127.0.0.1:${SERVICE}`, env = { ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', NIVENXA_DIST_DIR: DIST, NIVENXA_FINANCE_MODULE: '1',
  NEXT_PUBLIC_SUPABASE_URL: at, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'local-not-a-key', SUPABASE_URL: at, SUPABASE_SECRET_KEY: 'local-not-a-key', SUPABASE_PUBLISHABLE_KEY: 'local-not-a-key',
  ANTHROPIC_API_KEY: '', ADMIN_TOURNAMENTS_PASSWORD: 'synthetic', ADMIN_FEEDBACK_PASSWORD: 'synthetic', NIVENXA_EXTRACTION_PROVIDER: '', NIVENXA_SYNTHETIC_UI: '', NIVENXA_SYNTHETIC_DATABASE_URL: '', NIVENXA_TEST_DATABASE_URL: '',
  NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN: '', NEXT_PUBLIC_SHOPIFY_STOREFRONT_ACCESS_TOKEN: '', NEXT_PUBLIC_META_PIXEL_ID: '', NEXT_PUBLIC_GA_MEASUREMENT_ID: '' }
const sha = () => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'tsconfig.json'))).digest('hex')
;(async () => {
  const before = sha()
  if (!process.argv.includes('--skip-build')) {
    fs.rmSync(path.join(root, DIST), { recursive: true, force: true })
    const b = spawnSync(process.execPath, [next, 'build', '--webpack'], { cwd: root, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); fs.writeFileSync(path.join(root, DIST + '-build.log'), (b.stdout || '') + (b.stderr || ''))
    console.log(b.status === 0 ? 'BUILD OK' : 'BUILD FAILED\n' + (b.stdout || '').slice(-1500) + (b.stderr || '').slice(-1500)); if (b.status !== 0) process.exit(1)
    console.log('tsconfig.json ' + (sha() === before ? 'unchanged' : 'CHANGED by the build'))
  }
  const service = await startLocalService({ databaseUrl: u.toString(), port: SERVICE })
  const srv = spawn(process.execPath, [next, 'start', '-H', 'localhost', '-p', String(PORT)], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let ready = false; const see = (d) => { process.stdout.write(d); if (!ready && /Ready/.test(String(d))) { ready = true; console.log(`PRODUCTION-READY on port ${PORT}`) } }; srv.stdout.on('data', see); srv.stderr.on('data', see)
  const end = async () => { srv.kill(); await service.stop().catch(() => undefined); process.exit(0) }; process.on('SIGINT', end); process.on('SIGTERM', end); srv.on('exit', (c) => process.exit(c || 0))
})().catch((e) => { console.error(e.message); process.exit(1) })
