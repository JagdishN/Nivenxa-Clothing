/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Expense-recovery release package, revision 2: the scenarios the first suite did not cover (different periods racing, legacy drafts, old/new application compatibility, direct
// modification of the recovery marker, caller-rights under real RLS, rollback, negative controls, whole-schedule reconciliation) plus the verification, reconciliation and
// forward-recovery SCRIPTS. Real PostgreSQL, LOCAL ONLY, synthetic data. NOT Supabase (no Auth service, no PostgREST).
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-recovery-extended-test.cjs [results.json]
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execSync } = require('child_process')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const repo = path.resolve(__dirname, '..', '..')
const prop = (f) => fs.readFileSync(path.join(repo, 'supabase', 'proposed', f), 'utf8')
const MIG = prop('20261208100000_living_recovery_atomic_publication.sql')
const VERIFY = prop('living-recovery-post-deploy-verification.sql'), RECON = prop('living-recovery-reconciliation.sql'), RECOVER = prop('living-recovery-forward-recovery.sql')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
const target = assertTestDatabaseTarget(BASE)
if (target.kind !== 'local') { console.error('These tests only run on a LOCAL PostgreSQL.'); process.exit(3) }
const TEMPLATE = process.env.NIVENXA_RECOVERY_TEMPLATE || 'nivenxa_baseline_production'   // R42 (15 Dec 2026): may name a restored copy of staging (all redesign packages) to prove compatibility
const out = process.argv[2]
const results = []; let fails = 0
const rec = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail || '') }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '   -> ' + String(detail).slice(0, 300))) }
const urlFor = (db) => { const u = new URL(BASE); u.pathname = '/' + db; return u.toString() }
const ID = (n) => `${n}0000000-0000-0000-0000-00000000000${n}`
const U = { adminA: ID(1), treasA: ID(2), ownerA: ID(3), adminB: ID(4) }
const APT = { A: 'a0000000-0000-0000-0000-00000000000a', B: 'b0000000-0000-0000-0000-00000000000b' }
const exp = (n) => `e${String(n).padStart(7, '0')}-0000-0000-0000-000000000000`
const per = (n) => `d${String(n).padStart(7, '0')}-0000-0000-0000-000000000000`

async function superClient(db) { const c = new Client({ connectionString: urlFor(db) }); await c.connect(); await c.query(`set timezone = 'UTC'`); return c }
async function fresh(name, mig = MIG) {
  const admin = new Client({ connectionString: BASE }); await admin.connect()
  await admin.query(`drop database if exists ${name} with (force)`); await admin.query(`create database ${name} template ${TEMPLATE} encoding 'UTF8'`); await admin.end()
  const c = await superClient(name)
  for (const id of Object.values(U)) await c.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${id}@recovery.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JOINA',$3),($2,'B','x','x','JOINB',$4)`, [APT.A, APT.B, U.adminA, U.adminB])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role) values ($1,$5,'admin'),($2,$5,'treasurer'),($3,$5,'owner'),($4,$6,'admin')`, [U.adminA, U.treasA, U.ownerA, U.adminB, APT.A, APT.B])
  await c.query(`grant select, insert, update, delete on all tables in schema public to authenticated; grant select on all tables in schema public to anon`)
  if (mig) await c.query(mig)
  return c
}
// recovery_consumption omitted => the column default, exactly what the OLD application's insert produces
const period = (c, n, apt, month, o = {}) => c.query(`insert into public.living_maintenance_months (id, apartment_id, month, period_end, status, published_at, created_by, created_at${o.mode ? ', recovery_consumption' : ''}) values ($1,$2,$3,$3::date + 27,$4,case when $4 = 'published' then now() end,$5,$6${o.mode ? ', $7' : ''})`, [per(n), apt, month, o.status || 'draft', U.adminA, o.createdAt || '2026-03-01T00:00:00Z', ...(o.mode ? [o.mode] : [])])
const expense = (c, n, o = {}) => c.query(`insert into public.living_expenses (id, apartment_id, maintenance_month_id, description, amount, recorded_by, created_at, carry_forward_months, carry_forward_remaining, voided_at) values ($1,$2,$3,'Lift',$4,$5,$6,$7,$8,$9)`, [exp(n), o.apt || APT.A, o.month || per(1), o.amount ?? 20000, U.adminA, o.createdAt || '2026-01-10T00:00:00Z', o.n ?? 3, o.rem === undefined ? 3 : o.rem, o.voided || null])
const remaining = async (c, n) => (await c.query('select carry_forward_remaining r from public.living_expenses where id = $1', [exp(n)])).rows[0].r
const status = async (c, n) => (await c.query('select status from public.living_maintenance_months where id = $1', [per(n)])).rows[0].status
// run fn inside a transaction as an authenticated user (or another role), ALWAYS rolled back
async function as(c, uid, fn, role = 'authenticated') {
  await c.query('begin'); await c.query(`set local role ${role}`); if (uid) await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]); await c.query(`select set_config('request.jwt.claim.role', $1, true)`, [role])
  try { return await fn() } finally { await c.query('rollback') }
}
const call = (c, p) => c.query('select public.living_publish_period($1) as r', [per(p)]).then((x) => x.rows[0].r)
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
async function racer(db, uid) { const x = await superClient(db); await x.query('set role authenticated'); await x.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]); return x }
const rows = async (c, sql) => (await c.query(sql)).rows
const verdict = async (c, sql) => { const r = await rows(c, sql); return { overall: r[0].status, fails: r.filter((x) => x.status === 'FAIL').map((x) => x.seq), all: r } }
// committed publication as an authenticated user (the sequence tests need the effect to persist)
async function publishCommitted(c, uid, p) { await c.query('set role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]); try { return await call(c, p) } finally { await c.query('reset role') } }
async function flip(db, mig, uid) {
  const x = await fresh(db, mig); await period(x, 1, APT.A, '2026-03-01') // a legacy draft
  let stored
  const res = await as(x, uid, async () => { const e = await err(() => x.query(`update public.living_maintenance_months set recovery_consumption = 'at_publication' where id = '${per(1)}'`)); if (e) await x.query('rollback'), await x.query('begin'); stored = (await rows(x, `select recovery_consumption m from public.living_maintenance_months where id = '${per(1)}'`))[0].m; return e ? 'ERR ' + e.code : 'ok' })
  await x.end(); return { res, stored }
}

;(async () => {
  console.log('== Recovery release package, revision 2: extended scenarios on real PostgreSQL (local) ==')
  const a0 = new Client({ connectionString: BASE }); await a0.connect(); const v = (await a0.query('show server_version')).rows[0].server_version; await a0.end()

  // ───────── X1: DIFFERENT periods racing for the SAME expense (committed, real concurrency) ─────────
  let c = await fresh('rx_race')
  await period(c, 1, APT.A, '2026-03-01', { mode: 'at_publication', createdAt: '2026-03-01T00:00:00Z' }); await period(c, 2, APT.A, '2026-04-01', { mode: 'at_publication', createdAt: '2026-03-02T00:00:00Z' })
  await expense(c, 1, { rem: 3, month: per(1) })
  const rounds = []
  for (let i = 0; i < 6; i++) {
    await c.query(`update public.living_maintenance_months set status = 'draft', published_at = null`); await c.query(`update public.living_expenses set carry_forward_remaining = 3`)
    const [x1, x2] = await Promise.all([racer('rx_race', U.adminA), racer('rx_race', U.adminA)])
    const res = await Promise.all([[x1, 1], [x2, 2]].map(([x, p]) => x.query('select public.living_publish_period($1) as r', [per(p)]).then((q) => q.rows[0].r.result, (er) => 'ERR ' + er.code)))
    await Promise.all([x1.end(), x2.end()])
    rounds.push({ res, rem: await remaining(c, 1), s1: await status(c, 1), s2: await status(c, 2) })
  }
  rec('RACE (different periods, one expense): x6, the NEWER period publishes, the older is refused (55000), the expense is consumed exactly ONCE (3 to 2)', rounds.every((r) => r.res[0] === 'ERR 55000' && r.res[1] === 'published' && r.rem === 2 && r.s1 === 'draft' && r.s2 === 'published'), JSON.stringify(rounds))
  await c.query(`update public.living_maintenance_months set status = 'draft', published_at = null`); await c.query(`update public.living_expenses set carry_forward_remaining = 3`)
  await c.query('set role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, false)`, [U.adminA])
  const e1 = await err(() => call(c, 1)); await c.query('reset role')
  rec('RACE: publishing the older period while a newer draft exists is refused even when nobody races (the current-period rule)', e1 && e1.code === '55000', e1 && e1.message)
  await c.end()

  // ───────── X2 / X3: legacy drafts, voided expenses in them, old and new application compatibility ─────────
  c = await fresh('rx_compat')
  await period(c, 1, APT.A, '2026-03-01') // legacy: inserted WITHOUT the marker, exactly like the old application
  rec('COMPAT: a period inserted by the OLD application (no marker column in its insert) gets the safe legacy value at_draft_start', (await rows(c, `select recovery_consumption m from public.living_maintenance_months where id = '${per(1)}'`))[0].m === 'at_draft_start')
  await expense(c, 1, { rem: 2, month: per(1) }); await expense(c, 2, { rem: 3, month: per(1), voided: '2026-02-01T00:00:00Z' })
  let r = await as(c, U.adminA, async () => ({ x: await call(c, 1), r1: await remaining(c, 1), r2: await remaining(c, 2) }))
  rec('LEGACY DRAFT: publishing a draft the old application started consumes NOTHING (its instalment was taken at draft start) and does not re-evaluate expenses', r.x.result === 'published' && r.r1 === 2 && r.x.consumed.length === 0 && r.x.recovery_consumption === 'at_draft_start', JSON.stringify(r))
  rec('LEGACY DRAFT + VOIDED: a voided expense in a legacy draft is untouched and not reported (nothing is evaluated)', r.r2 === 3 && r.x.skipped_voided.length === 0, JSON.stringify(r))
  await c.query(`update public.living_maintenance_months set status = 'published', published_at = now() where id = '${per(1)}'`)
  await period(c, 2, APT.A, '2026-05-01', { mode: 'at_publication', createdAt: '2026-04-20T00:00:00Z' })
  r = await as(c, U.adminA, async () => ({ x: await call(c, 2), r1: await remaining(c, 1), r2: await remaining(c, 2) }))
  rec('NEW DRAFT: the same data in a corrected-application draft consumes the ELIGIBLE expense once and skips the voided one (reported)', r.x.consumed.length === 1 && r.r1 === 1 && r.r2 === 3 && JSON.stringify(r.x.skipped_voided) === JSON.stringify([exp(2)]), JSON.stringify(r))
  // rollback of the application: an at_publication draft published by the OLD publish path
  await c.query(`delete from public.living_maintenance_months where id = '${per(2)}'`); await c.query('update public.living_expenses set carry_forward_remaining = 3 where id = $1', [exp(1)])
  await period(c, 3, APT.A, '2026-06-01', { mode: 'at_publication', createdAt: '2026-05-20T00:00:00Z' })
  const oldPath = await as(c, U.adminA, async () => { const er = await err(() => c.query(`update public.living_maintenance_months set status = 'published', published_at = now() where id = $1 and status = 'draft'`, [per(3)])); if (er) { await c.query('rollback'); await c.query('begin') } const st = (await rows(c, `select status from public.living_maintenance_months where id = '${per(3)}'`))[0].status; return { code: er && er.code, st, rem: await remaining(c, 1) } })
  rec('ROLLBACK GUARD: the OLD application direct status update of a corrected (at_publication) draft is REFUSED (55000, clear message); the draft is intact (still draft), the counter untouched, nothing deleted', oldPath.code === '55000' && oldPath.st === 'draft' && oldPath.rem === 3, JSON.stringify(oldPath))
  const oldLegacy = await as(c, U.adminA, async () => { await period(c, 4, APT.A, '2026-07-01', {}); const x = await c.query(`update public.living_maintenance_months set status = 'published', published_at = now() where id = $1 and status = 'draft'`, [per(4)]); return x.rowCount })
  rec('ROLLBACK GUARD: a legacy (at_draft_start) draft can still be published by the old direct path (its instalments were consumed at draft start): old application keeps working for legacy data', oldLegacy === 1, oldLegacy)
  const viaFn = await as(c, U.adminA, async () => { await c.query(`update public.living_maintenance_months set status = 'published' where id = $1`, [per(3)]).catch(() => {}); return null })
  void viaFn
  const direct2 = await as(c, U.adminA, async () => { await c.query(`select set_config('nivenxa.publish_via_function', 'forged', true)`); const er = await err(() => c.query(`update public.living_maintenance_months set status = 'published' where id = $1`, [per(3)])); return er && er.code })
  rec('ROLLBACK GUARD: a wrong or forged transaction flag does not open the guard (the flag must equal THIS period id)', direct2 === '55000', direct2)
  const viaFunction = await as(c, U.adminA, async () => ({ r: await call(c, 3), rem: await remaining(c, 1) }))
  rec('ROLLBACK GUARD: publishing the same draft through living_publish_period still works and consumes its instalment (forward-only recovery path: the corrected application, or the function, finishes what it started)', viaFunction.r.result === 'published' && viaFunction.rem === 2, JSON.stringify(viaFunction))
  await c.end()
  const pre = await fresh('rx_premig', null)
  const early = await err(() => pre.query(`insert into public.living_maintenance_months (apartment_id, month, period_end, created_by, recovery_consumption) values ($1,'2026-03-01','2026-03-28',$2,'at_publication')`, [APT.A, U.adminA]))
  rec('COMPAT: the CORRECTED application against a database WITHOUT the migration fails closed (column does not exist: 42703), so the roll-out order (migration first) cannot be violated silently', early && early.code === '42703', early && early.code)
  await pre.end()

  // ───────── X4: direct modification attempts against the marker ─────────
  const rev1 = (() => { try { return execSync('git show 2b46d0b:nivenxa-storefront/supabase/proposed/20261208100000_living_recovery_atomic_publication.sql', { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) } catch { return null } })()
  if (rev1) { const f = await flip('rx_flip1', rev1, U.adminA); rec('FINDING (revision 1, as submitted earlier): an administrator COULD flip a legacy draft to at_publication (so it would consume a second time at publication)', f.stored === 'at_publication', JSON.stringify(f)) }
  else rec('FINDING (revision 1): historical text available from git', false, 'git show failed')
  const fo = await flip('rx_flip2', MIG, U.ownerA); rec('MARKER: a resident (owner role) cannot touch it (row-level security hides the row: the update changes nothing)', fo.stored === 'at_draft_start', JSON.stringify(fo))
  const fa = await flip('rx_flip3', MIG, U.adminA); rec('MARKER (revision 2): an administrator who tries to flip it is refused by the guard trigger (42501) and the value is unchanged', fa.res === 'ERR 42501' && fa.stored === 'at_draft_start', JSON.stringify(fa))
  const ft = await flip('rx_flip4', MIG, U.treasA); rec('MARKER (revision 2): the treasurer is refused too', ft.res === 'ERR 42501' && ft.stored === 'at_draft_start', JSON.stringify(ft))
  c = await fresh('rx_marker'); await period(c, 1, APT.A, '2026-03-01', { mode: 'at_publication' })
  const same = await as(c, U.adminA, async () => { const e = await err(() => c.query(`update public.living_maintenance_months set recovery_consumption = recovery_consumption, due_date = '2026-04-10' where id = '${per(1)}'`)); return e ? e.code : 'ok' })
  rec('MARKER: an update that leaves the marker unchanged (and changes other columns) is NOT blocked: the guard only stops a change of value', same === 'ok', same)
  const ins = await as(c, U.adminA, async () => { const e = await err(() => c.query(`insert into public.living_maintenance_months (apartment_id, month, period_end, created_by, recovery_consumption) values ($1,'2026-09-01','2026-09-28',$2,'at_publication')`, [APT.A, U.adminA])); return e ? e.code : 'ok' })
  rec('MARKER: the corrected application can still INSERT a period with at_publication', ins === 'ok', ins)
  const bad = await as(c, U.adminA, async () => { const e = await err(() => c.query(`insert into public.living_maintenance_months (apartment_id, month, period_end, created_by, recovery_consumption) values ($1,'2026-10-01','2026-10-28',$2,'whatever')`, [APT.A, U.adminA])); return e ? e.code : 'ok' })
  rec('MARKER: any value other than the two is refused by the CHECK (23514)', bad === '23514', bad)
  await c.end()

  // ───────── X5: caller rights under real RLS; failure = full rollback ─────────
  c = await fresh('rx_rights'); await period(c, 1, APT.A, '2026-03-01', { mode: 'at_publication' }); await expense(c, 1, { rem: 3 })
  await c.query(`update public.living_memberships set role = 'owner' where user_id = $1`, [U.adminA])
  let e = await as(c, U.adminA, () => err(() => call(c, 1))); rec('RIGHTS: an administrator DEMOTED to owner is refused at once (a resident cannot even see a draft period: PT404; or 42501): the role is read from the database at call time', e && ['42501', 'PT404'].includes(e.code), e && e.code)
  await c.query(`delete from public.living_memberships where user_id = $1`, [U.adminA])
  e = await as(c, U.adminA, () => err(() => call(c, 1))); rec('RIGHTS: a user whose membership was REMOVED cannot see the period (PT404)', e && e.code === 'PT404', e && e.code)
  rec('RIGHTS: nothing changed after those refusals', (await remaining(c, 1)) === 3 && (await status(c, 1)) === 'draft')
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role) values ($1,$2,'admin')`, [U.adminA, APT.A])
  await c.query(`create policy rx_deny_expense_update on public.living_expenses as restrictive for update to authenticated using (false)`)
  e = await as(c, U.adminA, async () => { const er = await err(() => call(c, 1)); if (er) { await c.query('rollback'); await c.query('begin') } return er })
  rec('RLS IS THE LAST GATE: when row-level security denies the expense update, the whole publication fails (40001) because the function runs with the CALLER\'s rights', e && e.code === '40001', e && (e.code + ' ' + e.message))
  rec('RLS IS THE LAST GATE: ...and the period is still a draft, the counter untouched', (await status(c, 1)) === 'draft' && (await remaining(c, 1)) === 3)
  await c.query('drop policy rx_deny_expense_update on public.living_expenses')
  await c.query(`create function public.rx_block_publish() returns trigger language plpgsql as $f$ begin if new.status = 'published' then raise exception 'rx blocked'; end if; return new; end $f$`); await c.query(`create trigger rx_block before update on public.living_maintenance_months for each row execute function public.rx_block_publish()`)
  r = await as(c, U.adminA, async () => { const er = await err(() => call(c, 1)); if (er) { await c.query('rollback'); await c.query('begin') } return { e: er, rem: await remaining(c, 1) } })
  rec('ROLLBACK: when the period update is denied AFTER the expense was decremented in the same call, the decrement is rolled back (all-or-nothing)', r.e && r.e.code === 'P0001' && r.rem === 3, JSON.stringify({ code: r.e && r.e.code, rem: r.rem }))
  await c.query('drop trigger rx_block on public.living_maintenance_months')
  e = await as(c, null, () => err(() => call(c, 1)), 'service_role'); rec('NEGATIVE CONTROL: the service_role without a user subject is not authenticated (28000): the server key cannot be used to bypass the checks', e && e.code === '28000', e && e.code)
  await c.query(`insert into public.living_maintenance_months (id, apartment_id, month, period_end, status, created_by) values ('d0000099-0000-0000-0000-000000000000', $1,'2026-01-01','2026-01-28','published',$2)`, [APT.B, U.adminB])
  await c.query(`insert into public.living_expenses (id, apartment_id, maintenance_month_id, description, amount, recorded_by, created_at, carry_forward_months, carry_forward_remaining) values ('e0000099-0000-0000-0000-000000000000', $1, 'd0000099-0000-0000-0000-000000000000', 'B', 100, $2, '2026-01-01', 2, 2)`, [APT.B, U.adminB])
  const pub = await publishCommitted(c, U.adminA, 1)
  const bRem = (await rows(c, `select carry_forward_remaining r from public.living_expenses where id = 'e0000099-0000-0000-0000-000000000000'`))[0].r
  rec('ISOLATION (negative control): publishing apartment A consumed nothing in apartment B (B stays 2) while A went 3 to 2', pub.result === 'published' && bRem === 2 && (await remaining(c, 1)) === 2, JSON.stringify({ bRem }))
  await c.end()

  // ───────── X7: negative controls: deliberately broken variants must be DETECTED by the same checks ─────────
  const mutate = (label, from, to) => { if (!MIG.includes(from)) throw new Error('negative-control text not found: ' + label); return MIG.replace(from, () => to) }
  {
    let broken = mutate('definer', "security invoker\nset search_path = ''\nas $$\ndeclare\n  v_uid", "security definer\nset search_path = ''\nas $$\ndeclare\n  v_uid")
    const before = broken
    broken = broken.replace(/  if v_role is null or v_role not in \('admin', 'treasurer'\) then raise exception 'not allowed' using errcode = '42501'; end if;\n/, '')
    if (broken === before) throw new Error('negative-control text not found: role check')
    // the migration's own assertion refuses a DEFINER function, so the control installs the broken function body only (the assertions are exactly what stops this variant in reality)
    const x = await fresh('rx_neg1', MIG)
    const fn = broken.slice(broken.indexOf('create or replace function public.living_publish_period'), broken.indexOf('-- ── 2b.'))
    await x.query(fn)
    await period(x, 1, APT.A, '2026-03-01', { mode: 'at_publication' }); await expense(x, 1, { rem: 3 })
    const got = await as(x, U.adminB, async () => { const e2 = await err(() => call(x, 1)); return e2 ? e2.code : 'ok' })
    rec('NEGATIVE CONTROL 1: a variant with SECURITY DEFINER and no role check LETS another apartment\'s admin publish: the tenant-isolation test would fail on it (so the real test is not vacuous)', got === 'ok', got)
    await x.end()
  }
  {
    const x = await fresh('rx_neg2', mutate('no-voided-filter', "      if r.voided_at is not null then\n        v_skipped := v_skipped || to_jsonb(r.id);\n        continue;\n      end if;\n", ''))
    await period(x, 1, APT.A, '2026-03-01', { mode: 'at_publication' }); await expense(x, 1, { rem: 3, voided: '2026-02-01T00:00:00Z' })
    const got = await as(x, U.adminA, async () => { await call(x, 1); return remaining(x, 1) })
    rec('NEGATIVE CONTROL 2: a variant without the voided filter CONSUMES a voided expense (counter 3 to 2): the VOIDED test detects it', got === 2, got); await x.end()
  }
  {
    const x = await fresh('rx_neg3', mutate('no-created-filter', "        and e.created_at < v_period.created_at   -- recorded before this draft started: the same set the draft's instalment lines were built from\n", '').replace(' and e.created_at < v_period.created_at;', ';'))
    await period(x, 1, APT.A, '2026-03-01', { mode: 'at_publication', createdAt: '2026-03-01T00:00:00Z' }); await expense(x, 1, { rem: 3, createdAt: '2026-03-15T00:00:00Z' })
    const got = await as(x, U.adminA, async () => { await call(x, 1); return remaining(x, 1) })
    rec('NEGATIVE CONTROL 3: a variant without the creation-time filter consumes an expense recorded AFTER the draft started (3 to 2): the ELIGIBILITY test detects it', got === 2, got); await x.end()
  }
  {
    const noTrigger = MIG.replace(/create trigger living_recovery_consumption_immutable[\s\S]*?execute function public\.living_guard_recovery_consumption\(\);\n/, '').replace(/  if not exists \(select 1 from pg_trigger where tgrelid = 'public\.living_maintenance_months'::regclass and tgname = 'living_recovery_consumption_immutable'[^\n]*\n/, '')
    if (noTrigger === MIG) throw new Error('negative-control text not found: no-trigger')
    const f = await flip('rx_neg4', noTrigger, U.adminA)
    rec('NEGATIVE CONTROL 4: without the guard trigger an administrator CAN flip the marker (the MARKER test detects its absence)', f.stored === 'at_publication', JSON.stringify(f))
  }

  // ───────── X8: whole-schedule reconciliation + the three scripts ─────────
  c = await fresh('rx_sched')
  const specs = [[1, 20000, 3], [2, 1000.01, 4], [3, 12345.67, 6], [4, 0.05, 3]]
  await period(c, 1, APT.A, '2026-01-01', { status: 'published', createdAt: '2026-01-01T00:00:00Z' })
  for (const [n, amount, k] of specs) await expense(c, n, { amount, n: k, rem: k, month: per(1), createdAt: '2026-01-05T00:00:00Z' })
  const billed = Object.fromEntries(specs.map(([n]) => [n, []]))
  for (let k = 1; k <= 7; k++) {
    await period(c, 10 + k, APT.A, `2027-${String(k).padStart(2, '0')}-01`, { mode: 'at_publication', createdAt: `2026-02-${String(k).padStart(2, '0')}T00:00:00Z` })
    const res = await publishCommitted(c, U.adminA, 10 + k)
    for (const x of res.consumed) billed[Number(x.expense_id.slice(1, 8))].push({ no: x.instalment_no, of: x.of, paise: Math.round(Number(x.amount) * 100) })
  }
  const okSched = specs.every(([n, amount, k]) => billed[n].length === k && billed[n].every((b, i) => b.no === i + 1 && b.of === k) && billed[n].reduce((s, b) => s + b.paise, 0) === Math.round(amount * 100))
  rec('SCHEDULE RECONCILIATION: 4 expenses (3, 4, 6, 3 instalments; odd paise) over 7 real publications: every instalment 1..N billed exactly once in order, each total equals the expense to the paisa', okSched, JSON.stringify(billed))
  rec('SCHEDULE RECONCILIATION: all counters are NULL at the end (periods 4 to 7 consumed nothing)', (await rows(c, `select count(*)::int n from public.living_expenses where carry_forward_remaining is not null`))[0].n === 0)
  let vr = await verdict(c, RECON); rec('RECONCILIATION SCRIPT: all checks PASS on the completed schedule', vr.overall === 'PASS' && vr.fails.length === 0, JSON.stringify(vr.all))
  await c.query(`update public.living_expenses set carry_forward_remaining = 9 where id = $1`, [exp(2)])
  vr = await verdict(c, RECON); rec('RECONCILIATION SCRIPT: detects a corrupted counter (remaining 9 of 4) as FAIL', vr.overall === 'FAIL' && vr.fails.includes(10), JSON.stringify(vr.all))
  await c.query(`update public.living_expenses set carry_forward_remaining = null where id = $1`, [exp(2)])
  // Revision 2 of the script (14 Dec 2026): the marker checks still run, and still catch a bad marker, where this package is installed
  vr = await verdict(c, RECON); rec('RECONCILIATION SCRIPT (rev 2): with the package installed, the marker checks run (40 is PASS, not N/A)', vr.all.find((x) => x.seq === 40).status === 'PASS' && /violations=0/.test(vr.all.find((x) => x.seq === 40).detail), JSON.stringify(vr.all.find((x) => x.seq === 40)))
  await c.query('begin'); await c.query('alter table public.living_maintenance_months disable trigger living_recovery_consumption_immutable')
  await c.query('alter table public.living_maintenance_months drop constraint living_maintenance_months_recovery_consumption_check')
  await c.query(`update public.living_maintenance_months set recovery_consumption = 'bogus' where id = (select id from public.living_maintenance_months limit 1)`)
  vr = await verdict(c, RECON); await c.query('rollback')
  rec('RECONCILIATION SCRIPT (rev 2): detects a planted invalid period marker as FAIL (check 40)', vr.overall === 'FAIL' && vr.fails.includes(40), JSON.stringify(vr.fails))
  await c.query('begin'); await c.query('alter table public.living_maintenance_months rename column recovery_consumption to rx_hidden_marker')
  vr = await verdict(c, RECON); await c.query('rollback')
  rec('RECONCILIATION SCRIPT (rev 3): a missing column while the package\'s guard function and trigger are present is INCONSISTENT: checks 35 and 40 FAIL, never N/A', vr.overall === 'FAIL' && vr.fails.includes(35) && vr.fails.includes(40) && !vr.all.some((x) => x.status === 'N/A') && /column missing, guard function present, guard trigger present/.test(vr.all.find((x) => x.seq === 35).detail), JSON.stringify(vr.all.map((x) => x.seq + ':' + x.status + ':' + x.detail)))
  const dropAll = async () => { await c.query('drop trigger living_recovery_consumption_immutable on public.living_maintenance_months'); await c.query('drop function public.living_guard_recovery_consumption() cascade'); await c.query('alter table public.living_maintenance_months drop column recovery_consumption cascade') }
  await c.query('begin'); await dropAll(); vr = await verdict(c, RECON); await c.query('rollback')
  rec('RECONCILIATION SCRIPT (rev 3): on a database where the package is entirely absent, only the marker check is N/A; 35 and every other check run and PASS', vr.overall === 'PASS' && vr.all.find((x) => x.seq === 40).status === 'N/A' && vr.all.find((x) => x.seq === 35).status === 'PASS' && [10, 20, 30].every((s) => vr.all.find((x) => x.seq === s).status === 'PASS') && /did not apply/.test(vr.all[0].detail), JSON.stringify(vr.all.map((x) => x.seq + ':' + x.status)))
  await c.query('begin'); await dropAll()
  if ((await c.query(`select to_regclass('nivenxa_ops.migration_history') is null as m`)).rows[0].m) { await c.query('create schema if not exists nivenxa_ops'); await c.query('create table nivenxa_ops.migration_history (file_name text not null, status text not null)'); await c.query(`insert into nivenxa_ops.migration_history values ('20261208100000_living_recovery_atomic_publication.sql', 'committed')`) }
  else await c.query(`insert into nivenxa_ops.migration_history (run_id, file_name, sha256, approval_ref, target, status, started_at) values (gen_random_uuid(), '20261208100000_living_recovery_atomic_publication.sql', 'x', 'test', 'local', 'committed', now())`)
  vr = await verdict(c, RECON); await c.query('rollback')
  rec('RECONCILIATION SCRIPT (rev 3): when the migration history says the package was applied but its parts are missing, the state is INCONSISTENT and FAILS (a history mismatch never skips a check)', vr.overall === 'FAIL' && vr.fails.includes(35) && vr.fails.includes(40) && /records it as applied/.test(vr.all.find((x) => x.seq === 35).detail), JSON.stringify(vr.all.map((x) => x.seq + ':' + x.status + ':' + x.detail)))
  const rd =await rows(c, RECON); rec('RECONCILIATION SCRIPT: read-only output has no description, name or email text (identifiers and counts only)', rd.every((x) => !/Lift|@/.test(JSON.stringify(x))), JSON.stringify(rd).slice(0, 200))
  vr = await verdict(c, VERIFY); rec('VERIFICATION SCRIPT: all checks PASS on the migrated database', vr.overall === 'PASS' && vr.fails.length === 0, JSON.stringify(vr.all))
  await c.query(`grant execute on function public.living_publish_period(uuid) to anon`); vr = await verdict(c, VERIFY)
  rec('VERIFICATION SCRIPT: FAILS when anon is granted EXECUTE', vr.overall === 'FAIL' && vr.fails.includes(40), JSON.stringify(vr.fails))
  await c.query(`revoke execute on function public.living_publish_period(uuid) from anon`)
  await c.query(`alter table public.living_maintenance_months disable trigger living_recovery_consumption_immutable`); vr = await verdict(c, VERIFY)
  rec('VERIFICATION SCRIPT: FAILS when the guard trigger is disabled', vr.overall === 'FAIL' && vr.fails.includes(70), JSON.stringify(vr.fails))
  await c.query(`revoke execute on function public.living_publish_period(uuid) from authenticated`); vr = await verdict(c, VERIFY)
  rec('VERIFICATION SCRIPT: FAILS when authenticated loses EXECUTE', vr.fails.includes(40), JSON.stringify(vr.fails))
  const rcv = await err(() => c.query(RECOVER)); vr = await verdict(c, VERIFY)
  rec('FORWARD RECOVERY: restores EXECUTE for authenticated and re-enables the guard trigger; verification is PASS again', !rcv && vr.overall === 'PASS', rcv ? rcv.message : JSON.stringify(vr.fails))
  const again = await err(() => c.query(RECOVER)); rec('FORWARD RECOVERY: idempotent (a second run succeeds and changes nothing)', !again, again && again.message)
  const cnt = (await rows(c, `select (select count(*)::int from public.living_expenses) e, (select count(*)::int from public.living_maintenance_months) p, (select count(*)::int from public.living_expenses where carry_forward_remaining is not null) o`))[0]
  rec('FORWARD RECOVERY: touched no data (4 expenses, 8 periods, all counters still NULL)', cnt.e === 4 && cnt.p === 8 && cnt.o === 0, JSON.stringify(cnt))
  await c.query(`create or replace function public.living_publish_period(p_period_id uuid) returns jsonb language sql set search_path = '' as $f$ select '{}'::jsonb $f$`)
  const mod = await err(() => c.query(RECOVER)); await c.query('rollback').catch(() => {}); vr = await verdict(c, VERIFY)
  rec('FORWARD RECOVERY: REFUSES to bless a modified function body (aborts), and verification FAILS on it', mod && /not exactly the approved body/.test(mod.message) && vr.fails.includes(50), mod && mod.message)
  await c.end()
  const empty = await fresh('rx_empty', null); vr = await verdict(empty, VERIFY).catch((x) => ({ overall: 'ERROR ' + x.message, fails: [], all: [] }))
  rec('VERIFICATION SCRIPT: does NOT pass on a database where the migration has NOT been applied (it fails or errors; a SQL error counts as FAILED verification)', vr.overall !== 'PASS', JSON.stringify(vr.overall)); await empty.end().catch(() => {})
  const nopre = await fresh('rx_empty2', null); const rr = await err(() => nopre.query(RECOVER)); rec('FORWARD RECOVERY: aborts with nothing changed on a database without the migration', rr && /required object is missing/.test(rr.message), rr && rr.message); await nopre.end()

  console.log(`\nPostgreSQL ${v}: ${results.filter((x) => x.ok).length} passed, ${fails} failed`)
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(repo, 'supabase', 'proposed', f))).digest('hex')
  if (out) fs.writeFileSync(out, JSON.stringify({ date: new Date().toISOString(), postgres: v, files: Object.fromEntries(['20261208100000_living_recovery_atomic_publication.sql', 'living-recovery-post-deploy-verification.sql', 'living-recovery-reconciliation.sql', 'living-recovery-forward-recovery.sql'].map((f) => [f, sha(f)])), passed: results.filter((x) => x.ok).length, failed: fails, results }, null, 1))
  process.exit(fails ? 1 : 0)
})().catch((x) => { console.error('ERR', x.stack || x.message); process.exit(2) })
