/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Playwright global setup: refuses to run the browser tests against the PRODUCTION website or with production Supabase settings in the
// test runner's environment. Run the tests through `npm run test:e2e:staging` (starts from .env.staging.local, production blanked).
const { evaluateTarget } = require('../scripts/lib/target-guard.cjs')
module.exports = async () => {
  const base = process.env.BASE_URL || 'http://localhost:3000'
  let host = ''
  try { host = new URL(base).hostname } catch {}
  const prodSite = ['nivenxa.com', 'www.nivenxa.com'].includes(host)
  if (prodSite && process.env.NIVENXA_ALLOW_PRODUCTION_SITE_READONLY !== '1') {
    throw new Error(`REFUSED: BASE_URL is the production website (${host}). Browser tests can sign in and write data, so they never run against production. Use a local server on staging (npm run dev:staging, then npm run test:e2e:staging). For a read-only audit set NIVENXA_ALLOW_PRODUCTION_SITE_READONLY=1 and run only read-only specs.`)
  }
  const res = evaluateTarget(process.env, 'destructive', { testOrDev: true })
  if (res.kind === 'production' || res.kind === 'mixed') throw new Error(`REFUSED by the target guard: ${res.reason}`)
  if (res.kind !== 'staging') console.warn('[tests] warning: the test runner environment is not declared staging; the app server you point BASE_URL at must be started with `npm run dev:staging`.')
}
