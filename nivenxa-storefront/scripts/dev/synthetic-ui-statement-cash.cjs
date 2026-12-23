/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. RV-19 in the browser: statements, the overview and repayments of an apartment on the earlier screens, in SYNTHETIC UI TEST MODE (synthetic people, local database; NOT real sign-in, NOT Supabase).
// Every expected figure is worked out here, by hand, from the money that is entered. It CHANGES the synthetic database: only the automated database (nivenxa_synthetic_auto); reseed first. Never the owner's database on port 3100.
//   NIVENXA_TEST_DATABASE_URL=... node scripts/dev/synthetic-ui-statement-cash.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser, settled } = require('./lib/browser.cjs')
const { Client } = require('pg')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):310[14]$/.test(BASE)) { console.error('Only the automated servers may be used (3101, or 3104 for the production build).'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
let failed = 0
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).replace(/\s+/g, ' ').slice(0, 1500))) }
const ADMIN = 'f1000000-0000-4000-8000-0000000000f1', A = 'f0000000-0000-4000-8000-0000000000fb', F = [1, 2].map((n) => `fb${n}00000-0000-4000-8000-0000000000f${n}`)
const url = (() => { const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/nivenxa_synthetic_auto'; return u.toString() })()
const now = new Date(), day = (off, d) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + off, d)).toISOString().slice(0, 10), last = (off) => day(off + 1, 0)
;(async () => {
  const pg = new Client({ connectionString: url, ssl: false }); await pg.connect(); const q = async (s, p) => (await pg.query(s, p)).rows
  // two finished months, both published, no statement yet. Opening money 1,000.
  //   first month:  received 5,000; the association paid 1,000; a resident paid 600    → in the account 5,000; expenses 1,600; owed 600
  //   second month: received 2,000; the association paid   500; paid back through the screens below
  await q('insert into auth.users (id, email) values ($1,$2) on conflict do nothing', [ADMIN, 'birch-admin@synthetic.invalid'])
  await q(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by, opening_cash_balance) values ($1,'Synthetic Birch','4 Synthetic Road','x','SYNBIRCH',$2,1000)`, [A, ADMIN])
  for (const i of [0, 1]) await q('insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)', [F[i], A, 'B' + (i + 1)])
  const ver = (await q('select consent_policy_version v from public.living_memberships where consent_policy_version is not null limit 1'))[0].v
  await q('insert into public.living_memberships (user_id, apartment_id, role, consent_at, consent_policy_version) values ($1,$2,$3,now(),$4)', [ADMIN, A, 'admin', ver])
  const month = async (off) => { await q('set session_replication_role = replica'); try { return (await q(`insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, created_by, published_at) values ($1,$2,$3,'[{"description":"Guard","amount":3000,"comment":"","category":""}]','published',$4,now()) returning id`, [A, day(off, 1), last(off), ADMIN]))[0].id } finally { await q('set session_replication_role = origin') } }
  const P1 = await month(-2), P2 = await month(-1)
  for (const [p, amt, off] of [[P1, 5000, -2], [P2, 2000, -1]]) await q(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, method, payment_date, recorded_by) values ($1,$2,$3,$4,'upi',$5,$6)`, [A, p, F[0], amt, day(off, 20), ADMIN])
  const exp = async (p, off, amt, d, f) => (await q(`insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, description, amount, paid_by, resident_flat_id, source, recorded_by) values ($1,$2,$3,$4,$5,$6,$7,'manual',$8) returning id`, [A, p, day(off, 5), d, amt, f ? 'resident' : 'association', f, ADMIN]))[0].id
  await exp(P1, -2, 1000, 'Lift service'); const R = await exp(P1, -2, 600, 'Pump repair', F[1]); await exp(P2, -1, 500, 'Garden tools')
  await q('begin'); await q(`select set_config('request.jwt.claim.sub', $1, true)`, [ADMIN]); await q('select public.fnd_backfill_from_legacy($1)', [A]); await q('commit')
  const browser = await launchBrowser(), c = await browser.newContext({ viewport: { width: 1280, height: 1600 } }); await c.addCookies([{ name: 'nx_synthetic_user', value: ADMIN, url: BASE }]); const p = await c.newPage()
  const go = async (to) => { await p.goto(BASE + to, { waitUntil: 'networkidle' }); await settled(p); return p.locator('body').innerText() }
  const text = async () => { await p.waitForTimeout(1200); await p.waitForLoadState('networkidle').catch(() => undefined); return p.locator('body').innerText() }
  const answered = async (b) => { const a = p.waitForResponse((r) => r.request().method() === 'POST' && r.url().startsWith(BASE + '/living/')); await b.click(); await a; return text() }
  const repayments = () => q('select id, amount::float a, settlement_type t from public.living_reimbursement_settlements where apartment_id = $1 order by created_at', [A])
  /** the amount written after a label, in the part of the page that starts at the given period */
  const after = (t, label, n = 0) => { const all = [...t.matchAll(new RegExp(label.replace(/[()]/g, '\\$&') + '\\s*₹\\s?(-?[\\d,]+(?:\\.\\d+)?)', 'g'))].map((m) => Number(m[1].replace(/,/g, ''))); return all[n] }
  const L = { open: 'Opening cash and bank balance', close: 'Closing cash and bank balance', paid: 'Expenses paid from the account', back: 'Paid back to residents', exp: 'Expenses of this period (each counted once)', res: 'Of these, paid by residents', bills: 'Paid back by lowering bills (no money moved)', owed: 'Still owed to residents' }

  // the newest month is shown first
  let t = await go('/living/statements'); await p.screenshot({ path: path.join(out, 'statements-before.png'), fullPage: true })
  const first = [L.open, L.paid, L.close, L.exp].map((l) => after(t, l, 1))
  check('THE FIRST MONTH: 1,000 + 5,000 - 1,000 paid from the account = 5,000 in the account; the expenses of 1,600 contain the 600 of a resident once', JSON.stringify(first) === '[1000,1000,5000,1600]' && after(t, L.res) === 600, JSON.stringify(first) + t)
  check('...and 600 are still owed to the resident, in both months', after(t, L.owed, 0) === 600 && after(t, L.owed, 1) === 600, t)
  check('...the second month opens with the 5,000', after(t, L.open, 0) === 5000 && after(t, L.close, 0) === 6500, t)
  await answered(p.getByRole('button', { name: /Publish/ }).last())
  const s1 = (await q('select s.closing_balance::float z, s.expenses::float e, d.owed_to_residents::float o, s.maintenance_month_id m from public.living_financial_statements s join public.living_statement_details d on d.statement_id = s.id where s.apartment_id = $1', [A]))
  check('PUBLISHED AS SHOWN: 5,000, expenses 1,600, owed 600', s1.length === 1 && s1[0].m === P1 && s1[0].z === 5000 && s1[0].e === 1600 && s1[0].o === 600, JSON.stringify(s1))
  t = await go('/living/home'); check('THE OVERVIEW: the money now (6,500) and, apart from it, what is owed to residents', /Cash and bank balance now\s*₹\s?6,500/i.test(t) && /Still owed to residents: ₹\s?600/i.test(t) && !/Available balance/i.test(t), t)
  await p.screenshot({ path: path.join(out, 'overview.png'), fullPage: true })

  // paying back
  const form = async (amount, type = 'cash') => { await go('/living/expenses'); const view = p.getByRole('button', { name: /^View: / }), tab = p.locator('[data-menu]').getByRole('button', { name: /reimburse/i }); await view.waitFor(); for (let i = 0; i < 10 && !(await p.locator('#expense_id').isVisible().catch(() => false)); i++) { if (!(await tab.isVisible())) await view.click(); if (await tab.isVisible()) await tab.click(); await p.waitForTimeout(500) } await p.locator('#expense_id').selectOption(R); await p.locator('#settlement_type').selectOption(type); await p.locator('#settle_amount').fill(String(amount)); return p.getByRole('button', { name: 'Record settlement', exact: true }) }
  let b = await form(700); t = await answered(b); check('MORE THAN IS OWED is refused with the reason; the typed amount stays', (await repayments()).length === 0 && /more than|remaining/i.test(t) && (await p.locator('#settle_amount').inputValue()) === '700', t)
  b = await form(200); { const a = p.waitForResponse((r) => r.request().method() === 'POST' && r.url().startsWith(BASE + '/living/')); await b.dblclick(); await a; t = await text() }
  check('A DOUBLE CLICK pays back 200 once', JSON.stringify((await repayments()).map((x) => x.a)) === '[200]', JSON.stringify(await repayments()))
  b = await form(150); await p.waitForTimeout(1000); await p.locator('[role=status]').filter({ hasText: /recorded\./i }).waitFor({ state: 'hidden', timeout: 15000 }); let lost = 0, gone; const cut = new Promise((ok) => { gone = ok })   // the message about the 200 is gone
  await p.route('**/living/expenses**', async (r) => { if (r.request().method() !== 'POST' || lost) return r.continue(); lost++; await r.fetch({ maxRedirects: 0 }).catch(() => undefined); await c.clearCookies({ name: 'living_flash' }); await r.abort('connectionreset'); gone() })   // nothing of the answer reaches the browser, its message neither
  await b.click(); await cut; await p.waitForTimeout(1500); await p.unroute('**/living/expenses**')
  check('AN ANSWER THAT IS LOST: the repayment was recorded, the screen does not say it was', lost === 1 && (await repayments()).length === 2 && !/recorded\./i.test(await p.locator('[role=status]').allInnerTexts().then((x) => x.join(' '))), await p.locator('body').innerText())
  if (await b.count() && await p.locator('#settle_amount').inputValue().catch(() => '') === '150') { await answered(b); const said = p.locator('[role=status]').filter({ hasText: /already recorded/i }); await said.first().waitFor({ timeout: 20000 }).catch(() => undefined); t = await p.locator('body').innerText(); check('...sending the same form again records nothing twice and says so', (await repayments()).length === 2 && /already recorded/i.test(t), JSON.stringify(await repayments()) + t) } else check('...the form is still there with what was typed', false, await p.locator('body').innerText())
  b = await form(100, 'bill_adjustment'); await answered(b); check('100 are paid back by lowering a bill', JSON.stringify((await repayments()).map((x) => [x.a, x.t])) === '[[200,"cash"],[150,"cash"],[100,"bill_adjustment"]]', JSON.stringify(await repayments()))

  t = await go('/living/statements'); await p.screenshot({ path: path.join(out, 'statements-second-month.png'), fullPage: true })
  const second = [L.open, L.paid, L.back, L.close, L.exp, L.bills, L.owed].map((l) => after(t, l, 0))
  check('THE SECOND MONTH: 5,000 + 2,000 - 500 - 350 paid back = 6,150; expenses 500 (the repayment is no new expense); 100 on bills moved no money; 150 still owed', JSON.stringify(second) === '[5000,500,350,6150,500,100,150]', JSON.stringify(second) + t)
  await answered(p.getByRole('button', { name: /Publish/ }).first())
  check('BOTH STATEMENTS are published and follow each other: 5,000, then 5,000 to 6,150', JSON.stringify(await q('select s.opening_balance::float o, s.closing_balance::float z from public.living_financial_statements s join public.living_maintenance_months m on m.id = s.maintenance_month_id where s.apartment_id = $1 order by m.month', [A])) === '[{"o":1000,"z":5000},{"o":5000,"z":6150}]')
  t = await go('/living/home'); check('THE OVERVIEW says the same: 6,150', /Cash and bank balance now\s*₹\s?6,150/i.test(t), t)
  t = await go('/living/billing/ledgers/' + F[1]); check('THE LEDGER OF THE FLAT shows what is still to be paid back (150)', /₹\s?150/.test(t), t)

  for (const lang of ['te', 'hi']) {
    await c.addCookies([{ name: 'nx_living_lang', value: lang, url: BASE }]); await p.setViewportSize({ width: 390, height: 844 })
    for (const to of ['/living/statements', '/living/home']) { t = await go(to); const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); check(`${lang} on a phone, ${to}: translated, the same figure, nothing wider than the screen`, wide <= 1 && !/cash and bank balance|Still owed to residents/i.test(t) && /6,150/.test(t), wide + t); await p.screenshot({ path: path.join(out, `${lang}${to.replace(/\//g, '-')}.png`), fullPage: true }) }
  }
  await c.addCookies([{ name: 'nx_living_lang', value: 'en', url: BASE }]); await p.setViewportSize({ width: 1280, height: 1600 })

  // the same apartment as if both statements had been published before package 7u: the 600 taken off a second time, no details; and a third month waits for its statement
  await q('set session_replication_role = replica'); await q('delete from public.living_statement_details where apartment_id = $1', [A])
  await q('update public.living_financial_statements set closing_balance = 4400 where maintenance_month_id = $1', [P1]); await q('delete from public.living_financial_statements where maintenance_month_id = $1', [P2]); await q('set session_replication_role = origin')
  t = await go('/living/statements'); await p.screenshot({ path: path.join(out, 'statements-in-review.png'), fullPage: true })
  check('AN EARLIER STATEMENT WITH THE DOUBLE DEDUCTION: shown as published (4,400), with both figures explained, and not called the money in the account', /Closing balance\s*₹\s?4,400/.test(t) && /₹\s?600(\.00)?[^.]*taken off this balance twice/.test(t) && /₹\s?5,000(\.00)? was in the account/.test(t), t)
  check('...no new statement can be published; the page says why', (await p.getByRole('button', { name: /^Publish/ }).count()) === 0 && /cannot be published yet/i.test(t), t)
  t = await go('/living/home'); check('...the overview still shows the recorded money (6,150)', /Cash and bank balance now\s*₹\s?6,150/i.test(t), t)
  await browser.close(); await pg.end(); console.log(failed ? `${failed} FAILED` : 'all passed'); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
