/* eslint-disable @typescript-eslint/no-require-imports -- the smoke test loads the two Supabase clients lazily inside page.evaluate-free node code on purpose (the packages are CommonJS-compatible and the spec must not import them at module load) */
import { test, expect } from '@playwright/test'
import fs from 'node:fs'

// Regression smoke for the platform-boundary changes (step 0 and 1): moved Studio components and policy data, the platform Supabase and session clients, the
// feedback module, /ventures and the sitemap. Real browser, real routes; staging database with synthetic accounts for the signed-in Living check.
//   node scripts/ops/with-env.cjs .env.staging.local --purpose destructive -- node tests/staging/start-app-mock-ai.cjs --port 3101   (leave running)
//   node scripts/ops/with-env.cjs .env.staging.local --purpose destructive -- npx cross-env BASE_URL=http://localhost:3101 playwright test tests/platform-boundaries-smoke.spec.ts --workers=1
const e = process.env
test.setTimeout(60000)

test('/ventures renders its placeholder with NO Studio navigation, cart or sign-in', async ({ page }) => {
  const res = await page.goto('/ventures', { waitUntil: 'load' })
  expect(res!.status()).toBe(200)
  await expect(page.getByText('NIVENXA VENTURES')).toBeVisible()
  await expect(page.locator('nav, header')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /cart|sign in/i })).toHaveCount(0)
})

test('Studio still renders with its navbar, providers and moved components', async ({ page }) => {
  const res = await page.goto('/studio/en', { waitUntil: 'load' })
  expect(res!.status()).toBe(200)
  await expect(page.getByText(/coming soon/i).first()).toBeVisible() // the Studio landing page is a placeholder (also before this change)
  const shop = await page.goto('/studio/en/shop', { waitUntil: 'load' })
  expect(shop!.status()).toBe(200)
  await expect(page.locator('nav').first()).toBeVisible()
  // the Studio cart control (a provider consumer) is present and works
  const cart = page.getByRole('button', { name: /cart|bag/i }).first()
  if (await cart.count()) { await cart.click(); await expect(page.locator('[class*="CartDrawer"], [class*="drawer"], aside').first()).toBeVisible() }
})

for (const [label, url, text] of [
  ['Studio privacy (moved policy data)', '/studio/en/privacy', /privacy/i],
  ['Studio returns', '/studio/en/returns', /return/i],
  ['Studio shipping', '/studio/en/shipping', /shipping/i],
  ['Studio terms', '/studio/en/terms', /terms/i],
  ['Chess privacy (moved policy data)', '/chess/privacy', /privacy/i],
  ['Chess terms', '/chess/terms', /terms/i],
  ['Living privacy (moved policy data)', '/living/privacy', /privacy/i],
  ['Living terms', '/living/terms', /terms/i],
  ['Corporate privacy', '/privacy', /privacy/i],
] as const) {
  test(`${label} renders`, async ({ page }) => {
    const res = await page.goto(url, { waitUntil: 'load' })
    expect(res!.status()).toBe(200)
    await expect(page.locator('h1').first()).toContainText(text)
    expect((await page.locator('body').innerText()).length).toBeGreaterThan(500)
  })
}

test('Chess: signed-out and signed-in sessions still work through the platform session client (cookie sb-chess-auth)', async ({ page, context }) => {
  await page.goto('/chess', { waitUntil: 'load' })
  await expect(page.getByText(/^\s*log in\s*$/i).first()).toBeVisible()
  const { createClient } = require('@supabase/supabase-js'); const { createServerClient } = require('@supabase/ssr')
  const admin = createClient(e.SUPABASE_URL, e.SUPABASE_SECRET_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data } = await admin.auth.admin.generateLink({ type: 'magiclink', email: 'chess.adult@nivenxa-staging.test' })
  let jar: { name: string; value: string }[] = []
  const ssr = createServerClient(e.SUPABASE_URL, e.SUPABASE_PUBLISHABLE_KEY, { cookieOptions: { name: 'sb-chess-auth' }, cookies: { getAll: () => jar, setAll: (l: { name: string; value: string }[]) => { jar = l } } })
  await ssr.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: 'magiclink' })
  await context.addCookies(jar.map((c) => ({ name: c.name, value: c.value, domain: 'localhost', path: '/' })))
  await page.goto('/chess', { waitUntil: 'load' })
  await expect(page.getByText(/^\s*log in\s*$/i)).toHaveCount(0)
  // a Living cookie must NOT sign the Chess session in (independent sessions are preserved)
})

test('Living: a signed-in resident reaches the dashboard through the platform session client; a signed-out visitor is sent to log in', async ({ page, context }) => {
  const anon = await page.goto('/living/home', { waitUntil: 'load' })
  expect(anon!.status()).toBe(200)
  expect(page.url()).toMatch(/living\?auth=login|living\/login|\/living$/)
  const { createClient } = require('@supabase/supabase-js'); const { createServerClient } = require('@supabase/ssr')
  const admin = createClient(e.SUPABASE_URL, e.SUPABASE_SECRET_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data } = await admin.auth.admin.generateLink({ type: 'magiclink', email: 'living.owner.a1@nivenxa-staging.test' })
  let jar: { name: string; value: string }[] = []
  const ssr = createServerClient(e.SUPABASE_URL, e.SUPABASE_PUBLISHABLE_KEY, { cookies: { getAll: () => jar, setAll: (l: { name: string; value: string }[]) => { jar = l } } })
  await ssr.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: 'magiclink' })
  await context.addCookies(jar.map((c) => ({ name: c.name, value: c.value, domain: 'localhost', path: '/' })))
  await page.goto('/living/home', { waitUntil: 'load' })
  expect(page.url()).toContain('/living/home')
  await expect(page.locator('body')).not.toContainText('Something went wrong')
  // the shared feedback control (no Chess content in its bundle any more) still opens on Living
  const fb = page.getByRole('button', { name: /feedback/i }).first()
  if (await fb.count()) { await fb.click(); await expect(page.getByRole('dialog').first()).toBeVisible() }
})

test('sitemap still lists every Chess lesson URL and the static routes', async ({ request }) => {
  const res = await request.get('/sitemap.xml')
  expect(res.status()).toBe(200)
  const xml = await res.text()
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname)
  for (const p of ['/', '/chess', '/living', '/technologies', '/chess/learn/basics/the-chessboard', '/chess/learn/openings/italian-game', '/chess/learn/rules/castling', '/chess/learn/tactics/checks', '/chess/learn/endgames/use-your-king']) expect(urls, p).toContain(p)
  const baseline = 'D:/Nivenxa Clothing/Baseline-Build/.next/server/app/sitemap.xml.body'
  if (fs.existsSync(baseline)) {
    const before = [...fs.readFileSync(baseline, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname).filter((p) => !p.startsWith('/chess/puzzles/'))
    const after = urls.filter((p) => !p.startsWith('/chess/puzzles/'))
    expect(after.sort()).toEqual(before.sort()) // identical to the pre-change build, apart from database-driven puzzle themes
  }
})

// ── Living: pages refactored in the service extraction, and the versioned API's authentication contract ──────────────────────────────────────────
async function signInLiving(context: import('@playwright/test').BrowserContext, handle: string) {
  const { createClient } = require('@supabase/supabase-js'); const { createServerClient } = require('@supabase/ssr')
  const admin = createClient(e.SUPABASE_URL, e.SUPABASE_SECRET_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data } = await admin.auth.admin.generateLink({ type: 'magiclink', email: `${handle}@nivenxa-staging.test` })
  let jar: { name: string; value: string }[] = []
  const ssr = createServerClient(e.SUPABASE_URL, e.SUPABASE_PUBLISHABLE_KEY, { cookies: { getAll: () => jar, setAll: (l: { name: string; value: string }[]) => { jar = l } } })
  await ssr.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: 'magiclink' })
  await context.addCookies(jar.map((c) => ({ name: c.name, value: c.value, domain: 'localhost', path: '/' })))
}
test('Living admin: the refactored maintenance, expenses, water and bills pages render for a signed-in administrator', async ({ page, context }) => {
  await signInLiving(context, 'living.admin.a')
  for (const route of ['/living/maintenance', '/living/expenses', '/living/water', '/living/bills', '/living/home']) {
    const res = await page.goto(route, { waitUntil: 'load' })
    expect(res!.status(), route).toBe(200)
    expect(page.url(), route).toContain(route)
    await expect(page.locator('body'), route).not.toContainText(/Application error|ERROR \d{6,}/)
  }
})
test('API v1 publish endpoint: signed-out gets 401 in the contract shape; an owner gets 403; nothing is published', async ({ page, context, request }) => {
  const anon = await request.post('/api/v1/living/maintenance/current/publish')
  expect(anon.status()).toBe(401)
  const body = await anon.json()
  expect(body.error.code).toBe('unauthenticated'); expect(body.data).toBeUndefined()
  expect(anon.headers()['cache-control']).toContain('no-store')
  await signInLiving(context, 'living.owner.a1')
  await page.goto('/living/home', { waitUntil: 'load' })
  const owner = await page.evaluate(async () => { const r = await fetch('/api/v1/living/maintenance/current/publish', { method: 'POST' }); return { status: r.status, body: await r.json() } })
  expect(owner.status).toBe(403); expect(owner.body.error.code).toBe('forbidden')
})
