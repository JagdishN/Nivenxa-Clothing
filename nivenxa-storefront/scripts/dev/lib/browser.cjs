/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Shared helpers for the synthetic browser suites. The development server compiles each page on its first request and this workstation is routinely saturated (antivirus scanning of the build folders, other development servers),
// so waits must be generous AND tied to what the page actually shows, never to a fixed delay:
//   launchBrowser(): a chromium whose every context has a 120 s navigation limit and a 60 s action limit (Playwright's defaults are 30 s);
//   settled(page):   resolves when the page's loading skeleton is gone, that is, when the real content has replaced it.
const { chromium } = require('playwright')
exports.launchBrowser = async () => { const b = await chromium.launch(); const nc = b.newContext.bind(b); b.newContext = async (o) => { const c = await nc(o); c.setDefaultNavigationTimeout(120000); c.setDefaultTimeout(60000); return c }; return b }
exports.settled = (page) => page.waitForFunction(() => !document.querySelector('[class*="skeleton"]'), null, { timeout: 90000 })
