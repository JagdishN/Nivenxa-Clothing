/* eslint-disable @typescript-eslint/no-require-imports */
// Repository copy (CR-10, 18 Dec 2026) of tools/r55/r55-sidepanel-retest.cjs from the report folder; the report-folder original is kept until this copy is verified.
// R55 side-panel correction, retest on HOSTED STAGING with the LOCAL corrected build (PHASEG_APP, default 3104; nothing deployed). Synthetic living.*@nivenxa-staging.test accounts,
// apartment A only; every description starts "R55 sidepanel <stamp>". It is a separate retest: the original run 3 result (69/72) is kept unchanged.
//   PHASEG_EV=<dir> node scripts/ops/with-env.cjs .env.staging.local --purpose write -- node r55-sidepanel-retest.cjs
// Proves: after Return, Approve or Reject on a filtered list the drawer stays open on the claim's fresh authoritative state, with the confirmation inside it; the list no longer
// shows the claim; documents and history stay visible; the person closes it (Escape or Close). Desktop, tablet, mobile; keyboard; English, Telugu, Hindi. The ?open= parameter
// never opens an expense the person may not read (another apartment; a resident). Tokens, cookies and codes are never printed or written.
const L = require('../phaseg/lib.cjs')
const fs = require('fs'), path = require('path'), os = require('os')
const { A, B, APP, FL } = L
const R = L.recorder('r55-sidepanel-retest')
const { rec, made } = R
const STAMP = Date.now().toString(36)
const D = (s) => `R55 sidepanel ${STAMP} ${s}`
const X = 1 + Math.floor(Date.now() / 60000) % 500
let seq = 0
const amt = () => Math.round((700 + X + (++seq) * 13.37) * 100) / 100 // distinct per claim and per run, so duplicate detection never links them
const today = L.today()
const J = (x) => JSON.stringify(x)
// the screen texts, read from the application's own text file (en, te, hi)
const TXT = (() => { const src = fs.readFileSync(path.join(L.REPO, 'src/app/living/_ui/text/expenses.ts'), 'utf8'); const o = {}
  for (const m of src.matchAll(/^ {2}(\w+): \{ en: '((?:[^'\\]|\\.)*)', te: '((?:[^'\\]|\\.)*)', hi: '((?:[^'\\]|\\.)*)' \}/gm)) o[m[1]] = { en: m[2], te: m[3], hi: m[4] }
  return o })()
const WORKING = { en: 'Working…', te: 'జరుగుతోంది…', hi: 'हो रहा है…' } // COMMON.working
const tx = (k, lang) => (TXT[k] || {})[lang] || `<<${k}>>`
const pngBytes = (tag) => Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f0005000201b2d6f8c40000000049454e44ae426082', 'hex'), Buffer.from(`${STAMP}-${tag}`)])

;(async () => {
  const browser = await L.launch()
  const S = {}, T = {}
  const sel = async (w, rel, q) => { const r = await L.rest(T[w]).select(rel, q); return Array.isArray(r.body) ? r.body : [] }
  const okRpc = async (w, fn, args) => { const r = await L.rest(T[w]).rpc(fn, args); if (r.status >= 300) throw new Error(`${fn} failed for ${w}: ${r.status} ${J(r.body).slice(0, 200)}`); return r.body }
  const until = async (fn, ms = 60000) => { const t0 = Date.now(); let v; while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await L.sleep(1000) } return v }
  const expById = async (id) => (await sel('adminA', 'biz_expenses', `select=id,status,returned_reason,rejected_reason&id=eq.${id}`))[0]
  // a submitted resident claim of flat 101 with its receipt, made by owner A1 (the same path as the resident's screen: create, upload through the app, submit)
  const claim = async (label) => {
    const desc = D(label)
    const id = await okRpc('ownerA1', 'biz_create_expense', { p_apartment: A, p_category: 'MAINTENANCE_REPAIR', p_party: null, p_vendor_name: 'R55 Sidepanel Synthetic Vendor', p_description: desc, p_amount: amt(), p_expense_date: today, p_recognition_date: today, p_treatment: 'operating', p_funding: 'resident', p_paid_by_flat: FL.a101, p_fund: null })
    made('biz_expense', id, desc)
    const up = await S.ownerA1.ctx.request.fetch(`${APP}/api/v1/living/finance/apartments/${A}/expenses/${id}/documents`, { method: 'POST', headers: { origin: APP }, multipart: { file: { name: 'receipt.png', mimeType: 'image/png', buffer: pngBytes(label) } }, failOnStatusCode: false, timeout: 120000 })
    const sub = await L.api(S.ownerA1.ctx).exAct(id, 'submit')
    if (up.status() !== 200 || sub.status !== 200) throw new Error(`claim setup failed: upload ${up.status()} submit ${sub.status}`)
    return { id, desc }
  }
  const open = async (p, url) => {
    let status = -1; try { const r = await p.goto(APP + url, { waitUntil: 'load', timeout: 180000 }); status = r ? r.status() : -1 } catch {}
    await p.waitForFunction(() => { const m = document.querySelector('main'); return !!m && m.innerText.trim().length > 40 }, null, { timeout: 60000 }).catch(() => {})
    await p.waitForTimeout(1000); return status
  }
  const drawerOf = (p, id) => p.locator('dialog[open]').filter({ has: p.locator(`[data-claim-review="${id}"]`) })
  const openParam = (p) => new URL(p.url()).searchParams.get('open')
  // waits until the drawer shows the status the database holds, then reads it once
  // Run 1 (kept as r55-sidepanel-retest.run1.cjs) matched the status anywhere in the drawer; in Telugu and Hindi the confirmation contains the status words, so it read the drawer
  // before the refresh had arrived. Now it waits for the STATUS BADGE of the detail panel (its first paragraph) and for the "Working…" line to be gone.
  const settle = async (p, id, statusText, lang = 'en') => until(async () => {
    const d = drawerOf(p, id); const badge = (await d.locator(`div[aria-label="${tx('details', lang)}"] > p`).first().innerText().catch(() => '')) || ''
    const working = await d.getByText(WORKING[lang], { exact: true }).count().catch(() => 1)
    return badge.includes(statusText) && working === 0 ? ((await d.innerText().catch(() => '')) || '') : null }, 45000)

  try {
    for (const [w, h, lang, vp] of [['adminA', 'living.admin.a', 'en', null], ['ownerA1', 'living.owner.a1', 'en', null], ['adminB', 'living.admin.b', 'en', null]]) {
      S[w] = await L.signInBrowser(browser, h, { R, lang, ...(vp ? { viewport: vp } : {}) }); T[w] = await L.accessToken(S[w].ctx)
    }
    rec('SESSIONS: administrator A, owner A1 and administrator B hold genuine sessions', ['adminA', 'ownerA1', 'adminB'].every((w) => S[w].hasSession && T[w]))
    rec('TEXTS: the new message exists in English, Telugu and Hindi', ['en', 'te', 'hi'].every((l) => !tx('notInList', l).startsWith('<<')), Object.keys(TXT.notInList || {}))

    // ══ 1. Return, by keyboard, on desktop, tablet and mobile (English), and on desktop in Telugu and Hindi ══
    const cases = [['desktop', { width: 1280, height: 900 }, 'en'], ['tablet', { width: 820, height: 1180 }, 'en'], ['mobile', { width: 390, height: 844 }, 'en'], ['desktop-te', { width: 1280, height: 900 }, 'te'], ['desktop-hi', { width: 1280, height: 900 }, 'hi']]
    for (const [name, viewport, lang] of cases) {
      const c = await claim(`return ${name}`)
      const ctx = await L.signInBrowser(browser, 'living.admin.a', { R, lang, viewport }); const p = ctx.page
      await open(p, '/living/finance/expenses?status=submitted')
      const btn = p.getByRole('button', { name: new RegExp(c.desc) }).first()
      await btn.focus(); await p.keyboard.press('Enter') // keyboard: open the claim
      const d = drawerOf(p, c.id); await d.waitFor({ timeout: 30000 })
      rec(`RETURN ${name}: the drawer opens by keyboard and the address carries the open claim`, openParam(p) === c.id, openParam(p))
      await d.locator('[data-claim-return]').click()
      const dlg = d.locator(`[data-claim-review="${c.id}"] dialog`); await dlg.locator('textarea').fill('Please attach the itemised bill as well.')
      await dlg.getByRole('button', { name: tx('confirm', lang) }).click()
      const dbc = await until(async () => { const x = await expById(c.id); return x.status === 'returned' ? x : null })
      rec(`RETURN ${name}: the claim is returned in the database`, !!dbc, await expById(c.id))
      const txt = await settle(p, c.id, tx('s_returned', lang), lang)
      rec(`RETURN ${name}: the drawer stays open after the Return dialog closes`, await d.isVisible().catch(() => false))
      rec(`RETURN ${name}: the drawer shows the authoritative status "${tx('s_returned', lang)}"`, !!txt, (txt || '').slice(0, 200))
      rec(`RETURN ${name}: the confirmation is shown inside the drawer`, (txt || '').includes(tx('done_return', lang)))
      rec(`RETURN ${name}: the drawer says the claim no longer matches the list`, (txt || '').includes(tx('notInList', lang)))
      rec(`RETURN ${name}: the claim review (details and history) and its documents stay visible`, await d.locator(`[data-claim-review="${c.id}"]`).isVisible() && /receipt\.png/.test(txt || ''), (txt || '').includes('receipt.png'))
      const inList = await p.locator('table').getByRole('button', { name: new RegExp(c.desc) }).count()
      rec(`RETURN ${name}: the submitted list no longer shows the claim`, inList === 0, inList)
      const fitsScreen = await d.evaluate((el) => { const r = el.getBoundingClientRect(); return r.width <= window.innerWidth + 1 && r.left >= -1 })
      rec(`RETURN ${name}: the drawer fits the ${viewport.width}px screen`, fitsScreen)
      await p.keyboard.press('Escape') // keyboard: close it explicitly
      await p.waitForTimeout(800)
      rec(`RETURN ${name}: Escape closes the drawer and clears the open claim from the address`, !(await d.isVisible().catch(() => false)) && openParam(p) === null, openParam(p))
      await ctx.ctx.close()
    }

    // ══ 2. Approval and rejection on the filtered list (desktop, English, the Close button) ══
    const p = S.adminA.page
    const ca = await claim('approve')
    await open(p, '/living/finance/expenses?status=submitted')
    await p.getByRole('button', { name: new RegExp(ca.desc) }).first().click()
    let d = drawerOf(p, ca.id); await d.waitFor({ timeout: 30000 })
    await d.getByRole('button', { name: tx('bearIt', 'en') }).click()
    await until(async () => (await sel('adminA', 'biz_expenses', `select=recovery_decision&id=eq.${ca.id}`))[0]?.recovery_decision === 'none')
    const approveBtn = d.getByRole('button', { name: tx('approve', 'en'), exact: true })
    await until(async () => (await approveBtn.isEnabled().catch(() => false)) || null, 30000)
    await approveBtn.click()
    const afterA = await until(async () => { const x = await expById(ca.id); return x.status !== 'submitted' || (await sel('adminA', 'biz_expense_approvals', `select=expense_id&expense_id=eq.${ca.id}`)).length > 0 ? x : null })
    const stA = afterA ? afterA.status : '?'
    const txtA = await settle(p, ca.id, tx(`s_${stA}`, 'en'))
    rec('APPROVE: the drawer stays open on the authoritative status after approval', !!txtA && (await d.isVisible()), { db: stA, shown: (txtA || '').slice(0, 160) })
    rec('APPROVE: the confirmation is shown inside the drawer', (txtA || '').includes(tx('done_approve', 'en')))
    if (stA !== 'submitted') rec('APPROVE: the claim left the submitted list, the drawer says so', (txtA || '').includes(tx('notInList', 'en')) && (await p.locator('table').getByRole('button', { name: new RegExp(ca.desc) }).count()) === 0)
    await d.getByRole('button', { name: 'Close' }).first().click(); await p.waitForTimeout(800)
    rec('APPROVE: the Close button closes the drawer', !(await d.isVisible().catch(() => false)) && openParam(p) === null)

    const cr = await claim('reject')
    await open(p, '/living/finance/expenses?status=submitted')
    await p.getByRole('button', { name: new RegExp(cr.desc) }).first().click()
    d = drawerOf(p, cr.id); await d.waitFor({ timeout: 30000 })
    await d.getByRole('button', { name: tx('reject', 'en'), exact: true }).click()
    const rd = p.locator('dialog[open][aria-labelledby="exp-dlg-title"]'); await rd.locator('textarea').fill('Not an apartment expense (synthetic test).')
    await rd.getByRole('button', { name: tx('confirm', 'en') }).click()
    const dbr = await until(async () => { const x = await expById(cr.id); return x.status === 'rejected' ? x : null })
    const txtR = await settle(p, cr.id, tx('s_rejected', 'en'))
    rec('REJECT: the claim is rejected in the database', !!dbr)
    rec('REJECT: the drawer stays open on "Rejected" with the confirmation and the not-in-list note', !!txtR && (txtR || '').includes(tx('done_reject', 'en')) && (txtR || '').includes(tx('notInList', 'en')), (txtR || '').slice(0, 200))
    rec('REJECT: no action remains offered for the rejected claim', (await d.locator('[data-claim-return]').count()) === 0 && (await d.getByRole('button', { name: tx('approve', 'en'), exact: true }).count()) === 0)
    await p.keyboard.press('Escape'); await p.waitForTimeout(500)

    // ══ 3. the open parameter never grants access ══
    const bExp = (await sel('adminB', 'biz_expenses', `select=id&apartment_id=eq.${B}&limit=1`))[0]
    if (bExp) {
      await open(p, `/living/finance/expenses?open=${bExp.id}`)
      rec('ACCESS: administrator A asking for an apartment B expense by ?open= gets no drawer', (await p.locator('dialog[open]').count()) === 0)
    } else rec('ACCESS: apartment B has an expense to try (setup)', false, 'none found')
    const q = S.ownerA1.page
    await open(q, `/living/finance/expenses?open=${cr.id}`)
    rec('ACCESS: a resident asking for a claim by ?open= gets no manager drawer', (await q.locator('dialog[open]').count()) === 0)
    await open(p, `/living/finance/expenses?open=${cr.id}`)
    rec('ACCESS: a manager following an ?open= link sees the same authoritative claim (deep link)', !!(await settle(p, cr.id, tx('s_rejected', 'en'))))
  } catch (e) { rec('UNEXPECTED ERROR', false, String((e && e.stack) || e).slice(0, 500)) }
  finally {
    await browser.close(); R.save()
    console.log(`${R.results.filter((x) => x.ok).length}/${R.results.length} passed`)
  }
})()
