/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser test of the review corrections RV-03, 04, 05, 07, 08, 09, 10, 12, 15, 16 and 18 with synthetic people and the automated synthetic database. It runs on the test server (port 3101,
// synthetic UI mode) and on the production build (port 3104, scripts/dev/start-production-check-server.cjs), where it also covers the end of a session, slow answers and lost connections. NOT Supabase.
// It CHANGES the synthetic database: reseed first. Never ports 3000, 3100, 3102 or 3107.
//   NIVENXA_TEST_DATABASE_URL=... [SYNTH_URL=http://localhost:3104] node scripts/dev/synthetic-ui-review-corrections.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser, settled, service } = require('./lib/browser.cjs')
const { Client } = require('pg')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101', PROD = /:3104$/.test(BASE)
if (!/^http:\/\/localhost:310[14]$/.test(BASE)) { console.error('Only the automated servers may be used (3101, or 3104 for the production build).'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
let failed = 0; const results = []
const check = (name, ok, detail = '') => { if (!ok) failed++; results.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).replace(/\s+/g, ' ').slice(0, 1200))) }
const ADMIN = 'f1000000-0000-4000-8000-0000000000f1', A = 'f0000000-0000-4000-8000-0000000000fc', F = [1, 2, 3].map((n) => `fc${n}00000-0000-4000-8000-0000000000f${n}`)
const HEIGHTS = { admin: '10000000-0000-4000-8000-000000000001', id: 'a0000000-0000-4000-8000-00000000000a' }, GARDENS = 'c0000000-0000-4000-8000-00000000000c'
const url = (() => { const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/nivenxa_synthetic_auto'; return u.toString() })()

;(async () => {
  const pg = new Client({ connectionString: url, ssl: false }); await pg.connect()
  const q = async (s, p) => (await pg.query(s, p)).rows, n = async (s, p) => Number((await q(`select count(*) n from ${s}`, p))[0].n)
  if (!(await q(`select to_regprocedure('public.living_publish_period(uuid)') f`))[0].f) await pg.query(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', 'proposed', '20261208100000_living_recovery_atomic_publication.sql'), 'utf8'))

  // ── an apartment on the earlier screens whose open period runs from the 15th of last month to the 14th of this one
  const now = new Date(), day = (off, d) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + off, d)).toISOString().slice(0, 10)
  const ver = (await q('select consent_policy_version v from public.living_memberships where consent_policy_version is not null limit 1'))[0].v
  await q('insert into auth.users (id, email) values ($1,$2)', [ADMIN, 'cedar-admin@synthetic.invalid'])
  await q(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by, opening_cash_balance) values ($1,'Synthetic Cedar','4 Synthetic Road','x','SYNCEDR',$2,0)`, [A, ADMIN])
  for (const i of [0, 1, 2]) await q('insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)', [F[i], A, 'C' + (i + 1)])
  await q(`insert into public.living_memberships (user_id, apartment_id, role, consent_at, consent_policy_version) values ($1,$2,'admin',now(),$3)`, [ADMIN, A, ver])
  for (const i of [0, 1, 2]) for (const off of [-1, 0]) await q('insert into public.living_water_readings (apartment_id, flat_id, month, previous_reading, current_reading) values ($1,$2,$3,$4,$5)', [A, F[i], day(off, 1), (off + 1) * 1000, (off + 2) * 1000])
  await q('set session_replication_role = replica')   // a period like this can no longer be made; it is from before the rule
  const P = (await q(`insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, created_by) values ($1,$2,$3,'[{"description":"Guard","amount":3000,"comment":"","category":""}]','draft',$4) returning id`, [A, day(-1, 15), day(0, 14), ADMIN]))[0].id
  await q('set session_replication_role = origin')
  await q('insert into public.living_flat_ledger (apartment_id, maintenance_month_id, flat_id, advance_payment) values ($1,$2,$3,100)', [A, P, F[0]])
  await q('begin'); await q(`select set_config('request.jwt.claim.sub', $1, true)`, [ADMIN]); await q('select public.fnd_backfill_from_legacy($1)', [A]); await q('commit')
  // the administrator of Heights is also the treasurer of Gardens (RV-08)
  const M2 = (await q(`insert into public.fnd_memberships (user_id, apartment_id, status, valid_during) values ($1,$2,'active',daterange('2026-01-01',null)) returning id`, [HEIGHTS.admin, GARDENS]))[0].id
  await q(`insert into public.fnd_management_roles (apartment_id, membership_id, role, valid_during) values ($1,$2,'treasurer',daterange('2026-01-01',null))`, [GARDENS, M2])

  const browser = await launchBrowser()
  const open = async (u, extra = []) => { const c = await browser.newContext({ viewport: { width: 1280, height: 1600 } }); await c.addCookies([{ name: 'nx_synthetic_user', value: u, url: BASE }, ...extra]); return { c, p: await c.newPage() } }
  const { p } = await open(ADMIN)
  const body = (x = p) => x.locator('body').innerText()
  const go = async (to, x = p) => { await x.goto(BASE + to, { waitUntil: 'networkidle' }); await settled(x); return body(x) }
  const isAction = (r) => r.method() === 'POST' && !!r.headers()['next-action']
  const act = async (button, x = p) => { const a = x.waitForResponse((r) => isAction(r.request())); await button.click(); await a; await x.waitForTimeout(1200); await x.waitForLoadState('networkidle').catch(() => undefined); return body(x) }
  const yes = (label, x = p) => act(x.locator('dialog[open]').getByRole('button', { name: label, exact: true }), x)
  const without = async (priv, table, fn) => { await q(`revoke ${priv} on public.${table} from authenticated`); try { return await fn() } finally { await q(`grant ${priv} on public.${table} to authenticated`) } }
  /** opens the tab of the page on which something is */
  const reach = async (x, target) => { await x.waitForFunction(() => [...document.querySelectorAll('button')].every((e) => Object.keys(e).some((k) => k.startsWith('__reactProps$'))), null, { timeout: 60000 }).catch(() => undefined)   // a press before that is held back (RV-18)
    if (await target.isVisible()) return true; for (const b of await x.getByRole('tab').all()) { await b.click(); if (await target.isVisible()) return true }
    const view = x.locator('main [data-choices] [data-menu-button]').first(), n = (await view.count()) ? (await view.click(), await x.locator('[data-menu] button').count()) : 0   // five or more: the View dropdown
    for (let i = 0; i < n; i++) { if (!(await x.locator('[data-menu]').isVisible())) await view.click(); await x.locator('[data-menu] button').nth(i).click(); if (await target.isVisible()) return true }
    // a list that is read first: its grid is behind "Edit as a table", and a form to add is in the side panel of the page's main button (docs/living-ui-rules.md, Tabs only move between pages)
    for (const name of ['Edit as a table', 'Add items']) { const b = x.getByRole('button', { name, exact: true }).first(); if (!(await b.count()) || !(await b.isVisible())) continue; await b.click(); if (await target.isVisible()) return true; await x.keyboard.press('Escape').catch(() => undefined) }
    return false }
  const money = (x) => [...x.matchAll(/(-|−)?\s?₹\s?(-?[\d,]+(?:\.\d+)?)/g)].map((m) => (m[1] ? -1 : 1) * Number(m[2].replace(/,/g, '')))
  const near = (list, v) => list.some((m) => Math.abs(m - v) < 0.011)

  // ═══ RV-04: undoing a move of an advance ═══
  const led = async (f) => Number((await q('select advance_payment::float a from public.living_flat_ledger where maintenance_month_id = $1 and flat_id = $2', [P, f]))[0]?.a ?? 0)
  const from = p.locator('select[name="from_flat_id"]'); await go('/living/maintenance'); await reach(p, from)
  await from.selectOption(F[0]); await p.locator('select[name="to_flat_id"]').selectOption(F[1]); await p.locator('input[name="transfer_amount"]').fill('100')
  let t = await act(p.locator('form').filter({ has: from }).locator('button[type="submit"]'))
  check('RV-04 an advance of 100 is moved from C1 to C2', (await led(F[0])) === 0 && (await led(F[1])) === 100, [await led(F[0]), await led(F[1]), t])
  await q('update public.living_flat_ledger set advance_payment = 40 where maintenance_month_id = $1 and flat_id = $2', [P, F[1]])   // C2 has used 60 of it since
  const undo = async () => { await go('/living/maintenance'); const b = p.getByRole('button', { name: 'Undo move', exact: true }).first(); await reach(p, b); await b.click(); return yes('Undo move') }
  t = await undo(); check('RV-04 UNDOING IT when C2 has only 40 left is refused and names the amount needed, the amount available and what is missing', (await led(F[0])) === 0 && (await led(F[1])) === 40 && /100/.test(t) && /40/.test(t) && /60/.test(t) && !/Move undone/.test(t), t)
  await p.screenshot({ path: path.join(out, 'rv04-refused.png') })
  await q('update public.living_flat_ledger set advance_payment = 100 where maintenance_month_id = $1 and flat_id = $2', [P, F[1]])
  t = await undo(); const seen = await reach(p, p.getByText(/Undone \d/).first())
  check('RV-04 with enough advance it is undone, and the move stays in the list, marked as undone', seen && (await led(F[0])) === 100 && (await led(F[1])) === 0 && (await n('public.living_advance_transfers where maintenance_month_id = $1 and undone_at is not null', [P])) === 1, t)

  // ═══ RV-09: an empty amount ═══
  const amount0 = p.locator('input[name="item_amount_0"]'); await go('/living/maintenance'); await reach(p, amount0); await amount0.fill('')
  t = await act(p.locator('form').filter({ has: amount0 }).locator('button[type="submit"]'))
  check('RV-09 AN EMPTY AMOUNT is refused, not saved as 0', Number((await q(`select line_items->0->>'amount' a from public.living_maintenance_months where id = $1`, [P]))[0].a) === 3000 && /number for .Guard/.test(t), t)

  // ═══ RV-05: the one extension ═══
  const ext = p.getByRole('form', { name: /Extend this period/ }); t = await go('/living/maintenance')
  check('RV-05 the open period that is not a whole month offers the extension to the end of the month', await reach(p, ext), t)
  await ext.locator('input[name="line_amount_0"]').fill('4500'); await ext.locator('select[name="water_month"]').selectOption(day(0, 1)); await ext.locator('input[name="reason"]').fill('whole months from now on'); await ext.locator('input[name="reviewed"]').check()
  await p.screenshot({ path: path.join(out, 'rv05-extension.png'), fullPage: true })
  await ext.getByRole('button', { name: 'Extend period' }).click(); t = await yes('Extend period')
  const per = (await q(`select month::text m, period_end::text e, water_month::text w, line_items->0->>'amount' a from public.living_maintenance_months where id = $1`, [P]))[0]
  check('RV-05 it ends on the last day of the month, with the reviewed cost and the chosen month of water; the earlier dates and costs are kept', per.m === day(-1, 15) && per.e === day(1, 0) && per.w === day(0, 1) && Number(per.a) === 4500 && (await n('public.living_period_extensions where maintenance_month_id = $1', [P])) === 1, [per, t])
  await go('/living/maintenance'); check('RV-05 it is offered once only', !(await reach(p, ext)))

  // ═══ RV-16, RV-15: water settings ═══
  const maj = p.locator('input[name="majeera_amount"]'), supply = p.locator('form').filter({ has: maj }); await go('/living/water'); await reach(p, maj)
  await maj.fill('900'); await supply.locator('input[name="majeera_extra_amount"]').fill('0'); t = await act(supply.locator('button[type="submit"]'))
  check('RV-16 A MAJEERA AMOUNT WITHOUT CONNECTIONS is refused and stays in the form', (await n('public.living_water_supply_costs where apartment_id = $1 and majeera_amount > 0', [A])) === 0 && (await maj.inputValue()) === '900' && (await supply.getByRole('alert').count()) === 1, t)
  await supply.locator('input[name="majeera_connection_count"]').fill('1'); t = await act(supply.locator('button[type="submit"]'))
  check('RV-16 with the number of connections it is saved', (await n('public.living_water_supply_costs where apartment_id = $1 and majeera_amount = 900 and majeera_connection_count = 1', [A])) === 1, t)
  const grace = p.locator('input[name="grace_period_days"]'); await go('/living/settings/slabs')
  check('RV-15 RULES FOR BROKEN METERS that were never entered are empty fields, not ready-made numbers', (await reach(p, grace)) && (await grace.inputValue()) === '', await body())
  t = await without('select', 'living_slab_configs', () => go('/living/settings/slabs')); check('RV-15 while the settings cannot be read there is no form to save', (await grace.count()) === 0, t)

  // ═══ RV-07: receipt numbers; a double press; an answer that never came ═══
  const flat = p.locator('select[name="flat_id"]').first(), f = p.locator('form').filter({ has: flat }).first()
  const payForm = async () => { await go('/living/payments'); await reach(p, flat); await flat.selectOption(F[2]); await f.locator('input[name="amount"]').fill('250') }
  const pays = () => q(`select receipt_no r from public.living_payments where apartment_id = $1 and method <> 'advance' order by created_at`, [A])
  let sent = 0; const count = (r) => { if (isAction(r)) sent++ }
  await payForm(); p.on('request', count); await f.locator('button[type="submit"]').dblclick(); await p.waitForURL('**/receipts/**'); p.off('request', count); await settled(p); t = await body()
  check('RV-07, RV-18 A DOUBLE PRESS records one payment with one receipt number of the usual form', sent === 1 && (await pays()).length === 1 && /^NXL-\d{4}-\d{2}-C3-001$/.test((await pays())[0].r) && t.includes((await pays())[0].r), [sent, await pays(), t])
  await payForm(); await p.route('**/living/payments', async (r) => { if (!isAction(r.request())) return r.continue(); await r.fetch({ maxRedirects: 0 }); await r.abort('connectionreset') })   // recorded, but the answer is lost
  await f.locator('button[type="submit"]').click(); await f.getByRole('alert').waitFor(); t = await body()
  check('RV-09 NO ANSWER FROM THE SERVER: the screen says it is not known, and what was typed is still there', /No answer came/.test(t) && (await f.locator('input[name="amount"]').inputValue()) === '250' && (await pays()).length === 2, [await pays(), t])
  await p.screenshot({ path: path.join(out, 'rv09-no-answer.png') }); await p.unroute('**/living/payments')
  await f.locator('button[type="submit"]').click(); await p.waitForURL('**/receipts/**'); await settled(p); t = await body()
  check('RV-07 PRESSING AGAIN shows the receipt of the payment that was already recorded; there is no second payment', (await pays()).length === 2 && t.includes((await pays())[1].r) && (await pays())[1].r.endsWith('-002'), [await pays(), t])

  // ═══ RV-09: several rows, one refused ═══
  for (const i of ['Bulb', 'Ladder']) await q('insert into public.living_inventory_items (apartment_id, item_name, quantity, created_by) values ($1,$2,1,$3)', [A, i, ADMIN])
  await pg.query(`create or replace function public.zz_refuse() returns trigger language plpgsql as $$ begin if new.item_name = 'Ladder' then raise exception 'refused by the test'; end if; return new; end $$;
    create trigger zz_refuse before update on public.living_inventory_items for each row execute function public.zz_refuse()`)
  const ids = Object.fromEntries((await q('select item_name n, id from public.living_inventory_items where apartment_id = $1', [A])).map((r) => [r.n, r.id]))
  const bulb = p.locator(`input[name="quantity_${ids.Bulb}"]`), ladder = p.locator(`input[name="quantity_${ids.Ladder}"]`), saveAll = p.locator('form').filter({ has: bulb }).locator('button[type="submit"]:not([name]):visible').last()
  const qn = async (i) => Number((await q('select quantity::float x from public.living_inventory_items where id = $1', [ids[i]]))[0].x)
  try {
    await go('/living/inventory'); await reach(p, bulb); await bulb.fill('7'); await ladder.fill('7'); t = await act(saveAll)
    check('RV-09 TWO ROWS, ONE REFUSED: the screen says how many of 2 were saved and names the other; both typed values stay', (await qn('Bulb')) === 7 && (await qn('Ladder')) === 1 && /\b1\b[^\n]*\b2\b[^\n]*Ladder/.test(t) && (await ladder.inputValue()) === '7' && (await bulb.inputValue()) === '7', t)
  } finally { await pg.query('drop trigger zz_refuse on public.living_inventory_items; drop function public.zz_refuse()') }
  t = await act(saveAll); check('RV-09 saving again completes it', (await qn('Ladder')) === 7, t)

  // ═══ RV-03: water expenses go into the period they belong to, once ═══
  const sync = p.getByRole('button', { name: 'Add maintenance and water expenses', exact: true }).first(), synced = () => q(`select maintenance_month_id m, amount::float a, source_ref s from public.living_expenses where apartment_id = $1 and source <> 'manual'`, [A])
  t = await go('/living/expenses'); if (await reach(p, sync)) {
    t = await act(sync); const w = await synced(); await go('/living/expenses'); if (await reach(p, sync) && await sync.isEnabled()) await act(sync)
    check('RV-03 SYNCHRONISING TWICE records each cost of the open period once, in that period', w.length > 0 && JSON.stringify(await synced()) === JSON.stringify(w) && w.every((x) => x.m === P), [w, await synced(), t])
  } else check('RV-03 the expenses page offers the synchronisation', false, t)

  // ═══ DRAWN: the answer appears by itself (see _ui/DrawAnswers.tsx). Nothing else on the page is touched while waiting. ═══
  { const limit = PROD ? 3000 : 20000, took = [], cat = p.locator('input[name="category_name"], input[name="name"]'), nav = []
    for (let i = 1; i <= 6; i++) { await p.waitForTimeout(3100); await go('/living/expenses'); for (const x of await p.locator('[role="status"] button').all()) await x.click(); await reach(p, cat.first()); await cat.first().fill('Category ' + i); const T = Date.now(); await p.locator('form').filter({ has: cat }).first().locator('button[type="submit"]').last().click()
      took.push(await p.locator('[role="status"]').filter({ hasText: /\S{3}/ }).first().waitFor({ timeout: limit }).then(() => Date.now() - T, () => 'never')) }
    check('DRAWN after each of 6 saves on the expenses page the message appears by itself', !took.includes('never') && (await n('public.living_expense_categories where name like $1', ['Category %'])) === 6, took)
    await go('/living/maintenance'); for (const to of ['payments', 'expenses', 'water', 'maintenance', 'expenses', 'payments']) { const l = p.locator(`nav a[href="/living/${to}"]`).first(); if (!(await l.isVisible())) await go('/living/maintenance'); const T = Date.now(), h0 = await p.locator('h1').first().innerText(); await l.click(); nav.push(await p.waitForFunction(([u, h]) => location.pathname === u && document.querySelector('h1') && document.querySelector('h1').innerText !== h, ['/living/' + to, h0], { timeout: limit }).then(() => Date.now() - T, () => 'never ' + to)) }
    check('DRAWN each page opened from the menu appears by itself', nav.every((x) => typeof x === 'number'), nav); console.log('     ms: saves ' + took.join(' ') + ' | pages ' + nav.join(' ')) }

  // ═══ RV-10: the overview ═══
  await q(`insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, description, amount, paid_by, resident_flat_id, source, recorded_by) values ($1,$2,$3,'Paint',600,'resident',$4,'manual',$5)`, [A, P, day(0, 5), F[2], ADMIN])
  const E = (await q(`select id from public.living_expenses where apartment_id = $1 and description = 'Paint'`, [A]))[0].id
  await q(`insert into public.living_reimbursement_settlements (apartment_id, expense_id, flat_id, maintenance_month_id, settlement_type, amount, settled_by) values ($1,$2,$3,$4,'cash',200,$5)`, [A, E, F[2], P, ADMIN])
  const paid = Number((await q(`select coalesce(sum(amount),0)::float x from public.living_expenses where apartment_id = $1 and paid_by = 'association' and voided_at is null`, [A]))[0].x), want = 500 - paid - 200
  t = await go('/living/home')
  check(`RV-10 THE OVERVIEW shows the money in the account (${want}): payments, less what the association paid, less the 200 paid back; not also less the 600 the resident paid`, near(money(t), want) && !near(money(t), want - 600), [want, money(t), t])
  await p.screenshot({ path: path.join(out, 'rv10-overview.png'), fullPage: true })
  t = await without('select', 'living_reimbursement_settlements', () => go('/living/home')); check('RV-10 while the repayments cannot be read there is no balance', !near(money(t), want), t)
  t = await without('select', 'living_memberships', () => go('/living/signup')); check('RV-10 A MEMBER whose membership cannot be read is not invited to register an apartment', !(await p.getByRole('button', { name: /register/i }).count()) && !(await p.locator('form').count()), t)

  // ═══ RV-12: an unreadable state of the apartment opens nothing ═══
  const h = await open(HEIGHTS.admin); t = await without('select', 'biz_v_apartment_lifecycle', () => go('/living/finance/dashboard', h.p))
  check('RV-12 WHILE THE STATE OF THE APARTMENT CANNOT BE READ no financial screen opens, not even an empty one', !/₹/.test(t), t)
  t = await go('/living/finance/dashboard', h.p); check('RV-12 afterwards it opens as before', /₹/.test(t), t)

  // ═══ RV-08: which apartment ═══
  const choose = (x, id) => x.c.addCookies([{ name: 'living_apartment', value: id, domain: 'localhost', path: '/living' }]), stock = (a) => n('public.living_inventory_items where apartment_id = $1', [a])
  const before = [await stock(HEIGHTS.id), await stock(GARDENS)], newName = h.p.locator('input[name="item_name_0"]'); await go('/living/inventory', h.p); const canAdd = await reach(h.p, newName)
  await newName.fill('Stale lamp'); await h.p.locator('input[name="quantity_0"]').fill('1'); await choose(h, GARDENS)   // another tab switched, and this one has not noticed
  t = await act(h.p.locator('form').filter({ has: newName }).locator('button[type="submit"]').last(), h.p)
  check('RV-08 A FORM OF ONE APARTMENT sent after switching to another is refused: nothing is saved in either, and the person is told', canAdd && (await stock(HEIGHTS.id)) === before[0] && (await stock(GARDENS)) === before[1] && /Nothing was saved/.test(t), t)
  await h.p.screenshot({ path: path.join(out, 'rv08-stale-form.png') })
  t = await go('/living/home', h.p); check('RV-08 after switching, the screens are those of Gardens', /Gardens/.test(t), t)
  t = await without('select', 'biz_v_my_contexts', () => go('/living/home', h.p)); check('RV-08 A FAILED READ of the apartment list shows an error, not the home apartment', !/Synthetic Heights/.test(t), t)
  t = await without('select', 'biz_v_apartment_lifecycle', () => go('/living/home', h.p)); check('RV-08 the same when the state of the apartments cannot be read', !/Synthetic Heights/.test(t), t)
  await q(`update public.fnd_memberships set status = 'revoked', revoked_at = now() where id = $1`, [M2])
  t = await go('/living/home', h.p); check('RV-08 THE MEMBERSHIP IS REVOKED: the person is told that Gardens cannot be opened; the home apartment does not open by itself', /unavailable$/.test(h.p.url()) && /cannot be opened/.test(t), h.p.url() + t)
  await h.p.screenshot({ path: path.join(out, 'rv08-revoked.png') })
  await h.p.getByRole('button', { name: /Go on in Synthetic Heights/ }).click(); await h.p.waitForURL((u) => !/unavailable/.test(u.pathname)); await settled(h.p); await h.p.waitForTimeout(800); t = await body(h.p); check('RV-08 they go on in the home apartment when they choose to', /Synthetic Heights/.test(t), t)
  { const r = await h.c.request.post(BASE + '/living/inventory', { multipart: { item_name_0: 'No page', quantity_0: '1' } }); check('RV-08 a form sent without the page saying which apartment it shows saves nothing', (await stock(HEIGHTS.id)) === before[0], r.status()) }

  // ═══ RV-18: pressed before the page is ready ═══
  for (const name of ['A CLICK', 'THE ENTER KEY']) {
    const s = await open(ADMIN), x = s.p; let posts = 0, letGo; const held = new Promise((r) => { letGo = r }); x.on('request', (r) => { if (r.method() === 'POST' && r.url().startsWith(BASE + '/living')) posts++ })
    await x.route(/\/_next\/static\/.*\.js/, async (r) => { await held; await r.continue().catch(() => undefined) }); await x.goto(BASE + '/living/water', { waitUntil: 'commit' })
    const b = x.locator('button[type="submit"]:visible').last(); await b.waitFor({ timeout: 90000 }); await x.waitForTimeout(800)
    if (name === 'A CLICK') await b.click({ noWaitAfter: true }); else { await b.focus(); await x.keyboard.press('Enter') }
    await x.waitForTimeout(500); const early = await x.locator('#nx-loading').innerText().catch(() => ''), at = x.url(), focus = await b.evaluate((e) => document.activeElement === e)
    check(`RV-18 ${name} BEFORE THE PAGE IS READY sends nothing, and the page says that it is still loading`, posts === 0 && /still loading/.test(early) && /\/living\/water$/.test(at) && (name === 'A CLICK' || focus), [posts, early, at, focus])
    if (name === 'A CLICK') await x.screenshot({ path: path.join(out, 'rv18-early-press.png') })
    letGo(); await x.waitForFunction(() => { const e = document.getElementById('nx-loading'); return !!e && !e.hidden && /is ready/.test(e.innerText) }, null, { timeout: 60000 }).catch(() => undefined)
    const told = await x.locator('#nx-loading').evaluate((e) => (e.hidden ? '(not visible)' : e.innerText)); check(`RV-18 ${name}: when the page is ready, it says so, and nothing was sent by itself`, /is ready/.test(told) && posts === 0, [told, posts]); await s.c.close()
  }

  if (PROD) {
    // ═══ the session, slow answers and lost connections (real session cookies, the ordinary client) ═══
    const own = async (seconds) => { const s = await service('session', { user: ADMIN, seconds }), ctx = await browser.newContext({ viewport: { width: 1280, height: 1600 } }); await ctx.addCookies(s.cookies.map((k) => ({ ...k, url: BASE }))); return { sid: s.sid, c: ctx, p: await ctx.newPage() } }
    const item = (x) => x.locator('input[name="item_name_0"]'), formOf = (x) => x.locator('form').filter({ has: item(x) }), send = (x) => formOf(x).locator('button[type="submit"]').last()
    const type = async (x, name) => { await reach(x, item(x)); await item(x).fill(name); await x.locator('input[name="quantity_0"]').fill('1') }
    const has = (name) => n('public.living_inventory_items where apartment_id = $1 and item_name = $2', [A, name])
    let s = await own(100); await go('/living/inventory', s.p); await type(s.p, 'After refresh'); t = await act(send(s.p), s.p)   // less than the 90 s that the client keeps in hand, after a short wait
    check('SESSION IN USE: a save with a session that is about to end goes through once', (await has('After refresh')) === 1, t); await s.c.close()
    s = await own(3); await s.p.waitForTimeout(4000); t = await go('/living/inventory', s.p); await type(s.p, 'Refreshed'); t = await act(send(s.p), s.p)
    check('SESSION REFRESH: the short-lived part of the session had run out; it is renewed without a word and the save goes through once', (await has('Refreshed')) === 1, s.p.url() + t); await s.c.close()
    s = await own(3600); await go('/living/inventory', s.p); await type(s.p, 'After sign-out'); await service('revoke', { sid: s.sid }); await send(s.p).click(); await s.p.waitForURL(/\/living(\/login|\/?\?|\/?$)/, { timeout: 60000 }).catch(() => undefined)
    check('SESSION ENDED: nothing is saved, and the person is asked to sign in', (await has('After sign-out')) === 0 && !/\/living\/inventory/.test(s.p.url()), s.p.url() + (await body(s.p))); await s.c.close()
    s = await own(3600); await go('/living/inventory', s.p); await type(s.p, 'No network'); await s.c.setOffline(true); await send(s.p).click(); await formOf(s.p).getByRole('alert').waitFor(); t = await body(s.p)
    check('NETWORK LOST WHILE SAVING: the person is told, nothing typed is lost, nothing is saved', /No answer came/.test(t) && (await item(s.p).inputValue()) === 'No network' && (await has('No network')) === 0, t)
    await s.c.setOffline(false); t = await act(send(s.p), s.p); check('when the network is back, the same form is saved, once', (await has('No network')) === 1, t)
    await type(s.p, 'Slow answer'); await service('fault', { delay: 700 }); let posts = 0; s.p.on('request', (r) => { if (isAction(r)) posts++ })
    const done = s.p.waitForResponse((r) => isAction(r.request()), { timeout: 120000 }); await send(s.p).click(); for (let i = 0; i < 4; i++) { await s.p.waitForTimeout(150); await send(s.p).click({ force: true, noWaitAfter: true }).catch(() => undefined) }
    const busy = await formOf(s.p).getAttribute('aria-busy'); await done; await service('fault'); await s.p.waitForTimeout(1500)
    check('SLOW ANSWER: five presses send the form once, and the form is marked as busy', posts === 1 && busy === 'true' && (await has('Slow answer')) === 1, [posts, busy, await has('Slow answer')])
    await service('fault', { down: true }); t = await go('/living/home', s.p).catch((e) => String(e)); await service('fault')
    check('THE DATABASE SERVICE DOES NOT ANSWER: no amounts and no invitation to register', !/₹/.test(t) && !(await s.p.getByRole('button', { name: /register (a|your|new)/i }).count()), t)
    t = await go('/living/home', s.p); check('and afterwards the page works again', /₹/.test(t), s.p.url() + t); await s.c.close()
  }

  for (const [lang, letters] of [['te', /[\u0C00-\u0C7F]{3}/], ['hi', /[\u0900-\u097F]{3}/]]) {
    const s = await open(ADMIN, [{ name: 'nx_living_lang', value: lang, url: BASE }])
    for (const to of ['/living/maintenance', '/living/payments', '/living/water', '/living/settings/slabs', '/living/inventory', '/living/home']) { const x = await go(to, s.p); check(`${lang.toUpperCase()}: ${to} is in that language, without unfilled places in the text`, letters.test(x) && !/\{\w+\}/.test(x), x.slice(0, 400)) }
    await s.p.screenshot({ path: path.join(out, `${lang}-home.png`), fullPage: true }); await s.c.close()
  }
  await browser.close(); await pg.end()
  fs.writeFileSync(path.join(out, 'review-corrections-results.json'), JSON.stringify({ at: new Date().toISOString(), server: PROD ? 'local production build with a local stand-in service (not Supabase)' : 'synthetic UI test mode (not Supabase)', passed: results.length - failed, total: results.length, results }, null, 1))
  console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
