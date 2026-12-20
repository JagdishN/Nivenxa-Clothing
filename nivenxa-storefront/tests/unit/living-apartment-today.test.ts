import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { getApartmentToday, monthOf } from '../../src/lib/living/today'
import { getRelevantWaterMonth } from '../../src/lib/living/queries'
import type { MaintenanceMonth } from '../../src/lib/living/types'

const ROOT = join(__dirname, '../..')
const db = (answer: { data: unknown; error: unknown }, calls: unknown[] = []) => ({ rpc: async (fn: string, args: unknown) => { calls.push([fn, args]); return answer } }) as never

test('today is what the database answers for that apartment, whatever the clock or the zone of this computer', async () => {
  const calls: unknown[] = []
  assert.equal(await getApartmentToday(db({ data: '2027-01-01', error: null }, calls), 'a-1'), '2027-01-01')
  assert.deepEqual(calls, [['living_apartment_today', { p_apartment: 'a-1' }]])
  assert.equal(monthOf('2027-01-31'), '2027-01-01')
})
test('no day, no guess: a failed read, a refusal for a missing time zone and an empty answer all stop the action', async () => {
  for (const a of [{ data: null, error: { code: '22023', message: 'this apartment has no time zone yet' } }, { data: null, error: { code: 'PGRST202', message: 'no such function' } }, { data: null, error: null }, { data: 'soon', error: null }])
    await assert.rejects(getApartmentToday(db(a), 'a-1'), (e: Error) => e.name === 'LivingReadError' && !/time zone|no such/.test(e.message))
})
test('the water month follows the apartment day at the end of a period, month and year', () => {
  const p = { month: '2026-12-01', period_end: '2026-12-31' } as MaintenanceMonth, long = { month: '2026-12-01', period_end: '2027-01-14' } as MaintenanceMonth
  assert.equal(getRelevantWaterMonth(p, '2026-12-31'), '2026-12-01'); assert.equal(getRelevantWaterMonth(p, '2027-01-01'), '2026-12-01')
  assert.equal(getRelevantWaterMonth(long, '2026-12-31'), '2026-12-01'); assert.equal(getRelevantWaterMonth(long, '2027-01-01'), '2027-01-01'); assert.equal(getRelevantWaterMonth(long, '2027-01-15'), '2026-12-01')
  assert.equal(getRelevantWaterMonth(null, '2027-01-01'), '2027-01-01')
})

// ── nothing goes back to the UTC day ──
const files = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : /\.(ts|tsx)$/.test(e.name) ? [`${dir}/${e.name}`] : []))
test('no Living screen, action or route works out "today" from UTC, the server, the browser or a fixed offset', () => {
  const bad = /new Date\(\)\s*\.toISOString\(\)\s*\.slice\(0, ?(7|10)\)|Date\.now\(\) ?[+-] ?[^)]*3600[^)]*\)\s*\.toISOString|monthKeyFor\(new Date\(\)\)|new Date\(\)\.(toDateString|toLocaleDateString|getFullYear\(\).*getMonth|getMonth|getDate)\(/
  const hits = ['src/app/living', 'src/lib/living', 'src/app/api/living', 'src/app/api/v1/living'].flatMap(files).flatMap((f) => readFileSync(join(ROOT, f), 'utf8').split('\n').map((l, i) => [f, i + 1, l] as const).filter(([, , l]) => bad.test(l.replace(/\/\/.*$/, ''))))
  assert.deepEqual(hits.map(([f, n]) => `${f}:${n}`), [])
})
test('no package after 7q uses the UTC day again', () => {
  const m = JSON.parse(readFileSync(join(ROOT, 'supabase/proposed/migration-manifest.json'), 'utf8')) as { packages: { key: string; file: string }[] }
  const from = m.packages.findIndex((p) => p.key === '7q'); assert.ok(from > 0)
  for (const p of m.packages.slice(from + 1)) {
    const sql = readFileSync(join(ROOT, 'supabase/proposed', p.file), 'utf8').replace(/--.*$/gm, '')
    assert.ok(!/current_date|localtimestamp|(^|[^_])now\(\)\s*(::date| at time zone)/i.test(sql), p.file)
  }
})
