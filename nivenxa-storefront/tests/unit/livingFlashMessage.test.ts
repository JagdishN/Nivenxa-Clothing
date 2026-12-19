import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { FLASH_COOKIE, FLASH_HEADER } from '../../src/lib/living/flashNames'

// The result of an action ("Saved.", or why it was refused) travels in a one-time cookie. The proxy removes that cookie, and Next.js applies the removal to the same request, so the page must get
// the message another way; otherwise a refused change is never told to the person (found 20 Dec 2026, RE-17).
process.env.NEXT_PUBLIC_SUPABASE_URL = ''   // no session refresh here: nothing may be contacted
const MESSAGE = JSON.stringify({ kind: 'error', message: 'సేవ్ కాలేదు', id: 'x' })
async function pass(headers: Record<string, string>) {
  const { proxy } = await import('../../src/proxy')
  const res = await proxy(new NextRequest('http://localhost/living/water', { headers }))
  return { page: res.headers.get('x-middleware-request-' + FLASH_HEADER), listed: (res.headers.get('x-middleware-override-headers') ?? '').split(',').includes(FLASH_HEADER), cookie: res.headers.get('set-cookie') ?? '' }
}

test('the page gets the message although the cookie is removed, in any language', async () => {
  const r = await pass({ cookie: `${FLASH_COOKIE}=${encodeURIComponent(MESSAGE)}` })
  assert.ok(r.listed); assert.equal(decodeURIComponent(r.page ?? ''), MESSAGE)
  assert.match(r.cookie, new RegExp(`^${FLASH_COOKIE}=;.*Path=/living.*1970`))
})
test('a message header sent from outside is dropped; without a message nothing is handed over or removed', async () => {
  const forged = await pass({ [FLASH_HEADER]: encodeURIComponent(MESSAGE) }); assert.deepEqual([forged.page, forged.listed, forged.cookie], [null, false, ''])
  const none = await pass({ cookie: 'other=1' }); assert.deepEqual([none.page, none.cookie], [null, ''])
})
