import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SupabaseClient } from '@supabase/supabase-js'
import { authenticateRequest, mapAuthError } from '../../src/platform/server/auth'
import { authorizeFlatRead, chooseManagementApartment, type MembershipRow } from '../../src/lib/living/api/access'
import { toDashboard, toLedgerResponse, toMe, toPaymentHistory } from '../../src/lib/living/api/mappers'
import type { Bill, MaintenanceMonth, Payment } from '../../src/lib/living/types'

const JWT = 'aaaa.bbbb.cccc'
type GetUser = (jwt?: string) => Promise<{ data: { user: { id: string; email: string } | null }; error: unknown }>
const fakeClient = (getUser: GetUser) => ({ auth: { getUser } }) as unknown as SupabaseClient
const req = (headers: Record<string, string> = {}) => new Request('https://x.test/api/v1/living/me', { headers })
function deps(bearerUser: GetUser, cookieUser?: GetUser) {
  const calls = { cookie: 0, bearerTokens: [] as string[] }
  return {
    calls,
    d: {
      cookieClient: async () => { calls.cookie++; return fakeClient(cookieUser ?? (async () => ({ data: { user: null }, error: { status: 400, name: 'AuthSessionMissingError', message: 'Auth session missing!' } }))) },
      bearerClient: (t: string) => { calls.bearerTokens.push(t); return fakeClient(bearerUser) },
    },
  }
}
const good: GetUser = async () => ({ data: { user: { id: 'user-1', email: 'a@example.test' } }, error: null })

test('bearer: a verified token yields the identity Supabase returns (not anything the client claimed)', async () => {
  const { d, calls } = deps(good)
  const r = await authenticateRequest(req({ authorization: `Bearer ${JWT}` }), d)
  assert.ok(r.ok && r.identity.userId === 'user-1' && r.identity.via === 'bearer')
  assert.deepEqual(calls.bearerTokens, [JWT]); assert.equal(calls.cookie, 0)
})
test('cookie: a signed-in session yields the identity; no cookie is 401 missing_credentials', async () => {
  const ok = await authenticateRequest(req(), deps(good, good).d)
  assert.ok(ok.ok && ok.identity.via === 'cookie')
  const none = await authenticateRequest(req(), deps(good).d)
  assert.ok(!none.ok && none.error.code === 'unauthenticated' && none.error.reason === 'missing_credentials')
})
test('malformed Authorization headers are refused WITHOUT calling the auth service, and the cookie is not used instead', async () => {
  for (const h of ['Basic abc', 'Bearer', 'Bearer ', 'bearer x', 'Bearer not-a-jwt', `Bearer ${JWT} extra`, `Bearer ${'a.'.repeat(3000)}b`, '']) {
    const { d, calls } = deps(good, good)
    const r = await authenticateRequest(req({ authorization: h }), d)
    assert.ok(!r.ok && r.error.code === 'unauthenticated' && r.error.reason === 'malformed_authorization', `header ${JSON.stringify(h.slice(0, 20))}`)
    assert.equal(calls.bearerTokens.length, 0); assert.equal(calls.cookie, 0)
  }
})
test('expired token: 401 token_expired (the client should refresh and retry)', async () => {
  const exp: GetUser = async () => ({ data: { user: null }, error: { status: 401, code: 'bad_jwt', message: 'invalid JWT: unable to parse or verify signature, token has invalid claims: token is expired' } })
  const r = await authenticateRequest(req({ authorization: `Bearer ${JWT}` }), deps(exp, good).d)
  assert.ok(!r.ok && r.error.code === 'unauthenticated' && r.error.reason === 'token_expired')
})
test('revoked or unknown session and a tampered signature: 401 token_invalid; the cookie never rescues a bad bearer', async () => {
  for (const e of [{ status: 403, code: 'session_not_found', message: 'Session from session_id claim in JWT does not exist' }, { status: 401, code: 'bad_jwt', message: 'invalid JWT: signature is invalid' }, { status: 403, code: 'user_not_found', message: 'User from sub claim in JWT does not exist' }]) {
    const { d, calls } = deps(async () => ({ data: { user: null }, error: e }), good)
    const r = await authenticateRequest(req({ authorization: `Bearer ${JWT}` }), d)
    assert.ok(!r.ok && r.error.reason === 'token_invalid' && r.error.code === 'unauthenticated')
    assert.equal(calls.cookie, 0)
  }
  const nouser = await authenticateRequest(req({ authorization: `Bearer ${JWT}` }), deps(async () => ({ data: { user: null }, error: null })).d)
  assert.ok(!nouser.ok && nouser.error.reason === 'token_invalid')
})
test('an auth-service outage is a 500, never "please sign in again"', async () => {
  for (const e of [{ status: 503, message: 'upstream' }, { name: 'AuthRetryableFetchError', status: 0, message: 'fetch failed' }, { message: 'network' }]) {
    const r = await authenticateRequest(req({ authorization: `Bearer ${JWT}` }), deps(async () => ({ data: { user: null }, error: e })).d)
    assert.ok(!r.ok && r.error.code === 'internal' && r.error.reason === 'auth_unavailable')
  }
  assert.equal(mapAuthError(null).code, 'internal')
})
test('error messages never echo the token', async () => {
  const r = await authenticateRequest(req({ authorization: `Bearer ${JWT}` }), deps(async () => ({ data: { user: null }, error: { status: 401, message: `bad ${JWT}` } })).d)
  assert.ok(!r.ok && !JSON.stringify(r.error).includes(JWT))
})

const U = 'user-1'
const A1 = '11111111-1111-4111-8111-111111111111', A2 = '22222222-2222-4222-8222-222222222222'
const F1 = 'f1111111-1111-4111-8111-111111111111', F2 = 'f2222222-2222-4222-8222-222222222222', F9 = 'f9999999-9999-4999-8999-999999999999'
const mem = (o: Partial<MembershipRow>): MembershipRow => ({ id: 'm', user_id: U, apartment_id: A1, flat_id: null, role: 'owner', ...o })

test('flat read: resident own flat yes; other flat in the same apartment 403; flat in another apartment 404; unknown 404; bad id 400', () => {
  const ms = [mem({ flat_id: F1 })]
  assert.ok(authorizeFlatRead(U, ms, F1, { id: F1, apartment_id: A1 }).ok)
  const other = authorizeFlatRead(U, ms, F2, { id: F2, apartment_id: A1 })
  assert.ok(!other.ok && other.error.code === 'forbidden' && other.error.reason === 'not_your_flat')
  const cross = authorizeFlatRead(U, ms, F9, { id: F9, apartment_id: A2 })
  assert.ok(!cross.ok && cross.error.code === 'not_found')
  const none = authorizeFlatRead(U, ms, F9, null)
  assert.ok(!none.ok && none.error.code === 'not_found')
  const bad = authorizeFlatRead(U, ms, "1' or '1'='1", null)
  assert.ok(!bad.ok && bad.error.code === 'validation_failed')
})
test('flat read: administrator or treasurer of the flat\'s apartment may read any flat there, but not in another apartment', () => {
  for (const role of ['admin', 'treasurer'] as const) {
    const ms = [mem({ role })]
    assert.ok(authorizeFlatRead(U, ms, F2, { id: F2, apartment_id: A1 }).ok)
    const cross = authorizeFlatRead(U, ms, F9, { id: F9, apartment_id: A2 })
    assert.ok(!cross.ok && cross.error.code === 'not_found')
  }
})
test('flat read: another user\'s membership rows never grant access', () => {
  const ms = [mem({ user_id: 'someone-else', role: 'admin' })]
  const r = authorizeFlatRead(U, ms, F1, { id: F1, apartment_id: A1 })
  assert.ok(!r.ok && r.error.code === 'not_found')
})
test('management apartment: one choice is automatic, several need a validated choice, a resident is 403, a stranger\'s apartment is 404', () => {
  assert.ok(chooseManagementApartment(U, [mem({ role: 'admin' })], null).ok)
  const many = [mem({ role: 'admin' }), mem({ apartment_id: A2, role: 'treasurer' })]
  const need = chooseManagementApartment(U, many, null)
  assert.ok(!need.ok && need.error.reason === 'apartment_required' && need.error.code === 'validation_failed')
  const pick = chooseManagementApartment(U, many, A2)
  assert.ok(pick.ok && pick.value.apartment_id === A2)
  const res = chooseManagementApartment(U, [mem({ role: 'owner' })], null)
  assert.ok(!res.ok && res.error.code === 'forbidden')
  const resExplicit = chooseManagementApartment(U, [mem({ role: 'owner' })], A1)
  assert.ok(!resExplicit.ok && resExplicit.error.code === 'forbidden')
  const stranger = chooseManagementApartment(U, [mem({ role: 'admin' })], A2)
  assert.ok(!stranger.ok && stranger.error.code === 'not_found')
  const junk = chooseManagementApartment(U, many, 'not-a-uuid')
  assert.ok(!junk.ok && junk.error.code === 'validation_failed')
})

const period = (o: Partial<MaintenanceMonth> = {}) => ({ id: 'p1', month: '2026-12-01', period_end: '2026-12-31', due_date: '2027-01-10', status: 'published', ...o }) as MaintenanceMonth
const bill = (o: Partial<Bill> = {}) => ({ total_due: 3450, balance_remaining: 1250, payment_status: 'partial', ...o }) as Bill
const pay = (o: Partial<Payment>) => ({ id: 'x', maintenance_month_id: 'p1', amount: 100, payment_date: '2026-12-01', method: 'upi', receipt_no: null, created_at: '2026-12-01T00:00:00Z', ...o }) as Payment

test('dashboard mapper: published period shows the server bill; draft period is "not billed"; credit is never a negative outstanding; system advance rows are not "last payment"', () => {
  const ps = [pay({ id: 'a', amount: 2200, payment_date: '2026-12-05' }), pay({ id: 'b', amount: 999, payment_date: '2026-12-09', method: 'advance' })]
  const d = toDashboard({ name: 'Demo' }, { id: 'f' }, period(), bill(), ps)
  assert.deepEqual([d.billStatus, d.outstanding, d.totalDue, d.lastPayment?.amount], ['partial', 1250, 3450, 2200])
  const draft = toDashboard({ name: 'Demo' }, { id: 'f' }, period({ status: 'draft' }), bill(), [])
  assert.deepEqual([draft.billStatus, draft.outstanding, draft.totalDue, draft.currentPeriod], ['not_billed', 0, 0, null])
  const credit = toDashboard({ name: 'Demo' }, { id: 'f' }, period(), bill({ balance_remaining: -300, payment_status: 'paid' }), [])
  assert.equal(credit.outstanding, 0)
  assert.equal(toDashboard({ name: 'D' }, { id: 'f' }, null, null, []).billStatus, 'not_billed')
})
test('ledger and payment mappers copy server numbers; payments newest first', () => {
  const l = toLedgerResponse('f', { openingBalance: 5, closingBalance: 7, transactions: [{ kind: 'opening', date: 'd', amount: 5, balance: 5 }] })
  assert.deepEqual([l.openingBalance, l.closingBalance, l.transactions.length], [5, 7, 1])
  const p = toPaymentHistory('f', [pay({ id: 'old', payment_date: '2026-11-01' }), pay({ id: 'new', payment_date: '2026-12-01' })])
  assert.deepEqual(p.payments.map((x) => x.id), ['new', 'old'])
})
test('me mapper lists only memberships whose apartment is visible, and nobody else\'s', () => {
  const me = toMe(U, [mem({ id: 'm1', flat_id: F1 }), mem({ id: 'm2', apartment_id: A2 }), mem({ id: 'm3', user_id: 'other' })], [{ id: A1, name: 'Demo' }], [{ id: F1, flat_no: '101', owner_name: null }])
  assert.deepEqual(me.memberships.map((m) => m.membershipId), ['m1'])
  assert.equal(me.memberships[0].flat?.flatNo, '101')
})

// ── hardening round: stable codes, origin protection for cookie writes, conflicting credentials ──
import { checkCookieWriteOrigin } from '../../src/platform/server/auth'

test('error CODES decide the answer: expired codes refresh, revoked/deleted/unknown codes are token_invalid; bad_jwt needs its message only to tell expiry from a bad signature', () => {
  for (const code of ['session_expired', 'token_expired']) assert.equal(mapAuthError({ status: 401, code, message: 'whatever' }).reason, 'token_expired')
  assert.equal(mapAuthError({ status: 403, code: 'bad_jwt', message: 'invalid JWT: token is expired' }).reason, 'token_expired')
  assert.equal(mapAuthError({ status: 403, code: 'bad_jwt', message: 'invalid JWT: signature is invalid' }).reason, 'token_invalid')
  for (const code of ['session_not_found', 'user_not_found', 'refresh_token_not_found', 'user_banned']) assert.equal(mapAuthError({ status: 403, code, message: 'expired' }).reason, 'token_invalid', code + ' stays invalid even if its text mentions expiry')
  assert.equal(mapAuthError({ status: 401, code: 'something_new', message: 'expired' }).reason, 'token_invalid', 'an unknown code fails closed, never as expired')
  assert.equal(mapAuthError({ status: 401, message: 'expired' }).reason, 'token_invalid', 'no code and no bad_jwt: message text alone is never trusted')
})
const post2 = (headers: Record<string, string>) => new Request('https://app.example.test/api/v1/living/maintenance/current/publish', { method: 'POST', headers })
test('cookie writes: same-origin passes; cross-site, foreign Origin, missing Origin and a malformed Origin are refused (403) before any cookie is read', async () => {
  assert.equal(checkCookieWriteOrigin(post2({ 'sec-fetch-site': 'same-origin', host: 'app.example.test' })), null)
  assert.equal(checkCookieWriteOrigin(post2({ origin: 'https://app.example.test', host: 'app.example.test' })), null)
  assert.equal(checkCookieWriteOrigin(post2({ origin: 'https://app.example.test', 'x-forwarded-host': 'app.example.test', host: 'internal:3000' })), null)
  for (const h of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site', origin: 'https://app.example.test' }, { origin: 'https://evil.test', host: 'app.example.test' }, { origin: 'null', host: 'app.example.test' }, { origin: 'not a url', host: 'app.example.test' }, { host: 'app.example.test' }] as Record<string, string>[]) {
    const e = checkCookieWriteOrigin(post2(h)); assert.ok(e && e.code === 'forbidden', JSON.stringify(h))
  }
  assert.equal(checkCookieWriteOrigin(new Request('https://app.example.test/api/v1/living/me', { method: 'GET' })), null, 'safe methods are never blocked')
  const { d, calls } = deps(good, good)
  const r = await authenticateRequest(post2({ origin: 'https://evil.test', host: 'app.example.test' }), d)
  assert.ok(!r.ok && r.error.code === 'forbidden' && r.error.reason === 'cross_origin'); assert.equal(calls.cookie, 0, 'the cookie client was never consulted')
})
test('bearer writes are exempt from the origin rule (a token is never attached by a browser on its own), and a bearer is never mixed with a cookie identity', async () => {
  const { d, calls } = deps(async () => ({ data: { user: { id: 'bearer-user', email: 'b@example.test' } }, error: null }), async () => ({ data: { user: { id: 'cookie-user', email: 'c@example.test' } }, error: null }))
  const r = await authenticateRequest(post2({ authorization: `Bearer ${JWT}`, origin: 'https://evil.test', host: 'app.example.test', cookie: 'sb-session=abc' }), d)
  assert.ok(r.ok && r.identity.userId === 'bearer-user' && r.identity.via === 'bearer'); assert.equal(calls.cookie, 0)
})
test('a deleted account (user_not_found) and a revoked session are 401 token_invalid', async () => {
  for (const e of [{ status: 403, code: 'user_not_found', message: 'User from sub claim in JWT does not exist' }, { status: 403, code: 'session_not_found', message: 'Session from session_id claim in JWT does not exist' }]) {
    const r = await authenticateRequest(req({ authorization: `Bearer ${JWT}` }), deps(async () => ({ data: { user: null }, error: e })).d)
    assert.ok(!r.ok && r.error.code === 'unauthenticated' && r.error.reason === 'token_invalid')
  }
})
