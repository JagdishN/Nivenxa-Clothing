/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// NXP-018 in a REAL BROWSER against the Living app running on the ACTUAL STAGING project (synthetic accounts and readings only).
//   Start the app:  node scripts/ops/with-env.cjs .env.staging.local --purpose destructive -- npx next dev -p 3100
//   Run:            NXP_APP_URL=http://localhost:3100 node scripts/ops/with-env.cjs .env.staging.local --purpose destructive -- npx playwright test tests/living-nxp018-staging.spec.cjs
//   (NXP_APP_URL, not BASE_URL: the staging env file sets its own BASE_URL.)
// It signs in without email (admin magic link + verifyOtp, session cookies written exactly as @supabase/ssr does), drives the real "Save note" and
// "Flag for review" forms, and then reads the DATABASE to verify state (a page message alone is never accepted). Every request the browser makes to
// Supabase is asserted to go to the staging project. It uses the seeded November readings (the page shows the apartment's billing month) and resets the
// note and dispute fields it touched before and after.
const { test, expect } = require('@playwright/test')
const path = require('path')
const REPO = path.resolve(__dirname, '..')
const { createServerClient } = require(path.join(REPO, 'node_modules', '@supabase', 'ssr'))
const { createClient } = require(path.join(REPO, 'node_modules', '@supabase', 'supabase-js'))
const { Client } = require(path.join(REPO, 'node_modules', 'pg'))
const { tlsOptions } = require(path.join(REPO, 'scripts', 'lib', 'conn-diagnostics.cjs'))

const e = process.env
const STAGING = 'ynmqvpkkygbekowbodun'
const PROD = 'pbntpdlvaikwmqagqnyi'
const stagingOk = e.NIVENXA_TARGET === 'staging' && String(e.SUPABASE_URL || '').includes(STAGING)
const APP = e.NXP_APP_URL || 'http://localhost:3100'
test.skip(!stagingOk, 'staging project only (run through the staging launcher)')
test.use({ baseURL: APP })
test.describe.configure({ mode: 'serial' })

const base = e.SUPABASE_URL
const pub = e.SUPABASE_PUBLISHABLE_KEY
const R = { a1: '20000000-0000-0000-0000-000000000001', a2: '20000000-0000-0000-0000-000000000002', b1: '20000000-0000-0000-0000-0000000000b1' } // seeded: flat 101 (owner A1), flat 102 (owner A2), flat 201 (owner B1)
const sql = async (text, params) => { const c = new Client({ host: e.SUPABASE_host, port: Number(e.SUPABASE_port), database: e.SUPABASE_database, user: e.SUPABASE_user, password: e.SUPABASE_DB_PASSWORD, ssl: tlsOptions(e, e.SUPABASE_host).ssl }); await c.connect(); try { return await c.query(text, params) } finally { await c.end().catch(() => {}) } }
const reading = async (id) => (await sql('select owner_note, dispute from public.living_water_readings where id = $1', [id])).rows[0]
const reset = () => sql('update public.living_water_readings set owner_note = null, dispute = null where id = any($1::uuid[])', [[R.a1, R.a2, R.b1]])

async function cookiesFor(handle) {
  const adm = createClient(base, e.SUPABASE_SECRET_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data, error } = await adm.auth.admin.generateLink({ type: 'magiclink', email: handle + '@nivenxa-staging.test' })
  if (error) throw new Error('generateLink failed for a synthetic account')
  let jar = []
  const ssr = createServerClient(base, pub, { cookies: { getAll: () => jar.map(({ name, value }) => ({ name, value })), setAll: (list) => { jar = list } } })
  const { error: e2 } = await ssr.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: 'magiclink' })
  if (e2) throw new Error('verifyOtp failed for a synthetic account')
  return jar.map((c) => ({ name: c.name, value: c.value, url: APP, httpOnly: false, sameSite: 'Lax' }))
}
async function pageFor(browser, handle, seen) {
  const ctx = await browser.newContext({ baseURL: APP })
  await ctx.addCookies(await cookiesFor(handle))
  const page = await ctx.newPage()
  page.on('request', (r) => { const u = r.url(); if (/supabase\.(co|in)/.test(u)) seen.push(new URL(u).hostname) })
  return { ctx, page }
}
/** Opens /living/bill as a real user would: accepts the consent gate ("I agree") if it is shown (a legitimate app flow). */
async function openBill(page) {
  await page.goto('/living/bill')
  const agree = page.getByRole('button', { name: 'I agree' })
  if (await agree.isVisible({ timeout: 8000 }).catch(() => false)) { await agree.click(); await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {}); await page.goto('/living/bill') }
}
const forge = (page, target) => page.evaluate((t) => { document.querySelectorAll('input[name="reading_id"]').forEach((el) => { el.value = t }) }, target)
// The Living app talks to Supabase from the SERVER (server actions / SSR), so the browser makes no direct Supabase requests; the proof of the target is that the
// STAGING database row changes (asserted in every test). Here we additionally assert the browser never contacted any production Supabase host.
const staysOnStaging = (seen) => { expect(seen.some((h) => h.includes(PROD))).toBe(false); expect(seen.every((h) => h.startsWith(STAGING))).toBe(true) }

test.beforeAll(reset)
test.afterAll(reset)

test('LEGITIMATE: owner A1 saves a note and raises a dispute on their OWN flat\'s reading through the real UI; the DATABASE shows both', async ({ browser }) => {
  const seen = []
  const { ctx, page } = await pageFor(browser, 'living.owner.a1', seen)
  await openBill(page)
  await expect(page.getByRole('heading', { name: /This month.s reading/ })).toBeVisible({ timeout: 45000 })
  await page.locator('input#note').fill('NXP-018 browser note')
  await page.getByRole('button', { name: 'Save note' }).click()
  await expect(page.getByText('Note saved.')).toBeVisible({ timeout: 30000 })
  expect((await reading(R.a1)).owner_note).toBe('NXP-018 browser note')
  await page.locator('textarea#reason').fill('NXP-018 browser dispute')
  await page.getByRole('button', { name: 'Flag for review' }).click()
  await expect(page.getByText(/Flagged — the Admin\/Treasurer will review it\./)).toBeVisible({ timeout: 30000 })
  const row = await reading(R.a1)
  expect(row.dispute && row.dispute.reason).toBe('NXP-018 browser dispute')
  expect(row.dispute.status).toBe('open')
  const other = await reading(R.a2)
  expect(other.owner_note).toBeNull() // neighbours untouched
  expect(other.dispute).toBeNull()
  staysOnStaging(seen)
  await ctx.close()
})

test('UNAUTHORISED (forged form, same apartment): owner A1 changes the hidden reading_id to owner A2\'s reading in both forms -> refused, DATABASE unchanged', async ({ browser }) => {
  const seen = []
  const { ctx, page } = await pageFor(browser, 'living.owner.a1', seen)
  await sql('update public.living_water_readings set dispute = null where id = $1', [R.a1]) // so the dispute form is shown again
  await openBill(page)
  await expect(page.getByRole('heading', { name: /This month.s reading/ })).toBeVisible({ timeout: 45000 })
  await forge(page, R.a2)
  await page.locator('input#note').fill('FORGED NOTE')
  await page.getByRole('button', { name: 'Save note' }).click()
  await expect(page.getByText(/not authorized/i)).toBeVisible({ timeout: 30000 })
  await forge(page, R.a2)
  await page.locator('textarea#reason').fill('FORGED DISPUTE')
  await page.getByRole('button', { name: 'Flag for review' }).click()
  await expect(page.getByText(/not authorized/i)).toBeVisible({ timeout: 30000 })
  const victim = await reading(R.a2)
  expect(victim.owner_note).toBeNull()
  expect(victim.dispute).toBeNull()
  staysOnStaging(seen)
  await ctx.close()
})

test('UNAUTHORISED (forged form, CROSS-APARTMENT): owner B1 points both forms at an apartment A reading -> refused, DATABASE unchanged', async ({ browser }) => {
  const seen = []
  const { ctx, page } = await pageFor(browser, 'living.owner.b1', seen)
  await openBill(page)
  await expect(page.getByRole('heading', { name: /This month.s reading/ })).toBeVisible({ timeout: 45000 })
  const a1Before = await reading(R.a1)
  await forge(page, R.a1)
  await page.locator('input#note').fill('CROSS-APARTMENT FORGED NOTE')
  await page.getByRole('button', { name: 'Save note' }).click()
  await expect(page.getByText(/not authorized/i)).toBeVisible({ timeout: 30000 })
  await forge(page, R.a1)
  await page.locator('textarea#reason').fill('CROSS-APARTMENT FORGED DISPUTE')
  await page.getByRole('button', { name: 'Flag for review' }).click()
  await expect(page.getByText(/not authorized/i)).toBeVisible({ timeout: 30000 })
  const a1After = await reading(R.a1)
  expect(a1After.owner_note).toBe(a1Before.owner_note)
  expect(JSON.stringify(a1After.dispute)).toBe(JSON.stringify(a1Before.dispute))
  staysOnStaging(seen)
  await ctx.close()
})

test('UNAUTHORISED (non-owner roles): the apartment admin and a Chess-only user get no owner forms and write nothing', async ({ browser }) => {
  const before = JSON.stringify([await reading(R.a1), await reading(R.a2), await reading(R.b1)])
  for (const handle of ['living.admin.a', 'chess.fresh']) {
    const seen = []
    const { ctx, page } = await pageFor(browser, handle, seen)
    await openBill(page)
    await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {})
    expect(await page.locator('input#note').count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Save note' }).count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Flag for review' }).count()).toBe(0)
    await ctx.close()
  }
  expect(JSON.stringify([await reading(R.a1), await reading(R.a2), await reading(R.b1)])).toBe(before)
})
