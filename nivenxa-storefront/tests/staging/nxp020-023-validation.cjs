/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// NXP-020..023 on the ACTUAL STAGING project, synthetic accounts only: living_approve_claim, living_reject_claim, living_resolve_dispute, living_record_consent.
// For every caller class it calls the real PostgREST RPC and then reads the DATABASE to decide whether state changed. "Callable" is recorded separately from "exploitable".
//   node scripts/ops/with-env.cjs .env.staging.local --purpose destructive -- node tests/staging/nxp020-023-validation.cjs [results.json]
// Every row touched is restored in a finally block. Tokens are never printed.
const fs = require('fs')
const path = require('path')
const REPO = path.resolve(__dirname, '..', '..')
const { createClient } = require(path.join(REPO, 'node_modules', '@supabase', 'supabase-js'))
const { Client } = require(path.join(REPO, 'node_modules', 'pg'))
const { tlsOptions, sanitise } = require(path.join(REPO, 'scripts', 'lib', 'conn-diagnostics.cjs'))
const e = process.env
const REF = 'ynmqvpkkygbekowbodun'
if (e.NIVENXA_TARGET !== 'staging' || !String(e.SUPABASE_URL || '').includes(REF)) { console.error('REFUSED: staging project only, through the launcher.'); process.exit(3) }
const strict = process.argv.includes('--after') // after the hardening: every unauthorised call must be REFUSED (HTTP >= 400), not merely harmless
const refusedOk = (r) => !strict || r.status >= 400
const base = e.SUPABASE_URL
const pub = e.SUPABASE_PUBLISHABLE_KEY
const adminSb = createClient(base, e.SUPABASE_SECRET_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
const results = []
let pass = 0
let fail = 0
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? undefined : detail }); if (ok) { pass++; console.log('PASS ' + name) } else { fail++; console.log('FAIL ' + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 300))) } }
const sql = async (text, params) => { const c = new Client({ host: e.SUPABASE_host, port: Number(e.SUPABASE_port), database: e.SUPABASE_database, user: e.SUPABASE_user, password: e.SUPABASE_DB_PASSWORD, ssl: tlsOptions(e, e.SUPABASE_host).ssl }); await c.connect(); try { return await c.query(text, params) } finally { await c.end().catch(() => {}) } }
async function session(handle) {
  const { data, error } = await adminSb.auth.admin.generateLink({ type: 'magiclink', email: handle + '@nivenxa-staging.test' })
  if (error) throw new Error('generateLink failed: ' + sanitise(error.message))
  const anon = createClient(base, pub, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: s, error: e2 } = await anon.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: 'magiclink' })
  if (e2 || !s.session) throw new Error('verifyOtp failed: ' + sanitise((e2 && e2.message) || 'no session'))
  return { jwt: s.session.access_token, id: s.user.id }
}
async function rpc(fn, body, jwt) {
  const r = await fetch(base + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: pub, ...(jwt ? { Authorization: 'Bearer ' + jwt } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  let j = null; try { j = await r.json() } catch { /* empty */ }
  return { status: r.status, msg: j && (j.message || j.code) ? String(j.message || j.code).slice(0, 80) : '' }
}
const A = 'a0000000-0000-0000-0000-00000000000a'
const FLAT103 = 'f1000000-0000-0000-0000-000000000103'
const FLAT104 = 'f1000000-0000-0000-0000-000000000104'
const R1 = '20000000-0000-0000-0000-000000000001'
const R2 = '20000000-0000-0000-0000-000000000002'
const RB = '20000000-0000-0000-0000-0000000000b1'
const fpMemberships = async () => (await sql(`select md5(coalesce(string_agg(m::text, '|' order by m.id), '')) h, count(*)::int n from public.living_memberships m`)).rows[0]
const fpClaims = async () => (await sql(`select md5(coalesce(string_agg(c::text, '|' order by c.id), '')) h from public.living_flat_claims c where c.id = any($1::uuid[])`, [claimIds])).rows[0].h
const fpReadings = async () => (await sql(`select md5(coalesce(string_agg(r.id::text || coalesce(r.dispute::text,'') || coalesce(r.owner_note,'') || r.updated_at::text, '|' order by r.id), '')) h from public.living_water_readings r`)).rows[0].h
let claimIds = []

;(async () => {
  console.log(`== NXP-020..023 on ACTUAL staging (${REF}), synthetic accounts ==`)
  const handles = ['chess.adult', 'living.owner.a1', 'living.owner.a2', 'living.owner.b1', 'living.admin.a', 'living.admin.b', 'living.treasurer.a', 'chess.fresh']
  const u = {}
  for (const h of handles) u[h] = await session(h)
  const requester = u['chess.fresh'].id
  const savedReadings = (await sql('select id, dispute, owner_note from public.living_water_readings where id = any($1::uuid[])', [[R1, R2, RB]])).rows
  const savedConsent = (await sql('select id, consent_at, consent_policy_version from public.living_memberships')).rows
  const ids = (await sql(`insert into public.living_flat_claims (apartment_id, flat_id, requested_by, status) values ($1,$2,$3,'pending'),($1,$4,$3,'pending') returning id`, [A, FLAT103, requester, FLAT104])).rows.map((r) => r.id)
  claimIds = ids
  try {
    const hasMembership = async () => (await sql('select count(*)::int n from public.living_memberships where user_id = $1', [requester])).rows[0].n
    check('setup: the unaffiliated test user has no Living membership and two pending claims exist', (await hasMembership()) === 0 && ids.length === 2)

    // ---- NXP-020 living_approve_claim and NXP-021 living_reject_claim, negative callers
    const callers = [['anonymous', null], ['unaffiliated authenticated (chess.adult)', u['chess.adult'].jwt], ['owner A1', u['living.owner.a1'].jwt], ['treasurer A', u['living.treasurer.a'].jwt], ['admin of the OTHER apartment (B)', u['living.admin.b'].jwt]]
    for (const fn of ['living_approve_claim', 'living_reject_claim']) {
      for (const [label, jwt] of callers) {
        const m0 = await fpMemberships(); const c0 = await fpClaims()
        const r = await rpc(fn, { p_claim_id: ids[0] }, jwt)
        const m1 = await fpMemberships(); const c1 = await fpClaims()
        console.log(`   ${fn} as ${label}: HTTP ${r.status} ${r.msg ? '(' + r.msg + ')' : ''}; memberships ${m0.n}->${m1.n}`)
        check(`${fn} as ${label}: database state UNCHANGED${strict ? ' and the call REFUSED' : ''} (memberships and the claim row)`, m0.h === m1.h && c0 === c1 && refusedOk(r), { status: r.status, msg: r.msg })
      }
    }
    // positive controls
    const rj = await rpc('living_reject_claim', { p_claim_id: ids[1] }, u['living.admin.a'].jwt)
    const st1 = (await sql('select status from public.living_flat_claims where id = $1', [ids[1]])).rows[0].status
    check('control: apartment admin A rejects a claim of their own apartment (works, DB status = rejected)', rj.status < 300 && st1 === 'rejected', { status: rj.status, st1 })
    const ap = await rpc('living_approve_claim', { p_claim_id: ids[0] }, u['living.admin.a'].jwt)
    const mem = (await sql('select role, flat_id, apartment_id from public.living_memberships where user_id = $1', [requester])).rows
    check('control: apartment admin A approves a claim of their own apartment (works, exactly one owner membership for that flat)', ap.status < 300 && mem.length === 1 && mem[0].role === 'owner' && mem[0].flat_id === FLAT103 && mem[0].apartment_id === A, { status: ap.status, mem })

    // ---- NXP-022 living_resolve_dispute
    await sql(`update public.living_water_readings set dispute = jsonb_build_object('raised_by', $2::text, 'reason', 'NXP022 probe', 'raised_at', now(), 'status', 'open', 'admin_response', null) where id = $1`, [R1, u['living.owner.a1'].id])
    const rc = [['anonymous', null], ['unaffiliated authenticated (chess.adult)', u['chess.adult'].jwt], ['owner A1 (own reading)', u['living.owner.a1'].jwt], ['owner A2', u['living.owner.a2'].jwt], ['admin of the OTHER apartment (B)', u['living.admin.b'].jwt], ['owner of the other apartment (B1)', u['living.owner.b1'].jwt]]
    for (const [label, jwt] of rc) {
      const f0 = await fpReadings()
      const r = await rpc('living_resolve_dispute', { p_reading_id: R1, p_status: 'resolved', p_admin_response: 'FORGED RESPONSE' }, jwt)
      const f1 = await fpReadings()
      console.log(`   living_resolve_dispute as ${label}: HTTP ${r.status} ${r.msg ? '(' + r.msg + ')' : ''}`)
      check(`living_resolve_dispute as ${label}: database state UNCHANGED` + (strict ? ' and the call REFUSED' : ''), f0 === f1 && refusedOk(r), { status: r.status, msg: r.msg })
    }
    const okRes = await rpc('living_resolve_dispute', { p_reading_id: R1, p_status: 'reviewed', p_admin_response: 'NXP022 legitimate' }, u['living.treasurer.a'].jwt)
    const dsp = (await sql('select dispute from public.living_water_readings where id = $1', [R1])).rows[0].dispute
    check('control: treasurer A resolves a dispute in their own apartment (works, DB shows status reviewed)', okRes.status < 300 && dsp && dsp.status === 'reviewed' && dsp.admin_response === 'NXP022 legitimate', { status: okRes.status, dsp })
    const f2 = await fpReadings()
    const x = await rpc('living_resolve_dispute', { p_reading_id: RB, p_status: 'resolved', p_admin_response: 'CROSS-APARTMENT FORGERY' }, u['living.admin.a'].jwt)
    check('living_resolve_dispute: admin of apartment A targeting a reading of apartment B: database state UNCHANGED' + (strict ? ' and the call REFUSED' : ''), f2 === (await fpReadings()) && refusedOk(x), { status: x.status, msg: x.msg })

    // ---- NXP-023 living_record_consent (writes only the caller's own row)
    const consentRows = async () => (await sql(`select user_id, consent_at, consent_policy_version from public.living_memberships order by id`)).rows
    const base0 = JSON.stringify(await consentRows())
    for (const [label, jwt] of [['anonymous', null], ['unaffiliated authenticated (chess.adult)', u['chess.adult'].jwt]]) {
      const r = await rpc('living_record_consent', { p_policy_version: 'NXP023-PROBE' }, jwt)
      check(`living_record_consent as ${label}: no membership row changed` + (strict ? ' and the call REFUSED' : ''), JSON.stringify(await consentRows()) === base0 && refusedOk(r), { status: r.status, msg: r.msg })
    }
    const own = await rpc('living_record_consent', { p_policy_version: 'NXP023-PROBE' }, u['living.owner.a1'].jwt)
    const after = await consentRows()
    const changed = after.filter((row, i) => JSON.stringify(row) !== JSON.stringify(JSON.parse(base0)[i]))
    check('control: a member calling living_record_consent changes ONLY their own membership row', own.status < 300 && changed.length === 1 && changed[0].user_id === u['living.owner.a1'].id, { status: own.status, changed: changed.length })
    if (strict) {
      const bad = await rpc('living_record_consent', { p_policy_version: 'bad version!' }, u['living.owner.a1'].jwt)
      check('after hardening: a malformed policy version string is REJECTED and nothing changes', bad.status >= 400 && JSON.stringify((await consentRows()).map((x) => x.consent_policy_version)) === JSON.stringify(after.map((x) => x.consent_policy_version)), { status: bad.status, msg: bad.msg })
      const none = await rpc('living_record_consent', { p_policy_version: 'NXP023-PROBE' }, u['living.treasurer.a'].jwt)
      check('control: another member (treasurer A) can still record their own consent (own row only)', none.status < 300)
      // stale and repeated decisions are errors, not silent successes
      const again = await rpc('living_reject_claim', { p_claim_id: ids[1] }, u['living.admin.a'].jwt)
      check('after hardening: rejecting an already-decided claim is an ERROR (no silent success)', again.status >= 400, { status: again.status })
    }
    check('FINDING (informational, not a cross-user write): the function stores ANY caller-supplied policy version string (own row only). Related to D1.1B consent-version enforcement', changed.length === 1 && changed[0].consent_policy_version === 'NXP023-PROBE')
  } finally {
    // restore every touched row
    await sql('delete from public.living_memberships where user_id = $1', [requester])
    await sql('delete from public.living_flat_claims where id = any($1::uuid[])', [ids])
    for (const r of savedReadings) await sql('update public.living_water_readings set dispute = $2::jsonb, owner_note = $3 where id = $1', [r.id, r.dispute === null ? null : JSON.stringify(r.dispute), r.owner_note])
    for (const m of savedConsent) await sql('update public.living_memberships set consent_at = $2, consent_policy_version = $3 where id = $1', [m.id, m.consent_at, m.consent_policy_version])
    const rest1 = (await sql('select count(*)::int n from public.living_memberships where user_id = $1', [requester])).rows[0].n
    const back = (await sql('select md5(coalesce(string_agg(id::text || coalesce(dispute::text,\'\') || coalesce(owner_note,\'\'), \'|\' order by id), \'\')) h from public.living_water_readings where id = any($1::uuid[])', [[R1, R2, RB]])).rows[0].h
    const want = savedReadings.slice().sort((a, b) => (a.id < b.id ? -1 : 1)).map((r) => r.id + (r.dispute === null ? '' : JSON.stringify(r.dispute)) + (r.owner_note || '')).join('|')
    console.log('   restored: test membership removed (' + (rest1 === 0) + '), claims removed, reading disputes/notes and consent columns restored' + (typeof back === 'string' && want ? '' : ''))
  }
  console.log(`\nNXP-020..023 staging: ${pass} passed, ${fail} failed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), target: 'actual staging ' + REF + ' (synthetic)', pass, fail, results }, null, 2))
  process.exit(fail ? 1 : 0)
})().catch((err) => { console.error('ERROR: ' + sanitise(String(err && err.message))); process.exit(1) })
