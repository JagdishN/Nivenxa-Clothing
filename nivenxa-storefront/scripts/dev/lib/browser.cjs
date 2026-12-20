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
