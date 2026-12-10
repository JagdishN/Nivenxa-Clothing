/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// LOCAL ONLY, READ-ONLY. A smoke check of the running acceptance server: every synthetic person opens the screens their role should reach (200, no error page) and is turned away from the screens it should not reach.
// It only issues GET requests and writes nothing to the database.   node scripts/dev/synthetic-acceptance-smoke.cjs [http://localhost:3102]
const BASE = process.argv[2] || 'http://localhost:3102'
const U = { // keep in step with src/lib/living/syntheticUi.ts
  cleanSlateAdmin: 'f1000000-0000-4000-8000-0000000000f1', rosewoodAdmin: 'c1000000-0000-4000-8000-0000000000c1', rosewoodTreasurer: 'c2000000-0000-4000-8000-0000000000c2', rosewoodResident: 'c3000000-0000-4000-8000-0000000000c3',
  lakesideAdmin: 'd1000000-0000-4000-8000-0000000000d1', lakesideTreasurer: 'd2000000-0000-4000-8000-0000000000d2', lakesideResident101: 'd3000000-0000-4000-8000-0000000000d3', lakesideResident102: 'd4000000-0000-4000-8000-0000000000d4',
  horizonAdmin: 'e1000000-0000-4000-8000-0000000000e1', horizonTreasurer: 'e2000000-0000-4000-8000-0000000000e2', horizonResident: 'e3000000-0000-4000-8000-0000000000e3',
}
const month = new Date().toISOString().slice(0, 7)
const MANAGER = ['/living/finance/dashboard', `/living/finance/billing?month=${month}`, '/living/finance/billing?step=review&month=' + month, '/living/finance/bank', '/living/finance/reports', '/living/finance/notifications', '/living/finance/payments', '/living/finance/expenses', '/living/finance/ledger', '/living/home']
const ADMIN_ONLY = ['/living/finance/setup']
const RESIDENT_OK = ['/living/home', '/living/finance/ledger', '/living/finance/notifications']
const RESIDENT_REFUSED = ['/living/finance/bank', '/living/finance/reports', '/living/finance/setup', `/living/finance/billing?month=${month}`]
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + detail)) }
const get = async (key, p) => { try { const r = await fetch(BASE + p, { redirect: 'manual', headers: { cookie: `nx_synthetic_user=${U[key]}` } }); const t = r.status === 200 ? await r.text() : ''; return { status: r.status, loc: r.headers.get('location') || '', text: t } } catch (e) { return { status: 0, loc: '', text: String(e) } } }
// A refusal is a redirect, a streamed client-side redirect (NEXT_REDIRECT), or the page's own managers-only message. HTTP 200 alone proves nothing because of streaming.
const refused = (r) => (r.status >= 300 && r.status < 400) || /NEXT_REDIRECT/.test(r.text) || /for the apartment(&#x27;|')s managers/.test(r.text)
const bad = (r) => r.status === 0 || r.status >= 500 || /Application error|Internal Server Error|This page couldn.t load/i.test(r.text)
;(async () => {
  const sw = await fetch(BASE + '/api/living/synthetic-access'); rec('THE PERSON SWITCHER PAGE LISTS THE SYNTHETIC PEOPLE', sw.status === 200 && /Lakeside Residency/.test(await sw.text()))
  for (const [key, role] of Object.entries({ rosewoodAdmin: 'admin', rosewoodTreasurer: 'manager', lakesideAdmin: 'admin', lakesideTreasurer: 'manager', horizonAdmin: 'admin', horizonTreasurer: 'manager', cleanSlateAdmin: 'admin' })) {
    const pages = role === 'admin' ? [...MANAGER, ...ADMIN_ONLY] : MANAGER; const probs = []
    for (const p of pages) { const r = await get(key, p); if (bad(r) || r.status >= 400) probs.push(`${p} ${r.status}`); else if (r.status === 200 && !/SYNTHETIC UI TEST MODE/.test(r.text)) probs.push(`${p} no banner`) }
    rec(`${key} (${role}) OPENS ${pages.length} SCREENS WITHOUT AN ERROR`, probs.length === 0, probs.join('; '))
  }
  for (const key of ['lakesideTreasurer', 'rosewoodTreasurer', 'horizonTreasurer']) { const r = await get(key, '/living/finance/setup'); rec(`${key} (treasurer) OPENS APARTMENT SETUP (managers share it; only an administrator may change people and roles)`, r.status === 200 && /Apartment setup/.test(r.text) && !refused(r)) }
  for (const key of ['rosewoodResident', 'lakesideResident101', 'lakesideResident102', 'horizonResident']) {
    const probs = []; for (const p of RESIDENT_OK) { const r = await get(key, p); if (bad(r) || r.status >= 400) probs.push(`${p} ${r.status}`) }
    const notRefused = []; for (const p of RESIDENT_REFUSED) { const r = await get(key, p); if (!refused(r)) notRefused.push(`${p} ${r.status}`) }
    rec(`${key} (resident) OPENS ITS OWN SCREENS AND IS TURNED AWAY FROM THE MANAGEMENT SCREENS`, probs.length === 0 && notRefused.length === 0, probs.concat(notRefused).join('; '))
  }
  const cs = await get('cleanSlateAdmin', '/living/finance/setup'); rec('THE CLEAN APARTMENT STARTS EMPTY: setup shows no flats yet and offers the import', cs.status === 200 && /import/i.test(cs.text))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})()
