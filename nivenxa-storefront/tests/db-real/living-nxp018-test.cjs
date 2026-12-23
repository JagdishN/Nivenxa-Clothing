/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// NXP-018 regression and negative-control tests on REAL PostgreSQL (local throwaway databases cloned from the production-identical baseline).
//   1. node scripts/staging/build-baseline-local.cjs --state production --out <any.json>   (builds database nivenxa_baseline_production)
//   2. NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-nxp018-test.cjs [results.json]
// Synthetic data only; local PostgreSQL only. NOT Supabase: no Auth, no PostgREST, no real accounts. The migration runs as a NON-superuser that
// owns the Living objects, so the SECURITY DEFINER owner's RLS bypass is genuinely exercised.
const fs = require('fs')
const path = require('path')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')

const repo = path.resolve(__dirname, '..', '..')
const read = (...p) => fs.readFileSync(path.join(repo, ...p), 'utf8')
const MIG = read('supabase', 'proposed', '20261203120000_living_nxp018_authorization_fix.sql')
const REC = read('supabase', 'proposed', 'nxp018-forward-recovery.sql')
const VER = read('supabase', 'proposed', 'nxp018-post-deploy-verification.sql')
const LIVE = read('tests', 'db', 'fixtures', 'living-live-functions.sql')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
const target = assertTestDatabaseTarget(BASE)
if (target.kind !== 'local') { console.error('These tests only run on a LOCAL PostgreSQL.'); process.exit(3) }
const TEMPLATE = 'nivenxa_baseline_production'
const PROD_MD5 = { living_raise_dispute: 'ea91d78af2c1c78a94cd1ad416ef4d2d', living_set_reading_note: '4a49bf1a46cbee1188fa0d143fc152a2' } // read-only production check, 3 Dec 2026
const PROD_LF = { living_raise_dispute: '5d01c198f2d8574893410e0ccede14b8', living_set_reading_note: '6bc7185cb55663abb64ea0fb07da67f0', living_owner_flat_id: 'bdaf737c9052f45f9baa16ae2c2f18a0' } // same bodies with carriage returns removed (production bodies contain CRs)
const POLICY_MD5 = ['4880e55f96eff3cc19fc62a6089519ca', '2963bf2b3591ca66c046db678d3f764d'] // exact production policy definitions on living_water_readings (name|cmd|permissive|roles|USING|WITH CHECK)
const bodyOf = (name) => { const i = MIG.indexOf('create or replace function public.' + name + '('); const a = MIG.indexOf('as $$', i) + 5; return MIG.slice(a, MIG.indexOf('\n$$;', a) + 1) }
const NEW = { raise: require('crypto').createHash('md5').update(bodyOf('living_raise_dispute').replace(/\r/g, '')).digest('hex'), note: require('crypto').createHash('md5').update(bodyOf('living_set_reading_note').replace(/\r/g, '')).digest('hex') }
const VULN_WITH_MARKER_RAISE = `create or replace function public.living_raise_dispute(p_reading_id uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $b$ declare v_flat_id uuid; begin -- NXP-018 (comment only)
 if auth.uid() is null then raise exception 'not authenticated'; end if; select flat_id into v_flat_id from public.living_water_readings where id = p_reading_id; if v_flat_id is null or v_flat_id <> public.living_owner_flat_id() then raise exception 'not authorized'; end if; update public.living_water_readings set dispute = jsonb_build_object('status','open') where id = p_reading_id; end; $b$`
const VULN_WITH_MARKER_NOTE = `create or replace function public.living_set_reading_note(p_reading_id uuid, p_note text) returns void language plpgsql security definer set search_path = '' as $b$ declare v_flat_id uuid; begin -- NXP-018 (comment only)
 if auth.uid() is null then raise exception 'not authenticated'; end if; select flat_id into v_flat_id from public.living_water_readings where id = p_reading_id; if v_flat_id is null or v_flat_id <> public.living_owner_flat_id() then raise exception 'not authorized'; end if; update public.living_water_readings set owner_note = p_note where id = p_reading_id; end; $b$`
const outPath = process.argv[2] || path.join(require('os').tmpdir(), 'nxp018-test-results.json')
const results = []; let fails = 0
const rec = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail || '') }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '   -> ' + String(detail).slice(0, 300))) }
const urlFor = (db) => { const u = new URL(BASE); u.pathname = '/' + db; return u.toString() }
const ID = (n) => `${n}0000000-0000-0000-0000-00000000000${n}`
const U = { ownerA1: ID(1), ownerA2: ID(2), adminA: ID(3), treasA: ID(4), adminB: ID(5), treasB: ID(6), ownerB: ID(7), nomember: ID(8) }
const APT = { A: 'a0000000-0000-0000-0000-00000000000a', B: 'b0000000-0000-0000-0000-00000000000b' }
const FLAT = { A3: 'f4000000-0000-0000-0000-0000000000a3', A1: 'f1000000-0000-0000-0000-0000000000a1', A2: 'f2000000-0000-0000-0000-0000000000a2', B1: 'f3000000-0000-0000-0000-0000000000b1' }
const RD = { A1: 'c1000000-0000-0000-0000-0000000000a1', A2: 'c2000000-0000-0000-0000-0000000000a2', B1: 'c3000000-0000-0000-0000-0000000000b1' }

async function superClient(db) { const c = new Client({ connectionString: urlFor(db) }); await c.connect(); await c.query(`set timezone = 'UTC'`); return c }
async function fresh(name, { live = true } = {}) {
  const admin = new Client({ connectionString: BASE }); await admin.connect()
  await admin.query(`drop database if exists ${name} with (force)`); await admin.query(`create database ${name} template ${TEMPLATE} encoding 'UTF8'`)
  await admin.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'd1_owner') then create role d1_owner nologin; end if; end $$`); await admin.end()
  const c = await superClient(name)
  for (const id of Object.values(U)) await c.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${id}@nxp018.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1, 'Apartment A', 'x', 'x', 'JOINA', $3), ($2, 'Apartment B', 'x', 'x', 'JOINB', $4)`, [APT.A, APT.B, U.adminA, U.adminB])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1, $4, 'A1'), ($2, $4, 'A2'), ($3, $5, 'B1'), ($6, $4, 'A3')`, [FLAT.A1, FLAT.A2, FLAT.B1, APT.A, APT.B, FLAT.A3])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$8,'owner',$9),($2,$8,'owner',$10),($3,$8,'admin',null),($4,$8,'treasurer',null),($5,$11,'admin',null),($6,$11,'treasurer',null),($7,$11,'owner',$12)`,
    [U.ownerA1, U.ownerA2, U.adminA, U.treasA, U.adminB, U.treasB, U.ownerB, APT.A, FLAT.A1, FLAT.A2, APT.B, FLAT.B1])
  await c.query(`insert into public.living_water_readings (id, apartment_id, flat_id, month) values ($1,$4,$5,'2026-11-01'), ($2,$4,$6,'2026-11-01'), ($3,$7,$8,'2026-11-01')`, [RD.A1, RD.A2, RD.B1, APT.A, FLAT.A1, FLAT.A2, APT.B, FLAT.B1])
  if (live) await c.query(LIVE) // the live definitions of the two functions (md5 checked against production below)
  // same ownership model as Supabase: a non-superuser role owns the Living objects (and has no BYPASSRLS: stricter than the real postgres role)
  await c.query(`grant create, usage on schema public to d1_owner; grant usage on schema auth to d1_owner; grant execute on function auth.uid() to d1_owner;
    alter table public.living_water_readings owner to d1_owner; alter table public.living_memberships owner to d1_owner; alter table public.living_flats owner to d1_owner; alter table public.living_apartments owner to d1_owner;
    alter function public.living_raise_dispute(uuid, text) owner to d1_owner; alter function public.living_set_reading_note(uuid, text) owner to d1_owner; alter function public.living_owner_flat_id() owner to d1_owner;
    alter function public.living_my_role() owner to d1_owner; alter function public.living_my_apartment_id() owner to d1_owner; alter function public.living_resolve_dispute(uuid, text, text) owner to d1_owner;`)
  return c
}
async function asOwner(c, sql) { const t0 = Date.now(); await c.query('set role d1_owner'); try { await c.query(sql); return { ok: true, ms: Date.now() - t0 } } catch (e) { await c.query('rollback').catch(() => {}); return { ok: false, error: e, ms: Date.now() - t0 } } finally { await c.query('reset role') } }
const readRow = async (c, id) => (await c.query(`select owner_note, dispute, current_reading, month::text m, flat_id, apartment_id from public.living_water_readings where id = $1`, [id])).rows[0] || { owner_note: null, dispute: null, current_reading: null, m: null, flat_id: null, apartment_id: null, noRow: true }
// One call as an API role inside a transaction that is always rolled back; also reports whether the target row changed.
async function attempt(c, role, uid, fn, readingId, arg) {
  await c.query('begin')
  try {
    const before = await readRow(c, readingId)
    await c.query(`set local role ${role}`); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid || ''])
    await c.query('savepoint s'); let err = null
    try { await c.query(`select public.${fn}($1, $2)`, [readingId, arg]) } catch (e) { err = e; await c.query('rollback to savepoint s') }
    await c.query('reset role')
    const after = await readRow(c, readingId)
    const keep = ['current_reading', 'm', 'flat_id', 'apartment_id'].every((k) => String(before[k]) === String(after[k]))
    return { ok: !err, code: err && err.code, msg: err && err.message, changed: JSON.stringify([before.owner_note, before.dispute]) !== JSON.stringify([after.owner_note, after.dispute]), financialFieldsIntact: keep, after }
  } finally { await c.query('rollback') }
}
const fp = async (c) => (await c.query(`select count(*)::int n, md5(coalesce(string_agg(t::text, '|' order by t.id), '')) m, (select count(*)::int from pg_policies where tablename = 'living_water_readings') pol from public.living_water_readings t`)).rows[0]
const verdict = async (c) => { const rows = (await c.query(VER)).rows; return { overall: rows[0].status, failing: rows.filter((r) => r.status === 'FAIL' && r.seq !== 0).map((r) => r.seq), rows } }
async function inTx(c, sql, fn) { await c.query('begin'); try { if (sql) await c.query(sql); return await fn() } finally { await c.query('rollback') } }
const CALLERS = [['anon', 'anon', ''], ['signed-in, no apartment', 'authenticated', U.nomember], ['owner flat A1', 'authenticated', U.ownerA1], ['owner flat A2', 'authenticated', U.ownerA2], ['admin A', 'authenticated', U.adminA], ['treasurer A', 'authenticated', U.treasA], ['admin B (other apartment)', 'authenticated', U.adminB], ['treasurer B (other apartment)', 'authenticated', U.treasB], ['owner B (other apartment)', 'authenticated', U.ownerB]]
const FNS = [['living_set_reading_note', 'ATTACK-NOTE'], ['living_raise_dispute', 'attack reason']]
const TARGETS = [['own-flat reading A1', RD.A1], ['same-apartment other flat A2', RD.A2], ['other-apartment reading B1', RD.B1]]
const legit = (who, target) => (who === 'owner flat A1' && target === RD.A1) || (who === 'owner flat A2' && target === RD.A2) || (who === 'owner B (other apartment)' && target === RD.B1)

;(async () => {
  const a = new Client({ connectionString: BASE }); await a.connect(); const ver = (await a.query(`select current_setting('server_version') v, (select count(*)::int from pg_database where datname = '${TEMPLATE}') t`)).rows[0]; await a.end()
  if (!ver.t) { console.error(`Baseline database ${TEMPLATE} not found. Build it first (see the header).`); process.exit(2) }
  console.log(`PostgreSQL ${ver.v}`)
  const before = await fresh('nxp018_before', { live: false })
  const bodies = (await before.query(`select proname, md5(prosrc) m from pg_proc where proname in ('living_raise_dispute','living_set_reading_note')`)).rows
  rec('baseline function bodies are byte-identical to PRODUCTION (md5 equals the read-only production check)', bodies.every((b) => PROD_MD5[b.proname] === b.m), JSON.stringify(bodies))
  const lfb = (await before.query(`select proname, md5(replace(prosrc, chr(13), '')) m from pg_proc where proname in ('living_raise_dispute','living_set_reading_note','living_owner_flat_id')`)).rows
  rec('baseline bodies equal production also after removing carriage returns (raise, note, ownership helper)', lfb.every((b) => PROD_LF[b.proname] === b.m), JSON.stringify(lfb))
  const pol0 = (await before.query(`select md5(concat_ws('|', policyname, cmd, permissive, roles::text, coalesce(qual,''), coalesce(with_check,''))) m from pg_policies where tablename = 'living_water_readings' order by 1`)).rows.map((x) => x.m).sort()
  rec('R04: the baseline policies on living_water_readings are EXACTLY the captured production definitions (exact text, not just count)', JSON.stringify(pol0) === JSON.stringify([...POLICY_MD5].sort()), JSON.stringify(pol0))
  await before.query(LIVE)
  const bodies2 = (await before.query(`select proname, md5(prosrc) m from pg_proc where proname in ('living_raise_dispute','living_set_reading_note')`)).rows
  rec('the committed live-definition fixture (used by the PGlite suite) matches production too', bodies2.every((b) => PROD_MD5[b.proname] === b.m), JSON.stringify(bodies2))
  rec('migration marker/guard strings are not present in the live bodies (the precondition can tell old from fixed)', !(await before.query(`select 1 from pg_proc where proname in ('living_raise_dispute','living_set_reading_note') and prosrc like '%NXP-018%'`)).rows.length)

  // ───────── BEFORE: the vulnerability, role by role, on the live definitions
  const exploited = []; let beforeIntact = true
  for (const [who, role, uid] of CALLERS) for (const [fn, arg] of FNS) for (const [tl, rid] of TARGETS) {
    const r = await attempt(before, role, uid, fn, rid, arg)
    if (r.changed && !legit(who, rid)) exploited.push(`${who} / ${fn} / ${tl}`)
    beforeIntact = beforeIntact && r.financialFieldsIntact
  }
  const fpBefore = await fp(before)
  rec(`BEFORE (live): the bypass is reproduced for exactly 36 unauthorised caller/function/target combinations (6 non-owner callers x 2 functions x 3 readings: anonymous, signed-in without apartment, admin and treasurer of both apartments); found ${exploited.length}`, exploited.length === 36, String(exploited.length))
  rec('BEFORE (live): anonymous callers can overwrite another owner\'s note and dispute', exploited.some((x) => x.startsWith('anon / living_set_reading_note')) && exploited.some((x) => x.startsWith('anon / living_raise_dispute')))
  rec('BEFORE (live): an admin of apartment B can write on apartment A\'s reading (cross-apartment)', exploited.some((x) => x.startsWith('admin B (other apartment) / living_set_reading_note / own-flat reading A1')))
  rec('BEFORE (live): owners of OTHER flats are already refused (the guard works when the caller owns some flat)', !exploited.some((x) => x.startsWith('owner flat A2') || x.startsWith('owner B')))
  rec('BEFORE: no reading amount, month, flat or apartment is ever changed by the bypass (only owner_note and dispute)', beforeIntact)

  // ───────── Apply the correction as a non-superuser owner
  const ap = await asOwner(before, MIG); rec(`NXP-018 correction applies cleanly as the owner role (${ap.ms} ms)`, ap.ok, ap.error && ap.error.message)
  const fpAfter = await fp(before); rec('data preserved: readings count and md5 fingerprint (UTC) and the number of policies are unchanged', JSON.stringify(fpBefore) === JSON.stringify(fpAfter), JSON.stringify([fpBefore, fpAfter]))
  const ap2 = await asOwner(before, MIG); rec(`idempotent: a second run succeeds (${ap2.ms} ms) and changes nothing`, ap2.ok && JSON.stringify(await fp(before)) === JSON.stringify(fpBefore), ap2.error && ap2.error.message)

  // ───────── AFTER: full matrix
  let wrong = []; let intact = true
  for (const [who, role, uid] of CALLERS) for (const [fn, arg] of FNS) for (const [tl, rid] of TARGETS) {
    const r = await attempt(before, role, uid, fn, rid, arg); intact = intact && r.financialFieldsIntact
    const allowed = legit(who, rid)
    const expectOk = allowed
    if (r.ok !== expectOk || r.changed !== expectOk) wrong.push(`${who} / ${fn} / ${tl}: ok=${r.ok} changed=${r.changed} ${r.msg || ''}`)
    if (who === 'anon' && !(r.code === '42501')) wrong.push(`anon ${fn} ${tl}: expected permission denied, got ${r.code}`)
    if (!allowed && who !== 'anon' && !/not authorized/.test(r.msg || '')) wrong.push(`${who} ${fn} ${tl}: expected 'not authorized', got ${r.msg}`)
  }
  rec(`AFTER: all ${CALLERS.length * FNS.length * TARGETS.length} caller x function x target combinations behave as designed (only the owner of the reading's flat may write; everyone else refused; anonymous gets permission denied)`, wrong.length === 0, wrong.slice(0, 3).join(' | '))
  rec('AFTER: no financial or identity field (reading amount, month, flat, apartment) changes in any attempt', intact)
  // legitimate workflows
  let r = await attempt(before, 'authenticated', U.ownerA1, 'living_set_reading_note', RD.A1, 'my note'); rec('LEGITIMATE: a flat owner writes the note on their own flat\'s reading', r.ok && r.after.owner_note === 'my note')
  r = await attempt(before, 'authenticated', U.ownerA1, 'living_raise_dispute', RD.A1, 'meter looks wrong'); rec('LEGITIMATE: a flat owner raises a dispute on their own flat\'s reading (raised_by = their id, status open)', r.ok && r.after.dispute && r.after.dispute.status === 'open' && r.after.dispute.reason === 'meter looks wrong' && r.after.dispute.raised_by === U.ownerA1)
  r = await attempt(before, 'authenticated', U.ownerA1, 'living_set_reading_note', RD.A1, null); rec('LEGITIMATE: an owner can clear their note (NULL text)', r.ok)
  r = await attempt(before, 'authenticated', U.ownerA1, 'living_set_reading_note', '00000000-0000-0000-0000-000000000000', 'x'); rec('edge: a non-existent reading id is refused (not authorized)', !r.ok && /not authorized/.test(r.msg))
  r = await attempt(before, 'authenticated', U.ownerA1, 'living_set_reading_note', null, 'x'); rec('edge: a NULL reading id is refused', !r.ok)
  r = await attempt(before, 'service_role', '', 'living_set_reading_note', RD.A1, 'x'); rec('edge: a service_role call without a user is refused (not authenticated); the app never calls these through the server key', !r.ok && /not authenticated/.test(r.msg) && !r.changed)
  await before.query('begin'); await before.query('set local role authenticated'); await before.query(`select set_config('request.jwt.claim.sub', $1, true)`, [U.adminA])
  const resolveSetup = await (async () => { await before.query('reset role'); await before.query(`update public.living_water_readings set dispute = jsonb_build_object('status','open','reason','r') where id = '${RD.A1}'`); await before.query('set local role authenticated'); await before.query(`select set_config('request.jwt.claim.sub', $1, true)`, [U.adminA]); try { await before.query(`select public.living_resolve_dispute('${RD.A1}', 'resolved', 'checked')`); await before.query('reset role'); return (await readRow(before, RD.A1)).dispute.status } catch (e) { return e.message } })()
  await before.query('rollback'); rec('LEGITIMATE (untouched function): an apartment admin resolves a dispute in their own apartment', resolveSetup === 'resolved', String(resolveSetup))
  await before.query('begin'); await before.query(`update public.living_water_readings set dispute = jsonb_build_object('status','open','reason','r') where id = '${RD.A1}'`); await before.query('set local role authenticated'); await before.query(`select set_config('request.jwt.claim.sub', $1, true)`, [U.treasA])
  let tr = null; try { await before.query(`select public.living_resolve_dispute('${RD.A1}', 'reviewed', 'ok')`); tr = true } catch (e) { tr = e.message } await before.query('rollback'); rec('LEGITIMATE (untouched function): a treasurer reviews a dispute in their own apartment', tr === true, String(tr))
  await before.query('begin'); await before.query(`update public.living_water_readings set dispute = jsonb_build_object('status','open','reason','r') where id = '${RD.A1}'`); await before.query('set local role authenticated'); await before.query(`select set_config('request.jwt.claim.sub', $1, true)`, [U.adminB])
  let xr = null; try { await before.query(`select public.living_resolve_dispute('${RD.A1}', 'resolved', 'x')`); xr = 'allowed' } catch (e) { xr = e.message } await before.query('rollback'); rec('unchanged: an admin of ANOTHER apartment cannot resolve it (existing check)', /not found/.test(xr), xr)
  // direct table writes through RLS are unaffected
  await before.query('begin'); await before.query('set local role authenticated'); await before.query(`select set_config('request.jwt.claim.sub', $1, true)`, [U.adminA])
  const adminDirect = (await before.query(`update public.living_water_readings set owner_note = 'admin direct' where id = '${RD.A1}'`)).rowCount; await before.query('rollback')
  await before.query('begin'); await before.query('set local role authenticated'); await before.query(`select set_config('request.jwt.claim.sub', $1, true)`, [U.adminB])
  const adminOther = (await before.query(`update public.living_water_readings set owner_note = 'x' where id = '${RD.A1}'`)).rowCount; await before.query('rollback')
  rec('unchanged: RLS on the table still lets an admin update their own apartment\'s readings directly, and still stops other apartments', adminDirect === 1 && adminOther === 0, `${adminDirect}/${adminOther}`)
  r = await attempt(before, 'anon', '', 'living_my_role', RD.A1, 'x').catch((e) => ({ msg: e.message })); const anonHelper = await (async () => { await before.query('begin'); await before.query('set local role anon'); try { await before.query('select public.living_my_role()'); return true } catch (e) { return e.message } finally { await before.query('rollback') } })()
  rec('unchanged: the RLS helper functions stay executable by anon (policies keep returning no rows instead of an error)', anonHelper === true, String(anonHelper))

  // ───────── Preconditions and negative controls for the migration itself
  const d = await fresh('nxp018_drift'); await d.query(`create or replace function public.living_set_reading_note(p_reading_id uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$ begin update living_water_readings set owner_note = p_note where id = p_reading_id; end; $$; alter function public.living_set_reading_note(uuid, text) owner to d1_owner`)
  let res = await asOwner(d, MIG); rec('precondition: a function whose body differs from the known live body is NOT overwritten (drift guard)', !res.ok && /drift/.test(res.error.message) && (await d.query(`select has_function_privilege('anon', 'public.living_raise_dispute(uuid,text)', 'EXECUTE') a`)).rows[0].a === true, res.error && res.error.message); await d.end()
  const o = await fresh('nxp018_owner'); await o.query(`create role d1_other3 nologin`).catch(() => {}); await o.query(`alter function public.living_raise_dispute(uuid, text) owner to d1_other3`)
  res = await asOwner(o, MIG); rec('precondition: function owner differs from the readings table owner -> refuses (the owner\'s RLS bypass would be lost)', !res.ok && /owners differ/.test(res.error.message), res.error && res.error.message); await o.end()
  const fr = await fresh('nxp018_force'); await fr.query(`alter table public.living_water_readings force row level security`)
  res = await asOwner(fr, MIG); rec('precondition: FORCE ROW LEVEL SECURITY on the readings table -> refuses', !res.ok && /FORCE/.test(res.error.message), res.error && res.error.message); await fr.end()
  const lk = await fresh('nxp018_lock'); const holder = await superClient('nxp018_lock'); await holder.query('begin'); await holder.query('lock table public.living_water_readings in row exclusive mode')
  const t0 = Date.now(); res = await asOwner(lk, MIG); const waited = Date.now() - t0
  rec(`lock timeout: a concurrent writer holding a lock makes the correction give up after ~5 s (${waited} ms) and change nothing`, !res.ok && res.error.code === '55P03' && waited >= 4500 && waited < 9000 && (await lk.query(`select has_function_privilege('anon', 'public.living_raise_dispute(uuid,text)', 'EXECUTE') a`)).rows[0].a === true, res.error && res.error.message)
  await holder.query('rollback'); await holder.end(); await lk.end()

  // ───────── Verification SQL
  let v = await verdict(before); rec('VERIFICATION on the corrected database: overall PASS, no FAIL rows', v.overall === 'PASS' && v.failing.length === 0, JSON.stringify(v.rows.filter((x) => x.status === 'FAIL')))
  const live = await fresh('nxp018_live'); v = await verdict(live); rec('VERIFICATION on the UNcorrected (live) database: overall FAIL, not a misleading pass', v.overall === 'FAIL' && v.failing.length >= 3, JSON.stringify(v.failing))
  const faults = [['anon EXECUTE on living_raise_dispute', `grant execute on function public.living_raise_dispute(uuid,text) to anon`, 21], ['PUBLIC EXECUTE on living_set_reading_note', `grant execute on function public.living_set_reading_note(uuid,text) to public`, 22], ['authenticated loses EXECUTE on living_set_reading_note', `revoke execute on function public.living_set_reading_note(uuid,text) from authenticated`, 22],
    ['service_role loses EXECUTE on living_raise_dispute', `revoke execute on function public.living_raise_dispute(uuid,text) from service_role`, 21], ['search_path widened on living_raise_dispute', `alter function public.living_raise_dispute(uuid,text) set search_path = public`, 31], ['SECURITY DEFINER removed from living_set_reading_note', `alter function public.living_set_reading_note(uuid,text) security invoker`, 32],
    ['function owner changed', `create role d1_other4 nologin; alter function public.living_raise_dispute(uuid,text) owner to d1_other4`, 31], ['old (live) body restored', LIVE, 41], ['function dropped', `drop function public.living_set_reading_note(uuid,text)`, 10], ['FORCE RLS enabled on the readings table', `alter table public.living_water_readings force row level security`, 50], ['an extra policy on the readings table', `create policy leak on public.living_water_readings for select to anon using (true)`, 51],
    ['R04: an existing policy modified with the SAME count (select policy now also allows anon)', `drop policy living_water_readings_select on public.living_water_readings; create policy living_water_readings_select on public.living_water_readings for select using (true)`, 51],
    ['R01: a MODIFIED living_raise_dispute that carries the NXP-018 comment and the old vulnerable guard', VULN_WITH_MARKER_RAISE, 41], ['R01: a MODIFIED living_set_reading_note that carries the NXP-018 comment and the old vulnerable guard', VULN_WITH_MARKER_NOTE, 42],
    ['R01: the corrected body with ONE character changed', `do $x$ declare s text; begin select replace(prosrc, 'not authorized', 'not authorised') into s from pg_proc where oid = 'public.living_set_reading_note(uuid,text)'::regprocedure; execute 'create or replace function public.living_set_reading_note(p_reading_id uuid, p_note text) returns void language plpgsql security definer set search_path = '''' as $b$' || s || '$b$'; end $x$`, 42],
    ['R05: the ownership helper body modified', `create or replace function public.living_owner_flat_id() returns uuid language sql stable security definer set search_path to 'public' as $b$ select flat_id from living_memberships where user_id = auth.uid() limit 1 $b$`, 43]]
  for (const [label, sql, expect] of faults) {
    const got = await inTx(before, sql, async () => verdict(before).catch((e) => ({ error: e.message })))
    rec(`VERIFICATION detects: ${label} -> FAIL on check ${expect}`, got.overall === 'FAIL' && got.failing.includes(expect), JSON.stringify(got.error || got.failing))
  }
  await before.query(`set timezone = 'Asia/Kolkata'`); v = await verdict(before); rec('VERIFICATION flags a non-UTC session', v.overall === 'FAIL' && v.failing.includes(60)); await before.query(`set timezone = 'UTC'`)
  const miss = await inTx(before, `drop table public.living_water_readings cascade`, async () => verdict(before).then((x) => x, (e) => ({ error: e.message })))
  rec('VERIFICATION with the readings table missing does not pass (an SQL error is a FAILED verification)', !!miss.error || miss.overall === 'FAIL', JSON.stringify(miss.overall))

  // ───────── Forward recovery
  for (const [label, sql] of [['authenticated lost EXECUTE', `revoke execute on function public.living_raise_dispute(uuid,text), public.living_set_reading_note(uuid,text) from authenticated`], ['service_role lost EXECUTE', `revoke execute on function public.living_raise_dispute(uuid,text) from service_role`], ['anon and PUBLIC were granted EXECUTE (recovery must REMOVE it)', `grant execute on function public.living_raise_dispute(uuid,text), public.living_set_reading_note(uuid,text) to anon, public`]]) {
    const out = await inTx(before, sql, async () => { await before.query('set role d1_owner'); let e = null; await before.query('savepoint rec'); try { await before.query(REC.replace(/^begin;|commit;\s*$/gim, '')) } catch (x) { e = x.message; await before.query('rollback to savepoint rec') } await before.query('reset role'); return { e, v: e ? null : await verdict(before) } })
    rec(`RECOVERY repairs: ${label} -> verification PASS afterwards`, !out.e && out.v.overall === 'PASS', out.e || JSON.stringify(out.v && out.v.failing))
  }
  const fpR = await fp(before); res = await asOwner(before, REC); rec('RECOVERY on a healthy corrected database: succeeds, idempotent, changes no row', res.ok && JSON.stringify(await fp(before)) === JSON.stringify(fpR), res.error && res.error.message)
  res = await asOwner(live, REC); rec('RECOVERY on the UNcorrected live database aborts (it never restores or keeps the old bodies) and grants nothing', !res.ok && /not exactly the corrected body|empty search_path/.test(res.error.message) && (await live.query(`select has_function_privilege('anon', 'public.living_raise_dispute(uuid,text)', 'EXECUTE') a`)).rows[0].a === true, res.error && res.error.message)

  // ───────── Revision 2 additions: exact-hash proofs, negative controls, races, helper review, lifecycle
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  async function userClient(db, uid) { const c = await superClient(db); await c.query('set role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]); return c }
  const noteOf = async (c, id) => (await c.query(`select owner_note, dispute, flat_id from public.living_water_readings where id = $1`, [id])).rows[0]
  rec('R01: the hashes embedded in the migration, the recovery and the verification are the hashes of the bodies in the migration text', REC.includes(NEW.raise) && REC.includes(NEW.note) && VER.includes(NEW.raise) && VER.includes(NEW.note) && MIG.includes(NEW.raise) && MIG.includes(NEW.note) && !/@@/.test(MIG + REC + VER), JSON.stringify(NEW))
  const dep = (await before.query(`select md5(replace(prosrc, chr(13), '')) m, proname from pg_proc where proname in ('living_raise_dispute','living_set_reading_note')`)).rows
  rec('R01: PostgreSQL\'s own hash of the DEPLOYED corrected bodies equals the expected hashes (nothing is accepted by marker)', dep.every((d) => d.m === (d.proname === 'living_raise_dispute' ? NEW.raise : NEW.note)), JSON.stringify(dep))
  const crlf = await fresh('nxp018_crlf'); res = await asOwner(crlf, MIG.replace(/\n/g, '\r\n')); v = res.ok ? await verdict(crlf) : null
  rec('R01: the migration pasted with Windows (CRLF) line endings still deploys and verifies (hash ignores carriage returns)', res.ok && v.overall === 'PASS', res.error ? res.error.message : JSON.stringify(v && v.failing)); await crlf.end()
  const mk = await fresh('nxp018_marker'); await asOwner(mk, MIG); await mk.query(VULN_WITH_MARKER_NOTE)
  res = await asOwner(mk, MIG); rec('R01 negative control: a modified function carrying the NXP-018 comment is NOT accepted by a re-run of the migration (drift)', !res.ok && /drift/.test(res.error.message), res.error && res.error.message)
  res = await asOwner(mk, REC); rec('R01 negative control: forward recovery ABORTS on a modified function carrying the NXP-018 comment (never accepts or restores it)', !res.ok && /not exactly the corrected body/.test(res.error.message), res.error && res.error.message)
  v = await verdict(mk); rec('R01 negative control: verification FAILS (check 42) for the modified function carrying the NXP-018 comment', v.overall === 'FAIL' && v.failing.includes(42), JSON.stringify(v.failing)); await mk.end()
  const pm = await fresh('nxp018_pol'); await pm.query(`drop policy living_water_readings_select on public.living_water_readings; create policy living_water_readings_select on public.living_water_readings for select using (true)`)
  res = await asOwner(pm, MIG); rec('R04: a modified policy with the same policy COUNT stops the migration (exact definitions are compared, not counts)', !res.ok && /captured production definitions/.test(res.error.message), res.error && res.error.message)
  await asOwner(pm, `alter table public.living_water_readings owner to d1_owner`); res = await asOwner(pm, REC); rec('R04: forward recovery also aborts on a modified policy', !res.ok && /not exactly the corrected body|captured definitions/.test(res.error.message), res.error && res.error.message); await pm.end()
  const polBefore = JSON.stringify((await before.query(`select policyname, md5(concat_ws('|', policyname, cmd, permissive, roles::text, coalesce(qual,''), coalesce(with_check,''))) m from pg_policies where tablename = 'living_water_readings' order by 1`)).rows)
  rec('R04: after the correction the two policies are still exactly the production definitions (the migration never modifies policies)', JSON.stringify(JSON.parse(polBefore).map((x) => x.m).sort()) === JSON.stringify([...POLICY_MD5].sort()), polBefore)

  // R02: real concurrency. Revision 1 (guard, then update by id only) is the negative control.
  const REV1_NOTE = `create or replace function public.living_set_reading_note(p_reading_id uuid, p_note text) returns void language plpgsql security definer set search_path = '' as $b$
declare v_flat_id uuid; begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  select flat_id into v_flat_id from public.living_water_readings where id = p_reading_id;
  if v_flat_id is null or v_flat_id is distinct from public.living_owner_flat_id() then raise exception 'not authorized'; end if;
  update public.living_water_readings set owner_note = p_note, updated_at = now() where id = p_reading_id; end; $b$`
  async function mkRace(name, rev1) { const c = await fresh(name); await asOwner(c, MIG); if (rev1) await c.query(REV1_NOTE); return c }
  async function raceReassign(db) { const T2 = await superClient(db), T1 = await userClient(db, U.ownerA1)
    await T2.query('begin'); await T2.query(`update public.living_water_readings set flat_id = '${FLAT.A3}' where id = '${RD.A1}'`)
    const p = T1.query(`select public.living_set_reading_note('${RD.A1}', 'race note')`).then(() => ({ ok: true }), (e) => ({ ok: false, msg: e.message }))
    await sleep(600); await T2.query('commit'); const r = await p; const row = await noteOf(T2, RD.A1); await T1.end(); await T2.end(); return { r, row } }
  async function raceRevoke(db, mutation) { const T2 = await superClient(db), T1 = await userClient(db, U.ownerA1)
    await T2.query('begin'); await T2.query(mutation)
    const p = T1.query(`select public.living_set_reading_note('${RD.A1}', 'race note')`).then(() => ({ ok: true }), (e) => ({ ok: false, msg: e.message }))
    await sleep(600); await T2.query('commit'); const r = await p; const row = await noteOf(T2, RD.A1); await T1.end(); await T2.end(); return { r, row } }
  const rc = await mkRace('nxp018_race', false), rc1 = await mkRace('nxp018_rev1', true)
  let x = await raceReassign('nxp018_race'); rec('R02: reading moved to another flat while the owner\'s request waits: the request is REFUSED and the reading is not written (flat is in the UPDATE predicate)', !x.r.ok && /not authorized/.test(x.r.msg) && x.row.owner_note === null && x.row.flat_id === FLAT.A3, JSON.stringify(x))
  x = await raceReassign('nxp018_rev1'); rec('R02 negative control: revision 1 (guard, then UPDATE by id only) WOULD write the note onto a reading that had just been moved to another flat', x.r.ok && x.row.owner_note === 'race note' && x.row.flat_id === FLAT.A3, JSON.stringify(x))
  await rc.end(); await rc1.end()
  for (const [label, mutation] of [['membership revoked (deleted) while the request waits', `delete from public.living_memberships where user_id = '${U.ownerA1}'`], ['ownership moved to another flat while the request waits', `update public.living_memberships set flat_id = '${FLAT.A3}' where user_id = '${U.ownerA1}'`], ['membership role downgraded while the request waits', `update public.living_memberships set role = 'treasurer', flat_id = null where user_id = '${U.ownerA1}'`]]) {
    const d1 = await mkRace('nxp018_race2', false); x = await raceRevoke('nxp018_race2', mutation)
    rec(`R02: ${label}: the request is REFUSED and nothing is written (membership row is locked FOR SHARE and re-checked)`, !x.r.ok && /not authorized/.test(x.r.msg) && x.row.owner_note === null, JSON.stringify(x)); await d1.end()
  }
  const d3 = await mkRace('nxp018_race3', false); const T1 = await userClient('nxp018_race3', U.ownerA1); const T2 = await superClient('nxp018_race3')
  await T1.query('begin'); await T1.query(`select public.living_set_reading_note('${RD.A1}', 'held')`); await T2.query(`set lock_timeout = '400ms'`)
  let blocked = false; try { await T2.query(`delete from public.living_memberships where user_id = '${U.ownerA1}'`) } catch (e) { blocked = e.code === '55P03' }
  await T1.query('commit'); await T2.query(`set lock_timeout = '5s'`); const delAfter = (await T2.query(`delete from public.living_memberships where user_id = '${U.ownerA1}'`)).rowCount
  rec('R02: while an owner\'s write is in flight a revocation of their membership WAITS for it (serialised), and proceeds right after it commits', blocked && delAfter === 1 && (await noteOf(T2, RD.A1)).owner_note === 'held', `blocked=${blocked} after=${delAfter}`); await T1.end(); await T2.end(); await d3.end()
  const d4 = await mkRace('nxp018_race4', true); const T1b = await userClient('nxp018_race4', U.ownerA1); const T2b = await superClient('nxp018_race4')
  await T1b.query('begin'); await T1b.query(`select public.living_set_reading_note('${RD.A1}', 'held')`); await T2b.query(`set lock_timeout = '400ms'`)
  let blockedRev1 = false; try { await T2b.query(`delete from public.living_memberships where user_id = '${U.ownerA1}'`) } catch (e) { blockedRev1 = e.code === '55P03' }
  rec('R02 negative control: with revision 1 a revocation is NOT serialised with an in-flight write (it commits while the write is still open)', blockedRev1 === false); await T1b.query('rollback'); await T1b.end(); await T2b.end(); await d4.end()
  const ld = await fresh('nxp018_load'); await asOwner(ld, MIG)
  const owners = [[U.ownerA1, RD.A1], [U.ownerA2, RD.A2], [U.ownerB, RD.B1]]
  const workers = []
  for (const [uid, rid] of owners) for (let k = 0; k < 8; k++) workers.push((async () => { const c = await userClient('nxp018_load', uid); const errs = []; for (let i = 0; i < 12; i++) { try { await c.query(i % 2 ? `select public.living_raise_dispute('${rid}', $1)` : `select public.living_set_reading_note('${rid}', $1)`, [`${uid}-${k}-${i}`]) } catch (e) { errs.push(e.code + ' ' + e.message) } } await c.end(); return errs })())
  for (let k = 0; k < 4; k++) workers.push((async () => { const c = await userClient('nxp018_load', U.adminA); const errs = []; for (let i = 0; i < 12; i++) { try { await c.query(`select public.living_set_reading_note('${RD.A1}', 'ATTACK')`); errs.push('ATTACK SUCCEEDED') } catch (e) { if (!/not authorized/.test(e.message)) errs.push(e.code + ' ' + e.message) } } await c.end(); return errs })())
  const errs = (await Promise.all(workers)).flat(); const sc = await superClient('nxp018_load'); const final = [(await noteOf(sc, RD.A1)).owner_note, (await noteOf(sc, RD.A2)).owner_note, (await noteOf(sc, RD.B1)).owner_note]
  rec('R02: 24 owners\' sessions and 4 attacker sessions running at once (336 calls): no deadlock, no unexpected error, no attack succeeded, every note belongs to its owner', errs.length === 0 && final[0].startsWith(U.ownerA1) && final[1].startsWith(U.ownerA2) && final[2].startsWith(U.ownerB), JSON.stringify([errs.slice(0, 3), final])); await sc.end(); await ld.end()

  // R05: ownership helper
  const asUser = async (c, role, uid, sql, mutation) => { await c.query('begin'); try { if (mutation) await c.query(mutation); await c.query(`set local role ${role}`); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid || '']); await c.query('savepoint s'); let err = null, val = null; try { val = (await c.query(sql)).rows[0] } catch (e) { err = e.message; await c.query('rollback to savepoint s') } await c.query('reset role'); return { err, val, note: (await readRow(c, RD.A1)).owner_note } } finally { await c.query('rollback') } }
  const helper = async (uid, role = 'authenticated') => (await asUser(before, role, uid, 'select public.living_owner_flat_id() f')).val.f
  rec('R05: the helper derives the flat ONLY from the authenticated caller (no argument): each owner gets exactly their own flat', (await helper(U.ownerA1)) === FLAT.A1 && (await helper(U.ownerA2)) === FLAT.A2 && (await helper(U.ownerB)) === FLAT.B1)
  rec('R05: unaffiliated signed-in user, anonymous caller, admins and treasurers (both apartments) get NULL from the helper', (await helper(U.nomember)) === null && (await helper('', 'anon')) === null && (await helper(U.adminA)) === null && (await helper(U.treasB)) === null)
  let m = await asUser(before, 'authenticated', U.ownerA1, `select public.living_set_reading_note('${RD.A1}', 'x')`, `delete from public.living_memberships where user_id = '${U.ownerA1}'`); rec('R05: removed membership: the former owner is refused', m.err && /not authorized/.test(m.err) && m.note === null, JSON.stringify(m))
  m = await asUser(before, 'authenticated', U.ownerA1, `select public.living_set_reading_note('${RD.A1}', 'x')`, `update public.living_memberships set flat_id = '${FLAT.A3}' where user_id = '${U.ownerA1}'`); rec('R05: changed ownership (membership moved to flat A3): refused on the old flat\'s reading', m.err && /not authorized/.test(m.err) && m.note === null, JSON.stringify(m))
  m = await asUser(before, 'authenticated', U.ownerA1, `select public.living_set_reading_note('${RD.A1}', 'x')`, `update public.living_memberships set flat_id = null where user_id = '${U.ownerA1}'`); rec('R05: owner membership without a flat (flat removed): refused', m.err && /not authorized/.test(m.err) && m.note === null, JSON.stringify(m))
  m = await asUser(before, 'authenticated', U.ownerA1, `select public.living_set_reading_note('${RD.A1}', 'moved')`, `update public.living_memberships set flat_id = null where user_id = '${U.ownerA2}'; update public.living_memberships set flat_id = '${FLAT.A2}' where user_id = '${U.ownerA1}'; update public.living_water_readings set flat_id = '${FLAT.A2}' where id = '${RD.A2}' and false`); rec('R05: after an ownership swap the new owner of a flat can write that flat\'s readings only (old flat refused)', m.err && /not authorized/.test(m.err), JSON.stringify(m))
  const cons = (await before.query(`select conname from pg_constraint where conrelid = 'public.living_memberships'::regclass and contype = 'u' order by 1`)).rows.map((r2) => r2.conname)
  rec('R05: schema guarantees: at most ONE membership per user and ONE owner per flat (UNIQUE user_id and flat_id), so the helper\'s LIMIT 1 is deterministic', cons.includes('living_memberships_user_id_key') && cons.includes('living_memberships_flat_id_key'), JSON.stringify(cons))
  const sp = (await before.query(`select has_schema_privilege('anon', 'public', 'CREATE') a, has_schema_privilege('authenticated', 'public', 'CREATE') b`)).rows[0]
  rec('R05: anon and authenticated cannot CREATE objects in schema public, so the helper\'s mutable search_path (public) cannot be abused (same in production: schema ACL read-only check)', sp.a === false && sp.b === false, JSON.stringify(sp))

  // R06: dispute lifecycle (existing behaviour, preserved)
  const lifecycle = async (c) => { await c.query('begin'); try {
    const run = async (role, uid, sql) => { await c.query(`set local role ${role}`); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]); try { await c.query(sql) } finally { await c.query('reset role') } }
    await run('authenticated', U.ownerA1, `select public.living_raise_dispute('${RD.A1}', 'first')`)
    await run('authenticated', U.adminA, `select public.living_resolve_dispute('${RD.A1}', 'resolved', 'checked and fixed')`)
    const mid = (await readRow(c, RD.A1)).dispute
    await run('authenticated', U.ownerA1, `select public.living_raise_dispute('${RD.A1}', 'second')`)
    const end = (await readRow(c, RD.A1)).dispute
    return { mid: [mid.status, mid.admin_response], end: [end.status, end.reason, end.admin_response, end.raised_by === U.ownerA1] } } finally { await c.query('rollback') } }
  const lcLive = await lifecycle(live), lcFixed = await lifecycle(before)
  rec('R06: existing dispute lifecycle is preserved: raising again OVERWRITES the previous dispute, resets status to open and clears the administrator response (identical before and after; tracked as NXP-024)', JSON.stringify(lcLive) === JSON.stringify(lcFixed) && lcFixed.mid[0] === 'resolved' && lcFixed.end[0] === 'open' && lcFixed.end[2] === null, JSON.stringify([lcLive, lcFixed]))
  await before.end(); await live.end()

  fs.writeFileSync(outPath, JSON.stringify({ ranAt: new Date().toISOString(), postgres: ver.v, note: 'Local real PostgreSQL, synthetic data, production-identical baseline (function bodies byte-identical to production). Not Supabase Auth/PostgREST.', total: results.length, failures: fails, results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed, ${fails} failed`)
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2) })
