/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// NXP-020..023 authorisation CHARACTERISATION tests on REAL PostgreSQL, against the LIVE definitions (production-identical baseline).
// Purpose: confirm or refute, by test and not by static reading, that the four functions with NULL-unsafe guards cannot change state for a caller
// who is not entitled to. Nothing is fixed here: this records the current behaviour so a later hardening release has a regression baseline.
//   1. node scripts/staging/build-baseline-local.cjs --state production --out <any.json>
//   2. NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-siblings-authz-test.cjs [results.json]
// Synthetic data only; local PostgreSQL only; NOT Supabase Auth/PostgREST. The functions run as a non-superuser owner (stricter than superuser).
const fs = require('fs')
const path = require('path')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')

const BASE = process.env.NIVENXA_TEST_DATABASE_URL
const target = assertTestDatabaseTarget(BASE)
if (target.kind !== 'local') { console.error('These tests only run on a LOCAL PostgreSQL.'); process.exit(3) }
const TEMPLATE = 'nivenxa_baseline_production'
const outPath = process.argv[2] || path.join(require('os').tmpdir(), 'living-siblings-results.json')
const results = []; let fails = 0
const rec = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail || '') }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '   -> ' + String(detail).slice(0, 300))) }
const urlFor = (db) => { const u = new URL(BASE); u.pathname = '/' + db; return u.toString() }
const ID = (n) => `${n}0000000-0000-0000-0000-00000000000${n}`
const U = { ownerA1: ID(1), ownerA2: ID(2), adminA: ID(3), treasA: ID(4), adminB: ID(5), treasB: ID(6), ownerB: ID(7), nomember: ID(8), claimant: ID(9) }
const APT = { A: 'a0000000-0000-0000-0000-00000000000a', B: 'b0000000-0000-0000-0000-00000000000b' }
const FLAT = { A1: 'f1000000-0000-0000-0000-0000000000a1', A2: 'f2000000-0000-0000-0000-0000000000a2', A3: 'f4000000-0000-0000-0000-0000000000a3', B1: 'f3000000-0000-0000-0000-0000000000b1', B2: 'f5000000-0000-0000-0000-0000000000b2' }
const RD = { A1: 'c1000000-0000-0000-0000-0000000000a1', B1: 'c3000000-0000-0000-0000-0000000000b1' }
const CL = { A: 'd1000000-0000-0000-0000-0000000000a1', B: 'd2000000-0000-0000-0000-0000000000b1' }
const NIL = '00000000-0000-0000-0000-000000000000'

async function build() {
  const admin = new Client({ connectionString: BASE }); await admin.connect()
  await admin.query('drop database if exists sib_test with (force)'); await admin.query(`create database sib_test template ${TEMPLATE} encoding 'UTF8'`)
  await admin.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'd1_owner') then create role d1_owner nologin; end if; end $$`); await admin.end()
  const c = new Client({ connectionString: urlFor('sib_test') }); await c.connect(); await c.query(`set timezone = 'UTC'`)
  for (const id of Object.values(U)) await c.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${id}@sib.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1, 'A', 'x', 'x', 'JOINA', $3), ($2, 'B', 'x', 'x', 'JOINB', $4)`, [APT.A, APT.B, U.adminA, U.adminB])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$6,'A1'),($2,$6,'A2'),($3,$6,'A3'),($4,$7,'B1'),($5,$7,'B2')`, [FLAT.A1, FLAT.A2, FLAT.A3, FLAT.B1, FLAT.B2, APT.A, APT.B])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$8,'owner',$9),($2,$8,'owner',$10),($3,$8,'admin',null),($4,$8,'treasurer',null),($5,$11,'admin',null),($6,$11,'treasurer',null),($7,$11,'owner',$12)`, [U.ownerA1, U.ownerA2, U.adminA, U.treasA, U.adminB, U.treasB, U.ownerB, APT.A, FLAT.A1, FLAT.A2, APT.B, FLAT.B1])
  await c.query(`insert into public.living_water_readings (id, apartment_id, flat_id, month, dispute) values ($1,$3,$4,'2026-11-01', jsonb_build_object('status','open','reason','r')), ($2,$5,$6,'2026-11-01', jsonb_build_object('status','open','reason','r'))`, [RD.A1, RD.B1, APT.A, FLAT.A1, APT.B, FLAT.B1])
  await c.query(`insert into public.living_flat_claims (id, apartment_id, flat_id, requested_by) values ($1,$3,$4,$5), ($2,$6,$7,$5)`, [CL.A, CL.B, APT.A, FLAT.A3, U.claimant, APT.B, FLAT.B2])
  await c.query(`grant create, usage on schema public to d1_owner; grant usage on schema auth to d1_owner; grant execute on function auth.uid() to d1_owner;
    alter table public.living_water_readings owner to d1_owner; alter table public.living_memberships owner to d1_owner; alter table public.living_flats owner to d1_owner; alter table public.living_apartments owner to d1_owner; alter table public.living_flat_claims owner to d1_owner;
    alter function public.living_approve_claim(uuid) owner to d1_owner; alter function public.living_reject_claim(uuid) owner to d1_owner; alter function public.living_resolve_dispute(uuid, text, text) owner to d1_owner; alter function public.living_record_consent(text) owner to d1_owner;
    alter function public.living_owner_flat_id() owner to d1_owner; alter function public.living_my_role() owner to d1_owner; alter function public.living_my_apartment_id() owner to d1_owner;`)
  return c
}
const state = async (c) => JSON.stringify([(await c.query(`select id, status, decided_by from public.living_flat_claims order by id`)).rows, (await c.query(`select user_id, role, flat_id, consent_at is not null as consented, consent_policy_version from public.living_memberships order by user_id`)).rows, (await c.query(`select id, dispute from public.living_water_readings order by id`)).rows])
// One call as an API role inside a rolled-back transaction; returns whether the call raised and whether ANY state changed.
async function call(c, role, uid, sql) {
  await c.query('begin')
  try {
    const before = await state(c)
    await c.query(`set local role ${role}`); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid || '']); await c.query('savepoint s'); let err = null
    try { await c.query(sql) } catch (e) { err = e; await c.query('rollback to savepoint s') }
    await c.query('reset role'); const after = await state(c)
    return { raised: !!err, code: err && err.code, msg: err && err.message, changed: before !== after }
  } finally { await c.query('rollback') }
}
const CALLERS = [['anonymous', 'anon', ''], ['signed-in, no apartment', 'authenticated', U.nomember], ['owner A1', 'authenticated', U.ownerA1], ['owner B', 'authenticated', U.ownerB], ['admin A', 'authenticated', U.adminA], ['treasurer A', 'authenticated', U.treasA], ['admin B', 'authenticated', U.adminB], ['treasurer B', 'authenticated', U.treasB]]
const fnTests = {
  'NXP-020 living_approve_claim': { sql: (cl) => `select public.living_approve_claim('${cl}')`, args: [['claim in apartment A', CL.A], ['claim in apartment B', CL.B], ['non-existent claim', NIL]], allowed: (who, tl) => (who === 'admin A' && tl === 'claim in apartment A') || (who === 'admin B' && tl === 'claim in apartment B') },
  'NXP-021 living_reject_claim': { sql: (cl) => `select public.living_reject_claim('${cl}')`, args: [['claim in apartment A', CL.A], ['claim in apartment B', CL.B], ['non-existent claim', NIL]], allowed: (who, tl) => (who === 'admin A' && tl === 'claim in apartment A') || (who === 'admin B' && tl === 'claim in apartment B') },
  'NXP-022 living_resolve_dispute': { sql: (rd) => `select public.living_resolve_dispute('${rd}', 'resolved', 'checked')`, args: [['reading in apartment A', RD.A1], ['reading in apartment B', RD.B1], ['non-existent reading', NIL]], allowed: (who, tl) => ((who === 'admin A' || who === 'treasurer A') && tl === 'reading in apartment A') || ((who === 'admin B' || who === 'treasurer B') && tl === 'reading in apartment B') },
}
;(async () => {
  const c = await build(); const ver = (await c.query(`select split_part(version(), ' ', 2) v`)).rows[0].v; console.log(`PostgreSQL ${ver}`)
  let summary = []
  for (const [name, t] of Object.entries(fnTests)) {
    let unauthorisedChanges = [], wrongRefusals = []
    for (const [who, role, uid] of CALLERS) for (const [tl, id] of t.args) {
      const r = await call(c, role, uid, t.sql(id)); const allowed = t.allowed(who, tl)
      if (!allowed && r.changed) unauthorisedChanges.push(`${who} -> ${tl}`)
      if (allowed && !r.changed) wrongRefusals.push(`${who} -> ${tl}: ${r.msg}`)
    }
    summary.push([name, unauthorisedChanges.length, wrongRefusals.length])
    rec(`${name}: NO caller can change any state unless entitled (anonymous, unaffiliated, owners, treasurers, admins and cross-apartment admins/treasurers, 3 targets each = ${CALLERS.length * 3} combinations)`, unauthorisedChanges.length === 0, unauthorisedChanges.join('; '))
    rec(`${name}: the entitled callers still succeed (legitimate workflow preserved)`, wrongRefusals.length === 0, wrongRefusals.join('; '))
  }
  // NXP-023 living_record_consent: only the caller's OWN membership row may change
  const consentWho = []
  for (const [who, role, uid] of CALLERS) {
    await c.query('begin'); const before = JSON.parse(await state(c))[1]
    await c.query(`set local role ${role}`); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]); try { await c.query(`select public.living_record_consent('v-test')`) } catch { /* a refusal is fine: only state changes are asserted */ } await c.query('reset role')
    const after = JSON.parse(await state(c))[1]; await c.query('rollback')
    const changed = after.filter((a, i) => JSON.stringify(a) !== JSON.stringify(before[i])).map((a) => a.user_id)
    const expectChanged = before.some((b) => b.user_id === uid) ? [uid] : []
    if (JSON.stringify(changed) !== JSON.stringify(expectChanged)) consentWho.push(`${who}: changed ${JSON.stringify(changed)} expected ${JSON.stringify(expectChanged)}`)
  }
  rec('NXP-023 living_record_consent: each caller changes ONLY their own membership row; anonymous and unaffiliated callers change nothing', consentWho.length === 0, consentWho.join('; '))
  const anonExec = (await c.query(`select has_function_privilege('anon', 'public.living_approve_claim(uuid)', 'EXECUTE') a, has_function_privilege('anon', 'public.living_reject_claim(uuid)', 'EXECUTE') b, has_function_privilege('anon', 'public.living_resolve_dispute(uuid,text,text)', 'EXECUTE') d, has_function_privilege('anon', 'public.living_record_consent(text)', 'EXECUTE') e`)).rows[0]
  rec('baseline fact: all four functions ARE executable by anon (as in production), so the neutralising predicates above are the only protection', anonExec.a && anonExec.b && anonExec.d && anonExec.e, JSON.stringify(anonExec))
  // The finding stays open in any case: record the fragility explicitly
  rec('NXP-020..023 remain OPEN as hardening findings: guards are NULL-unsafe and rely on a second predicate (this test proves current behaviour only)', true)
  fs.writeFileSync(outPath, JSON.stringify({ ranAt: new Date().toISOString(), postgres: ver, note: 'Characterisation of the LIVE definitions on production-identical baseline; synthetic; not Supabase Auth/PostgREST.', summary, total: results.length, failures: fails, results }, null, 1))
  await c.end(); console.log(`\n${results.length - fails}/${results.length} passed, ${fails} failed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2) })
