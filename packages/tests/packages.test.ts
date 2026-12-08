import { test } from 'node:test'
import assert from 'node:assert/strict'
import { API_ERROR_CODES, httpStatusFor } from '@nivenxa/contracts'
import { bearerTokenFrom, isEmail, isIsoDate, isMoneyAmount, isOtpCode, isUuid } from '@nivenxa/validation'
import { LOCALES, createTranslator, messages, resolveLocale } from '@nivenxa/localisation'
import { accents, brand, contrastRatio, cssVariables, livingContrastPairs, livingContrastRestrictions, livingTheme, palette } from '@nivenxa/brand-tokens'
import { formatMoney } from '@nivenxa/formatting'
import { ApiRequestError, createApiClient, type FetchLike } from '@nivenxa/api-client'

test('every error code has an HTTP status and codes are unique', () => {
  assert.equal(new Set(API_ERROR_CODES).size, API_ERROR_CODES.length)
  for (const c of API_ERROR_CODES) assert.ok(httpStatusFor(c) >= 400)
  assert.equal(httpStatusFor('unauthenticated'), 401)
  assert.equal(httpStatusFor('forbidden'), 403)
})

test('validators accept valid and reject malformed input', () => {
  assert.ok(isUuid('3f2b8c1e-5a4d-4e7b-9c2a-1d6f0a8b7c3e')); assert.ok(!isUuid('not-a-uuid')); assert.ok(!isUuid(42))
  assert.ok(isEmail('a@b.co')); assert.ok(!isEmail('a@b')); assert.ok(!isEmail('a b@c.d'))
  assert.ok(isOtpCode('012345')); assert.ok(!isOtpCode('12345')); assert.ok(!isOtpCode('12345a'))
  assert.ok(isMoneyAmount(1234.5)); assert.ok(!isMoneyAmount(1.234)); assert.ok(!isMoneyAmount(-1)); assert.ok(!isMoneyAmount(NaN))
  assert.ok(isIsoDate('2026-12-08')); assert.ok(!isIsoDate('2026-13-40')); assert.ok(!isIsoDate('08/12/2026'))
  assert.equal(bearerTokenFrom('Bearer abc.def-ghi'), 'abc.def-ghi'); assert.equal(bearerTokenFrom('Basic abc'), null); assert.equal(bearerTokenFrom('Bearer'), null); assert.equal(bearerTokenFrom(null), null)
})

test('Telugu and Hindi define every English key with non-empty text, and keep placeholders-free parity', () => {
  const keys = Object.keys(messages.en)
  for (const l of LOCALES) {
    assert.deepEqual(Object.keys(messages[l]).sort(), [...keys].sort(), `${l} has the same keys as English`)
    for (const k of keys) assert.ok((messages[l] as Record<string, string>)[k].trim().length > 0, `${l}.${k} is empty`)
  }
  assert.notEqual(messages.te['nav.home'], messages.en['nav.home'])
  assert.notEqual(messages.hi['nav.home'], messages.en['nav.home'])
})

test('translator falls back to English for an empty string, and locale resolution defaults to English', () => {
  const broken = { ...messages.te, 'nav.home': '' }
  const orig = messages.te['nav.home']
  ;(messages.te as Record<string, string>)['nav.home'] = ''
  assert.equal(createTranslator('te')('nav.home'), messages.en['nav.home'])
  ;(messages.te as Record<string, string>)['nav.home'] = orig
  void broken
  assert.equal(resolveLocale('te-IN'), 'te'); assert.equal(resolveLocale('hi_IN'), 'hi'); assert.equal(resolveLocale('fr-FR'), 'en'); assert.equal(resolveLocale(null), 'en')
})

test('brand: text and button colours meet WCAG AA (4.5:1), touch target is 44', () => {
  assert.ok(contrastRatio(brand.color.textPrimary, brand.color.bgPrimary) >= 4.5)
  assert.ok(contrastRatio(brand.color.ctaText, brand.color.ctaForest) >= 4.5)
  assert.ok(contrastRatio(accents.living.ink, accents.living.paper) >= 4.5)
  assert.equal(brand.hit.minTarget, 44)
})

test('formatting: Indian grouping for rupees', () => {
  assert.match(formatMoney(1234567.5, 'INR', 'en-IN'), /12,34,567\.50/)
})

function jsonRes(status: number, body: unknown): Response { return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }) }

test('api client sends the bearer token, returns data, and maps error codes', async () => {
  const seen: Array<{ url: string; auth: string | null }> = []
  const fetchImpl = (async (url: string, init: RequestInit) => {
    seen.push({ url, auth: (init.headers as Record<string, string>).Authorization ?? null })
    return url.endsWith('/me') ? jsonRes(200, { data: { userId: 'u1', memberships: [] } }) : jsonRes(403, { error: { code: 'forbidden', message: 'no' } })
  }) as unknown as FetchLike
  const api = createApiClient({ baseUrl: 'https://x.test/', getAccessToken: () => 'tok', fetchImpl })
  assert.deepEqual(await api.me(), { userId: 'u1', memberships: [] })
  assert.equal(seen[0].auth, 'Bearer tok'); assert.equal(seen[0].url, 'https://x.test/api/v1/living/me')
  await assert.rejects(() => api.ledger('f 1'), (e: unknown) => e instanceof ApiRequestError && e.error.code === 'forbidden' && e.status === 403)
  assert.ok(seen[1].url.endsWith('/flats/f%201/ledger'), 'path segment is encoded')
})

test('api client refreshes once on 401 and does not loop', async () => {
  let calls = 0; let token = 'old'
  const fetchImpl = (async (_u: string, init: RequestInit) => {
    calls++
    const t = (init.headers as Record<string, string>).Authorization
    return t === 'Bearer new' ? jsonRes(200, { data: { userId: 'u', memberships: [] } }) : jsonRes(401, { error: { code: 'unauthenticated', message: 'expired' } })
  }) as unknown as FetchLike
  const ok = createApiClient({ baseUrl: 'https://x.test', getAccessToken: () => token, refreshAccessToken: async () => (token = 'new'), fetchImpl })
  assert.equal((await ok.me()).userId, 'u'); assert.equal(calls, 2)
  calls = 0
  const never = createApiClient({ baseUrl: 'https://x.test', getAccessToken: () => 'old', refreshAccessToken: async () => 'still-bad', fetchImpl })
  await assert.rejects(() => never.me(), (e: unknown) => e instanceof ApiRequestError && e.status === 401)
  assert.equal(calls, 2, 'one retry only')
  const none = createApiClient({ baseUrl: 'https://x.test', getAccessToken: () => 'old', refreshAccessToken: async () => null, fetchImpl })
  calls = 0
  await assert.rejects(() => none.me())
  assert.equal(calls, 1)
})

test('api client turns a non-JSON server failure into a stable internal error', async () => {
  const fetchImpl = (async () => new Response('<html>bad gateway</html>', { status: 502 })) as unknown as FetchLike
  const api = createApiClient({ baseUrl: 'https://x.test', getAccessToken: () => null, fetchImpl })
  await assert.rejects(() => api.me(), (e: unknown) => e instanceof ApiRequestError && e.error.code === 'internal' && e.status === 502)
})

test('brand palette: approved values are exact and web variables derive from the same definitions as the mobile theme', () => {
  assert.equal(palette.parent.deepJamun, '#4E2A3F'); assert.equal(palette.living.peacock, '#316977'); assert.equal(palette.living.peacockHover, '#26535E'); assert.equal(palette.living.deepPeacock, '#214650')
  assert.equal(palette.apps.chess, '#6B4A32'); assert.equal(palette.semantic.error, '#B42318'); assert.equal(palette.common.inputBorder, '#93858D')
  const v = cssVariables(); assert.equal(v['--nx-primary'], palette.living.peacock); assert.equal(v['--nx-text'], palette.parent.deepJamun); assert.equal(v['--nx-heading'], palette.living.deepPeacock); assert.equal(v['--nx-min-target'], '44px')
  assert.equal(livingTheme.minTarget, 44); assert.notEqual(livingTheme.text.toLowerCase(), '#000000')
})
test('brand contrast (WCAG 2.x): every Living text, status, hover, input-border and disabled combination meets its threshold', () => {
  for (const p of livingContrastPairs) assert.ok(contrastRatio(p.fg, p.bg) >= p.min, p.name + ' ' + contrastRatio(p.fg, p.bg).toFixed(2))
})
test('brand contrast restriction: success, warning and neutral text are below 4.5:1 on the warm background, so they are only allowed on white', () => {
  assert.equal(livingContrastRestrictions.length, 3)
  for (const p of livingContrastRestrictions) { assert.ok(contrastRatio(p.fg, p.bg) < p.min, p.name); assert.ok(contrastRatio(p.fg, palette.common.surface) >= 4.5, p.name + ' on white') }
})
