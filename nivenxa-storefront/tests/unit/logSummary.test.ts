import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summarise } from '../../scripts/ops/summarise-supabase-logs.cjs'

// Synthetic log rows in two plausible shapes. No real log data is used. The point: the summary never contains addresses or tokens.
const SECRET_IP = '203.0.113.77'
const SECRET_TOKEN = 'eyJSECRETTOKENVALUE'
const edge = (method: string, path: string, status: number, role: string, ts: string) => ({
  timestamp: ts,
  event_message: `${method} ${path}`,
  metadata: [{ request: [{ method, path, headers: [{ cf_connecting_ip: SECRET_IP, authorization: `Bearer ${SECRET_TOKEN}` }], sb: [{ jwt: [{ authorization: [{ payload: [{ role }] }] }] }] }], response: [{ status_code: status }] }],
})

test('counts requests by method, status and role and flags client-role writes to watched tables', () => {
  const rows = [
    edge('GET', '/rest/v1/chess_profiles?select=*', 200, 'anon', '2026-11-20T10:00:00Z'),
    edge('PATCH', '/rest/v1/chess_profiles?user_id=eq.x', 204, 'anon', '2026-11-21T10:00:00Z'),
    edge('POST', '/rest/v1/rpc/chess_ai_rate_limit_increment', 200, 'service_role', '2026-11-22T10:00:00Z'),
    edge('POST', '/rest/v1/rpc/chess_ai_rate_limit_increment', 200, 'anon', '2026-11-23T10:00:00Z'),
    edge('DELETE', '/rest/v1/puzzles?id=eq.1', 204, 'authenticated', '2026-11-24T10:00:00Z'),
    edge('GET', '/rest/v1/living_payments?select=*', 200, 'authenticated', '2026-11-25T10:00:00Z'),
  ]
  const s = summarise(rows)
  assert.equal(s.rows, 6)
  assert.equal(s.byMethod.GET, 2)
  assert.equal(s.byRole.anon, 3)
  assert.equal(s.first, '2026-11-20T10:00:00.000Z')
  assert.equal(s.last, '2026-11-25T10:00:00.000Z')
  const flagged = s.flagged.map((f: { request: string }) => f.request).sort()
  assert.deepEqual(flagged, ['DELETE puzzles role=authenticated status=204', 'PATCH chess_profiles role=anon status=204', 'POST chess_ai_rate_limit_increment role=anon status=200'])
  assert.ok(!flagged.some((f: string) => f.includes('service_role')), 'server-role calls are not flagged')
  assert.equal(s.distinctClients, 1)
})

test('the summary never contains an IP address, a token or a request line', () => {
  const s = JSON.stringify(summarise([edge('GET', '/rest/v1/chess_profiles', 200, 'anon', '2026-11-20T10:00:00Z')]))
  for (const secret of [SECRET_IP, SECRET_TOKEN, 'Bearer', 'select=']) assert.ok(!s.includes(secret), `leaked ${secret}`)
})

test('flat (already normalised) rows and unknown shapes are handled without throwing', () => {
  const s = summarise([{ method: 'GET', path: '/rest/v1/puzzles', status_code: 200, timestamp: 1767225600000000 }, { something: 'else' }, {}])
  assert.equal(s.rows, 3)
  assert.equal(s.byRole.unknown, 3)
})
