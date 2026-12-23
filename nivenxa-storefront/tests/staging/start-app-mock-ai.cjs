/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Starts the Next.js app (development mode) against the ACTUAL STAGING project with a MOCK AI provider URL. Run THROUGH the staging launcher:
//   node scripts/ops/with-env.cjs .env.staging.local --purpose destructive -- node tests/staging/start-app-mock-ai.cjs --port 3101 [--bad-secret]
// It never touches the owner's own dev server (use a different port). The AI key is a fake string and the provider URL is the local mock, so no real AI call is
// possible: if the mock is not listening, the SDK fails to connect. --bad-secret replaces the Supabase service key with an invalid value to prove the AI usage gate FAILS CLOSED.
const { spawn } = require('child_process')
const e = process.env
const REF = 'ynmqvpkkygbekowbodun'
if (e.NIVENXA_TARGET !== 'staging' || !String(e.SUPABASE_URL || '').includes(REF) || String(e.NEXT_PUBLIC_SUPABASE_URL || '').includes('pbntpdlvaikwmqagqnyi')) { console.error('REFUSED: staging only, through the launcher'); process.exit(3) }
const i = process.argv.indexOf('--port')
const port = i >= 0 ? process.argv[i + 1] : '3101'
if (!/^\d{4,5}$/.test(port) || port === '3000') { console.error('REFUSED: choose a port other than 3000 (the owner\'s dev server)'); process.exit(3) }
const env = { ...e, ANTHROPIC_API_KEY: 'mock-key-not-real', ANTHROPIC_BASE_URL: 'http://127.0.0.1:4010', NEXT_TELEMETRY_DISABLED: '1' } // secret-guard:allow synthetic mock-AI value
delete env.ANTHROPIC_AUTH_TOKEN
if (process.argv.includes('--bad-secret')) env.SUPABASE_SECRET_KEY = 'invalid-service-key-for-fail-closed-test'
const child = spawn('npx', ['next', 'dev', '-p', port], { env, stdio: 'inherit', shell: true })
child.on('exit', (c) => process.exit(c ?? 0))
