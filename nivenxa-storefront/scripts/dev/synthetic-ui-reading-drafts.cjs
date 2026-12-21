/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser test of typed meter readings that are not saved yet (RV-06, document 56) in SYNTHETIC UI TEST MODE (synthetic people, local database; NOT real sign-in, NOT Supabase).
// CHANGES the synthetic database: only against the automated database (nivenxa_synthetic_auto, server http://localhost:3101); reseed first. Never the owner's database on port 3100.
//   NIVENXA_TEST_DATABASE_URL=... node scripts/dev/synthetic-ui-reading-drafts.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser } = require('./lib/browser.cjs')
const { Client } = require('pg')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):310[14]$/.test(BASE)) { console.error('Only the automated servers may be used (3101, or 3104 for the production build).'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
const results = []; let failed = 0
const check = (name, ok, detail = '') => { const d = typeof detail === 'string' ? detail : JSON.stringify(detail); results.push({ name, ok: !!ok, detail: ok ? '' : d.slice(0, 600) }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + d.slice(0, 600))) }
const U = { admin: '10000000-0000-4000-8000-000000000001', treasurer: '20000000-0000-4000-8000-000000000002', orchardAdmin: '90000000-0000-4000-8000-000000000009' }
const A = 'a0000000-0000-4000-8000-00000000000a'
const url = (() => { const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/nivenxa_synthetic_auto'; return u.toString() })()
const MONTH = new Date().toISOString().slice(0, 7), M1 = MONTH + '-01', TODAY = new Date().toISOString().slice(0, 10)
const READ = `/living/finance/water?tab=readings&month=${MONTH}`
;(async () => {
  const pg = new Client({ connectionString: url, ssl: false }); await pg.connect(); const q = async (s, p) => (await pg.query(s, p)).rows
  const browser = await launchBrowser()
  const as = (c, who) => c.addCookies([{ name: 'nx_synthetic_user', value: U[who], url: BASE }])
  const ctxFor = async (who) => { const c = await browser.newContext({ viewport: { width: 1280, height: 1000 } }); await as(c, who); return c }
  const settle = async (p) => { await p.waitForLoadState('networkidle').catch(() => undefined); await p.waitForFunction(() => [...document.querySelectorAll('input[id^="bulk-closing-"]')].every((x) => !x.readOnly), null, { timeout: 60000 }); await p.waitForTimeout(700) }
  const go = async (p, to = READ) => { await p.goto(BASE + to, { waitUntil: 'networkidle', timeout: 180000 }); await settle(p) }
  const reload = async (p) => { await p.reload({ waitUntil: 'networkidle', timeout: 180000 }); await settle(p) }
  const cell = (p, f) => p.getByLabel(new RegExp(`Closing reading, flat ${f}$`)), val = (p, f) => cell(p, f).inputValue(), text = (p) => p.locator('body').innerText(), lines = async (p) => (await text(p)).split('\n').filter((l) => /draft|unsaved|reach|connection|typed|known/i.test(l)).join(' # ')
  const kept = (p) => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('nx-bulk-readings')).map((k) => [k, localStorage.getItem(k)]))
  const press = async (p, name, part) => { const a = p.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes(part), { timeout: 60000 }); await p.getByRole('button', { name, exact: true }).first().click(); await a; await p.waitForTimeout(500) }
  const save = (p) => press(p, 'Save draft', 'reading-draft')
  const readings = async () => JSON.stringify(await q('select m.serial, r.closing::float c from public.biz_water_readings r join public.biz_water_meters m on m.id = r.meter_id where r.month = $1 order by 1', [M1]))
  const draft = async () => (await q('select version, rows from public.biz_reading_drafts where apartment_id = $1', [A]))[0] ?? null
  const enter = async (p) => { await p.getByRole('button', { name: 'Check the readings' }).click(); await p.waitForFunction(() => /fine ·/.test(document.body.innerText), null, { timeout: 60000 }); const w = p.getByLabel(/I have reviewed the/); if (await w.count()) await w.check(); await p.getByRole('button', { name: 'Enter all readings' }).first().click() }
  const yes = (p) => p.getByRole('alertdialog').getByRole('button', { name: 'Enter all readings' })

  const c1 = await ctxFor('admin'), p1 = await c1.newPage(), c2 = await ctxFor('treasurer'), p2 = await c2.newPage()
  const sent = []; p1.on('request', (r) => { if (r.method() === 'POST' && /\/api\/v1\//.test(r.url())) sent.push(r.url().split('/').pop()) })
  await go(p1); await go(p2); const r0 = await readings()

  // ── two managers, the shared draft moves on (the proven defect) ──
  await cell(p1, '301').fill('130'); await reload(p1)
  check('RELOAD: the typed reading comes back with a message', (await val(p1, '301')) === '130' && /1 unsaved reading\(s\) from your earlier session were restored/.test(await text(p1)), await text(p1))
  await cell(p2, '302').fill('99'); await save(p2); await reload(p1)
  check('ANOTHER MANAGER SAVED THE SHARED DRAFT (flat 302): after a reload the typed 130 for flat 301 is still there, next to their 99', (await val(p1, '301')) === '130' && (await val(p1, '302')) === '99' && /1 unsaved reading/.test(await text(p1)), [await val(p1, '301'), await val(p1, '302'), await text(p1)])
  // the same flat, changed by both
  await cell(p2, '301').fill('128'); await save(p2); await reload(p1); let t = await text(p1)
  check('THE SAME FLAT CHANGED BY BOTH: the shared value is shown, the typed one is not lost: the person is asked', (await val(p1, '301')) === '128' && /you typed 130; the shared draft now has 128/.test(t), t)
  await reload(p1); check('not deciding keeps the question (and the typed value) for the next time', /you typed 130/.test(await text(p1)))
  await p1.screenshot({ path: path.join(out, 'decision.png'), fullPage: true })
  await p1.getByRole('button', { name: 'Use mine for 301' }).click(); await p1.waitForTimeout(300)
  check('"Use mine" puts the typed value in the grid; nothing is sent', (await val(p1, '301')) === '130' && !/you typed 130/.test(await text(p1)) && JSON.stringify((await draft()).rows).includes('"128"'), await text(p1))
  await reload(p1); check('and it survives the next reload without asking again', (await val(p1, '301')) === '130' && !/you typed 130/.test(await text(p1)), await text(p1))
  await cell(p2, '301').fill('129'); await save(p2); await reload(p1); await p1.getByRole('button', { name: 'Keep the current one for 301' }).click(); await reload(p1); t = await text(p1)
  check('"Keep the current one": the typed value is given up, and only then', (await val(p1, '301')) === '129' && !/you typed/.test(t) && (await kept(p1)).length === 0, [t, await kept(p1)])

  // ── the shared draft cannot be read (the proven defect) ──
  await cell(p1, '301').fill('131'); await p1.waitForTimeout(300); await q('revoke select on public.biz_v_reading_drafts from authenticated')
  try { await reload(p1); t = await text(p1)
    check('THE SHARED DRAFT CANNOT BE READ: the typed value comes back, the page says the draft could not be read (not "no draft") and saving over it is not offered', (await val(p1, '301')) === '131' && /shared draft could not be read/.test(t) && !/No draft: the grid shows/.test(t) && await p1.getByRole('button', { name: 'Save draft' }).isDisabled(), t)
  } finally { await q('grant select on public.biz_v_reading_drafts to authenticated') }
  await reload(p1); t = await text(p1)
  check('once it can be read again, nothing is lost: the typed 131 is there, the other manager\'s draft unchanged', ((await val(p1, '301')) === '131' || /you typed 131/.test(t)) && JSON.stringify((await draft()).rows).includes('"129"'), t)
  const mine = p1.getByRole('button', { name: 'Use mine for 301' }); if (await mine.count()) await mine.click()
  for (const [v, w] of [['biz_v_water_readings', 'the readings entered so far'], ['biz_water_meters', 'the meters']]) if ((await q(`select to_regclass($1) r`, ['public.' + v]))[0].r) {
    await q(`revoke select on public.${v} from authenticated`); try { await reload(p1); check(`${w.toUpperCase()} CANNOT BE READ: no grid is offered (an empty one would look like "nothing entered"), and what was typed stays kept`, (await p1.getByLabel(/^Closing reading, flat/).count()) === 0 && JSON.stringify(await kept(p1)).includes('131'), await text(p1)) } finally { await q(`grant select on public.${v} to authenticated`) } }

  // ── navigation, language, another month ──
  await go(p1); await cell(p1, '301').fill('132'); await p1.waitForTimeout(200); await p1.getByRole('button', { name: /^View: / }).click(); await p1.getByRole('link', { name: /Supply/ }).first().click(); await p1.waitForURL('**tab=supply**', { timeout: 60000 }); await settle(p1); await p1.goBack(); await settle(p1)
  check('LEAVING THE TAB AND COMING BACK: the typed value is there', (await val(p1, '301')) === '132', await text(p1))
  const prev = new Date(Date.UTC(Number(MONTH.slice(0, 4)), Number(MONTH.slice(5)) - 2, 1)).toISOString().slice(0, 7); await go(p1, `/living/finance/water?tab=readings&month=${prev}`)
  check('ANOTHER BILLING MONTH does not get the value', !(await p1.getByLabel(/^Closing reading, flat/).evaluateAll((x) => x.map((i) => i.value))).includes('132') && !/unsaved reading/.test(await text(p1)))

  // ── session expiry and another person on the same browser ──
  await go(p1); await cell(p1, '301').fill('133'); await p1.route('**/api/v1/living/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unauthenticated', message: 'Please sign in again.' } }) }))      // this mode has no real sessions: the answer a real server gives after the end of one
  await p1.getByRole('button', { name: 'Check the readings' }).click(); await p1.waitForTimeout(2500); await p1.unroute('**/api/v1/living/**')
  check('THE SESSION ENDED: a check is refused, the typed value stays on the page and in the browser', (p1.url().includes('/login') || (await val(p1, '301')) === '133') && JSON.stringify(await kept(p1)).includes('\\"133\\"') && (await readings()) === r0, await kept(p1))
  await as(c1, 'treasurer'); await go(p1); check('ANOTHER MANAGER SIGNS IN ON THE SAME BROWSER: they do not see the first person\'s unsaved value', (await val(p1, '301')) === '129' && !/unsaved reading|you typed/.test(await text(p1)), await text(p1))
  await as(c1, 'orchardAdmin'); await go(p1); check('A MANAGER OF ANOTHER APARTMENT on the same browser does not either', !(await text(p1)).includes('133') && !/unsaved reading/.test(await text(p1)))
  await as(c1, 'admin'); await go(p1); check('THE FIRST PERSON SIGNS IN AGAIN: the value is back', (await val(p1, '301')) === '133', await text(p1))

  // ── two tabs of the same person ──
  const tab = await c1.newPage(); await go(tab); await cell(tab, '302').fill('77'); await tab.waitForTimeout(300); await cell(p1, '301').fill('134'); await p1.waitForTimeout(300); await tab.close(); await reload(p1)
  check('TWO TABS: what was typed in either is kept', (await val(p1, '301')) === '134' && (await val(p1, '302')) === '77', [await val(p1, '301'), await val(p1, '302')])

  // ── the network ──
  await c1.setOffline(true); await p1.getByRole('button', { name: 'Save draft' }).click(); await p1.waitForTimeout(1500); await c1.setOffline(false)
  check('THE CONNECTION IS LOST while saving the draft: said, and the values stay', (await val(p1, '301')) === '134' && /could not reach|connection/i.test(await text(p1)) && JSON.stringify(await kept(p1)).includes('\\"134\\"'), [await val(p1, '301'), await lines(p1), await kept(p1)])
  await reload(p1); check('RECOVERING SENDS NOTHING: opening and reloading the page made no request that writes', !sent.some((x) => /confirm|enter/.test(x)) && (await readings()) === r0, sent)
  // the batch reaches the database, its answer does not reach the browser
  await enter(p1); await p1.route('**/bulk-confirm', async (route) => { await route.fetch(); await route.abort('connectionreset') }); await yes(p1).click(); await p1.getByText(/not known whether the readings were entered/).first().waitFor({ timeout: 30000 }).catch(() => undefined); t = await text(p1); await p1.unroute('**/bulk-confirm')
  const once = await readings(), audit = async () => Number((await q(`select count(*) n from public.biz_water_readings where month = $1`, [M1]))[0].n), n1 = await audit()
  check('THE ANSWER IS LOST AFTER THE DATABASE ENTERED THE BATCH: the page does not say "entered" or "failed", it says that it is not known', /not known whether the readings were entered/.test(t) && once !== r0 && once.includes('134'), t)
  await p1.getByRole('button', { name: 'Enter all readings' }).first().click().catch(() => undefined); if (await yes(p1).count() && await yes(p1).isVisible()) { await yes(p1).click(); await p1.waitForTimeout(2000) }
  check('TRYING AGAIN does not enter anything twice', (await readings()) === once && (await audit()) === n1, await readings())
  await reload(p1); t = await text(p1); check('AFTER A RELOAD the entered readings are shown and nothing is left to recover', (await val(p1, '301')) === '134' && !/unsaved reading|you typed/.test(t) && (await kept(p1)).length === 0, [t, await kept(p1)])

  // ── a reading entered by someone else meanwhile ──
  await cell(p1, '301').fill('140'); await p1.waitForTimeout(300); await q(`update public.biz_water_readings r set closing = 136 from public.biz_water_meters m where m.id = r.meter_id and m.serial = 'M-301' and r.month = $1`, [M1]).catch(() => undefined)
  if ((await readings()).includes('136')) { await reload(p1); t = await text(p1); check('A READING CHANGED MEANWHILE: the current reading is shown, the typed one is offered', (await val(p1, '301')) === '136' && /you typed 140; the reading is now 136/.test(t), t) }

  // ── typing while the batch is on its way ──
  await go(p1); { const u = p1.getByRole('button', { name: /^Keep the current one for/ }); while (await u.count()) await u.first().click() }
  await cell(p1, '302').fill('81'); await enter(p1); await p1.route('**/bulk-confirm', async (route) => { const r = await route.fetch(); await new Promise((x) => setTimeout(x, 2500)); await route.fulfill({ response: r }) }); const done = p1.waitForResponse((x) => x.url().includes('bulk-confirm')); await yes(p1).click(); await p1.waitForTimeout(400); await cell(p1, '302').fill('85'); await done; await p1.waitForTimeout(1500); await p1.unroute('**/bulk-confirm')
  check('A VALUE TYPED WHILE THE BATCH IS ON ITS WAY stays unsaved; it is not shown as entered', (await readings()).includes('81') && !(await readings()).includes('85') && (await val(p1, '302')) === '85' && /Unsaved edits/.test(await text(p1)), [await readings(), await val(p1, '302'), await text(p1)])
  await reload(p1); check('and it is still there after a reload', (await val(p1, '302')) === '85', await text(p1))

  // ── a browser that keeps nothing ──
  const c3 = await ctxFor('admin'); await c3.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error('QuotaExceededError') } }); const p3 = await c3.newPage(); await go(p3); await cell(p3, '302').fill('86'); await p3.waitForTimeout(500)
  check('A BROWSER THAT CANNOT KEEP VALUES: the page says so while there is something to lose', /This browser cannot keep them/.test(await text(p3)), await text(p3))

  // ── the month view of billing uses the same grid ──
  await go(p1, `/living/finance/billing?step=meter_readings&month=${MONTH}`); if (await cell(p1, '302').count()) check('THE BILLING PAGE (step "meter readings") offers the same recovered value', (await val(p1, '302')) === '85', await val(p1, '302')); else check('THE BILLING PAGE shows the readings step', false, p1.url() + (await text(p1)).slice(0, 300))
  await browser.close(); await pg.end(); void TODAY
  fs.writeFileSync(path.join(out, 'reading-drafts-results.json'), JSON.stringify({ at: new Date().toISOString(), engine: 'synthetic UI test mode on local PostgreSQL (not Supabase)', server: BASE, results }, null, 1))
  console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
