// Repository copy (CR-10, 18 Dec 2026) of tools/r55/r55-adminc-after-role-end.cjs from the report folder; the report-folder original is kept until this copy is verified.
/* eslint-disable @typescript-eslint/no-require-imports */
// R55 follow-up on HOSTED STAGING, to run AFTER 2026-12-19 00:00 UTC (05:30 IST), when living.admin.c's temporary treasurer role in apartment A has ended
// (granted and its removal approved by two people in run 1; a removal takes effect at the end of the day). Read-only: it creates, changes and deletes nothing.
// Run 3 (18 Dec) found admin.c could open flat 101's claim receipt and see A's claim reviews: correct while admin.c was treasurer of A. This proves the same person,
// now only a tenant of flat 103, is refused. Control: the claimant (owner A1) can still open the same receipt, so a refusal is not a broken endpoint.
//   PHASEG_EV=<dir> node scripts/ops/with-env.cjs .env.staging.local --purpose read -- node r55-adminc-after-role-end.cjs   (the app must run on PHASEG_APP, default 3104)
const L = require('../phaseg/lib.cjs')
const { A, APP } = L
const R = L.recorder('r55-adminc-after-role-end')
const { rec } = R
const RUN3_CLAIMS = { c1: 'f834f1ec-0af6-4e0c-b5de-da015bda9241' } // run 3 (stamp mxsjb0zo) "plumber visit", flat 101, recognised with one receipt
;(async () => {
  const today = new Date().toISOString().slice(0, 10)
  if (today < '2026-12-19') { console.log('REFUSED: run this on or after 2026-12-19 (UTC); the role is still in force today'); process.exit(3) }
  const browser = await L.launch()
  const S = {}, T = {}
  try {
    for (const [w, h] of [['adminC', 'living.admin.c'], ['ownerA1', 'living.owner.a1'], ['adminA', 'living.admin.a']]) { S[w] = await L.signInBrowser(browser, h, { R }); T[w] = await L.accessToken(S[w].ctx) }
    const sel = async (w, rel, q) => { const r = await L.rest(T[w]).select(rel, q); return Array.isArray(r.body) ? r.body : [] }
    const roles = await sel('adminA', 'fnd_management_roles', `select=id,role,valid_during&id=eq.d4e3befd-3b2f-490d-9b11-e8345b0cfa14`)
    rec('ROLE: the temporary treasurer role of admin.c in A has ended (valid_during upper bound is today or earlier)', roles.length === 1 && /,2026-12-19\)$/.test(roles[0].valid_during), roles)
    const doc = (await sel('adminA', 'biz_expense_documents', `select=id&expense_id=eq.${RUN3_CLAIMS.c1}`))[0]
    rec('SETUP: run 3\'s claim still has its receipt', !!doc, doc)
    const dl = async (w) => { const x = await S[w].ctx.request.fetch(`${APP}/api/v1/living/finance/apartments/${A}/expenses/${RUN3_CLAIMS.c1}/documents/${doc.id}`, { failOnStatusCode: false, maxRedirects: 0, timeout: 120000 }); return x.status() }
    const own = await dl('ownerA1'), c = await dl('adminC')
    rec('CONTROL: the claimant (owner A1) can open the receipt', own === 200, own)
    rec('DOCUMENTS: admin.c, now only a tenant of 103, cannot open flat 101\'s receipt', c >= 400, c)
    const mine = await sel('adminC', 'biz_v_my_expense_claims', `select=expense_id&expense_id=eq.${RUN3_CLAIMS.c1}`)
    const rev = await sel('adminC', 'biz_v_expense_claim_review', `select=expense_id&apartment_id=eq.${A}`)
    rec('ISOLATION: admin.c sees none of flat 101\'s claims and no claim review in A', mine.length === 0 && rev.length === 0, { mine: mine.length, reviews: rev.length })
  } catch (e) { rec('UNEXPECTED ERROR', false, String(e && e.stack || e).slice(0, 400)) }
  finally { await browser.close(); R.save(); console.log(`${R.results.filter((x) => x.ok).length}/${R.results.length} passed`) }
})()
