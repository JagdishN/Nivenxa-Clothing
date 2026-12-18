// Repository copy (CR-10, 18 Dec 2026) of tools/phaseg/lib.cjs from the report folder; the report-folder original is kept until this copy is verified.
// Phase G shared library (staging only). Genuine Supabase Auth through the real Living sign-in form in a real browser, HTTP calls to the locally running app
// with the browser's own session cookies, and a recorder of every synthetic record Phase G creates. Tokens, codes and cookies are never printed or written.
// Run only through the staging launcher: node scripts/ops/with-env.cjs .env.staging.local --purpose write -- node <script>
const REPO = (require('path').resolve(__dirname, '../../..').split(require('path').sep).join('/') + '/')
const fs = require('fs'), path = require('path')
const { chromium } = require(REPO + 'node_modules/playwright')
const { createClient } = require(REPO + 'node_modules/@supabase/supabase-js')
const env = process.env, STAGING = 'ynmqvpkkygbekowbodun'
if (env.NIVENXA_TARGET !== 'staging' || !String(env.SUPABASE_URL).includes(STAGING)) { console.error('staging only'); process.exit(3) }
const APP = env.PHASEG_APP || 'http://localhost:3104'
const EV = (env.PHASEG_EV || (() => { throw new Error('set PHASEG_EV to the evidence folder') })())
const DOMAIN = '@nivenxa-staging.test'
const adm = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
const A = 'a0000000-0000-0000-0000-00000000000a', B = 'b0000000-0000-0000-0000-00000000000b'
const FL = { a101: 'f1000000-0000-0000-0000-000000000101', a102: 'f1000000-0000-0000-0000-000000000102', a103: 'f1000000-0000-0000-0000-000000000103', a104: 'f1000000-0000-0000-0000-000000000104', b201: 'f2000000-0000-0000-0000-000000000201', b202: 'f2000000-0000-0000-0000-000000000202' }
const COOKIE = `sb-${STAGING}-auth-token`

// ── results and the register of everything created ──
function recorder(block) {
  const results = [], created = [], timings = []
  const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600) }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400))) }
  const made = (kind, id, note) => { created.push({ kind, id: String(id), note, at: new Date().toISOString() }) }
  const time = (what, ms, extra = {}) => timings.push({ what, ms: Math.round(ms), ...extra })
  const save = () => { const f = path.join(EV, `${block}-results.json`); fs.writeFileSync(f, JSON.stringify({ block, at: new Date().toISOString(), app: APP, passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results, created, timings }, null, 1)); fs.appendFileSync(path.join(EV, 'created-register.jsonl'), created.map((c) => JSON.stringify({ block, ...c })).join('\n') + (created.length ? '\n' : '')); return results.filter((r) => !r.ok).length }
  return { rec, made, time, save, results }
}

// ── synthetic accounts (no password, no email sent) ──
async function ensureAccount(handle, R) {
  const email = handle + DOMAIN
  const { data: list } = await adm.auth.admin.listUsers({ page: 1, perPage: 200 })
  const found = list.users.find((u) => u.email === email)
  if (found) return found.id
  const { data, error } = await adm.auth.admin.createUser({ email, email_confirm: true, user_metadata: { synthetic: true, purpose: 'Phase G staging integration test' } })
  if (error) throw new Error('createUser failed for a synthetic account: ' + error.message)
  if (R) R.made('auth_user', data.user.id, email + ' (synthetic, Phase G)')
  return data.user.id
}

// ── genuine browser sign-in through the Living sign-in form ──
// The form first asks Supabase to EMAIL a code (POST /auth/v1/otp). That one request is answered locally so no email is ever sent; the code comes from the
// admin link generator (which sends nothing) and is typed into the real form, so the browser itself performs Supabase's genuine verify step and receives the session.
let signIns = 0
// DEFECT PG-D1 (found 17 Dec 2026): staging Auth issues 8-digit email codes but the shared sign-in form has exactly 6 boxes (OTP_LENGTH = 6), so the form cannot
// complete a sign-in on staging. signInFormAttempt() records that path; signInBrowser() therefore obtains the session from Supabase's genuine verify endpoint
// (token-hash exchange through @supabase/ssr, the app's own cookie library) and places exactly those cookies in a real browser context.
async function signInBrowser(browser, handle, { viewport = { width: 1280, height: 900 }, lang = 'en', R } = {}) {
  const { createServerClient } = require(REPO + 'node_modules/@supabase/ssr')
  const t0 = Date.now()
  const { data, error } = await adm.auth.admin.generateLink({ type: 'magiclink', email: handle + DOMAIN })
  if (error) throw new Error('generateLink failed for a synthetic account')
  let jar = []
  const ssr = createServerClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, { cookies: { getAll: () => jar.map(({ name, value }) => ({ name, value })), setAll: (l) => { jar = l } } })
  const { error: e2 } = await ssr.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: 'magiclink' })
  if (e2) throw new Error('verifyOtp failed for a synthetic account: ' + e2.message)
  signIns++
  const ctx = await browser.newContext({ viewport })
  await ctx.addCookies(jar.filter((c) => c.value).map((c) => ({ name: c.name, value: c.value, url: APP, sameSite: 'Lax' })))
  if (lang !== 'en') await ctx.addCookies([{ name: 'nx_living_lang', value: lang, url: APP }])
  const page = await ctx.newPage()
  await page.goto(APP + '/living/home', { waitUntil: 'domcontentloaded', timeout: 120000 })
  const cookies = await ctx.cookies(APP)
  const hasSession = cookies.some((c) => (c.name === COOKIE || /^sb-[a-z]+-auth-token\.\d+$/.test(c.name)) && c.value)
  const ms = Date.now() - t0
  if (R) R.time('sign-in ' + handle, ms)
  return { ctx, page, handle, hasSession, intercepted: 0, url: page.url(), ms }
}
async function signInFormAttempt(browser, handle, { viewport = { width: 1280, height: 900 }, lang = 'en', R } = {}) {
  const ctx = await browser.newContext({ viewport, extraHTTPHeaders: {} })
  if (lang !== 'en') await ctx.addCookies([{ name: 'nx_living_lang', value: lang, url: APP }])
  let intercepted = 0
  await ctx.route('**/auth/v1/otp**', (route) => { if (route.request().method() === 'POST') { intercepted++; return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }) } return route.continue() })
  const page = await ctx.newPage()
  const t0 = Date.now()
  await page.goto(APP + '/living?auth=login', { waitUntil: 'domcontentloaded', timeout: 120000 })
  await page.locator('#living-otp-email').fill(handle + DOMAIN)
  await page.locator('#living-otp-email').press('Enter')
  await page.locator('#living-otp-label').waitFor({ timeout: 30000 })
  const { data, error } = await adm.auth.admin.generateLink({ type: 'magiclink', email: handle + DOMAIN })
  if (error) throw new Error('generateLink failed for a synthetic account')
  const code = data.properties.email_otp
  const boxes = await page.locator('[aria-labelledby="living-otp-label"] input, input[autocomplete="one-time-code"]').count()
  const verify = page.waitForResponse((r) => /\/auth\/v1\/verify/.test(r.url()), { timeout: 30000 }).catch(() => null)
  await page.locator('input[autocomplete="one-time-code"]').first().click(); await page.keyboard.type(code, { delay: 20 })
  signIns++
  const vr = await verify
  await page.waitForTimeout(3000)
  const alert = (await page.locator('[role=alert]').allInnerTexts().catch(() => [])).join(' ').trim()
  const cookies = await ctx.cookies(APP)
  const hasSession = cookies.some((c) => (c.name === COOKIE || /^sb-[a-z]+-auth-token\.\d+$/.test(c.name)) && c.value)
  const ms = Date.now() - t0
  if (R) R.time('form sign-in attempt ' + handle, ms)
  return { ctx, page, handle, hasSession, intercepted, url: page.url(), ms, codeLength: code.length, boxes, verifyStatus: vr ? vr.status() : null, alert }
}
const signInCount = () => signIns

// ── HTTP calls to the app with the context's own cookies (full stack: app route, PostgREST, Auth) ──
function api(ctx, { origin = true } = {}) {
  const headers = (key) => ({ 'content-type': 'application/json', ...(origin ? { origin: APP } : {}), ...(key ? { 'idempotency-key': key } : {}) })
  const call = async (method, p, body, key) => { const t0 = Date.now(); const r = await ctx.request.fetch(APP + p, { method, headers: headers(key), data: body === undefined ? undefined : JSON.stringify(body), failOnStatusCode: false, maxRedirects: 0, timeout: 120000 }); let j = null; try { j = await r.json() } catch { j = null } return { status: r.status(), ok: r.ok() && j && !j.error, data: j && j.data, error: j && j.error, ms: Date.now() - t0 } }
  const F = '/api/v1/living/finance'
  return {
    op: (apt, name, body, key) => call('POST', `${F}/apartments/${apt}/ops/${name}`, body, key),
    per: (pid, name, body = {}, key) => call('POST', `${F}/periods/${pid}/ops/${name}`, body, key),
    publish: (pid, key) => call('POST', `${F}/periods/${pid}/publish`, {}, key),
    expense: (apt, body) => call('POST', `${F}/apartments/${apt}/expenses`, body),
    exAct: (id, action, body = {}, key) => call('POST', `${F}/expenses/${id}/${action}`, body, key),
    view: (apt, name, q = '') => call('GET', `${F}/apartments/${apt}/${name}${q}`),
    contexts: () => call('GET', `${F}/contexts`),
    raw: call,
  }
}

// ── PostgREST directly with the user's genuine access token (the session the browser holds) ──
async function accessToken(ctx) {
  const c = (await ctx.cookies(APP)).filter((x) => x.name === COOKIE || x.name.startsWith(COOKIE + '.')).sort((a, b) => a.name.localeCompare(b.name))
  if (!c.length) return null
  const v = c.length === 1 ? c[0].value : c.map((x) => x.value).join('')
  const s = JSON.parse(Buffer.from(decodeURIComponent(v).replace(/^base64-/, ''), 'base64url').toString('utf8'))
  return s.access_token
}
function rest(token) {
  const h = { apikey: env.SUPABASE_PUBLISHABLE_KEY, ...(token ? { authorization: 'Bearer ' + token } : {}), 'content-type': 'application/json' }
  const go = async (method, p, body, extra = {}) => { const r = await fetch(env.SUPABASE_URL + p, { method, headers: { ...h, ...extra }, body: body === undefined ? undefined : JSON.stringify(body) }); const t = await r.text(); let j = null; try { j = JSON.parse(t) } catch { j = t } return { status: r.status, body: j, range: r.headers.get('content-range') } }
  return {
    select: (rel, q = 'select=*') => go('GET', `/rest/v1/${rel}?${q}`, undefined, { prefer: 'count=exact' }),
    insert: (rel, row) => go('POST', `/rest/v1/${rel}`, row, { prefer: 'return=minimal' }),
    update: (rel, q, row) => go('PATCH', `/rest/v1/${rel}?${q}`, row, { prefer: 'return=representation' }),
    del: (rel, q) => go('DELETE', `/rest/v1/${rel}?${q}`, undefined, { prefer: 'return=representation' }),
    rpc: (fn, args) => go('POST', `/rest/v1/rpc/${fn}`, args || {}),
    storage: (method, p, body, ct) => fetch(env.SUPABASE_URL + '/storage/v1/' + p, { method, headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, ...(token ? { authorization: 'Bearer ' + token } : {}), ...(ct ? { 'content-type': ct } : {}) }, body }),
  }
}

const launch = () => chromium.launch()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10) // Asia/Kolkata calendar date
const key = (s) => `phaseg-${s}-${Date.now().toString(36)}`
module.exports = { REPO, APP, EV, A, B, FL, COOKIE, DOMAIN, adm, recorder, ensureAccount, signInBrowser, signInFormAttempt, signInCount, api, accessToken, rest, launch, sleep, today, key }
