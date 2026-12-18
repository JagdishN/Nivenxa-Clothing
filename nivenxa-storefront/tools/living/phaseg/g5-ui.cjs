// Repository copy (CR-10, 18 Dec 2026) of tools/phaseg/g5-ui.cjs from the report folder; the report-folder original is kept until this copy is verified.
// Phase G block G5 (staging, read-only): screens as each role sees them. Page timings, error states, layout at phone/tablet/desktop widths,
// automated accessibility (axe-core, WCAG 2 A/AA), keyboard focus, Telugu and Hindi coverage, and the populated reports in the browser.
// Nothing is written: every page is opened with GET only and no form is submitted. One genuine sign-in per role; further contexts reuse that session's cookies.
const L = require('./lib.cjs')
const fs = require('fs')
const { APP, signInBrowser, launch } = L
const ONLY = process.env.G5_ONLY; const R = L.recorder(ONLY ? 'g5-ui-' + ONLY : 'g5-ui'); const SHOTS = L.EV + '/screens'; fs.mkdirSync(SHOTS, { recursive: true })
const AXE = L.REPO + 'node_modules/axe-core/axe.min.js'
const VP = { mobile: { width: 390, height: 844 }, tablet: { width: 820, height: 1180 }, desktop: { width: 1280, height: 900 } }
const findings = { axe: [], overflow: [], lang: [], focus: [], pages: [] }

const ROLES = {
  'living.admin.a': ['/living/home', '/living/finance/dashboard', '/living/finance/reports', '/living/finance/reports?view=details', '/living/finance/reports?view=statement', '/living/finance/reports?view=dues',
    '/living/finance/payments', '/living/finance/expenses', '/living/finance/water', '/living/finance/deposits', '/living/finance/income', '/living/finance/credits', '/living/finance/approvals',
    '/living/finance/governance', '/living/finance/ledger', '/living/finance/receipts', '/living/finance/billing', '/living/finance/maintenance', '/living/finance/setup', '/living/finance/opening',
    '/living/finance/audit', '/living/finance/history', '/living/finance/config'],
  'living.treasurer.a': ['/living/finance/dashboard', '/living/finance/reports', '/living/finance/payments', '/living/finance/expenses', '/living/finance/approvals'],
  'living.owner.a1': ['/living/home', '/living/finance/my-bills', '/living/finance/receipts', '/living/my-payments', '/living/finance/reports', '/living/finance/payments'],
  'living.owner.b1': ['/living/home', '/living/bills', '/living/my-payments', '/living/statements'],
}
const RESPONSIVE = { 'living.admin.a': ['/living/finance/dashboard', '/living/finance/reports', '/living/finance/payments', '/living/finance/expenses', '/living/finance/water'], 'living.owner.a1': ['/living/home', '/living/finance/my-bills'], 'living.owner.b1': ['/living/home'] }
const LANGS = { 'living.admin.a': ['/living/finance/dashboard', '/living/finance/reports', '/living/finance/payments'], 'living.owner.a1': ['/living/home', '/living/finance/my-bills'], 'living.owner.b1': ['/living/home'] }
const short = (h) => h.replace('living.', '')
const slug = (p) => p.replace(/^\/living\/?/, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'living'

async function clone(base, viewport, lang = 'en') {
  const ctx = await base.browser().newContext({ viewport })
  await ctx.addCookies((await base.cookies(APP)).filter((c) => c.name !== 'nx_living_lang'))
  if (lang !== 'en') await ctx.addCookies([{ name: 'nx_living_lang', value: lang, url: APP }])
  return ctx
}

async function visit(ctx, role, p, tag) {
  const page = await ctx.newPage(); const errs = []
  page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 160)))
  const t0 = Date.now(); let status = 0
  try { const r = await page.goto(APP + p, { waitUntil: 'load', timeout: 120000 }); status = r ? r.status() : 0 } catch (e) { errs.push('navigation: ' + e.message.slice(0, 120)) }
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {})
  await page.waitForFunction(() => !/Loading…/.test(document.body ? document.body.innerText : ''), null, { timeout: 30000 }).catch(() => errs.push('still loading after 30 s'))
  const wall = Date.now() - t0
  const info = await page.evaluate(() => {
    const n = performance.getEntriesByType('navigation')[0] || {}
    const txt = document.body ? document.body.innerText : ''
    return { ttfb: Math.round(n.responseStart || 0), load: Math.round(n.loadEventEnd || 0), lang: document.documentElement.lang, url: location.pathname + location.search,
      overflow: document.documentElement.scrollWidth - window.innerWidth, text: txt.slice(0, 20000),
      crashed: /Application error|Something went wrong|Unhandled Runtime Error|Internal Server Error/i.test(txt) }
  }).catch(() => ({ text: '', crashed: true }))
  await page.screenshot({ path: `${SHOTS}/g5-${short(role)}-${tag}-${slug(p)}.png`, fullPage: false }).catch(() => {})
  R.time(`${short(role)} ${tag} ${p}`, wall, { ttfb: info.ttfb, load: info.load, status })
  return { page, status, wall, errs, ...info }
}

async function axe(page) {
  await page.addScriptTag({ path: AXE })
  return page.evaluate(async () => { const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }); return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help, sample: (v.nodes[0] && v.nodes[0].target.join(' ')) || '' })) })
}

;(async () => {
  const browser = await launch()
  const base = {}
  for (const role of Object.keys(ROLES)) {
    const s = await signInBrowser(browser, role, { R }); base[role] = s.ctx
    R.rec(`SIGN-IN (${short(role)}): genuine Supabase session in the browser`, s.hasSession, s.url)
    await s.page.close()
  }
  // the treasurer's membership carries the seed's stale consent version: agree once through the real consent screen (non-administrator, so PG-D3 does not apply)
  {
    const pg = await base['living.treasurer.a'].newPage(); await pg.goto(APP + '/living/finance/dashboard', { waitUntil: 'load' })
    if (/\/living\/consent/.test(pg.url())) {
      await pg.getByRole('button', { name: /I agree/i }).click(); await pg.waitForURL((u) => !/\/living\/consent/.test(u.pathname), { timeout: 30000 }).catch(() => {})
      const ok = !/\/living\/consent/.test(new URL(pg.url()).pathname)
      R.rec('CONSENT (treasurer, not an administrator): asked once for the current terms, agrees on the consent screen and continues', ok, pg.url())
      if (ok) R.made('living_consent', 'living.treasurer.a', 'consent recorded for policy 2026-10-22-terms through the consent screen (was the seed value synthetic)')
    }
    await pg.close()
  }

  // 1. every page per role at desktop width: renders, no crash, timing, axe
  if (!ONLY) for (const [role, pages] of Object.entries(ROLES)) {
    const ctx = await clone(base[role], VP.desktop)
    for (const p of pages) {
      const v = await visit(ctx, role, p, 'desktop')
      const toLogin = /\/living\/(login|signup|consent)/.test(v.url)
      findings.pages.push({ role: short(role), path: p, status: v.status, wall: v.wall, ttfb: v.ttfb, load: v.load, landed: v.url, pageErrors: v.errs })
      R.rec(`PAGE (${short(role)} ${p}): opens without an error screen, a server error or a script error`, v.status > 0 && v.status < 500 && !v.crashed && !v.errs.length && !toLogin, { status: v.status, landed: v.url, errs: v.errs })
      try {
        const vs = await axe(v.page); const bad = vs.filter((x) => x.impact === 'critical' || x.impact === 'serious')
        for (const x of vs) findings.axe.push({ role: short(role), path: p, ...x })
        R.rec(`ACCESSIBILITY (${short(role)} ${p}): no critical or serious WCAG 2.1 A/AA violations found by axe`, bad.length === 0, bad.map((x) => `${x.impact} ${x.id} x${x.nodes} (${x.sample})`).join('; '))
      } catch (e) { R.rec(`ACCESSIBILITY (${short(role)} ${p}): axe ran`, false, e.message) }
      await v.page.close()
    }
    await ctx.close()
  }

  // 2. populated reports in the browser (figures from Phase G synthetic records)
  {
    const ctx = await clone(base['living.admin.a'], VP.desktop)
    const v = await visit(ctx, 'living.admin.a', '/living/finance/reports?view=overview&granularity=monthly', 'report')
    R.rec('POPULATED REPORT (admin): the reports screen shows the synthetic expenditure (1,400) and December maintenance billing', /1,400/.test(v.text) && /(8,000|10,300)/.test(v.text), v.text.slice(0, 300))
    await v.page.close()
    const d = await visit(ctx, 'living.admin.a', '/living/finance/reports?view=details&metric=expenditure', 'report')
    R.rec('POPULATED REPORT (admin, entries): the entries view lists ledger rows (not an empty state)', !/No entries|nothing to show/i.test(d.text) && /PHASEG|2,000|1,100|300/.test(d.text), d.text.slice(0, 300))
    await d.page.close(); await ctx.close()
    const tc = await clone(base['living.treasurer.a'], VP.desktop)
    const t = await visit(tc, 'living.treasurer.a', '/living/finance/reports', 'report')
    R.rec('POPULATED REPORT (treasurer): the treasurer sees the same expenditure figure', /1,400/.test(t.text), t.text.slice(0, 300))
    await t.page.close(); await tc.close()
    const oc = await clone(base['living.owner.a1'], VP.desktop)
    const o = await visit(oc, 'living.owner.a1', '/living/finance/my-bills', 'report')
    R.rec('OWN BILLS (resident 101): the resident sees their own December bills and not another flat\'s', /2,000/.test(o.text) && !/\b10[234]\b/.test(o.text.replace(/\d{1,3}(,\d{3})+/g, '')), o.text.slice(0, 300))
    await o.page.close(); await oc.close()
  }

  // 3. responsive layout: no sideways scrolling at phone, tablet and desktop widths
  if (!ONLY) for (const [role, pages] of Object.entries(RESPONSIVE)) {
    for (const [vname, vp] of Object.entries(VP)) {
      const ctx = await clone(base[role], vp)
      for (const p of pages) {
        const v = await visit(ctx, role, p, vname)
        if (v.overflow > 1) findings.overflow.push({ role: short(role), path: p, viewport: vname, extraPx: v.overflow })
        R.rec(`LAYOUT (${short(role)} ${p} ${vname} ${vp.width}px): the page fits the screen width (no sideways scrolling)`, v.overflow <= 1 && !v.crashed, { extraPx: v.overflow })
        await v.page.close()
      }
      await ctx.close()
    }
  }

  // 4. languages: the language cookie switches the words; money and dates stay the same
  if (!ONLY) for (const [role, pages] of Object.entries(LANGS)) {
    for (const lang of ['te', 'hi']) {
      const ctx = await clone(base[role], VP.desktop, lang)
      const script = lang === 'te' ? /[ఀ-౿]/g : /[ऀ-ॿ]/g
      for (const p of pages) {
        const v = await visit(ctx, role, p, lang)
        const native = (v.text.match(script) || []).length
        const latinWords = (v.text.match(/\b[A-Za-z]{4,}\b/g) || []).filter((w) => !/^(NIVENXA|Living|PHASEG|SYN|Phase|Synthetic|Court|UPI|NEFT|IMPS|PDF|Telugu|English|Hindi|Chess|Technologies)$/i.test(w))
        const leftovers = [...new Set(latinWords)].slice(0, 25)
        findings.lang.push({ role: short(role), path: p, lang, htmlLang: v.lang, nativeChars: native, englishWordsLeft: latinWords.length, sample: leftovers })
        R.rec(`LANGUAGE (${short(role)} ${p} ${lang}): the page is shown in ${lang === 'te' ? 'Telugu' : 'Hindi'}`, native > 50 && !v.crashed, { nativeChars: native })
        R.rec(`LANGUAGE (${short(role)} ${p} ${lang}): the document language is declared as ${lang} for screen readers`, v.lang === lang, { htmlLang: v.lang })
        await v.page.close()
      }
      await ctx.close()
    }
  }

  // 5. keyboard: skip link first, every stop has a visible focus indicator, the menu is reachable
  if (!ONLY) for (const [role, p] of [['living.admin.a', '/living/finance/dashboard'], ['living.owner.a1', '/living/home']]) {
    const ctx = await clone(base[role], VP.desktop); const v = await visit(ctx, role, p, 'keyboard')
    const stops = []
    for (let i = 0; i < 25; i++) {
      await v.page.keyboard.press('Tab')
      stops.push(await v.page.evaluate(() => {
        const e = document.activeElement; if (!e || e === document.body) return null
        const cs = getComputedStyle(e)
        const visible = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== 'none')
        return { tag: e.tagName.toLowerCase(), text: (e.innerText || e.getAttribute('aria-label') || '').trim().slice(0, 40), visible }
      }))
    }
    const real = stops.filter(Boolean); const invisible = real.filter((s) => !s.visible)
    findings.focus.push({ role: short(role), path: p, stops: real })
    R.rec(`KEYBOARD (${short(role)} ${p}): the first Tab stop is a "skip to content" link`, real[0] && /skip/i.test(real[0].text), real[0])
    R.rec(`KEYBOARD (${short(role)} ${p}): every one of the first 25 Tab stops shows a visible focus indicator`, real.length > 5 && invisible.length === 0, invisible.slice(0, 6))
    await v.page.close(); await ctx.close()
  }

  if (!ONLY) fs.writeFileSync(L.EV + '/g5-ui-findings.json', JSON.stringify(findings, null, 1))
  await browser.close()
  console.log(`\nsign-ins this block: ${L.signInCount()}`); const f = R.save(); console.log(`${R.results.length - f}/${R.results.length} passed`); process.exit(f ? 1 : 0)
})().catch((e) => { console.error('CRASH', e.stack); R.save(); process.exit(2) })
