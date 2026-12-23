/* eslint-disable @typescript-eslint/no-require-imports */
// Repository copy (CR-10, 18 Dec 2026) of tools/r55/r55-sidepanel-crossapt.cjs from the report folder; the report-folder original is kept until this copy is verified.
// Read-only addition to the side-panel retest (run 2 found apartment B has no expense to try): administrator B follows ?open=<an apartment A claim>. Expect no drawer and no A data.
//   PHASEG_EV=<dir> CLAIM=<A claim id> node scripts/ops/with-env.cjs .env.staging.local --purpose read -- node r55-sidepanel-crossapt.cjs
const L = require('../phaseg/lib.cjs'); const { APP } = L
const R = L.recorder('r55-sidepanel-crossapt'); const { rec } = R
;(async () => {
  const browser = await L.launch(); const id = process.env.CLAIM
  try {
    const b = await L.signInBrowser(browser, 'living.admin.b', { R }); const p = b.page
    const r = await p.goto(`${APP}/living/finance/expenses?open=${id}`, { waitUntil: 'load', timeout: 180000 }); await p.waitForTimeout(2500)
    const body = await p.locator('body').innerText()
    rec('ACCESS: administrator B following ?open= to an apartment A claim gets the page but no drawer', r && r.status() === 200 && (await p.locator('dialog[open]').count()) === 0, r && r.status())
    rec('ACCESS: no part of the apartment A claim appears on B\'s page', !body.includes('R55 sidepanel') && !body.includes(id))
  } catch (e) { rec('UNEXPECTED ERROR', false, String(e).slice(0, 300)) } finally { await browser.close(); R.save(); console.log(`${R.results.filter((x) => x.ok).length}/${R.results.length} passed`) }
})()
