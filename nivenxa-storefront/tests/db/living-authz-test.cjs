/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// NXP-018: role-by-role test of living_raise_dispute and living_set_reading_note, BEFORE (live definitions) and AFTER the proposed fix.
// Run: npm run test:db:living   (PGlite in memory, synthetic data only; same limits as d1-db-test.cjs: not Supabase Auth, not PostgREST, one connection)
const fs = require('fs')
const path = require('path')
const { PGlite } = require('@electric-sql/pglite')

const repo = path.resolve(__dirname, '..', '..')
const LIVE = fs.readFileSync(path.join(__dirname, 'fixtures', 'living-live-functions.sql'), 'utf8')
const FIX = fs.readFileSync(path.join(repo, 'supabase', 'proposed', '20261203120000_living_nxp018_authorization_fix.sql'), 'utf8')
const outPath = process.argv[2] || path.join(require('os').tmpdir(), 'living-authz-results.json')

const results = []
let fails = 0
const rec = (n, ok, d) => { results.push({ name: n, ok, detail: d || '' }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  -> ' + d)) }

const APT_A = 'aaaaaaaa-0000-0000-0000-00000000000a', APT_B = 'bbbbbbbb-0000-0000-0000-00000000000b'
const U = { ownerA1: 'c1000000-0000-0000-0000-000000000001', ownerA2: 'c2000000-0000-0000-0000-000000000002', adminA: 'd1000000-0000-0000-0000-00000000000d', treasA: 'd2000000-0000-0000-0000-00000000000e', adminB: 'e1000000-0000-0000-0000-00000000000e', treasB: 'e2000000-0000-0000-0000-00000000000f', ownerB: 'e3000000-0000-0000-0000-000000000003' }
const F = { a1: '10000000-0000-0000-0000-000000000001', a2: '10000000-0000-0000-0000-000000000002', b1: '10000000-0000-0000-0000-0000000000b1' }
const R = { a1: '20000000-0000-0000-0000-000000000001', a2: '20000000-0000-0000-0000-000000000002', b1: '20000000-0000-0000-0000-0000000000b1' }

;(async () => {
  const db = new PGlite()
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema public, auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create table public.living_memberships (user_id uuid, apartment_id uuid, role text, flat_id uuid);
    create table public.living_water_readings (id uuid primary key, apartment_id uuid, flat_id uuid, month text, current_reading numeric, owner_note text, dispute jsonb, updated_at timestamptz);
    set check_function_bodies = off;`)
  for (const u of Object.values(U)) await db.exec(`insert into auth.users values ('${u}')`)
  await db.exec(`insert into public.living_memberships values
    ('${U.ownerA1}','${APT_A}','owner','${F.a1}'), ('${U.ownerA2}','${APT_A}','owner','${F.a2}'), ('${U.adminA}','${APT_A}','admin',null), ('${U.treasA}','${APT_A}','treasurer',null),
    ('${U.adminB}','${APT_B}','admin',null), ('${U.treasB}','${APT_B}','treasurer',null), ('${U.ownerB}','${APT_B}','owner','${F.b1}');
    insert into public.living_water_readings values ('${R.a1}','${APT_A}','${F.a1}','2026-11',1200.5,'orig-a1',null,now()), ('${R.a2}','${APT_A}','${F.a2}','2026-11',980.0,'orig-a2',null,now()), ('${R.b1}','${APT_B}','${F.b1}','2026-11',500.0,'orig-b1',null,now());`)
  await db.exec(LIVE)

  const as = async (role, uid, sql) => { await db.exec(`select set_config('request.jwt.claim.sub','${uid || ''}',false); set role ${role};`); try { await db.query(sql); return { ok: true } } catch (e) { return { ok: false, error: String(e.message) } } finally { await db.exec('reset role;') } }
  const reset = () => db.exec(`update public.living_water_readings set owner_note = 'orig-' || case id when '${R.a1}' then 'a1' when '${R.a2}' then 'a2' else 'b1' end, dispute = null`)
  const row = async (id) => (await db.query(`select owner_note, dispute, current_reading, month, flat_id, apartment_id from public.living_water_readings where id='${id}'`)).rows[0]

  const callers = [
    ['anonymous', 'anon', null], ['owner of flat A1 (resident)', 'authenticated', U.ownerA1], ['owner of flat A2 (resident)', 'authenticated', U.ownerA2], ['admin of apartment A', 'authenticated', U.adminA], ['treasurer of apartment A', 'authenticated', U.treasA],
    ['admin of apartment B (other apartment)', 'authenticated', U.adminB], ['treasurer of apartment B (other apartment)', 'authenticated', U.treasB], ['owner in apartment B (other apartment)', 'authenticated', U.ownerB],
  ]
  // Targets: reading of flat A1 (the legitimate owner is ownerA1)
  const matrix = []
  async function run(phase) {
    for (const [label, role, uid] of callers) {
      for (const [fn, sql, field] of [['set_reading_note', `select public.living_set_reading_note('${R.a1}', 'ATTACK-${label.length}')`, 'owner_note'], ['raise_dispute', `select public.living_raise_dispute('${R.a1}', 'attack reason')`, 'dispute']]) {
        await reset()
        const r = await as(role, uid, sql)
        const after = await row(R.a1)
        const changed = field === 'owner_note' ? after.owner_note !== 'orig-a1' : after.dispute !== null
        const other = await row(R.a2); const otherB = await row(R.b1)
        const readingsIntact = Number(after.current_reading) === 1200.5 && Number(other.current_reading) === 980 && Number(otherB.current_reading) === 500 && after.month === '2026-11' && after.flat_id === F.a1 && after.apartment_id === APT_A
        matrix.push({ phase, caller: label, fn, wrote: changed, error: r.ok ? null : r.error.slice(0, 60), readingsIntact })
        const legit = label.startsWith('owner of flat A1')
        if (phase === 'AFTER') rec(`AFTER ${label}: ${fn} on flat A1's reading ${legit ? 'is allowed (the legitimate owner)' : 'is refused'}`, legit ? changed : !changed, JSON.stringify(r))
        rec(`${phase} ${label}: ${fn} never changes readings, months, flats, apartments or charges (current_reading intact)`, readingsIntact)
      }
    }
  }
  console.log('--- BEFORE: live definitions')
  await run('BEFORE')
  const bypass = matrix.filter((m) => m.phase === 'BEFORE' && m.wrote && !m.caller.startsWith('owner of flat A1')).map((m) => m.caller + ' / ' + m.fn)
  console.log('BEFORE: callers who changed a record they were not entitled to:', bypass.length)
  rec('BEFORE (live): the bypass is reproduced for anonymous callers and for admins/treasurers (incl. other apartments); owners of other flats are already refused', bypass.some((x) => x.startsWith('anonymous')) && bypass.some((x) => x.startsWith('admin of apartment B')) && !bypass.some((x) => x.startsWith('owner of flat A2')) && !bypass.some((x) => x.startsWith('owner in apartment B')))

  console.log('--- AFTER: proposed fix')
  await db.exec(FIX); rec('proposed NXP-018 fix applies cleanly (incl. its own assertions)', true)
  await db.exec(FIX); rec('proposed NXP-018 fix is idempotent', true)
  await run('AFTER')
  // owner can still do the legitimate thing and the data is what they wrote
  await reset()
  let r = await as('authenticated', U.ownerA1, `select public.living_set_reading_note('${R.a1}', 'my note')`); rec('LEGITIMATE after fix: the flat owner can write their own note', r.ok && (await row(R.a1)).owner_note === 'my note', JSON.stringify(r))
  r = await as('authenticated', U.ownerA1, `select public.living_raise_dispute('${R.a1}', 'meter looks wrong')`); const d = (await row(R.a1)).dispute
  rec('LEGITIMATE after fix: the flat owner can raise a dispute on their own reading', r.ok && d && d.status === 'open' && d.reason === 'meter looks wrong', JSON.stringify(r))
  r = await as('authenticated', U.adminA, `select public.living_resolve_dispute('${R.a1}', 'resolved', 'checked')`); rec('LEGITIMATE after fix: the apartment admin can still resolve the dispute (function untouched by this fix)', r.ok && (await row(R.a1)).dispute.status === 'resolved', JSON.stringify(r))
  r = await as('authenticated', U.treasA, `select public.living_resolve_dispute('${R.a1}', 'reviewed', 'ok')`); rec('LEGITIMATE after fix: the treasurer can still resolve a dispute in their apartment', r.ok, JSON.stringify(r))
  r = await as('authenticated', U.adminB, `select public.living_resolve_dispute('${R.a1}', 'open', 'x')`); rec('unchanged by this fix: an admin of another apartment cannot resolve it (refused by the existing check)', !r.ok && /not found/.test(r.error), JSON.stringify(r))
  r = await as('authenticated', U.ownerA1, `select public.living_my_role()`); rec('RLS helper functions still work for signed-in users', r.ok)
  r = await as('anon', null, `select public.living_my_role()`); rec('RLS helper functions remain executable by anon (policies keep returning no rows instead of an error)', r.ok)
  fs.writeFileSync(outPath, JSON.stringify({ ranAt: new Date().toISOString(), total: results.length, failures: fails, matrix, results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed, ${fails} failed`)
  process.exitCode = fails ? 1 : 0
})().catch((e) => { console.error('HARNESS ERROR', e); process.exitCode = 2 })
