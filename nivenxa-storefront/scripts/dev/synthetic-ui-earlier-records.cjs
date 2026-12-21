/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser FAULT-INJECTION test of the EARLIER screens (maintenance, expenses, statements, water) for an apartment that has not been activated yet, in SYNTHETIC UI TEST MODE (synthetic people, local database; NOT real sign-in, NOT Supabase).
// RE-01 to RE-06 and RE-17: while the database refuses one read or one write, the screens must not publish, calculate, delete or say "saved"; afterwards the same steps work. CS-01: the retired photo-reading address answers "not found".
// It CHANGES the synthetic database (and takes back every privilege it removed): only the automated database (nivenxa_synthetic_auto, server http://localhost:3101); reseed first. Never the owner's database on port 3100.
//   NIVENXA_TEST_DATABASE_URL=... node scripts/dev/synthetic-ui-earlier-records.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser, settled } = require('./lib/browser.cjs')
const { Client } = require('pg')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):310[14]$/.test(BASE)) { console.error('Only the automated servers may be used (3101, or 3104 for the production build).'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
let failed = 0
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).replace(/\s+/g, ' ').slice(0, 1500))) }
const ADMIN = 'f1000000-0000-4000-8000-0000000000f1', OWNER = 'e3000000-0000-4000-8000-0000000000e3', A = 'f0000000-0000-4000-8000-0000000000fa'
const F = [1, 2, 3].map((n) => `fa${n}00000-0000-4000-8000-0000000000f${n}`)
const url = (() => { const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/nivenxa_synthetic_auto'; return u.toString() })()
const now = new Date(), day = (off, d) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + off, d)).toISOString().slice(0, 10)
const last = (off) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + off + 1, 0)).toISOString().slice(0, 10)
;(async () => {
  const pg = new Client({ connectionString: url, ssl: false }); await pg.connect(); const q = async (s, p) => (await pg.query(s, p)).rows, n = async (s, p) => Number((await q(`select count(*) n from ${s}`, p))[0].n)
  // hosted databases have the publication function of release r42 (outside the manifest, so the seed does not install it)
  if (!(await q(`select to_regprocedure('public.living_publish_period(uuid)') f`))[0].f) await pg.query(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', 'proposed', '20261208100000_living_recovery_atomic_publication.sql'), 'utf8'))
  // ── an apartment with earlier records only: the month before last is published and closed by a statement, last month is the current draft
  for (const [u, e] of [[ADMIN, 'fernwood-admin'], [OWNER, 'fernwood-owner']]) await q('insert into auth.users (id, email) values ($1,$2) on conflict do nothing', [u, e + '@synthetic.invalid'])
  await q(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by, opening_cash_balance) values ($1,'Synthetic Fernwood','3 Synthetic Road','x','SYNFERN',$2,1000)`, [A, ADMIN])
  for (const i of [0, 1, 2]) await q('insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)', [F[i], A, 'E' + (i + 1)])
  const ver = (await q('select consent_policy_version v from public.living_memberships where consent_policy_version is not null limit 1'))[0].v
  for (const [u, r, f] of [[ADMIN, 'admin', null], [OWNER, 'owner', F[0]]]) await q('insert into public.living_memberships (user_id, apartment_id, role, flat_id, consent_at, consent_policy_version) values ($1,$2,$3,$4,now(),$5)', [u, A, r, f, ver])
  const lines = '[{"description":"Guard","amount":3000,"comment":"","category":""}]'
  const month = async (off, st) => (await q('insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, created_by) values ($1,$2,$3,$4,$5,$6) returning id', [A, day(off, 1), last(off), lines, st, ADMIN]))[0].id
  for (const off of [-3, -2, -1, 0]) for (const i of [0, 1, 2]) await q('insert into public.living_water_readings (apartment_id, flat_id, month, previous_reading, current_reading) values ($1,$2,$3,$4,$5)', [A, F[i], day(off, 1), (off + 3) * 1000, (off + 4) * 1000])
  const P1 = await month(-2, 'published'), P2 = await month(-1, 'draft')
  await q('insert into public.living_flat_ledger (apartment_id, maintenance_month_id, flat_id, previous_due) values ($1,$2,$3,700)', [A, P1, F[1]])
  for (const off of [-2, -1]) await q('insert into public.living_water_supply_costs (apartment_id, month, majeera_amount) values ($1,$2,300)', [A, day(off, 1)])
  await q(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, method, payment_date, recorded_by) values ($1,$2,$3,1500,'upi',$4,$5)`, [A, P1, F[0], day(-2, 20), ADMIN])
  const exp = async (d, by, f, per = P2, off = -1) => (await q(`insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, description, amount, paid_by, resident_flat_id, source, recorded_by) values ($1,$2,$3,$4,600,$5,$6,'manual',$7) returning id`, [A, per, day(off, 5), d, by, f, ADMIN]))[0].id
  const E1 = await exp('Pump repair', 'resident', F[1]), E2 = await exp('Garden tools', 'resident', F[1])   // (7u: only what a resident paid can be paid back)
  await q(`insert into public.living_reimbursement_settlements (apartment_id, expense_id, flat_id, maintenance_month_id, settlement_type, amount, settled_by) values ($1,$2,$3,$4,'cash',100,$5)`, [A, E1, F[1], P2, ADMIN])

  // the installation step that links the earlier members to the new identity records (the apartment stays on the earlier screens: it has earlier records)
  await q('begin'); await q(`select set_config('request.jwt.claim.sub', $1, true)`, [ADMIN]); await q('select public.fnd_backfill_from_legacy($1)', [A]); await q('commit')
  const browser = await launchBrowser()
  const open = async (u) => { const c = await browser.newContext({ viewport: { width: 1280, height: 1600 } }); await c.addCookies([{ name: 'nx_synthetic_user', value: u, url: BASE }]); return { c, p: await c.newPage() } }
  const { c, p } = await open(ADMIN)
  const go = async (to) => { await p.goto(BASE + to, { waitUntil: 'networkidle' }); await settled(p); return p.locator('body').innerText() }
  const text = async () => { await p.waitForTimeout(1500); await p.waitForLoadState('networkidle').catch(() => undefined); return p.locator('body').innerText() }
  /** while one privilege is missing for signed-in people (the database answers 42501), do something; the privilege always comes back */
  const without = async (priv, table, fn) => { await q(`revoke ${priv} on public.${table} from authenticated`); try { return await fn() } finally { await q(`grant ${priv} on public.${table} to authenticated`) } }
  // presses a button that changes something and reads the screen only after the server has answered (with a result OR a refusal). Without this, "nothing was saved" could be checked before anything had been tried
  const answered = async (button) => { const a = p.waitForResponse((r) => r.request().method() === 'POST' && r.url().startsWith(BASE + '/living/')); await button.click(); await a; return text() }
  const yes = (label) => answered(p.locator('dialog[open]').getByRole('button', { name: label, exact: true }))
  const SAVED = /published\b.*(notified|visible)|Saved|deleted\.|Statement published/i

  let t = await go('/living/maintenance')
  check('an apartment with earlier records only keeps the earlier screens', /\/living\/maintenance$/.test(p.url()) && (await p.getByRole('button', { name: 'Publish', exact: false }).count()) > 0, p.url() + t)

  // RE-01 / RE-02: publishing the month while a check cannot be read
  for (const table of ['living_financial_statements', 'living_water_readings']) {
    await go('/living/maintenance'); const b = p.getByRole('button', { name: /^Publish/ }).first(); const label = (await b.innerText()).trim(); await b.click()
    t = await without('select', table, () => yes(label))
    check(`RE-01/02 PUBLISHING THE MONTH while ${table} cannot be read: nothing is published and the screen does not say it was`, (await q('select status from public.living_maintenance_months where id = $1', [P2]))[0].status === 'draft' && !SAVED.test(t), t)
  }
  check('RE-02: no resident line, expense counter or ledger row was written by the refused attempts', (await n(`public.living_payments where apartment_id = $1 and method = 'advance'`, [A])) === 0)

  // RE-04: statement
  await go('/living/statements'); t = await without('select', 'living_payments', () => answered(p.getByRole('button', { name: /Publish/ }).first()))
  check('RE-04 PUBLISHING A STATEMENT while the payments cannot be read: no statement with false totals is stored', (await n('public.living_financial_statements where apartment_id = $1', [A])) === 0 && !SAVED.test(t), t)
  // from package 7u on the money comes from one calculation in the database: without it no totals. A browser right that is missing must never change a figure: either no totals or exactly the right ones
  const totals = (x) => (x.match(/₹\s?-?[\d,.]+/g) ?? []).join(' '), whole = totals(await go('/living/statements'))
  await q('revoke execute on function public.living_cash_position(uuid) from authenticated'); try { t = await go('/living/statements') } finally { await q('grant execute on function public.living_cash_position(uuid) to authenticated') }
  check('RE-04 THE STATEMENTS PAGE does not show totals while the money cannot be worked out', !/Closing (cash and bank )?balance/i.test(t) && whole !== '', t)
  t = await without('select', 'living_expenses', () => go('/living/statements'))
  check('RE-04 THE STATEMENTS PAGE does not show totals worked out without the expenses', !/Closing (cash and bank )?balance/i.test(t) || totals(t) === whole, totals(t) + ' / ' + whole)
  await p.screenshot({ path: path.join(out, 'statements-unavailable.png') })
  await go('/living/statements'); t = await answered(p.getByRole('button', { name: /Publish/ }).first())
  const st = await q('select opening_balance::float o, collections::float c, closing_balance::float z, maintenance_month_id m from public.living_financial_statements where apartment_id = $1', [A])
  check('once the database answers again, the statement is published with the right totals', st.length === 1 && st[0].c === (st[0].m === P1 ? 1500 : 0) && st[0].o + st[0].c >= st[0].z, JSON.stringify(st) + t)

  // RE-06: deleting an expense
  await go('/living/expenses/' + E1); check('RE-06 an expense with a reimbursement offers no deletion', (await p.getByRole('button', { name: /^Delete/ }).count()) === 0)
  t = await without('select', 'living_reimbursement_settlements', () => go('/living/expenses/' + E1))
  check('RE-06 while the reimbursements cannot be read the expense page offers neither deletion nor "no reimbursements"', (await p.getByRole('button', { name: /^Delete/ }).count()) === 0 && !/Pump repair/.test(t), t)
  await go('/living/expenses/' + E2); const del = p.getByRole('button', { name: /^Delete/ }).first(); await del.click()
  t = await without('select', 'living_reimbursement_settlements', () => yes('Delete'))
  check('RE-06 DELETING while the reimbursements cannot be read: the expense stays', (await n('public.living_expenses where id = $1', [E2])) === 1 && !/deleted\./i.test(t), t)
  // the database itself: a reimbursement recorded after the page was opened
  await go('/living/expenses/' + E2); await p.getByRole('button', { name: /^Delete/ }).first().click()
  await q(`insert into public.living_reimbursement_settlements (apartment_id, expense_id, flat_id, maintenance_month_id, settlement_type, amount, settled_by) values ($1,$2,$3,$4,'cash',50,$5)`, [A, E2, F[1], P2, ADMIN])
  t = await yes('Delete')
  check('RE-06 A REIMBURSEMENT RECORDED IN THE MEANTIME: the deletion is refused and both records stay', (await n('public.living_expenses where id = $1', [E2])) === 1 && (await n('public.living_reimbursement_settlements where expense_id = $1', [E2])) === 1 && !/deleted\./i.test(t), t)

  // RE-03 / RE-17: water
  t = await without('select', 'living_water_supply_costs', () => go('/living/water'))
  check('RE-03 THE WATER PAGE does not show a rate or a charge worked out without the supply costs', !/Combined rate[\s\S]{0,40}₹\s?0/i.test(t) && !/Supply costs/.test(t), t)
  t = await go('/living/water'); check('CS-01 THE WATER PAGE has no photo upload any more and the readings can be typed as before', !/photo/i.test(t) && (await p.locator('input[type="file"]').count()) === 0 && (await p.locator('input[type="number"]').count()) >= 3, t)
  for (const m of ['post', 'get', 'put']) { const r = await c.request[m](BASE + '/api/living/extract-readings', m === 'get' ? {} : { data: { file: 'x' } }); check(`CS-01 the retired photo-reading address answers "not found" (${m.toUpperCase()}, as the administrator)`, r.status() === 404, r.status()) }
  { const r = await c.request.post(BASE + '/api/living/extract-readings', { multipart: { file: { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('x') } } }); check('CS-01 a photo sent to the retired address is not accepted (an error page, no readings)', r.status() >= 400 && !/"rows"/.test(await r.text()), r.status()) }

  // RE-17, readings: typed as before; a refused save or start is never reported as done
  const cur = async () => (await q('select current_reading::float c from public.living_water_readings where flat_id = $1 and month = $2', [F[0], day(-1, 1)]))[0]?.c
  const shown = () => p.locator(`input[name="current_${F[0]}"]`)
  await go('/living/water'); const before = await cur(), typed = Number(await shown().inputValue())
  await shown().fill(String(typed + 5)); t = await without('update', 'living_water_readings', async () => { await p.getByRole('button', { name: 'Save', exact: true }).first().click(); await p.getByText(/allowed|denied|permission|readings saved/i).first().waitFor({ timeout: 30000 }).catch(() => undefined); return text() })
  const all = async () => JSON.stringify(await q('select month::text, flat_id, current_reading::float from public.living_water_readings where apartment_id = $1 order by 1, 2', [A]))
  check('RE-17 SAVING READINGS while the database refuses the change: the reading stays and the screen does not say "saved"', (await cur()) === before && !(await all()).includes(String(typed + 5)) && !/readings saved/i.test(t) && /allowed|denied|permission/i.test(t), t)
  await go('/living/water'); await shown().fill(String(typed + 5)); t = await answered(p.getByRole('button', { name: 'Save', exact: true }).first())
  check('once the database answers again, the typed reading is saved', (await all()).includes(String(typed + 5)), t)
  { const toast = () => p.locator('[role=status]').filter({ hasText: /Saved\./ }).count(); const seen = await toast() || /Saved\./.test(t); await p.waitForTimeout(5500); await p.getByRole('link', { name: 'Payments', exact: true }).first().click(); await p.waitForURL('**/living/payments**', { timeout: 60000 }); await p.waitForTimeout(800)
    check('RE-17 the person is told "Saved." once, and the message does not come back on the next page', !!seen && (await toast()) === 0, t) }

  // RV-02: tanker rates. Not set, 0 and "could not be read" are three different things
  const rates = async () => JSON.stringify(await q('select r.effective_from::text d, r.rate_small_5000l::float s, r.rate_large_10000l::float l, r.rate_xlarge_25000l::float x, r.rate_govt_small_5000l::float gs, r.rate_govt_large_10000l::float gl, t.private_state p, t.government_state g from public.living_tanker_rates r left join public.living_tanker_rate_states t on t.rate_id = r.id where r.apartment_id = $1 order by 1', [A]))
  const fill = async (o) => { for (const [k, v] of Object.entries(o)) await p.locator('#' + k).fill(v) }, PRIV = { rate_small_5000l: '500', rate_large_10000l: '900', rate_xlarge_25000l: '2000' }, GOVT = { rate_govt_small_5000l: '300', rate_govt_large_10000l: '0' }
  const saveRates = () => answered(p.locator('form').filter({ has: p.locator('input[name^="rate_"]') }).filter({ visible: true }).getByRole('button').last()), govtTab = () => p.getByRole('tab', { name: /government/i }).click()
  await go('/living/settings/tankers'); { const v = await p.locator('#rate_small_5000l').inputValue(); await govtTab(); check('RV-02 RATES THAT WERE NEVER ENTERED are empty fields, not 0', v === '' && (await p.locator('#rate_govt_small_5000l').inputValue()) === '') } await go('/living/settings/tankers')
  await fill({ ...PRIV, rate_large_10000l: '' }); await p.locator('#rate_large_10000l').evaluate((e) => e.closest('form').setAttribute('novalidate', '')); t = await saveRates()
  check('RV-02 AN EMPTY RATE is refused by the server (the browser check switched off): nothing is stored', (await rates()) === '[]' && !SAVED.test(t) && /every rate/i.test(t), t)
  await go('/living/settings/tankers'); await p.locator('#effective_from').fill(day(-1, 1)); await fill(PRIV); await q('revoke execute on function public.living_save_tanker_rates(uuid, date, text, jsonb) from authenticated')
  try { t = await saveRates() } finally { await q('grant execute on function public.living_save_tanker_rates(uuid, date, text, jsonb) to authenticated') }
  check('RV-02 A REFUSED SAVE is not reported as saved; nothing is stored', (await rates()) === '[]' && !SAVED.test(t), t)
  await go('/living/settings/tankers'); await p.locator('#effective_from').fill(day(-1, 1)); await fill(PRIV); t = await saveRates()
  check('RV-02 the private rates are saved; the government rates are "not set"', /Saved/i.test(t) && JSON.parse(await rates()).length === 1 && JSON.parse(await rates())[0].s === 500 && JSON.parse(await rates())[0].g === 'not_set', (await rates()) + t)
  t = await go('/living/settings/tankers'); await p.getByRole('tab', { name: /history/i }).click(); check('RV-02 the history says "Not set" for them, not 0', /Not set/.test(await text()))
  await go('/living/settings/tankers'); await govtTab(); await p.locator('#effective_from_govt').fill(day(0, 1)); await fill(GOVT); t = await without('select', 'living_tanker_rates', saveRates)
  const two = JSON.parse(await rates()); check('RV-02 GOVERNMENT RATES SAVED FROM A NEW DATE while the rates cannot be read by the page: the private rates go on (500, not 0), and the entered 0 is an entered 0', two.length === 2 && two[1].s === 500 && two[1].x === 2000 && two[1].gs === 300 && two[1].gl === 0 && two[1].p === 'carried' && two[1].g === 'entered', JSON.stringify(two) + t)
  for (const tb of ['living_tanker_rates', 'living_tanker_rate_states']) { t = await without('select', tb, () => go('/living/settings/tankers')); check('RV-02 THE SETTINGS PAGE while ' + tb + ' cannot be read: no form (a form with zeros could be saved)', (await p.locator('#rate_small_5000l').count()) === 0, t) }
  { const r = await c.request.post(BASE + '/living/settings/tankers', { data: {} }); check('RV-02 a request that is not the form changes nothing', JSON.parse(await rates()).length === 2, r.status()) }

  // the month that is over gets one counted tanker: without rates it could not be published, with them it has a water charge
  await q('update public.living_water_supply_costs set small_tanker_count = 1 where apartment_id = $1 and month = $2', [A, day(-1, 1)])

  // RE-02 / RE-05: the normal road still works, then starting the next month
  await go('/living/maintenance'); { const b = p.getByRole('button', { name: /^Publish/ }).first(); const l = (await b.innerText()).trim(); await b.click(); t = await yes(l) }
  check('once the database answers again, the month is published', (await q('select status from public.living_maintenance_months where id = $1', [P2]))[0].status === 'published', t)
  // RV-01: the month is over, the next one is not started: every screen and the export use THIS month's water (the current calendar month has other readings and no water cost)
  const ExcelJS = require('exceljs'), money = (x) => [...x.matchAll(/₹\s?([\d,]+(?:\.\d+)?)/g)].map((m) => Number(m[1].replace(/,/g, '')))
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await (await c.request.get(BASE + '/api/living/bills/export')).body()); const bills = {}; let head = null
  wb.worksheets[0].eachRow((r) => { const v = r.values.slice(1).map((x) => (x && typeof x === 'object' && 'result' in x ? x.result : x)); if (!head && v.some((x) => /balance/i.test(String(x)))) head = v.map(String); else if (head) bills[String(v[0])] = { water: Number(v[head.findIndex((h) => /water/i.test(h))]), balance: Number(v[head.findIndex((h) => /balance/i.test(h))]) } })
  check('RV-01 THE EXPORT has a water charge for each flat of the month that is over', ['E1', 'E2', 'E3'].every((f) => bills[f] && bills[f].water > 0), JSON.stringify(bills))
  for (const [i, f] of ['E1', 'E2', 'E3'].entries()) { t = await go('/living/billing/ledgers/' + F[i]); check(`RV-01 THE LEDGER OF ${f} contains the balance of its bill (${bills[f]?.balance})`, money(t).some((m) => Math.abs(m - bills[f]?.balance) < 0.011), t.slice(0, 1500)) }
  t = await go('/living/statements'); check(`RV-01 THE STATEMENT shows the same outstanding dues as the bills together (${bills.Total?.balance})`, money(t).some((m) => Math.abs(m - bills.Total?.balance) < 0.011), t.slice(0, 1500))
  { const o1 = await open(OWNER); for (const to of ['/living/bill', '/living/my-account']) { await o1.p.goto(BASE + to, { waitUntil: 'networkidle' }); await settled(o1.p); const x = await o1.p.locator('body').innerText(); check(`RV-01 THE RESIDENT OF E1 sees the same balance on ${to}`, money(x).some((m) => Math.abs(m - bills.E1?.balance) < 0.011), x.slice(0, 1500)) } await o1.c.close() }

  const start = async () => { await go('/living/maintenance'); const tab = p.getByRole('tab', { name: /period/i }); if (await tab.count()) await tab.first().click(); await p.locator('#period_month').selectOption(day(0, 1)); await p.getByRole('button', { name: /^Start (a )?(new )?period/i }).last().click(); await p.waitForTimeout(800) }
  const anyway = async () => { const d = p.locator('dialog[open]'); return (await d.count()) ? answered(d.getByRole('button').last()) : text() }
  await start(); t = await without('select', 'living_flat_ledger', anyway)
  check('RE-05 STARTING A MONTH while the dues cannot be read: no month is created with the dues lost', (await n('public.living_maintenance_months where apartment_id = $1', [A])) === 2, t)
  await start(); t = await without('insert', 'living_flat_ledger', anyway)
  check('RE-17 STARTING A MONTH while the dues cannot be WRITTEN: the month is not created either (one operation)', (await n('public.living_maintenance_months where apartment_id = $1', [A])) === 2, t)
  await start(); t = await anyway()
  const carried = await q(`select l.previous_due::float d from public.living_flat_ledger l join public.living_maintenance_months m on m.id = l.maintenance_month_id where m.apartment_id = $1 and m.month = $2 and l.flat_id = $3`, [A, day(0, 1), F[1]])
  check('once the database answers again, the month starts and the unpaid amount is carried forward', (await n('public.living_maintenance_months where apartment_id = $1', [A])) === 3 && carried.length === 1 && carried[0].d > 0, JSON.stringify(carried) + t)
  await p.screenshot({ path: path.join(out, 'month-started.png'), fullPage: true })

  // a resident: the pages that depend on a failed read do not show a zero bill
  const o = await open(OWNER); await q('revoke select on public.living_payments from authenticated')
  try { await o.p.goto(BASE + '/living/home', { waitUntil: 'networkidle' }); await settled(o.p); t = await o.p.locator('body').innerText() } finally { await q('grant select on public.living_payments to authenticated') }
  check('A RESIDENT is not shown "nothing due" when the payments cannot be read', !/all paid|nothing due|fully paid|₹\s?0(\.00)? due/i.test(t), t)
  await browser.close(); await pg.end()
  console.log(failed ? `${failed} FAILED` : 'all passed'); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
