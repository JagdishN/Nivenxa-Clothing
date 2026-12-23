/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// CS-03 (19 Dec 2026): package 7n part B, on REAL local PostgreSQL with the whole release stack. EVERY client-callable function that looks a record up by its id is called
//   1. by a signed-in person of ANOTHER apartment, with the id of a record that exists and with an id that does not: the answers must be identical (and before 7n they were not);
//   2. by the administrator, the treasurer and a resident of the record's own apartment: code and message must be exactly what they were before 7n.
// The records are bare rows written past the constraints of a throwaway database, one in every table these functions read: only the ANSWERS are compared here. The functions'
// behaviour on real records is covered by the other database suites, which run with 7n installed. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-existence-answers-test.cjs [results.json]
const fs = require('fs'), path = require('path')
const { createDb, MIGRATIONS, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
if (manifest.verify().length) { console.error('the migration manifest does not verify: ' + manifest.verify().join('; ')); process.exit(3) }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 1500))) }
const SUP = path.join(__dirname, '..', '..', 'supabase'), readRepo = (f) => fs.readFileSync(path.join(SUP, f), 'utf8').replace(/\r/g, '')
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const PRE = ['migrations/20261203100000_d1_security_containment.sql', 'migrations/20261203110000_chess_ai_usage_controls.sql', 'proposed/20261203120000_living_nxp018_authorization_fix.sql',
  'proposed/20261205100000_living_nxp020_023_authorization_hardening.sql', 'proposed/20261208100000_living_recovery_atomic_publication.sql', 'proposed/20261209100000_living_legacy_privilege_hardening.sql']
const uid = (n) => `c5030000-0000-4000-8000-${String(n).padStart(12, '0')}`
const U = { admin: uid(1), treasurer: uid(2), resident: uid(3), outsider: uid(9) }
const REAL = 'c5030000-1111-4000-8000-000000000001', NONE = 'c5030000-2222-4000-8000-000000000002'
const S = async (sql, p = []) => (await c.query(sql, p)).rows
// the answer (code and message) of one call, rolled back
async function answer(user, call) {
  await c.query('begin'); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user])
  try { const r = await c.query(call); return 'OK ' + JSON.stringify(r.rows).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, (x) => (x === REAL || x === NONE ? 'ID' : 'new-id')) } catch (e) { return `${e.code} ${e.message}` } finally { await c.query('rollback') }
}
;(async () => {
  c = await createDb(BASE, 'nivenxa_existence_answers')
  try {
    await c.query('grant select, insert, update, delete on storage.objects to anon, authenticated')
    for (const f of PRE) await c.query(readRepo(f))
    for (const m of MIGRATIONS) await c.query(readMigration(m))
    const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7n')
    rec('the manifest has package 7n right after 7m', at > 0 && pk[at - 1].key === '7m', pk.slice(-4).map((p) => p.key))
    for (const p of pk.slice(0, at)) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
    for (const [k, id] of Object.entries(U)) await c.query('insert into auth.users (id, email) values ($1,$2)', [id, `${k}@example.invalid`])
    const create = async (u, n) => { await c.query('begin'); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [u]); const r = (await c.query(`select public.biz_create_apartment($1,'x','x','IN','2026-01-01') r`, [n])).rows[0].r; await c.query('commit'); return r.apartment_id }
    const A = await create(U.admin, 'Own'), B = await create(U.outsider, 'Other')
    for (const [k, role] of [['treasurer', 'treasurer'], ['resident', null]]) {
      const m = (await S(`insert into public.fnd_memberships (user_id, apartment_id, valid_during) values ($1,$2,daterange('2026-01-01', null, '[)')) returning id`, [U[k], A]))[0].id
      if (role) await c.query(`insert into public.fnd_management_roles (apartment_id, membership_id, role, valid_during) values ($1,$2,$3,daterange('2026-01-01', null, '[)'))`, [A, m, role])
    }
    rec('the outsider is an administrator elsewhere and has nothing to do with the record\'s apartment', (await S('select count(*)::int n from public.fnd_memberships where user_id = $1 and apartment_id = $2', [U.outsider, A]))[0].n === 0 && B !== A)

    // every client-callable function that answers "not found"
    const fns = await S(`select p.oid::regprocedure::text sig, p.proname, p.prosrc src, p.proargnames[1:p.pronargs]::text[] names, (select array_agg(format_type(t, null) order by o) from unnest(p.proargtypes::oid[]) with ordinality x(t, o)) types, p.pronargdefaults
      from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%') and p.prosrc ~ 'raise exception ''not found''' and has_function_privilege('authenticated', p.oid, 'EXECUTE') order by 1`)
    const LOOK = /from public\.(\w+)(?: \w+)? where (?:\w+\.)?id = (p_\w+)/
    const VARIANTS = { biz_meter_evidence_register: [{ p_kind: 'fault' }, { p_kind: 'replacement' }], biz_notification_mark: [{ p_source: 'notification' }] }
    const calls = [], tables = new Set(), noLookup = []
    for (const f of fns) for (const v of VARIANTS[f.proname] ?? [{}]) {
      const all = [...f.src.matchAll(new RegExp(LOOK, 'g'))], m = v.p_kind ? all.find((x) => new RegExp(v.p_kind).test(x[1])) : all[0]
      if (!m) { noLookup.push(f.sig); continue }
      const arg = (id) => `select public.${f.proname}(${f.names.map((n, i) => `${n} => ${n === m[2] ? `'${id}'` : v[n] ? `'${v[n]}'` : 'null'}::${f.types[i]}`).join(', ')})`
      for (const x of all) tables.add(x[1])
      calls.push({ sig: f.sig + (v.p_kind ? ` [${v.p_kind}]` : ''), real: arg(REAL), none: arg(NONE) })
    }
    rec(`${fns.length} client-callable functions answer "not found"; the ones without a lookup by id of their own look up only the caller's own review`, noLookup.every((s) => /biz_opening_review_|biz_set_category_active/.test(s)), noLookup)
    // one bare row per table, past the constraints (a throwaway database)
    for (const t of tables) {
      for (const k of await S(`select conname from pg_constraint where conrelid = ('public.' || $1)::regclass and contype in ('c', 'f', 'x')`, [t])) await c.query(`alter table public.${t} drop constraint "${k.conname}" cascade`)
      for (const a of await S(`select a.attname from pg_attribute a where a.attrelid = ('public.' || $1)::regclass and a.attnum > 0 and a.attnotnull and not a.attisdropped and a.attgenerated = '' and a.attidentity = '' and a.attname not in ('id')
        and not exists (select 1 from pg_index i where i.indrelid = a.attrelid and i.indisprimary and a.attnum = any (i.indkey))`, [t])) await c.query(`alter table public.${t} alter column "${a.attname}" drop not null`)
      await c.query('set session_replication_role = replica'); await c.query(`insert into public.${t} (id, apartment_id) values ($1, $2)`, [REAL, A]); await c.query('set session_replication_role = origin')
    }
    const run = async () => { const out = {}; for (const x of calls) out[x.sig] = { outReal: await answer(U.outsider, x.real), outNone: await answer(U.outsider, x.none), admin: await answer(U.admin, x.real), treasurer: await answer(U.treasurer, x.real), resident: await answer(U.resident, x.real), adminNone: await answer(U.admin, x.none) }; return out }
    const before = await run(), leak0 = Object.keys(before).filter((k) => before[k].outReal !== before[k].outNone)
    rec(`BEFORE 7n: ${leak0.length} of ${calls.length} calls answer an outsider differently for an existing and an unknown id (the defect is real)`, leak0.length > 100, leak0.length)
    const has = async (u, id) => answer(u, `select public.living_apartment_has_members('${id}') r`)
    await c.query(`insert into public.living_memberships (user_id, apartment_id, role) select $1, $2, 'admin' where not exists (select 1 from public.living_memberships where user_id = $1)`, [U.admin, A])
    const h0 = [await has(U.outsider, A), await has(U.outsider, NONE)]

    const pre = await S(readRepo('proposed/payment-lines-pre-check.sql')); rec('PRE-CHECK passes on the stack without 7n', pre[0].status === 'PASS', pre.filter((r) => r.status === 'FAIL'))
    await c.query(readMigration(pk[at].file))
    const ver = await S(readRepo('proposed/payment-lines-post-deploy-verification.sql')); rec('VERIFICATION passes after 7n', ver[0].status === 'PASS', ver.filter((r) => r.status === 'FAIL'))

    const after = await run(), leak1 = Object.keys(after).filter((k) => after[k].outReal !== after[k].outNone)
    rec(`AFTER 7n: none of the ${calls.length} calls lets an outsider tell an existing record from one that does not exist`, leak1.length === 0, leak1.map((k) => [k, after[k].outReal, after[k].outNone]))
    rec('AFTER 7n: the one answer is "not found" (PT404) wherever the record decides it', Object.values(after).filter((x) => x.outReal === 'PT404 not found').length >= 120, Object.entries(after).filter(([, x]) => x.outReal !== 'PT404 not found').map(([k, x]) => [k, x.outReal]))
    for (const who of ['admin', 'treasurer', 'resident', 'adminNone']) { const d = Object.keys(after).filter((k) => after[k][who] !== before[k][who]); rec(`the answers to ${who === 'adminNone' ? 'an administrator asking for an unknown id' : `the apartment's own ${who}`} are exactly what they were (${calls.length} calls)`, d.length === 0, d.map((k) => [k, before[k][who], after[k][who]])) }
    rec('a resident still learns that something is not allowed (not "not found") in the own apartment', Object.values(after).some((x) => /^42501/.test(x.resident)))
    const h1 = [await has(U.outsider, A), await has(U.outsider, NONE)]
    rec('living_apartment_has_members: before, a real and an unknown apartment were told apart; now both answer true', h0[0] !== h0[1] && h1[0] === h1[1] && /true/.test(h1[0]), { h0, h1 })
    // the author of a claim who has left keeps the precise answer
    await c.query('set session_replication_role = replica'); await c.query(`update public.biz_expenses set created_by = $1 where id = $2`, [U.outsider, REAL]); await c.query('set session_replication_role = origin')
    rec('the author of a claim keeps the precise answer even without a current membership', !/not found/.test(await answer(U.outsider, calls.find((x) => /^biz_update_expense_claim/.test(x.sig)).real)))
    // an earlier-system membership or an active opening reviewer is a connection; an expired or revoked reviewer is not
    const probe = calls.find((x) => /^biz_set_period_status/.test(x.sig)).real
    const asReviewer = async (st, exp) => { await c.query('set session_replication_role = replica'); await c.query('delete from public.biz_opening_reviewers'); for (const a of ['name', 'capacity', 'email', 'token_hash', 'batch_id', 'invited_by', 'expires_at', 'authorised_by', 'independence_confirmed', 'status']) await c.query(`alter table public.biz_opening_reviewers alter column ${a} drop not null`)
      for (const k of await S(`select conname from pg_constraint where conrelid = 'public.biz_opening_reviewers'::regclass and contype = 'c'`)) await c.query(`alter table public.biz_opening_reviewers drop constraint "${k.conname}"`)
      await c.query(`insert into public.biz_opening_reviewers (apartment_id, user_id, status, expires_at) values ($1,$2,$3, now() + $4::interval)`, [A, U.outsider, st, exp]); await c.query('set session_replication_role = origin'); return answer(U.outsider, probe) }
    const rv = [await asReviewer('active', '1 day'), await asReviewer('active', '-1 day'), await asReviewer('revoked', '1 day')]
    rec('an active opening reviewer gets "not allowed"; an expired or revoked one gets "not found"', /^42501/.test(rv[0]) && rv[1] === 'PT404 not found' && rv[2] === 'PT404 not found', rv)
    rec('the helper is not callable by signed-in or anonymous people', (await S(`select has_function_privilege('authenticated', 'public.fnd_i_known(uuid)', 'EXECUTE') a, has_function_privilege('anon', 'public.fnd_i_known(uuid)', 'EXECUTE') b`))[0].a === false && /^42501/.test(await answer(U.admin, `select public.fnd_i_known('${A}')`)))
    // the remaining client-callable functions that take an id (other than an apartment's): none may tell an outsider that a record exists
    const rest = (await S(`select p.oid::regprocedure::text sig, p.proname, p.proargnames[1:p.pronargs]::text[] names, (select array_agg(format_type(t, null) order by o) from unnest(p.proargtypes::oid[]) with ordinality x(t, o)) types
      from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%' or p.proname like 'living\\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE') and p.prorettype <> 'trigger'::regtype order by 1`))
      .filter((f) => !fns.some((x) => x.sig === f.sig) && f.types && f.types.some((t, i) => t === 'uuid' && !/apartment/.test(f.names[i])))
    const told = []
    for (const f of rest) for (const ap of [null, A, B]) { if (ap && !f.names.some((n) => /apartment/.test(n))) continue
      const mk = (id) => `select public.${f.proname}(${f.names.map((n, i) => `${n} => ${f.types[i] === 'uuid' ? (/apartment/.test(n) ? (ap ? `'${ap}'` : 'null') : `'${id}'`) : 'null'}::${f.types[i]}`).join(', ')})`
      const x = await answer(U.outsider, mk(REAL)), y = await answer(U.outsider, mk(NONE)); if (x !== y) told.push([f.sig, ap === A ? 'their apartment' : ap === B ? 'own apartment' : '', x, y]) }
    rec(`the other ${rest.length} client-callable functions that take an id give an outsider the same answer for an existing and an unknown one`, told.length === 0, told)
    let again = ''; try { await c.query(readMigration(pk[at].file)) } catch (e) { again = e.message; await c.query('rollback') }
    rec('installing it a second time is refused', /already installed/.test(again), again)
    if (process.argv[2]) fs.writeFileSync(process.argv[2].replace(/\.json$/, '') + '-answers.json', JSON.stringify({ before, after }, null, 1))
  } finally { await c.end() }
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ results }, null, 1))
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
