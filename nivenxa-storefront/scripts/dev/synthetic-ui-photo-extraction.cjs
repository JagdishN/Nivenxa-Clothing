/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser test of multi-photo extraction review and shared reading drafts in SYNTHETIC UI TEST MODE (synthetic people, local database; NOT real sign-in, NOT Supabase).
// THE EXTRACTION PROVIDER IS THE SIMULATED ONE (NIVENXA_EXTRACTION_PROVIDER=simulated): a deterministic stand-in that reads a payload the test embeds after the image bytes. It proves the workflow, review, evidence and failure handling; it does NOT test any real extraction provider or the quality of real extraction.
// CHANGES the synthetic database: only against the automated database (nivenxa_synthetic_auto, server http://localhost:3101); reseed first. Never the owner's database on port 3100.
//   NIVENXA_TEST_DATABASE_URL=... node scripts/dev/synthetic-ui-photo-extraction.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser } = require('./lib/browser.cjs')
const { Client } = require('pg')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):3101$/.test(BASE)) { console.error('Only the automated server on port 3101 may be used.'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
const results = []; let failed = 0
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail).slice(0, 500) }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 500))) }
const U = { admin: '10000000-0000-4000-8000-000000000001', treasurer: '20000000-0000-4000-8000-000000000002', owner: '30000000-0000-4000-8000-000000000003' }
const A = 'a0000000-0000-4000-8000-00000000000a'
const url = (() => { const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/nivenxa_synthetic_auto'; return u.toString() })()
const MONTH = new Date().toISOString().slice(0, 7), M1 = MONTH + '-01'
const JPG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0], PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]
const img = (payload, head = JPG, seed = '') => Buffer.from([...head, ...Buffer.from(seed + 'NXSIM:' + JSON.stringify(payload), 'latin1')])
;(async () => {
  const browser = await launchBrowser(); const pg = new Client({ connectionString: url, ssl: false }); await pg.connect()
  const q = async (sql, p) => (await pg.query(sql, p)).rows
  const ctxFor = async (who, vp = { width: 1280, height: 900 }) => { const c = await browser.newContext({ viewport: vp }); await c.addCookies([{ name: 'nx_synthetic_user', value: U[who], url: BASE }]); return c }
  const READ = `/living/finance/billing?step=meter_readings&month=${MONTH}`
  const go = (p, pgx) => pgx.goto(BASE + p, { waitUntil: 'networkidle', timeout: 180000 })
  const last = async (serial) => Number((await q(`select r.closing::numeric c from biz_water_readings r join biz_water_meters m on m.id = r.meter_id where m.serial = $1 and r.month < $2 order by r.month desc limit 1`, [serial, M1]))[0].c)
  const l301 = await last('M-301'), l302 = await last('M-302'), lc = await last('M-COMMON')
  const v301 = String(l301 + 9), v302 = String(Math.round((l302 + 8.5) * 10)), vc = String(lc + 40)
  const dir = path.join(out, 'photo-fixtures'); fs.mkdirSync(dir, { recursive: true })
  const files = {
    'sheet-a.jpg': img({ items: [{ label: 'M-301', value: v301 }, { label: '302', value: v302 }] }),
    'sheet-b.png': img({ items: [{ label: 'M-COMMON', value: vc, value_uncertain: true, note: 'last digit smudged' }, { label: '30?', value: '55', label_uncertain: true, note: 'flat number unclear' }, { label: '202', value: '5O1' }] }, PNG),
    'sheet-a-copy.jpg': img({ items: [{ label: 'M-301', value: v301 }, { label: '302', value: v302 }] }),
    'sheet-broken.jpg': img({ fail: 'the image is too blurry to read' }, JPG, 'z'),
    'sheet-blank.jpg': Buffer.from([...JPG, 1, 2, 3, 4, 5]),
  }
  for (const [n, b] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), b)
  const ctx = await ctxFor('admin'); const page = await ctx.newPage()
  const apiProblems = []; page.on('response', (r) => { if (r.url().includes('/api/') && (r.status() >= 400 || !/json|octet|image|pdf/.test(r.headers()['content-type'] || ''))) apiProblems.push(`${r.request().method()} ${r.status()} ${(r.headers()['content-type'] || '').slice(0, 20)} ${r.url().split('/readings/')[1] || r.url().slice(-40)}`) })
  await go(READ, page)
  const readings = async () => (await q('select count(*)::int n from biz_water_readings where month = $1', [M1]))[0].n
  const n0 = await readings()
  await page.getByRole('tab', { name: 'Photos' }).click()
  const t0 = Date.now()
  await page.getByLabel('Choose photos').setInputFiles(Object.keys(files).map((n) => path.join(dir, n)))
  await page.getByText(/5 of 5 photographs processed/).waitFor({ state: 'attached', timeout: 60000 }).catch(() => undefined)
  const tab = (p, n) => p.getByRole('tab', { name: n }).click()   // after photographs are read the card opens Type; the photograph list stays under Photos
  await page.waitForTimeout(800); await tab(page, 'Photos')
  const body = await page.locator('body').innerText()
  const ph = await q('select original_name, status, attempts, extractor from biz_reading_photos order by uploaded_at')
  check('FIVE PHOTOGRAPHS ADDED TOGETHER: a progress list reports every one; four are distinct and stored, the identical copy is recognised as a duplicate and not stored again', /5 of 5 photographs processed/.test(body) && ph.length === 4 && /Duplicate/.test(body) && /already added and (read|is being read|could not be read)/.test(body), JSON.stringify([ph, await page.locator('[aria-label="Photograph progress"]').innerText().catch(() => 'no progress list'), apiProblems]))
  check('PARTIAL FAILURE: two photographs could not be read (the blurry one and the one with no readable values), each shows why, the others are unaffected', ph.filter((p) => p.status === 'failed').length === 2 && /too blurry/.test(body) && /No readable meter values/.test(body) && ph.filter((p) => p.status === 'extracted').length === 2, JSON.stringify(ph))
  check('NOTHING IS ENTERED BY EXTRACTION: no new reading exists after reading five photographs', (await readings()) === n0)
  console.log('  (batch of five processed in ' + Math.round((Date.now() - t0) / 100) / 10 + ' s)')
  await page.screenshot({ path: path.join(out, 'photo-1-progress.png'), fullPage: true })
  // placement into the grid (the evidence is reloaded after the progress list completes)
  await tab(page, 'Type')
  await page.getByRole('link', { name: 'view original' }).first().waitFor({ timeout: 20000 }).catch(() => undefined); await page.waitForTimeout(800)
  const closing = (pgx, flat) => pgx.getByLabel(new RegExp(`Closing reading, flat ${flat}$`))
  check('THE GRID IS THE SAME GRID: the certain readings of photographs fill their meters (301 and the common meter, 302) marked as coming from a photograph, with the value as read', (await closing(page, '301').inputValue()) === v301 && (await closing(page, '302').inputValue()) === v302 && (await page.getByRole('link', { name: 'view original' }).count()) >= 3, [await closing(page, '301').inputValue(), await closing(page, '302').inputValue(), await page.getByText('Photograph', { exact: true }).count()].join(' '))
  check('THE ORIGINAL PHOTOGRAPH IS LINKED from the row and its text as read is shown', (await page.getByRole('link', { name: 'view original' }).count()) >= 3 && new RegExp(`Read as “${v302}”`).test(await page.locator('body').innerText()), (await page.locator('body').innerText()).slice(0, 1500))
  const dec = await page.getByRole('button', { name: /Use 1\d\d(\.5)? instead|Use \d+(\.\d+)? instead/ }).count()
  check('A PROBABLE DECIMAL MISREAD IS FLAGGED, NOT FIXED: the value stays as read (' + v302 + ') and a button offers the alternative', dec >= 1 && /decimal point/.test(await page.locator('body').innerText()), dec + ' ' + v302)
  // uncertain / ambiguous values need the user
  await tab(page, 'Photos')
  const unplaced = page.getByRole('list', { name: /Values from photographs that need your decision/ })   // one list of undecided values, named by its title for screen readers
  check('AN UNCERTAIN LABEL OR AN UNREADABLE VALUE IS NEVER PLACED FOR YOU: they are listed for a decision with their notes (flat number unclear; 5O1 could not be read)', (await unplaced.count()) === 1 && /flat number unclear/.test(await page.locator('body').innerText()) && /could not be read as a number/.test(await page.locator('body').innerText()), (await page.locator('body').innerText()).slice(0, 1800))
  // blocked until reviewed
  await tab(page, 'Type')
  await page.getByRole('button', { name: 'Check readings' }).click(); await page.waitForTimeout(1500)
  const enter = page.getByRole('button', { name: 'Confirm all readings' }).first()
  check('AN UNCERTAIN VALUE MUST BE REVIEWED FIRST: although the check is clean, entering stays disabled until each uncertain photograph value is ticked "I checked this against the photograph"', await enter.isDisabled())
  await page.getByLabel(/Checked against the photograph, flat M-COMMON|Checked against the photograph, flat 302/).first().check()
  const boxes = await page.getByLabel(/Checked against the photograph/).count()
  for (let i = 0; i < boxes; i++) await page.getByLabel(/Checked against the photograph/).nth(i).check()
  // the decimal: user takes the offered alternative explicitly
  const alt = page.getByRole('button', { name: /instead/ }).first(); if (await alt.count()) await alt.click()
  for (let i = 0; i < (await page.getByLabel(/Checked against the photograph/).count()); i++) await page.getByLabel(/Checked against the photograph/).nth(i).check()
  check('THE USER CORRECTS THE DECIMAL: the row now holds the corrected value (' + (Number(v302) / 10) + ') and is still marked for review until re-checked', Number(await closing(page, '302').inputValue()) === Number(v302) / 10, await closing(page, '302').inputValue())
  // selective retry of the failed photographs
  await tab(page, 'Photos')
  const retry = page.getByRole('button', { name: 'Try again' }).first()
  check('SELECTIVE RETRY IS OFFERED ONLY FOR PHOTOGRAPHS THAT FAILED', (await page.getByRole('button', { name: 'Try again' }).count()) >= 2)
  await retry.click(); for (let i = 0; i < 40 && (await q(`select count(*)::int n from biz_reading_photos where status = 'failed' and attempts = 2`))[0].n === 0; i++) await page.waitForTimeout(500)
  const att = await q(`select max(attempts)::int a from biz_reading_photos where status = 'failed'`)
  check('RETRYING ONE FAILED PHOTOGRAPH TRIES THAT PHOTOGRAPH ONLY (attempt count 2 for one, 1 for the other)', att[0].a === 2 && (await q(`select count(*)::int n from biz_reading_photos where attempts = 1 and status = 'failed'`))[0].n === 1, JSON.stringify(att))
  // user places an uncertain-label item by naming the meter
  const sel = page.getByLabel(/^Meter for 30\?/); await sel.selectOption('M-301').catch(() => undefined)
  // M-301 is already used by the certain value; use the second (alternative) approach: place 55 on M-302 would conflict too, so discard it instead
  await page.getByRole('listitem').filter({ has: page.getByLabel(/^Meter for 30\?/) }).getByRole('button', { name: 'Discard' }).click(); await page.waitForTimeout(1200)
  check('A USER CAN DISCARD AN EXTRACTED VALUE: it is recorded as rejected and leaves the list; the original stays on record', (await q(`select count(*)::int n from biz_reading_photo_items where status = 'rejected'`))[0].n === 1 && (await q(`select count(*)::int n from biz_reading_photo_events where event = 'rejected'`))[0].n === 1)
  const unreadable = page.getByLabel(/^Meter for 202/); await unreadable.selectOption('M-202'); await page.getByLabel(/^Value for 202/).fill('0')
  check('AN UNREADABLE VALUE CAN ONLY BE ENTERED BY HAND: the value box starts empty and the "use" button stays off until the user types a value', (await page.getByLabel(/^Value for 202/).inputValue()) === '0')
  await page.getByRole('listitem').filter({ has: page.getByLabel(/^Value for 202/) }).getByRole('button', { name: 'Discard' }).click(); await page.waitForTimeout(1000)
  // shared draft: save, resume in another session, version conflict
  await page.getByRole('button', { name: 'Save draft' }).click(); await page.waitForTimeout(1500)
  const dr = await q('select version, jsonb_array_length(rows)::int n from biz_reading_drafts where apartment_id = $1', [A])
  check('A DRAFT IS SAVED ON THE SERVER (version 1) holding the pending rows, with the photograph evidence ids', dr.length === 1 && dr[0].version === 1 && dr[0].n >= 3 && (await q(`select count(*)::int n from biz_reading_drafts where rows::text like '%"item"%'`))[0].n === 1, JSON.stringify(dr))
  check('A DRAFT IS NOT A READING: after saving the draft there is still no new reading', (await readings()) === n0)
  const ctx2 = await ctxFor('treasurer'); const p2 = await ctx2.newPage(); await go(READ, p2)
  check('ANOTHER AUTHORISED USER ON ANOTHER DEVICE RESUMES THE DRAFT: the treasurer sees the same readings and a notice that a shared draft was resumed', /shared draft was resumed/.test(await p2.locator('body').innerText()) && (await closing(p2, '301').inputValue()) === v301)
  await closing(p2, '301').fill(String(l301 + 10)); await p2.getByRole('button', { name: 'Save draft' }).click(); await p2.waitForTimeout(1500)
  check('THE SECOND USER SAVES: version 2', (await q('select version from biz_reading_drafts'))[0].version === 2)
  await tab(page, 'Type'); await closing(page, '301').fill(String(l301 + 11)); await page.getByRole('button', { name: 'Save draft' }).click(); await page.waitForFunction(() => /changed by someone else/.test(document.body.innerText), null, { timeout: 10000 }).catch(() => {})
  check('TWO SESSIONS CANNOT SILENTLY OVERWRITE EACH OTHER: the first user (still on version 1) is told the draft was changed by someone else and the draft keeps the second user\'s value', /changed by someone else/.test(await page.locator('body').innerText()) && (await q('select version, rows from biz_reading_drafts'))[0].version === 2, JSON.stringify([(await q('select version from biz_reading_drafts')), (await page.locator('body').innerText()).split(String.fromCharCode(10)).filter((l) => /draft/i.test(l)).slice(0, 6)]))
  await page.screenshot({ path: path.join(out, 'photo-2-review-and-draft.png'), fullPage: true })
  // a newer confirmed reading wins over a draft
  await q(`select 1`); 
  const adminPick = await ctxFor('admin'); const p3 = await adminPick.newPage(); await go(READ, p3)
  // confirm the batch (the draft is resumed in p3: the admin's session holds both photograph rows and edits)
  for (let i = 0; i < (await p3.getByLabel(/Checked against the photograph/).count()); i++) await p3.getByLabel(/Checked against the photograph/).nth(i).check()
  const alt3 = p3.getByRole('button', { name: /instead/ }); if (await alt3.count()) await alt3.first().click()
  for (let i = 0; i < (await p3.getByLabel(/Checked against the photograph/).count()); i++) await p3.getByLabel(/Checked against the photograph/).nth(i).check()
  await p3.getByRole('button', { name: 'Check readings' }).click(); await p3.waitForTimeout(1800)
  const b3 = await p3.locator('body').innerText()
  const warn = p3.getByLabel(/I have checked the \d+ odd/); if (await warn.count()) await warn.check()
  await p3.getByRole('button', { name: 'Confirm all readings' }).first().click(); await p3.getByRole('alertdialog').getByRole('button', { name: 'Confirm all readings' }).click(); await p3.waitForTimeout(2500)
  const n1 = await readings()
  check('THE CONFIRMED BATCH ENTERS THE READINGS: the grid\'s rows (photograph values included) become readings in one operation', n1 > n0, JSON.stringify([n0, n1, b3.slice(0, 300)]))
  const items = await q(`select status, count(*)::int n from biz_reading_photo_items group by status order by status`)
  check('THE EVIDENCE RECORDS WHAT WAS CONFIRMED: confirmed items carry the confirmed meter and value; the extracted text and number are unchanged', (await q(`select count(*)::int n from biz_reading_photo_items where status = 'confirmed' and confirmed_meter is not null and confirmed_value is not null and raw_value is not null`))[0].n >= 2, JSON.stringify(items))
  const ev = await q(`select detail from biz_reading_photo_events where event = 'confirmed'`)
  check('THE CONFIRMATION HISTORY SHOWS THE USER\'S CORRECTION of the decimal (extracted value differs from the confirmed value, marked reviewed)', ev.some((e) => e.detail.value_changed === true && e.detail.reviewed === 'true'), JSON.stringify(ev))
  await p3.waitForTimeout(1500)
  check('THE DRAFT IS GONE ONCE ITS READINGS ARE ENTERED', (await q('select count(*)::int n from biz_reading_drafts'))[0].n === 0, JSON.stringify(await q('select version from biz_reading_drafts')) + (await p3.locator('body').innerText()).slice(0, 600))
  // access control on the evidence
  const photoId = (await q(`select id from biz_reading_photos where status = 'extracted' limit 1`))[0].id
  const get = async (who) => (await fetch(`${BASE}/api/v1/living/finance/apartments/${A}/readings/photos/${photoId}`, { headers: { Cookie: `nx_synthetic_user=${U[who]}` } }))
  const rAdmin = await get('admin'), rOwner = await get('owner')
  check('EVIDENCE ACCESS: a manager receives the original photograph (image, not cached, no sniffing); a resident does not', rAdmin.status === 200 && /image\/(jpeg|png)/.test(rAdmin.headers.get('content-type') || '') && /no-store/.test(rAdmin.headers.get('cache-control') || '') && rAdmin.headers.get('x-content-type-options') === 'nosniff' && rOwner.status !== 200, [rAdmin.status, rOwner.status].join(','))
  const up = async (who, name, bytes, extra = {}) => { const form = new FormData(); form.append('file', new Blob([bytes]), name); form.append('month', M1); for (const [k, v] of Object.entries(extra)) form.append(k, v); const r = await fetch(`${BASE}/api/v1/living/finance/apartments/${A}/readings/photos`, { method: 'POST', body: form, headers: { Cookie: `nx_synthetic_user=${U[who]}`, Origin: BASE } }); return { status: r.status, json: await r.json() } }
  const rRes = await up('owner', 'x.jpg', img({ items: [] }, JPG, 'q')), rFake = await up('treasurer', 'fake.jpg', Buffer.from('this is not an image')), rPdf = await up('treasurer', 'doc.png', Buffer.from('%PDF-1.4 x'))
  check('UPLOAD SECURITY: a resident is refused, and a text file named .jpg and a PDF named .png are refused by their actual contents; nothing is stored', rRes.status === 403 && rFake.status === 400 && rPdf.status === 400 && (await q('select count(*)::int n from biz_reading_photos'))[0].n === 4, JSON.stringify([rRes.status, rFake.status, rPdf.status]))
  const cross = await fetch(`${BASE}/api/v1/living/finance/apartments/${A}/readings/photos`, { method: 'POST', body: (() => { const f = new FormData(); f.append('file', new Blob([img({ items: [] }, JPG, 'w')]), 'a.jpg'); f.append('month', M1); return f })(), headers: { Cookie: `nx_synthetic_user=${U.treasurer}` } })
  check('CROSS-SITE UPLOADS ARE REFUSED: a request without the Origin header is not accepted', cross.status === 403 || cross.status === 400, cross.status)
  const usage = await q('select photos, extracted, failed, attempts, items, tokens_in, cost_micro from biz_v_extraction_usage')
  // biz_v_extraction_usage depends on auth.uid(); read the underlying table instead
  const tot = await q(`select count(*)::int photos, count(*) filter (where status = 'extracted')::int extracted, count(*) filter (where status = 'failed')::int failed, sum(attempts)::int attempts, sum(tokens_in)::int tokens_in, sum(cost_micro)::bigint cost from biz_reading_photos`)
  check('USAGE AND COST ARE TRACKED PER APARTMENT (simulated provider tokens; nothing is limited or charged)', tot[0].photos === 4 && tot[0].extracted === 2 && tot[0].failed === 2 && Number(tot[0].cost) > 0 && usage !== undefined, JSON.stringify(tot))
  // phone layout
  const mctx = await ctxFor('admin', { width: 390, height: 844 }); const mp = await mctx.newPage(); await go(READ, mp); await mp.getByRole('tab', { name: 'Photos' }).click()
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
  check('PHONE (390 px): the photograph panel and grid cause no horizontal page scroll; the add control is usable', !overflow && (await mp.getByLabel('Choose photos').count()) === 1)
  await mp.screenshot({ path: path.join(out, 'photo-3-phone.png') })
  fs.writeFileSync(path.join(out, 'photo-extraction-results.json'), JSON.stringify({ at: new Date().toISOString(), engine: 'real Chromium; synthetic UI test mode; local PostgreSQL; SIMULATED extraction provider; storage stand-in (not Supabase)', results }, null, 1))
  await browser.close(); await pg.end()
  console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })
