/* eslint-disable @typescript-eslint/no-require-imports */
// Repository copy (CR-10, 18 Dec 2026) of tools/r55/r55-sidepanel-actions.cjs from the report folder; the report-folder original is kept until this copy is verified.
// R55 side-panel correction: targeted browser coverage for RECOGNISE, VOID and PAY (supplementary to run 2's 61/62 and the 2/2 cross-apartment probe, which stay as recorded).
// HOSTED STAGING with the LOCAL corrected build (PHASEG_APP, default 3104; nothing deployed). Synthetic accounts, apartment A only.
// No new expenses are created: it uses two resident claims that earlier synthetic runs left APPROVED (passed in as RECOG_PAY and RECOG_VOID). The only new financial records are
// the ones these three actions exist to make: two recognition entries, one void reversal, one reimbursement payment. The admin.c overnight claim (f834f1ec) is never touched.
//   RECOG_PAY=<id> RECOG_VOID=<id> PHASEG_EV=<dir> node scripts/ops/with-env.cjs .env.staging.local --purpose write -- node r55-sidepanel-actions.cjs
// Spread over the viewports and languages: Recognise in Telugu on a tablet (by keyboard), Pay in English on a desktop, Recognise + Void in Hindi on a phone.
const L = require('../phaseg/lib.cjs')
const fs = require('fs'), path = require('path')
const { A, APP } = L
const R = L.recorder('r55-sidepanel-actions')
const { rec } = R
const J = (x) => JSON.stringify(x)
const NEVER = 'f834f1ec-0af6-4e0c-b5de-da015bda9241'
const readTexts = (file) => { const src = fs.readFileSync(path.join(L.REPO, 'src/app/living/_ui/text', file), 'utf8'); const o = {}
  for (const m of src.matchAll(/^ {2}'?([\w-]+)'?: \{ en: '((?:[^'\\]|\\.)*)', te: '((?:[^'\\]|\\.)*)', hi: '((?:[^'\\]|\\.)*)' \}/gm)) o[m[1]] = { en: m[2], te: m[3], hi: m[4] }
  return o }
const TXT = readTexts('expenses.ts'), COM = readTexts('common.ts')
const tx = (k, lang) => (TXT[k] || {})[lang] || `<<${k}>>`
const cx = (k, lang) => (COM[k] || {})[lang] || `<<${k}>>`

;(async () => {
  const P = process.env.RECOG_PAY, V = process.env.RECOG_VOID
  if (!P || !V || P === V || [P, V].includes(NEVER)) throw new Error('RECOG_PAY and RECOG_VOID: two different approved claims, not the overnight claim')
  const browser = await L.launch()
  const S = {}, T = {}
  const sel = async (rel, q) => { const r = await L.rest(T.adminA).select(rel, q); return Array.isArray(r.body) ? r.body : [] }
  const until = async (fn, ms = 60000) => { const t0 = Date.now(); let v; while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await L.sleep(1000) } return v }
  const exp = async (id) => (await sel('biz_expenses', `select=id,status,amount,recovery_decision,recognised_txn_id,void_txn_id&id=eq.${id}`))[0]
  const pays = async (id) => sel('biz_expense_payments', `select=id,amount,status&expense_id=eq.${id}`)
  const open = async (p, url) => {
    try { await p.goto(APP + url, { waitUntil: 'load', timeout: 180000 }) } catch {}
    await p.waitForFunction(() => { const m = document.querySelector('main'); return !!m && m.innerText.trim().length > 40 }, null, { timeout: 60000 }).catch(() => {})
    await p.waitForTimeout(1000)
  }
  const drawerOf = (p) => p.locator('dialog[open]').first()
  const openParam = (p) => new URL(p.url()).searchParams.get('open')
  const badgeOf = async (p, lang) => ((await drawerOf(p).locator(`div[aria-label="${tx('details', lang)}"] > p`).first().innerText().catch(() => '')) || '')
  const settle = async (p, statusText, lang) => until(async () => {
    const d = drawerOf(p); const badge = await badgeOf(p, lang)
    const working = await d.getByText(cx('working', lang), { exact: true }).count().catch(() => 1)
    return badge.includes(statusText) && working === 0 ? ((await d.innerText().catch(() => '')) || '') : null }, 45000)
  const fits = async (p) => drawerOf(p).evaluate((el) => { const r = el.getBoundingClientRect(); return r.width <= window.innerWidth + 1 && r.left >= -1 })
  // opens the claim from the APPROVED list (a filtered list, so the claim leaves it after recognition)
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const descOf = async (id) => (await sel('biz_expenses', `select=description&id=eq.${id}`))[0].description
  // opens the claim from the APPROVED list (a filtered list, so the claim leaves it after recognition)
  const openFromList = async (p, id, keyboard) => {
    await open(p, '/living/finance/expenses?status=approved')
    const btn = p.locator('table').getByRole('button', { name: new RegExp(esc(await descOf(id))) }).first()
    if (keyboard) { await btn.focus(); await p.keyboard.press('Enter') } else await btn.click()
    await drawerOf(p).waitFor({ timeout: 30000 })
    return openParam(p) === id
  }

  try {
    S.adminA = await L.signInBrowser(browser, 'living.admin.a', { R }); T.adminA = await L.accessToken(S.adminA.ctx)
    const p0 = await exp(P), v0 = await exp(V)
    rec('SETUP: both claims are approved, not yet recognised, with a recovery decision made', p0 && v0 && p0.status === 'approved' && v0.status === 'approved' && p0.recovery_decision !== 'undecided' && v0.recovery_decision !== 'undecided', { pay: p0, void: v0 })
    rec('SETUP: no payment exists yet on the claim to be paid', (await pays(P)).length === 0)
    const never0 = J(await exp(NEVER))

    // ══ 1. RECOGNISE, Telugu, tablet, keyboard ══
    {
      const lang = 'te', ctx = await L.signInBrowser(browser, 'living.admin.a', { R, lang, viewport: { width: 820, height: 1180 } }), p = ctx.page
      rec('RECOGNISE te tablet: the claim opens by keyboard from the approved list; the address carries it', await openFromList(p, P, true), openParam(p))
      const d = drawerOf(p)
      const rb = d.getByRole('button', { name: tx('recognise', lang), exact: true }); await rb.focus(); await p.keyboard.press('Enter')
      const go = d.getByRole('button', { name: cx('confirmGo', lang), exact: true }); await go.waitFor({ timeout: 15000 })
      rec('RECOGNISE te tablet: a confirmation of the effect is asked first, and nothing is posted yet', (await exp(P)).status === 'approved')
      await go.focus(); await p.keyboard.press('Enter')
      const db = await until(async () => { const x = await exp(P); return x.status === 'recognised' ? x : null })
      rec('RECOGNISE te tablet: recognised in the database with its ledger entry', !!db && !!db.recognised_txn_id)
      const txt = await settle(p, tx('s_recognised', lang), lang)
      rec(`RECOGNISE te tablet: the drawer stays open on the authoritative status "${tx('s_recognised', lang)}"`, !!txt && await d.isVisible(), (txt || '').slice(0, 200))
      rec('RECOGNISE te tablet: the confirmation is inside the drawer', (txt || '').includes(tx('done_recognise', lang)))
      rec('RECOGNISE te tablet: the drawer says the claim no longer matches the approved list, and the list no longer shows it', (txt || '').includes(tx('notInList', lang)) && (await p.locator('table').getByRole('button', { name: new RegExp(esc(await descOf(P))) }).count()) === 0)
      rec('RECOGNISE te tablet: the next actions offered are the recognised ones (cancel, record payment), not recognise again', (await d.getByRole('button', { name: tx('void', lang), exact: true }).count()) === 1 && (await d.locator('#pay-amt').count()) === 1 && (await d.getByRole('button', { name: tx('recognise', lang), exact: true }).count()) === 0)
      rec('RECOGNISE te tablet: the drawer fits the 820 px screen', await fits(p))
      await p.keyboard.press('Escape'); await p.waitForTimeout(800)
      rec('RECOGNISE te tablet: Escape closes it and clears the address', !(await d.isVisible().catch(() => false)) && openParam(p) === null)
      await ctx.ctx.close()
    }

    // ══ 2. PAY, English, desktop (full amount owed to flat 101; the Close button) ══
    {
      const lang = 'en', p = S.adminA.page
      await open(p, `/living/finance/expenses?open=${P}`)
      const d = drawerOf(p); await d.waitFor({ timeout: 30000 })
      const owed = Number((await exp(P)).amount)
      await d.locator('#pay-amt').fill(String(owed))
      await d.getByRole('button', { name: tx('recordPayBtn', lang), exact: true }).click()
      const go = d.getByRole('button', { name: cx('confirmGo', lang), exact: true }); await go.waitFor({ timeout: 15000 })
      rec('PAY en desktop: the effect is shown and confirmation asked; nothing paid yet', (await pays(P)).length === 0)
      await go.click()
      const py = await until(async () => { const x = await pays(P); return x.length ? x : null })
      rec('PAY en desktop: exactly one posted payment of the full amount', !!py && py.length === 1 && py[0].status === 'posted' && Number(py[0].amount) === owed, py)
      const txt = await settle(p, tx('s_recognised', lang), lang)
      const fresh = await until(async () => ((await d.innerText().catch(() => '')) || '').includes(tx('payHistory', lang)) ? await d.innerText() : null, 30000)
      rec('PAY en desktop: the drawer stays open with the confirmation', !!txt && await d.isVisible() && (fresh || txt || '').includes(tx('done_pay', lang)), (txt || '').slice(0, 200))
      rec('PAY en desktop: the fresh state shows the payment in the history as Paid, and no amount is left to pay', !!fresh && fresh.includes(tx('p_paid', lang)) && (await d.locator('#pay-amt').count()) === 0)
      await d.getByRole('button', { name: 'Close' }).first().click(); await p.waitForTimeout(800)
      rec('PAY en desktop: the Close button closes it and clears the address', !(await d.isVisible().catch(() => false)) && openParam(p) === null)
      await open(p, `/living/finance/expenses?open=${P}`)
      rec('PAY en desktop: reopened later, the same authoritative state (recognised, paid, no payment form)', !!(await settle(p, tx('s_recognised', lang), lang)) && (await drawerOf(p).locator('#pay-amt').count()) === 0)
      await p.keyboard.press('Escape')
    }

    // ══ 3. RECOGNISE then VOID, Hindi, phone ══
    {
      const lang = 'hi', ctx = await L.signInBrowser(browser, 'living.admin.a', { R, lang, viewport: { width: 390, height: 844 } }), p = ctx.page
      rec('VOID hi mobile: the claim opens from the approved list', await openFromList(p, V, false))
      const d = drawerOf(p)
      await d.getByRole('button', { name: tx('recognise', lang), exact: true }).click()
      await d.getByRole('button', { name: cx('confirmGo', lang), exact: true }).click()
      await until(async () => (await exp(V)).status === 'recognised' || null)
      const t1 = await settle(p, tx('s_recognised', lang), lang)
      rec('VOID hi mobile: after recognition the drawer is open on the fresh status with the confirmation', !!t1 && t1.includes(tx('done_recognise', lang)), (t1 || '').slice(0, 160))
      await d.getByRole('button', { name: tx('void', lang), exact: true }).click()
      const vd = p.locator('dialog[open][aria-labelledby="exp-dlg-title"]'); await vd.waitFor({ timeout: 15000 })
      rec('VOID hi mobile: the cancel dialog explains the effect and needs a reason', (await vd.innerText()).includes(tx('voidEffect', lang)) && await vd.getByRole('button', { name: tx('confirm', lang) }).isDisabled())
      await vd.locator('textarea').fill('सिंथेटिक परीक्षण: गलती से दर्ज (synthetic test)')
      await vd.getByRole('button', { name: tx('confirm', lang) }).click()
      const db = await until(async () => { const x = await exp(V); return x.status === 'voided' ? x : null })
      rec('VOID hi mobile: voided in the database with its reversal entry', !!db && !!db.void_txn_id)
      const t2 = await settle(p, tx('s_voided', lang), lang)
      rec(`VOID hi mobile: the drawer stays open on "${tx('s_voided', lang)}" after the dialog closes`, !!t2 && await d.isVisible(), (t2 || '').slice(0, 200))
      rec('VOID hi mobile: the confirmation is inside the drawer', (t2 || '').includes(tx('done_void', lang)))
      rec('VOID hi mobile: no further action is offered for the cancelled claim', (await d.getByRole('button', { name: tx('void', lang), exact: true }).count()) === 0 && (await d.locator('#pay-amt').count()) === 0)
      rec('VOID hi mobile: the drawer fits the 390 px screen', await fits(p))
      await p.keyboard.press('Escape'); await p.waitForTimeout(800)
      rec('VOID hi mobile: Escape closes it and clears the address', !(await d.isVisible().catch(() => false)) && openParam(p) === null)
      await ctx.ctx.close()
    }
    rec('UNTOUCHED: the overnight admin.c claim is exactly as before', J(await exp(NEVER)) === never0)
  } catch (e) { rec('UNEXPECTED ERROR', false, String((e && e.stack) || e).slice(0, 500)) }
  finally {
    await browser.close(); R.save()
    console.log(`${R.results.filter((x) => x.ok).length}/${R.results.length} passed`)
  }
})()
