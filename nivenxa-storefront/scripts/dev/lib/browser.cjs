/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Shared helpers for the synthetic browser suites. The development server compiles each page on its first request and this workstation is routinely saturated (antivirus scanning of the build folders, other development servers),
// so waits must be generous AND tied to what the page actually shows, never to a fixed delay:
//   launchBrowser(): a chromium whose every context has a 120 s navigation limit and a 60 s action limit (Playwright's defaults are 30 s);
//   settled(page):   resolves when the page's loading skeleton is gone, that is, when the real content has replaced it.
const { chromium } = require('playwright')
exports.launchBrowser = async () => { const b = await chromium.launch(); const nc = b.newContext.bind(b); b.newContext = async (o) => { const c = await nc(o); c.setDefaultNavigationTimeout(120000); c.setDefaultTimeout(60000)
  // On the production build (port 3104, scripts/dev/start-production-check-server.cjs) there is no person switcher: the same suites sign in there with a real session cookie, made by the local stand-in service
  const add = c.addCookies.bind(c); c.addCookies = async (list) => { const out = []; for (const k of list) { if (k.name !== 'nx_synthetic_user' || !/:3104$/.test(k.url || '')) { out.push(k); continue }
    const old = (await c.cookies(k.url)).filter((x) => x.name.startsWith('sb-')); for (const x of old) await c.clearCookies({ name: x.name }); out.push(...(await exports.service('session', { user: k.value })).cookies.map((x) => ({ ...x, url: k.url }))) } return add(out) }
  return c }; return b }
/** Asks the local stand-in service behind the production build for something a test needs: a session, a delay, no answers, the end of a session. */
exports.service = async (what, args = {}) => { const r = await fetch('http://127.0.0.1:55321/__test/' + what, { method: 'POST', body: JSON.stringify(args) }); if (!r.ok) throw new Error('local service: ' + what + ' ' + r.status); return r.json() }
exports.settled = (page) => page.waitForFunction(() => !document.querySelector('[class*="skeleton"]'), null, { timeout: 90000 })
// confirmForm(form, name): presses a form's button and then, on the explanation the form shows (CR-06: every money or settings form says what it will do first), the separate confirming button. Returns the explanation text.
//   Resolves when the server's answer to the operation has arrived and the form is idle again.
exports.confirmForm = async (page, form, name) => {
  await form.getByRole('button', { name, exact: true }).click()
  const box = form.getByRole('group').filter({ hasText: 'Check what this will do' }); await box.waitFor(); const effect = await box.innerText()
  const answer = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/v1\/living\/finance\//.test(r.url()))
  await form.getByRole('button', { name: 'Yes, go ahead' }).click(); await answer; await page.waitForTimeout(400); return effect
}
// pressAndAnswer(page, button, url): presses a button and waits for the answer to the request it sends (never a fixed delay)
exports.pressAndAnswer = async (page, button, url) => { const a = page.waitForResponse((r) => r.request().method() === 'POST' && url.test(r.url())); await button.click(); const r = await a; await page.waitForTimeout(300); return r }
/** pickMonth(field, 'YYYY-MM'): chooses a month in a shared month field (it shows "Jan 2027" and sends "2027-01"). */
exports.pickMonth = async (field, month) => { const page = field.page(); await field.click(); const box = page.locator('[data-menu]').filter({ has: page.locator('[data-month]') }); await box.waitFor()
  for (let i = 0; i < 30 && !(await box.locator(`[data-month="${month}"]`).count()); i++) await box.getByRole('button', { name: Number(await box.locator('strong').innerText()) < Number(month.slice(0, 4)) ? 'Next year' : 'Previous year' }).click()
  await box.locator(`[data-month="${month}"]`).click(); if ((await field.getAttribute('data-value')) !== month) throw new Error('the month field did not take ' + month) }
/** pressAction(scope, name): presses an action as a person would find it: its own button, or an item behind the arrow of a split button (the arrow is opened first). hasAction only looks. */
const findAction = async (scope, name, press) => { const page = typeof scope.page === 'function' ? scope.page() : scope, own = scope.getByRole('button', { name, exact: true }).first()
  if (await own.isVisible()) { if (press) await own.click(); return true }
  for (const arrow of await scope.locator('[data-split] [data-menu-button]').all()) { if (!(await arrow.isVisible())) continue
    await arrow.click(); const item = page.locator('[data-menu]').getByText(name, { exact: true }).first(); await page.locator('[data-menu]').waitFor()
    const there = (await item.count()) > 0; if (there && press) { await item.click(); return true } await page.keyboard.press('Escape'); if (there) return true }
  return false }
exports.pressAction = async (scope, name) => { for (let i = 0; i < 60; i++) { if (await findAction(scope, name, true)) return; await new Promise((r) => setTimeout(r, 500)) } throw new Error('no action "' + name + '" on the page') }
exports.hasAction = (scope, name) => findAction(scope, name, false)
