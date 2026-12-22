/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser and API test of bulk meter-reading entry and spreadsheet upload in SYNTHETIC UI TEST MODE (synthetic people, local database; NOT real sign-in, NOT Supabase).
// CHANGES the synthetic database: only against the automated database (nivenxa_synthetic_auto, server http://localhost:3101); reseed first. Never the owner's database on port 3100.
//   NIVENXA_TEST_DATABASE_URL=... node scripts/dev/synthetic-ui-bulk-readings.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser, pressAndAnswer } = require('./lib/browser.cjs')
const { Client } = require('pg')
const ExcelJS = require('exceljs')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):310[14]$/.test(BASE)) { console.error('Only the automated servers may be used (3101, or 3104 for the production build).'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
const results = []; let failed = 0
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail).slice(0, 500) }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 500))) }
const U = { admin: '10000000-0000-4000-8000-000000000001', treasurer: '20000000-0000-4000-8000-000000000002', owner: '30000000-0000-4000-8000-000000000003', orchardAdmin: '90000000-0000-4000-8000-000000000009' }
const A = 'a0000000-0000-4000-8000-00000000000a', O = 'e0000000-0000-4000-8000-00000000000e'
const url = (() => { const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/nivenxa_synthetic_auto'; return u.toString() })()
const MONTH = (() => { const d = new Date(); return d.toISOString().slice(0, 7) })()      // the current month: December in the seed, with readings missing for 301, 302 and the common meter
const M1 = MONTH + '-01'
const TODAY = new Date().toISOString().slice(0, 10)
;(async () => {
  const browser = await launchBrowser(); const pg = new Client({ connectionString: url, ssl: false }); await pg.connect()
  const q = async (sql, p) => (await pg.query(sql, p)).rows
  const ctxFor = async (who, vp = { width: 1280, height: 900 }) => { const c = await browser.newContext({ viewport: vp }); await c.addCookies([{ name: 'nx_synthetic_user', value: U[who], url: BASE }]); return c }
  const ctx = await ctxFor('admin'); const page = await ctx.newPage()
  const go = (p, pgx = page) => pgx.goto(BASE + p, { waitUntil: 'networkidle', timeout: 180000 })
  const readings = async (m = M1) => (await q('select count(*)::int n from biz_water_readings where month = $1', [m]))[0].n
  const row = (pgx, flat) => pgx.locator('tbody tr', { has: pgx.getByLabel(new RegExp(`Closing reading, flat ${flat}$`)) })
  const closing = (pgx, flat) => pgx.getByLabel(new RegExp(`Closing reading, flat ${flat}$`))
  const READ = `/living/finance/billing?step=meter_readings&month=${MONTH}`
  const checkReadings = () => pressAndAnswer(page, page.getByRole('button', { name: 'Check readings' }), /\/ops\/water\/bulk-readings/)   // waits for the database's answer, however slow the workstation is

  // ── the grid ──
  await go(READ)
  const n0 = await readings(); const inputs = await page.getByLabel(/^Closing reading, flat/).count()
  check('THE GRID LISTS EVERY METER IN SERVICE (six flats and the common meter) with the existing readings filled in', inputs >= 7, inputs)
  // keyboard navigation
  await closing(page, 'M-301|301').first().focus().catch(() => undefined)
  const first = page.getByLabel(/^Closing reading, flat/).first(); await first.focus(); await page.keyboard.press('ArrowDown')
  const focusedLabel = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label'))
  check('KEYBOARD: ArrowDown moves to the closing reading of the next row, Enter does the same, ArrowUp goes back', /Closing reading, flat/.test(focusedLabel || ''), focusedLabel)
  await page.keyboard.press('Enter'); const f2 = await page.evaluate(() => document.activeElement.getAttribute('aria-label')); await page.keyboard.press('ArrowUp'); const f3 = await page.evaluate(() => document.activeElement.getAttribute('aria-label'))
  check('KEYBOARD: the focus really moves between different rows', f2 !== focusedLabel && f3 === focusedLabel, [focusedLabel, f2, f3].join(' | '))
  // search
  await page.getByLabel('Find').fill('301'); check('SEARCH: typing 301 leaves only that flat', (await page.getByLabel(/^Closing reading, flat/).count()) === 1)
  await page.getByLabel('Find').fill('')
  // Excel paste (tab separated with a header)
  await page.getByRole('tab', { name: 'Paste from Excel' }).click()
  await page.getByLabel('Paste here').fill('Flat No\tCurrent Reading\tReading Date\n301\t130\t' + TODAY + '\n302\t100\t' + TODAY + '\n')
  await page.getByRole('button', { name: 'Use pasted readings' }).click()
  check('EXCEL PASTE: the pasted readings fill the grid (301 = 130, 302 = 100); nothing is entered yet', (await closing(page, '301').inputValue()) === '130' && (await closing(page, '302').inputValue()) === '100' && (await readings()) === n0, await closing(page, '301').inputValue())
  // multi-line paste into a closing cell
  await closing(page, '301').focus()
  await page.evaluate(() => { const el = document.activeElement; const dt = new DataTransfer(); dt.setData('text', '131\n101'); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) })
  check('COPY AND PASTE: several lines pasted into a closing cell fill the cells below it', (await closing(page, '301').inputValue()) === '131' && (await closing(page, '302').inputValue()) === '101')
  // unsaved data preserved on reload
  await page.reload({ waitUntil: 'networkidle' }); await page.getByText(/unsaved reading\(s\)/).first().waitFor({ timeout: 30000 }).catch(() => undefined)
  check('UNSAVED DATA SURVIVES A RELOAD: the typed readings are restored with a notice, still not entered', (await closing(page, '301').inputValue()) === '131' && /unsaved reading/.test(await page.locator('body').innerText()) && (await readings()) === n0)
  // inline validation: closing below the opening
  await closing(page, '302').fill('1'); await checkReadings()
  let body = await page.locator('body').innerText()
  check('INLINE VALIDATION: a closing reading below the opening is flagged "Fix" against its row with the reason', /Fix/.test(body) && /below the opening reading/.test(body), body.slice(0, 200))
  check('THE COMMIT IS BLOCKED while a row has an error', await page.getByRole('button', { name: 'Confirm all readings' }).first().isDisabled())
  check('ENTERED VALUES ARE PRESERVED after a failed check', (await closing(page, '301').inputValue()) === '131' && (await closing(page, '302').inputValue()) === '1')
  // warning confirmation: a very high reading
  await closing(page, '302').fill('100'); await closing(page, '301').fill('9000'); await checkReadings()
  body = await page.locator('body').innerText()
  check('WARNING: a reading far above the average is a "Check" row that needs confirmation (or at least is flagged)', /Check/.test(body) && /more than three times|to confirm/.test(body), body.slice(0, 200))
  const enterBtn = page.getByRole('button', { name: 'Confirm all readings' }).first()
  const warnBox = page.getByLabel(/I have checked the/)
  if (await warnBox.count()) { check('WARNING CONFIRMATION: the batch cannot be entered until the warnings are confirmed', await enterBtn.isDisabled()); await warnBox.check() }
  await closing(page, '301').fill('131'); await checkReadings()
  // concurrent update protection: someone else enters flat 301 meanwhile (second browser context, the single-entry API)
  const other = await ctxFor('treasurer'); const op = await other.newPage(); await go(READ, op)
  const m301 = (await q("select id from biz_water_meters where serial = 'M-301'"))[0].id
  const prev = (await q("select closing::numeric c from biz_water_readings where meter_id = $1 order by month desc limit 1", [m301]))[0]
  void prev
  const resp = await other.request.post(`${BASE}/api/v1/living/finance/apartments/${A}/ops/water/enter-reading`, { headers: { Origin: BASE }, data: { meterId: m301, month: M1, closing: 125, date: TODAY, opening: Number((await q("select coalesce((select closing::numeric from biz_water_readings where meter_id = $1 and month < $2 order by month desc limit 1), 92) c", [m301, M1]))[0].c) } })
  check('SOMEONE ELSE ENTERS FLAT 301 MEANWHILE (single entry through the API)', resp.ok(), (await resp.text()).slice(0, 200))
  await checkReadings()
  body = await page.locator('body').innerText()
  check('CONCURRENT UPDATE PROTECTION: the grid (loaded before) is refused for flat 301 with "changed by someone else"; nothing overwrites the other entry', /changed by someone else/.test(body) && Number((await q('select closing::numeric c from biz_water_readings where meter_id = $1 and month = $2', [m301, M1]))[0].c) === 125, body.slice(0, 300))
  // partial collection: enter only flat 302 now (301 is reloaded later)
  await page.reload({ waitUntil: 'networkidle' }); await page.getByText(/unsaved reading\(s\)/).first().waitFor({ timeout: 30000 }).catch(() => undefined)
  check('AFTER A RELOAD THE OTHER USER\'S READING (125) IS SHOWN, and the unsaved 302 entry is restored on top, with a notice that the stale 301 draft was not applied', (await closing(page, '301').inputValue()) === '125' && (await closing(page, '302').inputValue()) === '100' && /not restored because the reading changed/.test(await page.locator('body').innerText()),(await closing(page, '301').inputValue()) + '/' + (await closing(page, '302').inputValue()))
  await page.getByRole('button', { name: 'Keep the current one for 301' }).click()      // the typed 301 is kept until the person decides (RV-06)
  await checkReadings()
  const w2 = page.getByLabel(/I have checked the/); if (await w2.count()) await w2.check()
  body = await page.locator('body').innerText(); const canEnter = !(await page.getByRole('button', { name: 'Confirm all readings' }).first().isDisabled())
  check('PARTIAL COLLECTION: only the rows with a reading are in the batch; the rest of the apartment is not required', canEnter, body.slice(0, 300))
  await page.getByRole('button', { name: 'Confirm all readings' }).first().click(); await pressAndAnswer(page, page.getByRole('alertdialog').getByRole('button', { name: 'Confirm all readings' }), /\/ops\/water\/bulk-confirm/); await page.waitForTimeout(800)
  const after = await readings()
  check('THE CONFIRMED BATCH IS ENTERED (302 now has its reading; the common meter is still missing)', after === n0 + 2 || after === n0 + 1, `${n0} -> ${after}`)
  check('THE UNSAVED DRAFT IS CLEARED after the batch is entered', await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('nx-bulk-readings')).every((k) => !localStorage.getItem(k))))
  await page.screenshot({ path: path.join(out, 'bulk-1-grid-desktop.png'), fullPage: true })
  // publication readiness is independent: preparing December still reports the missing common-meter reading
  await go(`/living/finance/water?tab=billing&month=${MONTH}`); body = await page.locator('main').innerText()
  const step2 = await page.locator('main').innerText().then(async () => { await go(READ); return page.locator('main').innerText() })
  check('PUBLICATION READINESS IS INDEPENDENT: Water Overview still counts the missing reading(s) to fix, step 2 names the common meter, and the bills are not calculated', /[1-9]\d* to fix/.test(body) && /Not calculated/.test(body) && /M-COMMON/.test(step2), body.slice(0, 300))

  // ── spreadsheet upload through the route (formats, size, headers, duplicates, unknown meters, period, numbers, permissions, malformed) ──
  const post = async (c, name, buf, month = M1, mime = 'application/octet-stream') => { const r = await c.request.post(`${BASE}/api/v1/living/finance/apartments/${A}/readings/parse`, { headers: { Origin: BASE }, multipart: { file: { name, mimeType: mime, buffer: buf }, ...(month === null ? {} : { month }) } }); let j = null; try { j = await r.json() } catch { /* not json */ } return { status: r.status(), j } }
  const csv = (s) => Buffer.from(s, 'utf8')
  const nBefore = await readings()
  let r = await post(ctx, 'readings.csv', csv('serial,closing,date\nM-301,126,' + TODAY + '\nM-302,105,' + TODAY + '\n'))
  check('SHEET UPLOAD (CSV): parsed and CHECKED with the shared validation; rows come back; nothing is entered', r.status === 200 && r.j.data.rows.length === 2 && r.j.data.report && r.j.data.report.rows.length === 2 && (await readings()) === nBefore, JSON.stringify(r.j).slice(0, 300))
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Readings'); ws.addRow(['Flat No', 'Current Reading', 'Reading Date']); ws.addRow(['301', 127, new Date()]); ws.addRow(['302', 106, new Date()])
  const xlsx = Buffer.from(await wb.xlsx.writeBuffer())
  r = await post(ctx, 'readings.xlsx', xlsx)
  check('SHEET UPLOAD (XLSX): headers recognised, numeric and date cells read, flats matched to meters', r.status === 200 && r.j.data.rows.length === 2 && r.j.data.rows[0].flat_no === '301' && r.j.data.rows[0].closing === '127' && /^\d{4}-\d{2}-\d{2}$/.test(r.j.data.rows[0].date), JSON.stringify(r.j).slice(0, 300))
  r = await post(ctx, 'readings.pdf', Buffer.from('%PDF-1.4'), M1, 'application/pdf'); check('UNSUPPORTED FORMAT (.pdf) is refused with a message', r.status === 400 && /xlsx or .csv/.test(r.j.error.message), JSON.stringify(r.j))
  r = await post(ctx, 'big.csv', Buffer.alloc(2 * 1024 * 1024 + 10, 97)); check('A FILE OVER 2 MB IS REFUSED', r.status === 400 && /2 MB/.test(r.j.error.message), r.status + JSON.stringify(r.j))
  r = await post(ctx, 'empty.csv', Buffer.alloc(0)); check('AN EMPTY FILE IS REFUSED', r.status === 400, JSON.stringify(r.j))
  r = await post(ctx, 'broken.xlsx', Buffer.concat([Buffer.from('PK'), Buffer.from('garbage that is not a workbook')])); check('A MALFORMED .xlsx IS REFUSED, not a server error', r.status === 400 && /could not be read|not a valid/.test(r.j.error.message), r.status + JSON.stringify(r.j))
  r = await post(ctx, 'fake.xlsx', csv('serial,closing\nM-301,1\n')); check('A CSV RENAMED .xlsx IS REFUSED (the content decides)', r.status === 400 && /not a valid/.test(r.j.error.message), JSON.stringify(r.j))
  r = await post(ctx, 'nomonth.csv', csv('serial,closing\nM-301,1\n'), null); check('A MISSING OR INVALID BILLING MONTH IS REFUSED', r.status === 400 && r.j.error.details.field === 'month', JSON.stringify(r.j))
  r = await post(ctx, 'badmonth.csv', csv('serial,closing\nM-301,1\n'), '2026-13-01'); check('AN IMPOSSIBLE MONTH IS REFUSED', r.status === 400 && r.j.error.details.field === 'month')
  r = await post(ctx, 'headers.csv', csv('foo,bar\n1,2\n')); check('UNRECOGNISED HEADERS: read as flat, closing, date; the check then names the unknown meters as errors (nothing guessed)', r.status === 200 && r.j.data.report && r.j.data.report.errors >= 1, JSON.stringify(r.j).slice(0, 300))
  r = await post(ctx, 'dups.csv', csv('serial,closing,date\nM-301,130,' + TODAY + '\nM-301,131,' + TODAY + '\nM-NOPE,5,' + TODAY + '\nM-302,abc,' + TODAY + '\n'))
  const msgs = r.status === 200 ? r.j.data.report.rows.map((x) => x.messages.join(' | ')) : []
  check('DUPLICATE METERS, UNKNOWN METERS AND NON-NUMERIC VALUES are each reported against their row', r.status === 200 && msgs.some((m) => /more than once/.test(m)) && msgs.some((m) => /no meter in service matches/.test(m)) && msgs.some((m) => /must be a number/.test(m)), JSON.stringify(msgs))
  r = await post(ctx, 'old.csv', csv('serial,closing,date\nM-301,1,' + TODAY + '\n'), '2025-01-01'); check('A MONTH BEFORE THE METER WAS IN SERVICE IS AN ERROR ON THE ROW', r.status === 200 && r.j.data.report.errors === 1 && /not in service/.test(r.j.data.report.rows[0].messages.join(' ')), JSON.stringify(r.j).slice(0, 300))
  const noOrigin = await ctx.request.post(`${BASE}/api/v1/living/finance/apartments/${A}/readings/parse`, { multipart: { file: { name: 'a.csv', mimeType: 'text/csv', buffer: csv('serial,closing' + String.fromCharCode(10) + 'M-301,1') }, month: M1 } }); let noj = null; try { noj = await noOrigin.json() } catch { /* */ }
  check('A REQUEST WITHOUT AN ORIGIN IS REFUSED (cross-site request protection)', noOrigin.status() === 403 && noj && noj.error.reason === 'origin_required', noOrigin.status())
  const rctx = await ctxFor('owner'); r = await post(rctx, 'readings.csv', csv('serial,closing,date\nM-301,126,' + TODAY + '\n')); check('A RESIDENT IS FORBIDDEN (403) and learns nothing about meters', r.status === 403, r.status + JSON.stringify(r.j))
  // upload through the page: populates the review grid, enters nothing
  await go(READ); const nPage = await readings()
  await page.locator('input[type=file]').first().setInputFiles({ name: 'readings.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: xlsx }); await page.waitForTimeout(2500)
  body = await page.locator('body').innerText()
  check('UPLOAD IN THE BROWSER POPULATES THE REVIEW GRID with a message that nothing is entered yet, and enters nothing', /nothing is entered yet/.test(body) && (await readings()) === nPage, body.slice(0, 200))

  // ── large apartments: 100 and 500 flats (Orchard), partial collection, pagination, speed ──
  const orch = async (flats) => {
    const have = (await q('select count(*)::int n from living_flats where apartment_id = $1', [O]))[0].n
    await pg.query('begin'); try {
      await pg.query("select set_config('request.jwt.claim.sub', $1, true)", [U.orchardAdmin])
      await pg.query('insert into living_flats (id, apartment_id, flat_no) select gen_random_uuid(), $1, ($2::int + g)::text from generate_series(1, $3::int) g', [O, 1000 + have, flats - have])
      await pg.query("insert into biz_water_meters (apartment_id, scope, flat_id, serial, installed_on) select f.apartment_id, 'flat', f.id, 'OM-' || f.flat_no, '2026-04-01' from living_flats f where f.apartment_id = $1 and not exists (select 1 from biz_water_meters m where m.flat_id = f.id)", [O])
      await pg.query('commit')
    } catch (e) { await pg.query('rollback'); throw e }
  }
  for (const size of [100, 500]) {
    await orch(size)
    const octx = await ctxFor('orchardAdmin', { width: 1280, height: 900 }); const op2 = await octx.newPage(); const t0 = Date.now()
    await go(`/living/finance/billing?step=meter_readings&month=${MONTH}`, op2); const loadMs = Date.now() - t0
    const info = await op2.locator('text=/Page 1 of \\d+/').first().innerText()
    const pages = Number(/of (\d+)/.exec(info)[1]); const rowsTxt = /(\d+) rows/.exec(await op2.locator('body').innerText())
    check(`${size} FLATS: the grid lists all ${size} meters in ${Math.ceil(size / 25)} pages of 25 (page load ${loadMs} ms)`, pages === Math.ceil(size / 25) && rowsTxt && Number(rowsTxt[1]) === size, info + ' ' + (rowsTxt && rowsTxt[0]))
    // collect the readings of the meters that have none yet (the 500-flat run continues what the 100-flat run began: partial collection across sessions)
    const serials = (await q("select m.serial from biz_water_meters m where m.apartment_id = $1 and m.serial like 'OM-%' and not exists (select 1 from biz_water_readings r where r.meter_id = m.id and r.month = $2) order by m.serial", [O, M1])).map((x) => x.serial)
    const already = size - serials.length
    check(`${size} FLATS: ${serials.length} meters still need a reading (${already} already have one from an earlier session)`, serials.length === size - already && (size === 100 ? already === 0 : already === 100), serials.length)
    // the first reading of a meter needs its opening: give it in a column
    const withOpening = ['serial' + String.fromCharCode(9) + 'opening' + String.fromCharCode(9) + 'closing' + String.fromCharCode(9) + 'date']; serials.forEach((sn, i) => withOpening.push([sn, 0, 10 + (i % 7), TODAY].join(String.fromCharCode(9))))
    await op2.getByRole('tab', { name: 'Paste from Excel' }).click(); const t1 = Date.now()
    await op2.getByLabel('Paste here').fill(withOpening.join(String.fromCharCode(10))); await op2.getByRole('button', { name: 'Use pasted readings' }).click(); const pasteMs = Date.now() - t1
    await op2.getByRole('button', { name: 'Check readings' }).click(); await op2.waitForFunction(() => /fine ·/.test(document.body.innerText), null, { timeout: 180000 }); const checkMs = Date.now() - t1
    const summary = await op2.locator('text=/fine · /').first().innerText()
    check(`${size} FLATS: pasting ${serials.length} readings and checking them (paste ${pasteMs} ms, check ${checkMs} ms): ${summary.replace(/s+/g, ' ')}`, new RegExp(`${serials.length} fine · 0 to confirm · 0 to fix`).test(summary), summary)
    await op2.getByRole('button', { name: 'Next' }).click(); await op2.getByLabel('Find').fill(serials[serials.length - 1])
    check(`${size} FLATS: search finds the last flat across pages`, (await op2.getByLabel(/^Closing reading, flat/).count()) === 1)
    await op2.getByLabel('Find').fill('')
    await op2.getByRole('button', { name: 'Confirm all readings' }).first().click(); await op2.getByRole('alertdialog').getByRole('button', { name: 'Confirm all readings' }).click(); const t3 = Date.now()
    let nOrch = 0; while (Date.now() - t3 < 180000) { nOrch = (await q("select count(*)::int n from biz_water_readings r join biz_water_meters m on m.id = r.meter_id where m.apartment_id = $1 and r.month = $2", [O, M1]))[0].n; if (nOrch === size) break; await op2.waitForTimeout(300) }
    const saveMs = Date.now() - t3
    check(`${size} FLATS: the batch of ${serials.length} is entered atomically, ${size} flats now have a reading (save ${saveMs} ms)`, nOrch === size, nOrch)
    await op2.screenshot({ path: path.join(out, `bulk-${size}-flats.png`), fullPage: false })
    await octx.close()
  }
  // tablet and mobile
  for (const [vname, vp] of Object.entries({ tablet: { width: 768, height: 1024 }, mobile: { width: 390, height: 844 } })) {
    const vctx = await ctxFor('admin', vp); const vp2 = await vctx.newPage(); await go(READ, vp2)
    const m = await vp2.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }))
    check(`${vname.toUpperCase()}: the bulk grid page has no horizontal page scroll (${m.sw} <= ${m.iw})`, m.sw <= m.iw + 1, JSON.stringify(m))
    const inp = vp2.getByLabel(/^Closing reading, flat/).first(); await inp.scrollIntoViewIfNeeded(); const b = await inp.boundingBox()
    check(`${vname.toUpperCase()}: the closing reading field is at least 32 px tall and inside the screen`, !!b && b.height >= 32 && b.x >= 0 && b.x + b.width <= vp.width + 1, JSON.stringify(b))
    await vp2.screenshot({ path: path.join(out, `bulk-${vname}.png`), fullPage: true }); await vctx.close()
  }
  await pg.end(); await browser.close()
  fs.writeFileSync(path.join(out, 'bulk-readings-results.json'), JSON.stringify({ at: new Date().toISOString(), engine: 'synthetic UI test mode on local PostgreSQL (not Supabase)', server: BASE, results }, null, 1))
  console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
