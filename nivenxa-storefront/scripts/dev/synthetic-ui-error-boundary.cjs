/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. CR-05 browser test of the Living error page (src/app/living/error.tsx) in SYNTHETIC UI TEST MODE (synthetic people, local database; NOT real
// sign-in, NOT Supabase). No route is broken on purpose and no application file is touched: the failure is a REAL one, the database refusing connections.
// It changes only the automated synthetic database's ALLOW_CONNECTIONS setting on the local throwaway cluster (nivenxa_synthetic_auto, server
// http://localhost:3101) and always switches it back. Never the owner's database on port 3100, never 3102.
//   NIVENXA_TEST_DATABASE_URL=<local admin connection> node scripts/dev/synthetic-ui-error-boundary.cjs <output folder>
// What it proves, in English, Telugu and Hindi (the language cookie):
//   with the database unavailable, a dashboard page shows the Living error page in the reader's language (title, lead with role=alert, "try again", a home link) and
//   lang= is the reader's language; the page shows none of the technical detail the server had: no database error text, database name, host, port, connection string,
//   SQL words, file paths or stack lines. The development server hands the real message to the error page, so this is the stricter case: the page must not show
//   a message it has. (In production Next.js passes only a digest.) After the database is back, "try again" shows the page itself.
const fs = require('fs'), path = require('path')
const { Client } = require('pg')
const { launchBrowser } = require('./lib/browser.cjs')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):3101$/.test(BASE)) { console.error('Only the automated server on port 3101 may be used.'); process.exit(3) }
const DB = 'nivenxa_synthetic_auto'
const admin = process.env.NIVENXA_TEST_DATABASE_URL; if (!admin) { console.error('Set NIVENXA_TEST_DATABASE_URL (local admin connection).'); process.exit(2) }
const au = new URL(admin); if (!/^(localhost|127\.0\.0\.1)$/.test(au.hostname)) { console.error('The database must be local.'); process.exit(3) }
au.pathname = '/postgres'
const out = process.argv[2]; if (!out) { console.error('usage: synthetic-ui-error-boundary.cjs <output folder>'); process.exit(2) } fs.mkdirSync(out, { recursive: true })
const results = []; let failed = 0
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail).slice(0, 500) }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 500))) }
const ADMIN = '10000000-0000-4000-8000-000000000001'
const PAGE = '/living/finance/income'

// The expected wording, read from the application's own text table (one source of truth).
const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'app', 'living', '_ui', 'text', 'messages.ts'), 'utf8')
const entry = (key) => { const m = src.match(new RegExp(`\\b${key}: \\{ en: '([^']*)', te: '([^']*)', hi: '([^']*)' \\}`)); if (!m) throw new Error('text not found: ' + key); return { en: m[1], te: m[2], hi: m[3] } }
const TITLE = entry('errorTitle'), LEAD = entry('errorLead'), RETRY = entry('tryAgain'), HOME = entry('goHome')
// Anything technical that must never reach the reader.
const LEAKS = [/allow_?connections|not currently accepting connections|ECONNREFUSED|terminating connection/i, new RegExp(DB), new RegExp(`${au.hostname}:${au.port}|:${au.port}\\b`), /postgres(ql)?:\/\//i,
  /\b(relation|select|insert|from public\.)\b/i, /\bat [\w.<>]+ \(|\.(ts|tsx|js|cjs):\d+|webpack-internal|node_modules|[A-Z]:\\/, /\b(Error|TypeError|digest):/]

const pg = async (sql) => { const c = new Client({ connectionString: au.toString(), ssl: false }); await c.connect(); try { return (await c.query(sql)).rows } finally { await c.end() } }
const closeDb = async () => { await pg(`alter database ${DB} allow_connections false`); await pg(`select pg_terminate_backend(pid) from pg_stat_activity where datname = '${DB}' and pid <> pg_backend_pid()`) }
const openDb = () => pg(`alter database ${DB} allow_connections true`)

;(async () => {
  const browser = await launchBrowser()
  try {
    // Warm the page first (compiled, rendering normally), so the later failure is the database and nothing else.
    const warm = await browser.newContext(); await warm.addCookies([{ name: 'nx_synthetic_user', value: ADMIN, url: BASE }])
    const wp = await warm.newPage(); await wp.goto(BASE + PAGE, { waitUntil: 'networkidle', timeout: 180000 })
    const normal = await wp.locator('main').innerText()
    check('BEFORE: the page renders normally with the database available', !normal.includes(TITLE.en) && normal.length > 50, normal.slice(0, 200))
    await warm.close()

    await closeDb()
    check('THE DATABASE NOW REFUSES CONNECTIONS (a real failure, no route changed)', (await pg(`select datallowconn from pg_database where datname = '${DB}'`))[0].datallowconn === false)
    for (const lang of ['en', 'te', 'hi']) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
      await ctx.addCookies([{ name: 'nx_synthetic_user', value: ADMIN, url: BASE }, { name: 'nx_living_lang', value: lang, url: BASE }])
      const page = await ctx.newPage()
      const resp = await page.goto(BASE + PAGE, { waitUntil: 'networkidle', timeout: 120000 })
      await page.locator('main#main h1').first().waitFor({ timeout: 60000 }).catch(() => undefined)
      const h1 = (await page.locator('main#main h1').first().innerText().catch(() => '')).trim()
      const alert = (await page.locator('main#main [role="alert"]').first().innerText().catch(() => '')).trim()
      const mainText = await page.locator('main#main').innerText().catch(() => '')
      const bodyText = await page.locator('body').innerText()
      check(`${lang}: the Living error page is shown (title "${TITLE[lang]}")`, h1 === TITLE[lang], `h1="${h1}" status=${resp && resp.status()}`)
      check(`${lang}: the explanation is announced (role=alert) in the reader's language`, alert === LEAD[lang], alert)
      check(`${lang}: "try again" and the home link are in the reader's language`, (await page.getByRole('button', { name: RETRY[lang] }).count()) === 1 && (await page.getByRole('link', { name: HOME[lang] }).count()) === 1, mainText.slice(0, 300))
      const langAttr = await page.evaluate(() => [document.documentElement.lang, document.querySelector('main#main')?.closest('[lang]')?.getAttribute('lang')])
      check(`${lang}: lang= is the reader's language`, langAttr.every((v) => v === lang), JSON.stringify(langAttr))
      const leak = LEAKS.find((re) => re.test(bodyText))
      check(`${lang}: nothing technical is shown (no database error, name, host, port, connection string, SQL, file path or stack)`, !leak, leak ? `${leak} matched: ${bodyText.slice(0, 400)}` : '')
      if (lang !== 'en') check(`${lang}: no English fallback in the error page`, !mainText.includes(TITLE.en) && !mainText.includes(LEAD.en) && !mainText.includes(RETRY.en), mainText.slice(0, 300))
      await page.screenshot({ path: path.join(out, `error-page-${lang}.png`), fullPage: true })
      if (lang === 'en') {
        await openDb()
        await page.getByRole('button', { name: RETRY.en }).click(); await page.waitForTimeout(4000)
        const again = await page.locator('main').innerText()
        check('RECOVERY: with the database back, "try again" shows the page itself', !again.includes(TITLE.en) && again.length > 50, again.slice(0, 200))
        await closeDb()
      }
      await ctx.close()
    }
  } finally {
    await openDb()
    const back = (await pg(`select datallowconn from pg_database where datname = '${DB}'`))[0].datallowconn
    check('AFTERWARDS: the database accepts connections again', back === true)
    await browser.close()
  }
  fs.writeFileSync(path.join(out, 'error-boundary-results.json'), JSON.stringify({ at: new Date().toISOString(), base: BASE, passed: results.filter((r) => r.ok).length, failed, results }, null, 2))
  console.log(`\n${results.length - failed}/${results.length} passed`)
  process.exit(failed ? 1 : 0)
})().catch(async (e) => { console.error(e); try { await openDb() } catch (x) { console.error('COULD NOT RE-OPEN THE DATABASE', x.message) } process.exit(1) })
