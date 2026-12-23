/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. CS-02 (package 7m) browser test, SYNTHETIC UI TEST MODE (synthetic people, local database nivenxa_synthetic_auto, server http://localhost:3101; NOT real
// sign-in, NOT Supabase). V5: a page opened BEFORE a role ends, an action submitted AFTER: the action is refused with a readable message and nothing is written.
// Also the role details: the administrator's People list shows the scheduled end as date, time and time zone (en, te, hi).
// FIXTURE (stated in the output): the treasurer's end instant is placed 40 seconds ahead directly in the database. How a DATE becomes the apartment's local midnight is proved by
// tests/db-real/living-role-expiry-test.cjs and a real midnight crossing by living-role-expiry-live-test.cjs; here the subject is the browser session crossing the instant.
// Never the owner's database on port 3100, never 3102.
//   NIVENXA_TEST_DATABASE_URL=<local admin connection> node scripts/dev/synthetic-ui-role-expiry.cjs <output folder>
const fs = require('fs'), path = require('path')
const { Client } = require('pg')
const { launchBrowser } = require('./lib/browser.cjs')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):3101$/.test(BASE)) { console.error('Only the automated server on port 3101 may be used.'); process.exit(3) }
const admin = process.env.NIVENXA_TEST_DATABASE_URL; if (!admin) { console.error('Set NIVENXA_TEST_DATABASE_URL (local admin connection).'); process.exit(2) }
const du = new URL(admin); if (!/^(localhost|127\.0\.0\.1)$/.test(du.hostname)) { console.error('The database must be local.'); process.exit(3) }
du.pathname = '/nivenxa_synthetic_auto'
const out = process.argv[2]; if (!out) { console.error('usage: synthetic-ui-role-expiry.cjs <output folder>'); process.exit(2) } fs.mkdirSync(out, { recursive: true })
const results = []; let failed = 0
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail).slice(0, 500) }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 500))) }
const ADMIN = '10000000-0000-4000-8000-000000000001', TREASURER = '20000000-0000-4000-8000-000000000002', A = 'a0000000-0000-4000-8000-00000000000a'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const settled = (page) => page.waitForLoadState('networkidle').catch(() => undefined)
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'app', 'living', '_ui', 'text', 'govern.ts'), 'utf8')
const entry = (key) => { const m = src.match(new RegExp(`\\b${key}: \\{ en: '([^']*)', te: '([^']*)', hi: '([^']*)' \\}`)); if (!m) throw new Error('text not found: ' + key); return { en: m[1], te: m[2], hi: m[3] } }
const ROLE_ENDS = entry('roleEnds'), TREAS = entry('r_treasurer')

;(async () => {
  const db = new Client({ connectionString: du.toString(), ssl: false }); await db.connect()
  const q = async (sql, p = []) => (await db.query(sql, p)).rows
  const browser = await launchBrowser()
  try {
    const tm = (await q(`select r.id, r.membership_id from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id where m.user_id = $1 and m.apartment_id = $2 and r.role = 'treasurer' and r.valid_period @> now()`, [TREASURER, A]))[0]
    check('the synthetic treasurer holds the treasurer role now (package 7m installed in the synthetic database)', !!tm, 'no current treasurer role')
    // the development server reloads open pages when it compiles another one: compile everything this test needs before the form is opened
    { const w = await browser.newContext(); await w.addCookies([{ name: 'nx_synthetic_user', value: ADMIN, url: BASE }]); const wp = await w.newPage()
      for (const u of ['/living/finance/governance?tab=people', '/living/finance/income']) await wp.goto(BASE + u, { waitUntil: 'networkidle', timeout: 180000 })
      await w.request.post(`${BASE}/api/v1/living/finance/apartments/${A}/ops/income/record`, { headers: { Origin: BASE }, data: {}, timeout: 180000 }); await w.close() }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    await ctx.addCookies([{ name: 'nx_synthetic_user', value: TREASURER, url: BASE }])
    const page = await ctx.newPage()
    await page.goto(BASE + '/living/finance/income', { waitUntil: 'networkidle', timeout: 180000 }); await settled(page)
    const opener = page.getByRole('button', { name: 'Record income', exact: true }).first()
    check('BEFORE: the treasurer\'s income page offers "Record income"', await opener.isVisible())
    await opener.click()
    const panel = page.getByRole('dialog', { name: 'Record income' }); await panel.waitFor()
    await panel.getByLabel(/^Kind of income/).selectOption({ index: 1 })
    await panel.getByLabel(/^Paid by/).selectOption('outside')   // every required field is filled: the only reason left to refuse is the ended role
    await panel.getByLabel(/^Payer.s name/).fill('Synthetic payer')
    await panel.getByLabel(/^Description/).fill('CS-02 session crossing the end')
    await panel.getByLabel(/^Amount/).fill('321')
    await panel.getByRole('button', { name: 'Record income', exact: true }).click()
    await panel.getByRole('button', { name: 'Yes, go ahead' }).waitFor()
    check('BEFORE: the confirmation is open and waiting ("Yes, go ahead"); nothing has been sent', await panel.getByRole('button', { name: 'Yes, go ahead' }).isVisible())

    // FIXTURE: the role's end instant, 40 seconds from now
    const [{ end_at: endAt }] = await q(`update public.fnd_management_roles set valid_period = tstzrange(lower(valid_period), now() + interval '40 seconds', '[)'), ends_timezone = 'Asia/Kolkata', period_source = 'apartment_time' where id = $1 returning upper(valid_period) end_at`, [tm.id])
    console.log('FIXTURE: the treasurer\'s role ends at ' + new Date(endAt).toISOString())
    // the administrator sees the scheduled end in the People list, in three languages
    for (const lang of ['en', 'te', 'hi']) {
      const actx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
      await actx.addCookies([{ name: 'nx_synthetic_user', value: ADMIN, url: BASE }, { name: 'nx_living_lang', value: lang, url: BASE }])
      const ap = await actx.newPage(); await ap.goto(BASE + '/living/finance/governance?tab=people', { waitUntil: 'networkidle', timeout: 180000 }); await settled(ap)
      const text = await ap.locator('main').innerText()
      const prefix = ROLE_ENDS[lang].split('{when}')[0].replace('{role}', TREAS[lang])
      const line = text.split('\n').find((l) => l.includes(prefix.trim()) && /\(Asia\/Kolkata\)/.test(l)) || ''
      check(`ROLE DETAILS (${lang}): the People list shows the treasurer's end with date, time and time zone`, /\d{4}/.test(line) && /\d{2}:\d{2}/.test(line) && /\(Asia\/Kolkata\)/.test(line), text.slice(0, 600))
      if (lang === 'en') check('ROLE DETAILS (en): the time shown is the stored instant in Asia/Kolkata', line.includes(new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(endAt))), line)
      await ap.screenshot({ path: path.join(out, `role-details-${lang}.png`), fullPage: true })
      await actx.close()
    }
    const counts = async () => (await q('select (select count(*) from public.fnd_audit_events) a, (select count(*) from public.fnd_ledger_transactions) l'))[0]
    while (Date.now() < new Date(endAt).getTime() + 5000) await sleep(1000)
    const c0 = await counts()
    const resp = page.waitForResponse((r) => /income\/record/.test(r.url()) && r.request().method() === 'POST', { timeout: 60000 })
    await panel.getByRole('button', { name: 'Yes, go ahead' }).click()
    const r1 = await resp; await page.waitForTimeout(2000)
    const body = await r1.json().catch(() => ({}))
    const shown = await panel.innerText().catch(() => '')
    await page.screenshot({ path: path.join(out, 'v5-action-after-end.png'), fullPage: true })
    check('V5 AFTER the end: the action the page offered is refused by the database (403)', r1.status() === 403, `status ${r1.status()} ${JSON.stringify(body).slice(0, 200)}`)
    check('V5: the person is told in plain words, with no technical detail', /not allowed|permission|cannot/i.test(shown) && !/42501|sqlstate|postgres|stack/i.test(shown), shown.slice(0, 300))
    const c1 = await counts()
    check('V5: nothing was written (no audit event, no ledger transaction)', c1.a === c0.a && c1.l === c0.l, JSON.stringify({ c0, c1 }))
    await page.reload({ waitUntil: 'networkidle' }); await settled(page)
    const after = await page.locator('main').innerText()
    // RECORDED, NOT ASSERTED: for the home apartment the screens follow the earlier membership role (living_memberships.role); every action is decided by the database.
    console.log('OBSERVATION (home apartment): after the end the income page ' + (/Record income/.test(after) ? 'still offers "Record income" (screens follow the earlier membership role); the database refuses the action' : 'no longer offers "Record income"'))
    await page.screenshot({ path: path.join(out, 'v5-page-after-reload.png'), fullPage: true })
    await ctx.close()
  } catch (e) { check('the test ran to the end', false, e.stack || e.message) } finally {
    await browser.close(); await db.end()
  }
  console.log(`\n${results.length - failed}/${results.length} passed (synthetic UI test mode)`)
  fs.writeFileSync(path.join(out, 'role-expiry-results.json'), JSON.stringify({ test: 'synthetic-ui-role-expiry', at: new Date().toISOString(), passed: results.length - failed, total: results.length, results }, null, 2))
  process.exit(failed ? 1 : 0)
})()
