/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Bulk meter readings on a SLOW connection: the page's programs arrive seconds after its text, answers take long, the page is reloaded in the middle. Typed readings must not be lost and nothing may be sent by itself.
// This does not reproduce or explain the open finding of 20 December 2026 (one stopped run on the development server); it covers what a person would meet. SYNTHETIC data, nivenxa_synthetic_auto only; reseed first. NOT Supabase.
//   SYNTH_URL=http://localhost:3104 NIVENXA_TEST_DATABASE_URL=... node scripts/dev/synthetic-ui-bulk-slow-loading.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser } = require('./lib/browser.cjs')
const { Client } = require('pg')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):310[14]$/.test(BASE)) { console.error('Only the automated servers may be used (3101, or 3104 for the production build).'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
let failed = 0
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).replace(/\s+/g, ' ').slice(0, 900))) }
const ADMIN = '10000000-0000-4000-8000-000000000001', LATE = 2500
const url = (() => { const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/nivenxa_synthetic_auto'; return u.toString() })()
;(async () => {
  const pg = new Client({ connectionString: url, ssl: false }); await pg.connect()
  const count = async () => (await pg.query('select count(*)::int n from public.biz_water_readings')).rows[0].n, n0 = await count()
  const browser = await launchBrowser(), c = await browser.newContext({ viewport: { width: 1280, height: 900 } }); await c.addCookies([{ name: 'nx_synthetic_user', value: ADMIN, url: BASE }]); const p = await c.newPage()
  const month = new Date().toISOString().slice(0, 7), READ = `${BASE}/living/finance/billing?step=meter_readings&month=${month}`
  let late = 0, writes = 0; p.on('request', (r) => { if (r.method() !== 'GET' && r.url().startsWith(BASE) && /readings/.test(r.url())) writes++ })
  await p.route('**/_next/static/**/*.js*', async (r) => { if (late) await new Promise((ok) => setTimeout(ok, late)); await r.continue().catch(() => undefined) })
  const cell = () => p.getByLabel(/Closing reading, flat 301$/), value = () => cell().inputValue(), ready = () => p.waitForLoadState('networkidle')
  const fresh = async () => { const cdp = await c.newCDPSession(p); await cdp.send('Network.clearBrowserCache'); await cdp.detach() }   // otherwise the programs come from the browser's store at once
  const settle = async () => { await ready(); await p.waitForTimeout(1500) }

  await p.goto(READ, { waitUntil: 'networkidle' }); await cell().waitFor(); const before = await value()
  await cell().fill('133'); await p.waitForTimeout(1200)
  await fresh(); late = LATE; await p.reload({ waitUntil: 'commit' }); await cell().waitFor({ state: 'attached', timeout: 60000 }); const early = await value().catch(() => 'not shown')
  check('SLOW LOADING: right after the reload the page is not yet working (so this is really the slow case)', early !== '133' || !(await p.evaluate(() => document.readyState === 'complete')), early)
  await settle(); check('SLOW LOADING: the typed 133 comes back once the page works', (await value()) === '133', await value())

  await fresh(); await p.reload({ waitUntil: 'commit' }); await p.waitForTimeout(400); await p.reload({ waitUntil: 'commit' }); await p.waitForTimeout(700); await p.reload({ waitUntil: 'commit' }); await settle()
  check('RELOADED THREE TIMES before the page worked: 133 is still there', (await value()) === '133', await value())

  await fresh(); await p.reload({ waitUntil: 'commit' }); await cell().waitFor({ state: 'attached', timeout: 60000 })
  const editable = await cell().isEditable().catch(() => false); if (editable) await cell().pressSequentially('5').catch(() => undefined)
  const enter = p.getByRole('button', { name: 'Confirm all readings' }).first(); if (await enter.count()) await enter.click({ force: true, noWaitAfter: true, timeout: 2000 }).catch(() => undefined)
  await settle(); const v = await value()
  check('TYPED AND PRESSED TOO EARLY: the kept 133 is not lost (alone, or with the key pressed), and nothing was sent', /^(133|1335|5133|5)$/.test(v) && v !== before && writes === 0, `${v} writes ${writes}`)
  if (v === '5') check('...an early key must not replace the kept value', false, v)

  late = 0; await cell().fill('134'); await p.waitForTimeout(800)
  await p.route('**/ops/water/bulk-readings**', async (r) => { await new Promise((ok) => setTimeout(ok, 4000)); await r.continue().catch(() => undefined) })
  const a = p.waitForResponse((r) => /bulk-readings/.test(r.url())); await p.getByRole('button', { name: 'Check readings' }).click(); await p.waitForTimeout(500); const wasEditable = await cell().isEditable(); if (wasEditable) await cell().fill('135'); await a; await p.waitForTimeout(1500)
  check('A SLOW ANSWER to the check: what was typed meanwhile stays', (await value()) === (wasEditable ? '135' : '134'), await value())
  await p.reload({ waitUntil: 'networkidle' }); await p.waitForTimeout(1500); check('...also after a reload', (await value()) === (wasEditable ? '135' : '134'), await value())
  check('NOTHING WAS ENTERED by all this', (await count()) === n0, `${await count()} / ${n0}`)
  await p.screenshot({ path: path.join(out, 'bulk-after-slow-loading.png'), fullPage: true }); await browser.close(); await pg.end()
  console.log(failed ? `${failed} FAILED` : 'all passed'); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
