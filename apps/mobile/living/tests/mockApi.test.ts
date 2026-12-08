import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ApiRequestError } from '@nivenxa/api-client'
import { createMockApi } from '../src/api/mockApi'

const code = (e: unknown) => (e instanceof ApiRequestError ? [e.error.code, e.status] : null)
test('signed out: every read is refused with 401 unauthenticated', async () => {
  const api = createMockApi(() => false, 0)
  for (const call of [() => api.me(), () => api.dashboard('f101'), () => api.ledger('f101'), () => api.payments('f101'), () => api.maintenance('f101'), () => api.water('f101')]) {
    await assert.rejects(call, (e) => { assert.deepEqual(code(e), ['unauthenticated', 401]); return true })
  }
})
test('signed in: own flats are readable; another apartment\'s flat is 403; an unknown flat is 404', async () => {
  const api = createMockApi(() => true, 0)
  assert.equal((await api.dashboard('f101')).flatId, 'f101')
  assert.equal((await api.ledger('f102')).closingBalance, -500)
  await assert.rejects(() => api.dashboard('f999'), (e) => { assert.deepEqual(code(e), ['forbidden', 403]); return true })
  await assert.rejects(() => api.ledger('nope'), (e) => { assert.deepEqual(code(e), ['not_found', 404]); return true })
})
test('demo ledger balances are internally consistent (each balance follows from the one before)', async () => {
  const l = await createMockApi(() => true, 0).ledger('f101')
  let bal = l.openingBalance
  for (const t of l.transactions.slice(1)) {
    bal = Math.round((bal + (t.kind === 'payment' ? -t.amount : t.amount)) * 100) / 100
    assert.equal(bal, t.balance)
  }
  assert.equal(bal, l.closingBalance)
})
