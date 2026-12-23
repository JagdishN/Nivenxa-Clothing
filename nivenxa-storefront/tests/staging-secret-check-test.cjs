/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Tests for scripts/staging/secret-check.cjs with SYNTHETIC environments and a fake client: no network, no real credentials. node tests/staging-secret-check-test.cjs
const assert = require('assert')
const { STAGING_PROJECT_REF: S, checkIdentity, verify } = require('../scripts/staging/secret-check.cjs')
const PROD = 'pbntpdlvaikwmqagqnyi', OTHER = 'abcdefghijklmnopqrst'
const SECRET = 'synthetic-secret-value-for-tests-only' // secret-guard:allow synthetic test value
const good = () => ({ SUPABASE_URL: `https://${S}.supabase.co`, NEXT_PUBLIC_SUPABASE_URL: `https://${S}.supabase.co`, SUPABASE_JWKS_URL: `https://${S}.supabase.co/auth/v1/.well-known/jwks.json`, SUPABASE_host: 'aws-0-ap-south-1.pooler.supabase.com', SUPABASE_user: `postgres.${S}`, SUPABASE_SECRET_KEY: SECRET, SUPABASE_PUBLISHABLE_KEY: 'synthetic-publishable' })
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('PASS ' + name) }
const fake = (result, spy = {}) => () => ({ auth: { admin: { listUsers: async (a) => { spy.args = a; if (result instanceof Error) throw result; return result }, createUser: () => { throw new Error('write attempted') }, updateUserById: () => { throw new Error('write attempted') }, deleteUser: () => { throw new Error('write attempted') } } } })

;(async () => {
  await t('the exact staging environment is accepted', async () => assert.equal(checkIdentity(good()).ok, true))
  await t('a production API address, production database user, or production JWKS is refused', async () => {
    for (const k of ['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_JWKS_URL']) { const e = good(); e[k] = `https://${PROD}.supabase.co`; const r = checkIdentity(e); assert.ok(!r.ok && /PRODUCTION/.test(r.reason), k) }
    const e = good(); e.SUPABASE_user = `postgres.${PROD}`; assert.ok(!checkIdentity(e).ok)
  })
  await t('an unexpected (non-staging, non-production) project is refused, even when everything agrees', async () => {
    const e = good(); for (const k of ['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_JWKS_URL']) e[k] = e[k].replace(S, OTHER); e.SUPABASE_user = `postgres.${OTHER}`
    const r = checkIdentity(e); assert.ok(!r.ok && /not the expected staging/.test(r.reason))
  })
  await t('API and database naming different projects is refused', async () => { const e = good(); e.SUPABASE_user = `postgres.${OTHER}`; const r = checkIdentity(e); assert.ok(!r.ok && /different projects/.test(r.reason)) })
  await t('missing or unidentifiable configuration fails closed', async () => {
    for (const k of ['SUPABASE_URL', 'SUPABASE_SECRET_KEY']) { const e = good(); delete e[k]; assert.ok(!checkIdentity(e).ok, k) }
    const e = good(); e.SUPABASE_URL = 'https://example.com'; assert.ok(!checkIdentity(e).ok)
    const f = good(); delete f.SUPABASE_user; delete f.SUPABASE_host; assert.ok(!checkIdentity(f).ok)
    const g = good(); g.SUPABASE_SECRET_KEY = g.SUPABASE_PUBLISHABLE_KEY; assert.ok(!checkIdentity(g).ok)
  })
  await t('a non-https, look-alike host or extra path host is refused', async () => {
    for (const u of [`http://${S}.supabase.co`, `https://${S}.supabase.co.evil.example`, `https://evil.example/${S}.supabase.co`]) { const e = good(); e.SUPABASE_URL = u; assert.ok(!checkIdentity(e).ok, u) }
  })
  await t('identity failure never reaches the network (client is not even constructed)', async () => {
    let built = false; const e = good(); e.SUPABASE_URL = `https://${PROD}.supabase.co`
    const r = await verify(e, () => { built = true; return {} }); assert.ok(!r.ok && !built)
  })
  await t('success: one read-only listUsers call with page size 1, nothing written, result carries no secret or user data', async () => {
    const spy = {}; const r = await verify(good(), fake({ data: { users: [{ email: 'someone@example.invalid', id: 'x' }], total: 9 }, error: null }, spy))
    assert.ok(r.ok); assert.deepEqual(spy.args, { page: 1, perPage: 1 }); const out = JSON.stringify(r); assert.ok(!out.includes(SECRET) && !/someone@|total|users/.test(out))
  })
  await t('a rejected key is reported generically (no response body); other failures and exceptions fail closed', async () => {
    const r1 = await verify(good(), fake({ data: null, error: { status: 401, message: 'Invalid API key: ' + SECRET } })); assert.ok(!r1.ok && /rejected/.test(r1.reason) && !JSON.stringify(r1).includes(SECRET))
    const r2 = await verify(good(), fake({ data: null, error: { status: 500, message: 'boom ' + SECRET } })); assert.ok(!r2.ok && !JSON.stringify(r2).includes(SECRET))
    const r3 = await verify(good(), fake(new Error('connect ECONNREFUSED ' + SECRET))); assert.ok(!r3.ok && !JSON.stringify(r3).includes(SECRET))
  })
  console.log(`\n${n} passed`)
})().catch((e) => { console.error('FAIL', e.message); process.exit(1) })
