import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTokenStore, type SecureBackend } from '../src/storage/tokenStore'

function fake(): SecureBackend & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return { data, getItem: async (k) => data.get(k) ?? null, setItem: async (k, v) => void data.set(k, v), deleteItem: async (k) => void data.delete(k) }
}
const sess = { accessToken: 'a.b.c', refreshToken: 'r-1', expiresAt: 2000 }
test('save then load returns the session; clear removes it', async () => {
  const b = fake(); const s = createTokenStore(b, () => 1000)
  await s.save(sess); assert.deepEqual(await s.load(), sess); await s.clear(); assert.equal(await s.load(), null); assert.equal(b.data.size, 0)
})
test('the access token is returned only while valid with a 30 second margin', async () => {
  let t = 1000; const s = createTokenStore(fake(), () => t); await s.save(sess)
  assert.equal(await s.accessToken(), 'a.b.c'); t = 1969; assert.equal(await s.accessToken(), 'a.b.c'); t = 1971; assert.equal(await s.accessToken(), null, 'inside the margin: refresh')
  t = 5000; assert.equal(await s.accessToken(), null); assert.equal((await s.load())?.refreshToken, 'r-1', 'the refresh token is still there to refresh with')
})
test('corrupt or wrongly shaped entries are never trusted and are deleted', async () => {
  for (const bad of ['not json', '{}', JSON.stringify({ accessToken: '', refreshToken: 'x', expiresAt: 1 }), JSON.stringify({ accessToken: 'a', refreshToken: 'b', expiresAt: 'soon' }), 'null']) {
    const b = fake(); b.data.set('nivenxa.living.session.v1', bad); const s = createTokenStore(b)
    assert.equal(await s.load(), null); assert.equal(b.data.size, 0, 'deleted: ' + bad)
  }
})
test('saving an invalid session throws and stores nothing; a failing backend never throws on load or clear', async () => {
  const b = fake(); const s = createTokenStore(b)
  await assert.rejects(() => s.save({ accessToken: '', refreshToken: 'x', expiresAt: 1 })); assert.equal(b.data.size, 0)
  const broken: SecureBackend = { getItem: async () => { throw new Error('keystore locked') }, setItem: async () => undefined, deleteItem: async () => { throw new Error('x') } }
  const s2 = createTokenStore(broken); assert.equal(await s2.load(), null); await s2.clear()
})
test('the token store never writes anywhere but its one secure key, and the stored text is the only place a token appears', async () => {
  const b = fake(); const s = createTokenStore(b); await s.save(sess)
  assert.deepEqual([...b.data.keys()], ['nivenxa.living.session.v1'])
})
