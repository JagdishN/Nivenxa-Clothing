/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser check, SYNTHETIC UI TEST MODE (synthetic people, local database): RV-20, a button pressed before the page's program has reached it.
// The program of the page is held back; every open text field gets a value and a button is pressed; then the program is let go. The page must keep its elements and what was typed (on the screen AND in what the form
// will send), show the two messages where a person can see them, and send nothing by itself. Nothing is saved: every request that would send something is counted and stopped.
//   node scripts/dev/synthetic-ui-early-press.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser } = require('./lib/browser.cjs')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):(3101|3104)$/.test(BASE)) { console.error('Only the automated servers on ports 3101 and 3104 may be used (port 3100 is the owner\'s).'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
let failed = 0, passed = 0
const check = (name, ok, detail = '') => { if (ok) passed++; else failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + JSON.stringify(detail).slice(0, 700))) }
const ADMIN = '10000000-0000-4000-8000-000000000001'
const FIELDS = 'main input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=date]):not([type=month]), main textarea'
const WORDS = { en: [/still loading/, /is ready/], te: [/లోడ్ అవుతోంది/, /సిద్ధంగా ఉంది/], hi: [/लोड हो रहा/, /तैयार है/] }
// [address, language, how it is pressed, must it have a field to type in]
const PAGES = [
  ['/living/finance/billing?month=2026-12&step=water_supply', 'en', 'click', false],     // the supply form opens in a side panel only once the page is ready; the buttons of the step row
  ['/living/finance/billing?month=2026-12&step=water_supply', 'te', 'click', false],
  ['/living/finance/billing?month=2026-12&step=meter_readings', 'en', 'click', true],    // the grid takes no typing until it is ready; the search box does
  ['/living/finance/payments', 'en', 'click', true],                                     // an amount
  ['/living/finance/payments', 'hi', 'click', true],
  ['/living/finance/expenses', 'en', 'click', false],
  ['/living/finance/water?tab=setup&month=2026-12', 'en', 'click', false],
  ['/living/finance/payments', 'te', 'no press', true],                                  // typed early, nothing pressed: no message, and the form knows it all the same
  ['/living/finance/reports', 'en', 'click', false],                                     // a choice and a tick box
  ['/living/home', 'en', 'click', false],
]
;(async () => {
  const browser = await launchBrowser()
  async function one([url, lang, how, typing]) {
    const name = `${url} (${lang}, ${how})`, c = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    await c.addCookies([{ name: 'nx_synthetic_user', value: ADMIN, url: BASE }, { name: 'nx_living_lang', value: lang, url: BASE }])
    const p = await c.newPage(); let sent = 0, letGo, holding = false; const held = new Promise((r) => { letGo = r })
    await p.goto(BASE + url, { waitUntil: 'load', timeout: 180000 }); await p.waitForFunction(() => window.__livingReady)      // compiled once, so that the held-back visit is not slowed by it
    await p.route((u) => u.origin === BASE, async (r) => { const q = r.request(); if (q.method() !== 'GET') { if (holding && /\/(living|api)\//.test(new URL(q.url()).pathname)) sent++; return r.abort() }
      if (/\/_next\/static\/.*\.js/.test(q.url())) await held; await r.continue().catch(() => undefined) })
    holding = true; await p.goto(BASE + url, { waitUntil: 'commit' }); await p.locator('main button:visible, main a:visible').first().waitFor(); await p.waitForTimeout(1500)
    const all = p.locator(FIELDS), typed = [], chosen = [], ticked = []
    for (let i = 0; i < await all.count() && typed.length < 6; i++) { const f = all.nth(i); if (!(await f.isVisible()) || !(await f.isEditable())) continue; const v = String(71 + typed.length); await f.fill(v); typed.push([i, v]) }
    for (const f of await p.locator('main select:visible:enabled').all()) { const v = await f.evaluate((e) => [...e.options].reverse().find((o) => !o.disabled && o.value !== e.value)?.value); if (v) { await f.selectOption(v); chosen.push([await f.evaluate((e) => [...document.querySelectorAll('main select')].indexOf(e)), v]) } }
    for (const f of await p.locator('main input[type=checkbox]:visible:enabled').all()) { await f.click(); ticked.push([await f.evaluate((e) => [...document.querySelectorAll('main input[type=checkbox]')].indexOf(e)), await f.isChecked()]) }
    const early = await p.evaluate(() => { window.__old = [...document.querySelectorAll('main button, main input, main select, main textarea, header button')].filter((e) => !e.closest('main table')); /* the search box hides rows of the table: that is its work */ return !window.__livingReady })
    if (how === 'click') await p.locator('main button:enabled:visible, header button:enabled:visible').last().click({ noWaitAfter: true }); else if (how !== 'no press') await all.nth(typed[0][0]).press('Enter')
    if (url.includes('meter_readings')) { const cells = await p.locator('input[id^=bulk-closing-]').evaluateAll((l) => [l.length, l.filter((e) => e.readOnly).length]); check(`${name}: a meter reading cannot be typed before the page can keep it (${cells[0]} fields)`, early && cells[0] > 0 && cells[0] === cells[1], cells) }
    const box = p.locator('#nx-loading'), first = (await box.isVisible()) ? await box.innerText() : '(not visible)'; await p.screenshot({ path: path.join(out, `early-${PAGES.findIndex((x) => x[0] === url && x[1] === lang)}.png`) })
    letGo(); await p.waitForFunction(() => window.__livingReady, null, { timeout: 90000 })
    let ready = '(not visible)'; for (let k = 0; k < 60 && !WORDS[lang][1].test(ready); k++) { ready = (await box.isVisible()) ? await box.innerText() : '(not visible)'; await p.waitForTimeout(100) }
    const kept = await p.evaluate(() => [window.__old.length, window.__old.filter((e) => e.isConnected).length])
    await p.waitForTimeout(400)
    const values = []; for (const [i, v] of typed) values.push(await all.nth(i).evaluate((e, was) => { const k = Object.keys(e).find((x) => x.startsWith('__reactProps$')), own = k ? e[k] : {}; return { field: e.name || e.getAttribute('aria-label') || e.labels?.[0]?.innerText || e.id, was, now: e.value, form: 'value' in own ? own.value : e.value } }, v))
    const said = (sel, list, key) => p.evaluate(([sel, list, key]) => list.map(([i, was]) => { const e = document.querySelectorAll(sel)[i], k = Object.keys(e).find((x) => x.startsWith('__reactProps$')), own = k ? e[k][key] : undefined; return { field: e.name || e.labels?.[0]?.innerText, was, now: e[key], form: own === undefined ? e[key] : own } }), [sel, list, key])
    const choices = [...await said('main select', chosen, 'value'), ...await said('main input[type=checkbox]', ticked, 'checked')]
    if (choices.length) check(`${name}: what was chosen or ticked early is kept on the screen and in the form (${choices.length})`, choices.every((x) => x.now === x.was && x.form === x.was), choices)
    if (how === 'no press') check(`${name}: no message without a press`, early && first === '(not visible)' && ready === '(not visible)', [first, ready])
    else check(`${name}: the press came before the page was ready, and the message "still loading" can be seen`, early && WORDS[lang][0].test(first) && !WORDS[lang][1].test(first), [early, first])
    if (how !== 'no press') check(`${name}: when the page is ready, the message to press again can be seen`, WORDS[lang][1].test(ready) && !WORDS[lang][0].test(ready), ready)
    check(`${name}: the page keeps every button and field (${kept[0]})`, kept[0] > 0 && kept[0] === kept[1], kept)
    if (typing || typed.length) check(`${name}: what was typed early is kept on the screen and in the form: ${values.map((x) => x.field.trim()).join(', ')}`, values.length > 0 && values.every((x) => x.now === x.was && String(x.form) === x.was), values)
    await p.waitForTimeout(5000); check(`${name}: nothing was sent by itself, and the message leaves`, sent === 0 && !(await box.isVisible()), [sent, await box.isVisible()])
    if (url.includes('water_supply') && how === 'click' && typing) {      // pressing again works: it sends once, with what was typed early
      const main = p.locator('main form').last(); let body = null; await p.unroute((u) => u.origin === BASE).catch(() => undefined); p.on('request', (r) => { if (/water\/add-supply/.test(r.url())) body = [...(body ?? []), r.postDataJSON()] })
      await main.locator('button[type=submit]').click(); await p.waitForTimeout(1500)
      check(`${name}: PRESSING AGAIN sends once, with the quantity and the cost typed early`, body?.length === 1 && Object.values(body[0]).map(String).includes(values[0].was) && Object.values(body[0]).map(String).includes(values[1].was) && Object.values(body[0]).includes(chosen[0][1]), [body, values])
    }
    await c.close()
  }
  const todo = [...PAGES]; await Promise.all([1, 2, 3].map(async () => { for (let x; (x = todo.shift());) await one(x).catch((e) => check(`${x[0]} (${x[1]}, ${x[2]}) could be tested`, false, e.message)) }))
  console.log(`\n${passed}/${passed + failed} passed`); await browser.close(); process.exit(failed ? 1 : 0)
})()
