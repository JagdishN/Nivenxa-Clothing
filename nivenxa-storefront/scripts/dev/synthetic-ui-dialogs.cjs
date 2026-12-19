/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. CR-06 browser test: keyboard and focus behaviour of Living's confirmations, in SYNTHETIC UI TEST MODE (synthetic people, local database; NOT real
// sign-in, NOT Supabase). CHANGES the synthetic database (it records one income entry and toggles one facility twice): only the automated database
// (nivenxa_synthetic_auto, server http://localhost:3101); reseed first. Never the owner's database on port 3100.
//   NIVENXA_TEST_DATABASE_URL=... node scripts/dev/synthetic-ui-dialogs.cjs <output folder>
// What it proves, counting the requests that would carry out the action:
//   two-step confirmation (Record income, a money posting inside a side panel): Enter in a field shows the effect and moves focus to it; a second and third Enter in the
//   field, and a double click on the button, post NOTHING; Tab then Enter on "Yes, go ahead" posts exactly once; Escape closes the panel and focus returns to its button.
//   confirmation dialog (an ActionButton with a confirmation): focus starts on Cancel; Enter there closes without acting; Tab never leaves the dialog; Escape closes and
//   focus returns to the opener; a double click on the action button acts exactly once.
const fs = require('fs'), path = require('path')
const { launchBrowser, settled } = require('./lib/browser.cjs')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):3101$/.test(BASE)) { console.error('Only the automated server on port 3101 may be used.'); process.exit(3) }
const out = process.argv[2]; if (!out) { console.error('usage: synthetic-ui-dialogs.cjs <output folder>'); process.exit(2) } fs.mkdirSync(out, { recursive: true })
const results = []; let failed = 0
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail).slice(0, 500) }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 500))) }
const ADMIN = '10000000-0000-4000-8000-000000000001'
const active = (page) => page.evaluate(() => { const a = document.activeElement; return a ? { tag: a.tagName, text: (a.textContent || '').trim().slice(0, 60), inDialog: !!a.closest('dialog[open]'), box: a.classList.toString().includes('confirmBox'), haspopup: a.getAttribute('aria-haspopup') } : null })
const openDialogs = (page) => page.evaluate(() => document.querySelectorAll('dialog[open]').length)
// forwards past the last control, then backwards past the first: focus must wrap, never reach the page or the browser's toolbar
const tabStaysInside = async (page, n) => { for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < n; i++) { await page.keyboard.press(key); const a = await active(page); if (!a || !a.inDialog) return { key, press: i + 1, ...a } } return true }

;(async () => {
  const browser = await launchBrowser()
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  await ctx.addCookies([{ name: 'nx_synthetic_user', value: ADMIN, url: BASE }])
  const page = await ctx.newPage()
  const posts = []; page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/v1\/living\//.test(r.url())) posts.push(r.url().replace(BASE, '')) })
  const count = (re) => posts.filter((u) => re.test(u)).length

  // ── 1. two-step confirmation inside a side panel ──
  await page.goto(BASE + '/living/finance/income', { waitUntil: 'networkidle', timeout: 180000 }); await settled(page)
  const opener = page.getByRole('button', { name: 'Record income', exact: true }).first()
  await opener.focus(); await page.keyboard.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Record income' })
  await panel.waitFor()
  check('the side panel opens as a modal dialog from the keyboard', await panel.isVisible() && (await openDialogs(page)) === 1)
  const inside = await tabStaysInside(page, 40)
  check('Tab (40 presses) and Shift+Tab (40) wrap inside the open panel, past both ends', inside === true, JSON.stringify(inside))
  await panel.getByLabel(/^Kind of income/).selectOption({ index: 1 })
  await panel.getByLabel(/^Description/).fill('CR-06 keyboard test')
  const amount = panel.getByLabel(/^Amount/); await amount.fill('123')
  await amount.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(400)
  const afterFirst = await active(page)
  check('Enter in the amount field shows the effect and moves focus to it (not to the button)', afterFirst?.box === true && /Check what this will do/.test(afterFirst.text), JSON.stringify(afterFirst))
  check('...and posts nothing', count(/income\/record/) === 0, posts.join(' '))
  await page.screenshot({ path: path.join(out, 'dialogs-1-two-step.png') })
  await amount.focus(); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.waitForTimeout(800)
  check('a second and third Enter in the field do NOT confirm', count(/income\/record/) === 0 && await panel.getByText('Check what this will do').isVisible(), posts.join(' '))
  await panel.getByRole('button', { name: 'Go back' }).click()
  await panel.getByRole('button', { name: 'Record income', exact: true }).dblclick(); await page.waitForTimeout(800)
  check('a double click on the button shows the effect but does NOT confirm', count(/income\/record/) === 0 && await panel.getByRole('button', { name: 'Yes, go ahead' }).isVisible(), posts.join(' '))
  const afterDbl = await active(page)
  check('...and focus is on the effect, so a held Enter lands on text', afterDbl?.box === true, JSON.stringify(afterDbl))
  await page.keyboard.press('Tab')
  const onGo = await active(page)
  check('Tab from the effect reaches "Yes, go ahead"', onGo?.text === 'Yes, go ahead', JSON.stringify(onGo))
  const resp = page.waitForResponse((r) => /income\/record/.test(r.url()) && r.request().method() === 'POST', { timeout: 60000 })
  await page.keyboard.press('Enter'); const r1 = await resp; await page.waitForTimeout(1500)
  check('a deliberate Enter on "Yes, go ahead" posts exactly once', count(/income\/record/) === 1 && r1.status() < 500, `${count(/income\/record/)} posts, status ${r1.status()}`)
  await page.keyboard.press('Escape'); await page.waitForTimeout(500)
  const back = await active(page)
  check('Escape closes the panel and focus returns to its button', (await openDialogs(page)) === 0 && back?.text === 'Record income' && back?.haspopup === 'dialog', JSON.stringify(back))

  // ── 2. a confirmation dialog (ActionButton) ──
  await page.goto(BASE + '/living/finance/setup', { waitUntil: 'networkidle', timeout: 180000 }); await settled(page)
  const confirmers = page.locator('main button[aria-haspopup="dialog"]:not([aria-disabled="true"]):not([disabled])')
  // the first ActionButton on the setup page whose dialog is a confirmation (alertdialog); facility switches qualify
  let btn = null; let label = ''
  for (let i = 0; i < await confirmers.count(); i++) { const b = confirmers.nth(i); const id = await b.evaluate((el) => !!el.parentElement?.querySelector('dialog[role="alertdialog"]')); if (id) { btn = b; label = (await b.innerText()).trim(); break } }
  check('the setup page offers a confirmed action to test', !!btn, 'no ActionButton with a confirmation found')
  if (btn) {
    const before = posts.length
    await btn.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(400)
    const a0 = await active(page)
    check(`"${label}": the dialog opens with focus on Cancel, never on the action`, a0?.inDialog && a0.text === 'Cancel', JSON.stringify(a0))
    await page.keyboard.press('Enter'); await page.waitForTimeout(500)
    const a1 = await active(page)
    check('Enter on the initial focus cancels: nothing is sent, the dialog closes, focus returns to the opener', posts.length === before && (await openDialogs(page)) === 0 && a1?.text === label, JSON.stringify(a1) + ' ' + posts.slice(before).join(' '))
    await page.keyboard.press('Enter'); await page.waitForTimeout(400)
    const inside2 = await tabStaysInside(page, 12)
    check('Tab (12 presses) and Shift+Tab (12) wrap inside the two-button confirmation dialog', inside2 === true, JSON.stringify(inside2))
    await page.screenshot({ path: path.join(out, 'dialogs-2-confirm.png') })
    await page.keyboard.press('Escape'); await page.waitForTimeout(400)
    const a2 = await active(page)
    check('Escape closes it without acting and focus returns to the opener', posts.length === before && (await openDialogs(page)) === 0 && a2?.text === label, JSON.stringify(a2))
    await btn.click(); const dlg = page.locator('dialog[open][role="alertdialog"]'); await dlg.waitFor()
    const resp2 = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/v1\/living\//.test(r.url()), { timeout: 60000 })
    await dlg.getByRole('button', { name: label, exact: true }).dblclick(); await resp2; await page.waitForTimeout(2500)
    check('a double click on the action carries it out exactly once', posts.length - before === 1, posts.slice(before).join(' '))
    // put the facility back as it was (same dialog, one deliberate click)
    await page.reload({ waitUntil: 'networkidle' }); await settled(page)
    const again = page.locator('main button[aria-haspopup="dialog"]').filter({ hasText: /./ })
    const n = await again.count(); for (let i = 0; i < n; i++) { const b = again.nth(i); if (await b.evaluate((el) => !!el.parentElement?.querySelector('dialog[role="alertdialog"]'))) { const l = (await b.innerText()).trim(); await b.click(); const d2 = page.locator('dialog[open][role="alertdialog"]'); await d2.waitFor(); const rp = page.waitForResponse((r) => r.request().method() === 'POST', { timeout: 60000 }); await d2.getByRole('button', { name: l, exact: true }).click(); await rp; break } }
  }

  fs.writeFileSync(path.join(out, 'dialogs-results.json'), JSON.stringify({ at: new Date().toISOString(), base: BASE, passed: results.filter((r) => r.ok).length, failed, results }, null, 2))
  console.log(`\n${results.length - failed}/${results.length} passed`)
  await browser.close(); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
