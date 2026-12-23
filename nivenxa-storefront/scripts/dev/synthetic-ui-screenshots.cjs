/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Screenshots and basic accessibility checks of the Living finance screens running in SYNTHETIC UI TEST MODE (see src/lib/living/syntheticUi.ts): synthetic people, local database,
// NOT real sign-in, NOT Supabase. Needs the synthetic dev server on SYNTH_URL (default http://localhost:3100).
//   node scripts/dev/synthetic-ui-screenshots.cjs <output folder>
const fs = require('fs'), path = require('path')
const { chromium } = require('playwright')
const BASE = process.env.SYNTH_URL || 'http://localhost:3100'
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('Local URL only.'); process.exit(3) }
const out = process.argv[2]; if (!out) { console.error('usage: <output folder>'); process.exit(2) }
fs.mkdirSync(out, { recursive: true })
const ADMIN = '10000000-0000-4000-8000-000000000001'
const PAGES = [
  ['water-supply', '/living/finance/water?tab=supply&month=2026-12'], ['water-readings', '/living/finance/water?tab=readings&month=2026-12'], ['water-billing-blocked', '/living/finance/water?tab=billing&month=2026-12'],
  ['water-billing-published', '/living/finance/water?tab=billing&month=2026-11'], ['water-history', '/living/finance/water?tab=history&month=2026-12'],
  ['maintenance-readiness', '/living/finance/maintenance?tab=readiness&month=2026-12'], ['maintenance-calculation', '/living/finance/maintenance?tab=calculation&month=2026-12'],
  ['maintenance-preview', '/living/finance/maintenance?tab=preview&month=2026-12'], ['maintenance-collection', '/living/finance/maintenance?tab=collection&month=2026-11'], ['maintenance-history', '/living/finance/maintenance?tab=history&month=2026-12'],
  ['expenses', '/living/finance/expenses'],
]
;(async () => {
  const browser = await chromium.launch()
  const report = []
  for (const [vw, size] of [['desktop', { width: 1280, height: 2200 }], ['phone', { width: 390, height: 3000 }]]) {
    const ctx = await browser.newContext({ viewport: size })
    await ctx.addCookies([{ name: 'nx_synthetic_user', value: ADMIN, url: BASE }])
    const page = await ctx.newPage()
    for (const [name, p] of PAGES) {
      const res = await page.goto(BASE + p, { waitUntil: 'networkidle', timeout: 120000 })
      await page.screenshot({ path: path.join(out, `${name}-${vw}.png`), fullPage: true })
      const checks = await page.evaluate(() => {
        const small = [...document.querySelectorAll('button, a, input, select, textarea')].filter((e) => { const hit = e.type === 'checkbox' || e.type === 'radio' ? (e.closest('label') || e) : e; const r = hit.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && e.closest('[class*="finance"], main, body') && (r.height < 43.5) && e.closest('main, [role="note"], form, section, table, div') && !e.closest('header, footer, nav[aria-label="Main"]') })
        const unlabelled = [...document.querySelectorAll('input:not([type=hidden]), select, textarea')].filter((e) => !e.id || !document.querySelector(`label[for="${CSS.escape(e.id)}"]`)).length
        const overflow = document.documentElement.scrollWidth > window.innerWidth + 1
        return { smallTargets: small.slice(0, 5).map((e) => e.tagName + ':' + (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 30) + ':' + Math.round(e.getBoundingClientRect().height)), smallCount: small.length, unlabelled, horizontalScroll: overflow, h1: document.querySelectorAll('h1').length }
      })
      report.push({ name, viewport: vw, status: res.status(), ...checks })
    }
    await ctx.close()
  }
  await browser.close()
  fs.writeFileSync(path.join(out, 'checks.json'), JSON.stringify({ note: 'SYNTHETIC UI TEST MODE: synthetic data, local database, not real authentication', report }, null, 1))
  for (const r of report) console.log(r.status, r.viewport.padEnd(7), r.name.padEnd(26), 'small-targets', r.smallCount, 'unlabelled', r.unlabelled, 'h-scroll', r.horizontalScroll)
})().catch((e) => { console.error(e); process.exit(1) })
