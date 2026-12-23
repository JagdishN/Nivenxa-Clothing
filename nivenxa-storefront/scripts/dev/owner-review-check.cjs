/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// LOCAL ONLY. Checks that the owner's review environment (scripts/dev/owner-review-env.cjs, port 3105) is usable: every synthetic person signs in through the ordinary sign-in screen and opens every page their menu offers,
// on a computer and on a phone. It only reads, except with --publish: then the administrator of Maple Residency first publishes two statements through the screen. It is NOT an acceptance of the design.
//   node scripts/dev/owner-review-check.cjs <output folder> [--publish] [person ...]
const fs = require('fs'), path = require('path'), { launchBrowser, settled } = require('./lib/browser.cjs')
const BASE = 'http://localhost:3105', out = process.argv[2], rest = process.argv.slice(3), publish = rest.includes('--publish'), only = rest.filter((x) => !x.startsWith('--'))
const ALL = ['lakeside.admin', 'lakeside.treasurer', 'lakeside.resident', 'rosewood.admin', 'rosewood.treasurer', 'rosewood.resident', 'horizon.admin', 'horizon.treasurer', 'horizon.resident', 'cleanslate.admin', 'maple.admin', 'maple.treasurer', 'maple.resident', 'banyan.admin', 'banyan.resident', 'cedar.admin', 'cedar.treasurer', 'cedar.resident', 'reviewer', 'wants.to.join']
fs.mkdirSync(out, { recursive: true }); const rows = []
async function signIn(p, who) {
  await p.goto(BASE + '/living/login', { waitUntil: 'networkidle' }); const d = p.getByRole('dialog'); await d.waitFor()
  await d.locator('input[type="email"]').fill(who + '@review.example'); await d.locator('form button[type="submit"], button[type="submit"]').first().click()
  const code = d.locator('input[autocomplete="one-time-code"], input[inputmode="numeric"]').first(); await code.waitFor({ timeout: 15000 }); await code.click(); await p.keyboard.type('123456', { delay: 30 })
  await p.waitForURL((u) => !u.searchParams.has('auth') && u.pathname !== '/living', { timeout: 30000 }); await p.waitForLoadState('networkidle')
}
;(async () => {
  const b = await launchBrowser(), queue = (only.length ? only : ALL).slice()
  const visit = async (p, who, href, view, errs) => {
    errs.length = 0; const r = await p.goto(BASE + href, { waitUntil: 'networkidle', timeout: 60000 }).catch((e) => ({ status: () => 'no answer: ' + e.message.slice(0, 80) })); await settled(p).catch(() => undefined)
    const x = await p.evaluate(() => ({ h: document.querySelector('h1')?.innerText || '', wide: document.documentElement.scrollWidth - window.innerWidth, bad: /could not be shown|something went wrong|page not found/i.test(document.body.innerText) }))
    const name = `${who}-${view}-${href.replace(/^\/living\/?/, '').replace(/[^a-z0-9]+/gi, '_') || 'start'}.png`; await p.screenshot({ path: path.join(out, name), fullPage: true }).catch(() => undefined)
    rows.push({ who, view, href, at: p.url().replace(BASE, ''), status: r.status(), title: x.h, wide: x.wide > 1 ? x.wide : 0, bad: x.bad, errors: [...errs] })
  }
  const work = async () => { for (let who = queue.shift(); who; who = queue.shift()) {
    const c = await b.newContext({ viewport: { width: 1366, height: 900 } }), p = await c.newPage(), errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); p.on('response', (r) => { if (r.status() >= 500) errs.push(r.status() + ' ' + r.url().slice(0, 120)) })
    try {
      await signIn(p, who); const first = p.url().replace(BASE, '')
      if (publish && who === 'maple.admin') for (let i = 0; i < 2; i++) { await p.goto(BASE + '/living/statements', { waitUntil: 'networkidle' }); const a = p.waitForResponse((r) => r.request().method() === 'POST'); await p.getByRole('button', { name: /Publish/ }).last().click(); await a; await p.waitForTimeout(1500) }
      const links = await p.evaluate(() => [...document.querySelectorAll('nav a[href^="/living"], aside a[href^="/living"]')].map((a) => a.getAttribute('href')))
      const { navHrefs } = require('./lib/owner-review-pages.json'); const role = /resident/.test(who) ? 'owner' : /treasurer/.test(who) ? 'treasurer' : 'admin'
      const hrefs = who === 'reviewer' ? ['/living/review'] : who === 'wants.to.join' ? [first] : [...new Set([...links, ...navHrefs[role][/maple|banyan/.test(who) ? 'earlier' : 'new'], '/living/apartments'])]
      for (const h of hrefs) await visit(p, who, h, 'computer', errs)
      await p.setViewportSize({ width: 390, height: 844 }); for (const h of hrefs) await visit(p, who, h, 'phone', errs)
    } catch (e) { rows.push({ who, status: 'FAILED', title: String(e.message).slice(0, 300) }); await p.screenshot({ path: path.join(out, who + '-FAILED.png') }).catch(() => undefined) } finally { await c.close() }
  } }
  await Promise.all([work(), work(), work(), work(), work()]); await b.close(); fs.writeFileSync(path.join(out, 'pages-' + (only.join('_') || 'all').slice(0, 40) + '.json'), JSON.stringify(rows, null, 1))
  const bad = rows.filter((r) => r.status !== 200 || r.bad || r.errors.length || r.wide); console.log(`${rows.length} page views, ${bad.length} to look at`); for (const r of bad) console.log(JSON.stringify(r).slice(0, 400))
})().catch((e) => { console.error(e); process.exit(1) })
