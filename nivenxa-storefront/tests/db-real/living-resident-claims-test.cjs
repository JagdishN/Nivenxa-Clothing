/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Resident expense claims (R55, package 7l) on REAL local PostgreSQL with synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-resident-claims-test.cjs [results.json]
// The owner's decisions of 17 December 2026 (all option (a)): suspected duplicates are flagged for review, never silently rejected; a document of a rejected claim is
// reusable only by its claimant, and the new claim is linked to the earlier one; nobody who made, submitted or belongs to the paying flat decides a claim, and with nobody
// eligible the claim waits; rejection is final and "return for correction" is the way to fix a claim. Nothing posts before approval; nothing posts twice.
const fs = require('fs'), crypto = require('crypto')
const { Client } = require('pg')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const DB = 'wb_resident_claims'
const dir = manifest.dir + '/'
const P7L = manifest.ordered().find((p) => p.key === '7l')
const uid = (n) => `${String(n).padStart(2, '0')}000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
// A: admin1, admin2 (an administrator who also lives in flat 101), treasurer, auditor; owner1 (101), co101 (tenant of 101), owner2 (102), owner3 (103)
// B: its only administrator adminB also belongs to flat 201, whose owner ownerB claims: nobody eligible. L: an apartment that keeps its earlier records (legacy).
const U = { admin1: uid(1), admin2: uid(2), treas: uid(3), audit: uid(4), owner1: uid(5), co101: uid(6), owner2: uid(7), owner3: uid(8), adminB: uid(9), ownerB: uid(10), adminL: uid(11), outsider: uid(12) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', L = 'c0000000-0000-4000-8000-00000000000c'
const FL = { 101: 'f1000000-0000-4000-8000-000000000101', 102: 'f1000000-0000-4000-8000-000000000102', 103: 'f1000000-0000-4000-8000-000000000103', 201: 'f2000000-0000-4000-8000-000000000201', 202: 'f2000000-0000-4000-8000-000000000202', 301: 'f3000000-0000-4000-8000-000000000301' }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 900))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const err = async (f) => { try { await f(); return null } catch (e) { return e } }
const code = async (u, sql, p) => (await err(() => W(u, sql, p)) || {}).code ?? null
const msg = async (u, sql, p) => (await err(() => W(u, sql, p)) || {}).message ?? null
const S = async (sql, p) => (await c.query(sql, p)).rows
const see = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, false)
const url = () => { const x = new URL(BASE); x.pathname = '/' + DB; return x.toString() }
const caller = async () => { const k = new Client({ connectionString: url() }); await k.connect(); return k }
const as = async (k, u, sql, p) => { await k.query('begin'); try { await k.query('set local role authenticated'); await k.query(`select set_config('request.jwt.claim.sub', $1, true)`, [u]); const r = await k.query(sql, p); await k.query('commit'); return r.rows } catch (e) { await k.query('rollback'); throw e } }
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex')
const path = (ap, ex, name) => `${ap}/${ex}/${crypto.randomUUID()}-${name}`
const st = async (e) => (await S('select status, claim_round, suspected_duplicate, previous_claim_id from public.biz_expenses where id = $1', [e]))[0]
const txns = async () => (await S('select count(*)::int n from public.fnd_ledger_transactions'))[0].n
const events = async (e) => (await S('select action from public.biz_expense_events where expense_id = $1 order by id', [e])).map((x) => x.action)
const claim = (u, flat, amount, date, vendor, what, ap = A) => W(u, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,$6,$5,$3,$4,$4,'operating','resident',$2,null)`, [ap, flat, amount, date, what, vendor])
const doc = (u, ap, e, s, name = 'bill.pdf') => W(u, `public.biz_add_expense_document($1,$2,$3,'application/pdf',1000)`, [e, path(ap, e, name), s])
const docCode = (u, ap, e, s) => code(u, `public.biz_add_expense_document($1,$2,$3,'application/pdf',1000)`, [e, path(ap, e, 'bill.pdf'), s])
const ready = async (u, e) => { await W(u, 'public.biz_submit_expense($1)', [e]); await W(U.treas, `public.biz_decide_recovery($1,'none')`, [e]) }

;(async () => {
  console.log('== living-resident-claims (package 7l) on real PostgreSQL (local) ==')
  if (!P7L) throw new Error('package 7l is not in the manifest')
  c = await createDb(BASE, DB)
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  for (const [id, n, u] of [[A, 'Claims Court', U.admin1], [B, 'Small Block', U.adminB], [L, 'Old Ways', U.adminL]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 3), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, { 1: A, 2: B, 3: L }[no[0]], no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.admin2, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.audit, A, 'owner', null], [U.owner1, A, 'owner', FL[101]], [U.co101, A, 'owner', null], [U.owner2, A, 'owner', FL[102]],
    [U.owner3, A, 'owner', FL[103]], [U.adminB, B, 'admin', null], [U.ownerB, B, 'owner', FL[201]], [U.adminL, L, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  // L keeps its earlier (legacy) records
  await c.query(`insert into public.living_maintenance_months (apartment_id, month, line_items, status, created_by, period_end) values ($1,'2026-10-01','[{"label":"Guard","amount":6000}]','published',$2,'2026-10-31')`, [L, U.adminL])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.adminB, B], [U.adminL, L]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  // the new system's relationships the earlier memberships cannot express: admin2 co-owns 101, co101 rents 101, adminB co-owns 201; the auditor role
  const mem = async (u, ap) => (await S('select id from public.fnd_memberships where user_id = $1 and apartment_id = $2', [u, ap]))[0].id
  for (const [u, ap, f, r] of [[U.admin2, A, FL[101], 'co_owner'], [U.co101, A, FL[101], 'tenant'], [U.adminB, B, FL[201], 'co_owner']])
    await c.query(`insert into public.fnd_flat_relationships (apartment_id, flat_id, membership_id, relationship, valid_during) values ($1,$2,$3,$4,daterange('2026-01-01', null, '[)'))`, [ap, f, await mem(u, ap), r])
  await c.query(`insert into public.fnd_management_roles (apartment_id, membership_id, role, valid_during) values ($1,$2,'auditor',daterange('2026-01-01', null, '[)'))`, [A, await mem(U.audit, A)])
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7l')
  for (const p of pk.slice(0, at)) { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  const RECON = fs.readFileSync(dir + 'financial-acceptance-reconciliation.sql', 'utf8')
  const reconFails = async () => (await S(RECON)).filter((x) => x.status === 'FAIL').map((x) => x.seq + ':' + x.detail)
  rec('SETUP: A and B are active (new, with settings), L keeps its earlier records (legacy)', J(await S(`select public.biz_i_lifecycle($1) a, public.biz_i_lifecycle($2) b, public.biz_i_lifecycle($3) l`, [A, B, L])) === J([{ a: 'active', b: 'active', l: 'legacy' }]),
    J(await S(`select public.biz_i_lifecycle($1) a, public.biz_i_lifecycle($2) b, public.biz_i_lifecycle($3) l`, [A, B, L])))
  // the single approval policy and a published bill (so that a reimbursement can be adjusted against it)
  const rq0 = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person sets up this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq0])
  await W(U.admin1, `public.biz_propose_maintenance_policy($1,'2026-11-01','equal',4000,null,null,null,null,false,null,null,'a synthetic policy for this test')`, [A]).then(async (id) => { await W(U.admin1, `public.biz_decide_change($1,true,'ok fine',true)`, [id]); await W(U.admin1, `public.biz_apply_change($1,true)`, [id]) })
  const nov = await W(U.treas, `public.biz_create_period($1,'2026-11-01')`, [A]); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [nov]); await W(U.treas, 'public.biz_calculate_period($1)', [nov]); await W(U.treas, `public.biz_publish_period($1,'publish-nov')`, [nov])
  // an expense that already exists before the package (round 1 after installation)
  const old = await claim(U.owner1, FL[101], 250, '2026-10-02', 'Old Hardware', 'An earlier claim, before the package'); await ready(U.owner1, old); await W(U.admin1, 'public.biz_approve_expense($1)', [old])

  // ══ 1. Installation ══
  const pre = await S(fs.readFileSync(dir + 'resident-claims-pre-check.sql', 'utf8'))
  rec('INSTALL: the pre-check passes', pre[0].status === 'PASS', J(pre.filter((x) => x.status === 'FAIL')))
  const bytes = fs.readFileSync(dir + P7L.file)
  rec('INSTALL: the package file is exactly the manifest entry (SHA-256, LF, no BOM)', crypto.createHash('sha256').update(bytes).digest('hex') === P7L.sha256 && !bytes.includes(13) && bytes[0] !== 0xef)
  const t0 = await txns()
  await c.query('begin'); await c.query(readMigration(P7L.file)); const post = await S(fs.readFileSync(dir + 'resident-claims-post-deploy-verification.sql', 'utf8')); await c.query('commit')
  rec('INSTALL: the post-deployment verification passes inside the transaction', post[0].status === 'PASS', J(post.filter((x) => x.status === 'FAIL')))
  rec('INSTALL: a second run is refused, and the pre-check now refuses too', (await err(() => c.query(readMigration(P7L.file)))) !== null && (await S(fs.readFileSync(dir + 'resident-claims-pre-check.sql', 'utf8')))[0].status === 'FAIL')
  rec('INSTALL: the existing claim keeps its state, is in round 1 and unflagged; its approval is in round 1; nothing was posted', J(await st(old)) === J({ status: 'approved', claim_round: 1, suspected_duplicate: false, previous_claim_id: null })
    && (await S('select round from public.biz_expense_approvals where expense_id = $1', [old])).every((x) => x.round === 1) && await txns() === t0)
  const cv = await S(fs.readFileSync(dir + 'cumulative-verification.sql', 'utf8'))
  rec('INSTALL: the cumulative verification passes with 7l counted (check 480)', cv[0].status === 'PASS' && cv.find((x) => num(x.seq) === 480).status === 'PASS', J(cv.filter((x) => x.status === 'FAIL')))
  // R55-C1 (18 Dec 2026): correction to 7l, installed right after it everywhere (hosted Supabase refuses its DELETE without WHERE; see r55c1-*.sql)
  const C1 = fs.readFileSync(dir + 'r55c1-claim-detect-safeupdate.sql', 'utf8')
  const c1pre = await S(fs.readFileSync(dir + 'r55c1-pre-check.sql', 'utf8'))
  rec('R55-C1: the pre-check passes on the 7l body', c1pre[0].status === 'PASS', J(c1pre.concat(await S(`select pg_get_userbyid(proowner) o, proacl::text acl from pg_proc where oid = 'public.biz_i_claim_detect(uuid)'::regprocedure`))))
  await c.query('begin'); await c.query(C1); const c1post = await S(fs.readFileSync(dir + 'r55c1-post-deploy-verification.sql', 'utf8')); await c.query('commit')
  rec('R55-C1: installed; its post-deployment verification passes (no DELETE without WHERE in any public function), and 7l\'s still passes', c1post[0].status === 'PASS' && (await S(fs.readFileSync(dir + 'resident-claims-post-deploy-verification.sql', 'utf8')))[0].status === 'PASS', J(c1post.filter((x) => x.status === 'FAIL')))
  rec('R55-C1: a second run is refused', (await err(() => c.query(C1))) !== null)
  for (const p of pk.slice(at + 1)) await c.query(readMigration(p.file))

  // ══ 2. Submission and documents ══
  const c1 = await claim(U.owner1, FL[101], 1500, '2026-11-20', 'Ace Plumbing', 'Pump repair paid by 101')
  rec('CLAIM: a resident cannot claim for another flat (42501)', await code(U.owner1, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,null,'x',100,'2026-11-20','2026-11-20','operating','resident',$2,null)`, [A, FL[102]]) === '42501')
  rec('CLAIM: a claim cannot be submitted without its bill or receipt (55000)', await code(U.owner1, 'public.biz_submit_expense($1)', [c1]) === '55000' && (await st(c1)).status === 'draft')
  rec('CLAIM: a resident-funded expense recorded by the treasurer keeps the earlier behaviour: it may be submitted without a receipt (existing management workflow unchanged)', await (async () => { const m = await claim(U.treas, FL[102], 77.7, '2026-08-03', null, 'Recorded by the treasurer for flat 102'); await W(U.treas, 'public.biz_submit_expense($1)', [m]); return (await st(m)).status === 'submitted' })())
  const X = sha('receipt-x'), Y = sha('receipt-y')
  await doc(U.owner1, A, c1, X)
  rec('CLAIM: another resident cannot attach the same receipt to their own claim (23505)', await (async () => { const c2 = await claim(U.owner2, FL[102], 400, '2026-11-01', null, 'Light fitting'); return docCode(U.owner2, A, c2, X) })() === '23505')
  rec('CLAIM: the receipt of a claim cannot be put on an association expense either (23505)', await (async () => { const m = await W(U.treas, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,'Vendor','Association copy',1500,'2026-11-20','2026-11-20','operating','bank',null,null)`, [A]); return docCode(U.treas, A, m, X) })() === '23505')
  rec('UNCHANGED: two association expenses may still carry the same document (no resident claim involved)', await (async () => {
    const m1 = await W(U.treas, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,'V','Assoc 1',10,'2026-11-02','2026-11-02','operating','bank',null,null)`, [A]), m2 = await W(U.treas, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,'V','Assoc 2',10,'2026-11-02','2026-11-02','operating','bank',null,null)`, [A])
    return (await docCode(U.treas, A, m1, Y)) === null && (await docCode(U.treas, A, m2, Y)) === null })())
  const tSub = await txns()
  await W(U.owner1, 'public.biz_submit_expense($1)', [c1]); await W(U.treas, `public.biz_decide_recovery($1,'none')`, [c1])
  rec('CLAIM: submitted in round 1, not flagged; the history says submitted; nothing posted', J(await st(c1)) === J({ status: 'submitted', claim_round: 1, suspected_duplicate: false, previous_claim_id: null }) && J(await events(c1)) === J(['submitted']) && await txns() === tSub)

  // ══ 3. Who may decide ══
  rec('DECIDE: the claimant cannot approve (not an administrator or treasurer: 42501)', await code(U.owner1, 'public.biz_approve_expense($1)', [c1]) === '42501')
  rec('DECIDE: an administrator who co-owns the paying flat can neither approve, return, reject nor review it (42501, explicit reason)',
    await code(U.admin2, 'public.biz_approve_expense($1)', [c1]) === '42501' && await code(U.admin2, `public.biz_return_expense($1,'please attach a clearer copy')`, [c1]) === '42501'
    && await code(U.admin2, `public.biz_reject_expense($1,'not a valid claim')`, [c1]) === '42501' && /member of the flat that paid/.test(await msg(U.admin2, 'public.biz_approve_expense($1)', [c1])))
  rec('DECIDE: the auditor has no approval power (42501); the other apartment\'s administrator is refused exactly as for an id that does not exist (7n, CS-03)', await code(U.audit, 'public.biz_approve_expense($1)', [c1]) === '42501'
    && await code(U.adminB, 'public.biz_approve_expense($1)', [c1]) === 'PT404' && await code(U.adminB, 'public.biz_approve_expense($1)', ['ffffffff-0000-4000-8000-000000000000']) === 'PT404')
  const ds = await see(U.admin2, 'select decision from public.biz_v_expense_claim_review where expense_id = $1', [c1])
  rec('DECIDE: the managers\' view tells admin2 why not, and counts 2 eligible deciders (admin1, treasurer)', ds.length === 1 && ds[0].decision.may_decide === false && /flat that paid/.test(ds[0].decision.reason) && ds[0].decision.eligible_deciders === 2, J(ds))
  const c3 = await claim(U.treas, FL[102], 300, '2026-11-03', null, 'Filed by the treasurer for flat 102')
  await doc(U.treas, A, c3, sha('c3')); await ready(U.treas, c3)
  rec('DECIDE: under the "single" policy a treasurer who files a claim for a flat cannot approve it (42501); another administrator can',
    await code(U.treas, 'public.biz_approve_expense($1)', [c3]) === '42501' && await code(U.admin1, 'public.biz_approve_expense($1)', [c3]) === null && (await st(c3)).status === 'approved')

  // ══ 4. Return for correction, rounds ══
  const rq1 = await W(U.admin1, `public.biz_propose_approval_policy($1,'threshold',1000,'two approvals above 1000')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq1])
  const c4 = await claim(U.owner2, FL[102], 1800, '2026-11-25', 'Lift Co', 'Lift door repair paid by 102'); await doc(U.owner2, A, c4, sha('c4')); await ready(U.owner2, c4)
  await W(U.admin1, 'public.biz_approve_expense($1)', [c4])
  rec('ROUNDS: above the threshold one approval is not enough (still submitted)', (await st(c4)).status === 'submitted')
  rec('RETURN: a reason of at least 10 characters is required (22023)', await code(U.treas, `public.biz_return_expense($1,'fix it')`, [c4]) === '22023')
  const tRet = await txns()
  await W(U.treas, `public.biz_return_expense($1,'the receipt date is unreadable, please attach a clearer copy')`, [c4])
  rec('RETURN: the claim is returned with its reason; approving a returned claim is refused (55000); nothing posted', (await st(c4)).status === 'returned' && await code(U.admin1, 'public.biz_approve_expense($1)', [c4]) === '55000' && await txns() === tRet)
  rec('RETURN: only the claimant may change it (another resident and the treasurer: 42501)', await code(U.owner1, 'public.biz_update_expense_claim($1,1700)', [c4]) === '42501' && await code(U.treas, 'public.biz_update_expense_claim($1,1700)', [c4]) === '42501')
  rec('RETURN: a change is validated (amount, category, earlier claim)', await code(U.owner2, 'public.biz_update_expense_claim($1,-5)', [c4]) === '22023' && await code(U.owner2, `public.biz_update_expense_claim($1,null,null,'NOPE')`, [c4]) === '22023'
    && await code(U.owner2, 'public.biz_update_expense_claim($1,null,null,null,null,null,$2)', [c4, c1]) === '22023')
  await W(U.owner2, `public.biz_update_expense_claim($1,1750,null,null,null,'Lift door repair paid by 102 (corrected amount)')`, [c4])
  const audit = await S(`select detail from public.fnd_audit_events where action = 'expense_claim_updated' and object_id = $1`, [c4])
  rec('RETURN: the change is audited with the previous and the new values', audit.length === 1 && num(audit[0].detail.before.amount) === 1800 && num(audit[0].detail.after.amount) === 1750, J(audit))
  const d4 = (await S('select id from public.biz_expense_documents where expense_id = $1', [c4]))[0].id
  rec('RETURN: the claimant may remove a document of a returned claim and add a clearer one', await code(U.owner2, `public.biz_remove_expense_document($1,'unreadable copy')`, [d4]) === null && await docCode(U.owner2, A, c4, sha('c4-clear')) === null)
  await W(U.owner2, 'public.biz_submit_expense($1)', [c4])
  rec('RESUBMIT: the same claim in round 2 with its own policy record; the history is kept', J(await st(c4)) === J({ status: 'submitted', claim_round: 2, suspected_duplicate: false, previous_claim_id: null })
    && (await S('select required_approvals from public.biz_expense_round_policies where expense_id = $1 and round = 2', [c4]))[0].required_approvals === 2
    && J(await events(c4)) === J(['submitted', 'approval_recorded', 'returned', 'claim_updated', 'resubmitted']), J(await events(c4)))
  rec('RESUBMIT: a round-1 approval does not count: admin1 may approve again, and one approval is still not enough', await code(U.admin1, 'public.biz_approve_expense($1)', [c4]) === null && (await st(c4)).status === 'submitted'
    && (await S('select count(*)::int n from public.biz_expense_approvals where expense_id = $1 and decision = $2', [c4, 'approve']))[0].n === 2)
  rec('RESUBMIT: approving twice in the same round is refused (23505)', await code(U.admin1, 'public.biz_approve_expense($1)', [c4]) === '23505')
  await W(U.treas, 'public.biz_approve_expense($1)', [c4])
  rec('APPROVE: the second eligible approval of round 2 approves it; nothing posted before recognition', (await st(c4)).status === 'approved' && await txns() === tRet)

  // ══ 5. Recognition and settlement: once ══
  await W(U.treas, 'public.biz_recognise_expense($1)', [c4]); const tRec = await txns()
  const again = await err(() => W(U.treas, 'public.biz_recognise_expense($1)', [c4]))
  rec('RECOGNISE: one ledger transaction under biz:exp:<claim>:recognise; a second call is refused or replayed and posts nothing (' + (again ? again.code : 'replayed') + ')', await txns() === tRec && tRec === tRet + 1
    && (await S(`select count(*)::int n from public.fnd_ledger_transactions where idempotency_key = $1`, ['biz:exp:' + c4 + ':recognise']))[0].n === 1)
  await W(U.treas, `public.biz_pay_expense($1,'reimb-1','2026-12-05',500,'BANK')`, [c4])
  rec('SETTLE: a replay of the same reimbursement posts nothing; the same key with another amount is refused (23505)', (await W(U.treas, `public.biz_pay_expense($1,'reimb-1','2026-12-05',500,'BANK')`, [c4])).replayed === true
    && await code(U.treas, `public.biz_pay_expense($1,'reimb-1','2026-12-05',600,'BANK')`, [c4]) === '23505')
  { const k1 = await caller(), k2 = await caller()
    const r = await Promise.allSettled([as(k1, U.treas, `select public.biz_pay_expense($1,'reimb-2','2026-12-06',200,'BANK')`, [c4]), as(k2, U.admin1, `select public.biz_pay_expense($1,'reimb-2','2026-12-06',200,'BANK')`, [c4])])
    await k1.end(); await k2.end()
    rec('SETTLE: a double-clicked reimbursement (two sessions, same key) posts once', r.every((x) => x.status === 'fulfilled') && (await S(`select count(*)::int n from public.biz_expense_payments where idem_key = 'reimb-2'`))[0].n === 1, J(r.map((x) => x.status + (x.reason ? x.reason.message : '')))) }
  const adj = await W(U.treas, `public.biz_apply_reimbursement_to_bill($1,'adj-1','2026-12-07',300)`, [c4])
  rec('SETTLE: part of the rest is adjusted against flat 102\'s bill', adj && (await S(`select count(*)::int n from public.biz_expense_payments where expense_id = $1 and kind = 'bill_adjustment' and status = 'posted'`, [c4]))[0].n === 1, J(adj))
  rec('SETTLE: more than the claim cannot be paid (23514)', await code(U.treas, `public.biz_pay_expense($1,'reimb-3','2026-12-08',800,'BANK')`, [c4]) === '23514')
  const mine = await see(U.owner2, 'select expense_id, status, claim_round, reimbursed, adjusted_against_bills, outstanding, documents, under_review from public.biz_v_my_expense_claims where expense_id = $1', [c4])
  rec('RESIDENT VIEW: 102 sees the claim recognised, round 2, 700 reimbursed, 300 adjusted, 750 outstanding, 1 document', mine.length === 1 && mine[0].status === 'recognised' && mine[0].claim_round === 2 && num(mine[0].reimbursed) === 700 && num(mine[0].adjusted_against_bills) === 300 && num(mine[0].outstanding) === 750 && mine[0].documents === 1, J(mine))
  const sett = await see(U.owner2, 'select kind, amount from public.biz_v_my_claim_settlements where expense_id = $1 order by paid_date', [c4])
  rec('RESIDENT VIEW: the settlements list shows two reimbursements and one bill adjustment', J(sett.map((x) => x.kind + ':' + num(x.amount))) === J(['direct_reimbursement:500', 'direct_reimbursement:200', 'bill_adjustment:300']), J(sett))
  const ev = await see(U.owner2, 'select action, reason from public.biz_v_my_claim_events where expense_id = $1 order by event_id', [c4])
  rec('RESIDENT VIEW: the history shows the return with its reason, and not who decided', ev.some((x) => x.action === 'returned' && /unreadable/.test(x.reason)) && !Object.keys(ev[0] || {}).includes('actor'), J(ev))

  // ══ 6. Rejection is final; reuse of a rejected claim's document ══
  const c5 = await claim(U.owner3, FL[103], 600, '2026-11-10', 'Glass Works', 'Window pane paid by 103'); const Z = sha('c5-receipt'); await doc(U.owner3, A, c5, Z); await ready(U.owner3, c5)
  await W(U.admin1, `public.biz_reject_expense($1,'the work was not authorised beforehand')`, [c5])
  rec('REJECT: final: it cannot be submitted, returned, approved, changed or given documents (55000)', await code(U.owner3, 'public.biz_submit_expense($1)', [c5]) === '55000' && await code(U.treas, `public.biz_return_expense($1,'please correct this claim')`, [c5]) === '55000'
    && await code(U.admin1, 'public.biz_approve_expense($1)', [c5]) === '55000' && await code(U.owner3, 'public.biz_update_expense_claim($1,500)', [c5]) === '55000' && await docCode(U.owner3, A, c5, sha('more')) === '55000')
  rec('REJECT: the rejected claim and its decision stay (append-only events cannot be changed: 55000)', (await st(c5)).status === 'rejected' && (await err(() => c.query(`update public.biz_expense_events set reason = 'x' where expense_id = $1`, [c5]))).code === '55000'
    && (await err(() => c.query(`delete from public.biz_expense_events where expense_id = $1`, [c5]))).code === '55000')
  rec('REUSE: another person cannot use the rejected claim\'s receipt (23505)', await (async () => { const o = await claim(U.owner1, FL[101], 50, '2026-10-01', null, 'Unrelated'); return docCode(U.owner1, A, o, Z) })() === '23505')
  const c6 = await claim(U.owner3, FL[103], 600, '2026-11-28', 'Glass Works', 'Window pane, now with the committee\'s written approval')
  rec('REUSE: the claimant may use it again on a new claim, which is linked to the rejected one', await docCode(U.owner3, A, c6, Z) === null && (await st(c6)).previous_claim_id === c5 && (await events(c6)).includes('document_reused'))
  await ready(U.owner3, c6)
  const m6 = (await S('select rule, matched_expense_id from public.biz_expense_duplicate_matches where expense_id = $1 order by rule', [c6])).map((x) => x.rule)
  rec('REUSE: on submission it is flagged (never silently rejected), matching the earlier claim by document and as its earlier claim', (await st(c6)).status === 'submitted' && (await st(c6)).suspected_duplicate === true && m6.includes('same_document') && m6.includes('previous_claim'), J(m6))
  rec('REVIEW: approval waits for a review (55000)', await code(U.admin1, 'public.biz_approve_expense($1)', [c6]) === '55000')
  const rv = await see(U.treas, 'select previous_claim, matches, review_needed from public.biz_v_expense_claim_review where expense_id = $1', [c6])
  rec('REVIEW: the approver sees the earlier claim, its rejection reason and its history', rv.length === 1 && rv[0].review_needed === true && rv[0].previous_claim.status === 'rejected' && /not authorised/.test(rv[0].previous_claim.rejected_reason)
    && rv[0].previous_claim.history.some((h) => h.action === 'rejected'), J(rv))
  rec('REVIEW: only an eligible administrator or treasurer reviews, with a reason of 10+ characters', await code(U.owner3, `public.biz_review_duplicate($1,'not_duplicate','the committee approved it in writing')`, [c6]) === '42501'
    && await code(U.audit, `public.biz_review_duplicate($1,'not_duplicate','the committee approved it in writing')`, [c6]) === '42501' && await code(U.treas, `public.biz_review_duplicate($1,'not_duplicate','ok')`, [c6]) === '22023'
    && await code(U.treas, `public.biz_review_duplicate($1,'maybe','the committee approved it in writing')`, [c6]) === '22023')
  const tRv = await txns()
  await W(U.treas, `public.biz_review_duplicate($1,'not_duplicate','the committee approved the work in writing on 27 November')`, [c6])
  rec('REVIEW: after "not a duplicate" it is approved normally; the review posted nothing', await code(U.admin1, 'public.biz_approve_expense($1)', [c6]) === null && (await st(c6)).status === 'approved' && await txns() === tRv
    && (await events(c6)).includes('duplicate_cleared'))
  const evr = await see(U.owner3, 'select action, reason from public.biz_v_my_claim_events where expense_id = $1 order by event_id', [c6])
  rec('RESIDENT VIEW: the claimant sees "flagged" and "cleared", without the reviewer\'s words', evr.some((x) => x.action === 'duplicate_flagged') && evr.filter((x) => x.action.startsWith('duplicate')).every((x) => x.reason === null), J(evr))

  // ══ 7. The two 7-day rules ══
  const c7 = await claim(U.owner1, FL[101], 700, '2026-11-12', 'Spark Electric', 'Switchboard'); await doc(U.owner1, A, c7, sha('c7')); await ready(U.owner1, c7)
  const c8 = await claim(U.owner1, FL[101], 700, '2026-11-17', null, 'Switchboard again'); await doc(U.owner1, A, c8, sha('c8')); await ready(U.owner1, c8)
  const c9 = await claim(U.owner1, FL[101], 700, '2026-11-20', null, 'A different switch'); await doc(U.owner1, A, c9, sha('c9')); await ready(U.owner1, c9)
  const rules = async (e) => (await S('select rule, matched_expense_id m from public.biz_expense_duplicate_matches where expense_id = $1', [e])).map((x) => x.rule + ':' + (x.m === c7 ? 'c7' : x.m === c8 ? 'c8' : x.m))
  rec('RULE 1: same flat, same amount, 5 days apart: flagged', (await st(c8)).suspected_duplicate && (await rules(c8)).includes('same_flat_amount_7d:c7'), J(await rules(c8)))
  rec('RULE 1: 8 days after the first and 3 after the second: flagged only against the second', (await st(c9)).suspected_duplicate && J(await rules(c9)) === J(['same_flat_amount_7d:c8']), J(await rules(c9)))
  rec('RULE 1: the first claim, submitted before the others existed, is not flagged', (await st(c7)).suspected_duplicate === false)
  const c10 = await claim(U.owner2, FL[102], 900, '2026-11-08', 'Ace Plumbing ', 'Drain'); await doc(U.owner2, A, c10, sha('c10'))
  await W(U.treas, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,'ace plumbing','Association paid Ace for the drain',900,'2026-11-05','2026-11-05','operating','bank',null,null)`, [A])
  await ready(U.owner2, c10)
  rec('RULE 2: same vendor (case and spaces ignored), same amount, 3 days apart, against an association expense: flagged', (await st(c10)).suspected_duplicate && (await rules(c10)).some((x) => x.startsWith('same_vendor_amount_7d')), J(await rules(c10)))
  rec('FLAGGED, NOT REJECTED: every flagged claim is still submitted', [(await st(c8)).status, (await st(c9)).status, (await st(c10)).status].every((s) => s === 'submitted'))
  const tDup = await txns()
  await W(U.admin1, `public.biz_review_duplicate($1,'duplicate','the association already paid Ace Plumbing for this drain')`, [c10])
  rec('REVIEW "duplicate": the claim is rejected (finally), with the reason; nothing posted', (await st(c10)).status === 'rejected' && /^Duplicate claim: /.test((await S('select rejected_reason r from public.biz_expenses where id = $1', [c10]))[0].r)
    && J((await events(c10)).slice(-2)) === J(['duplicate_confirmed', 'rejected']) && await txns() === tDup)
  const c11 = await claim(U.owner2, FL[102], 900, '2026-11-09', null, 'Drain, claimed again'); await doc(U.owner2, A, c11, sha('c11')); await ready(U.owner2, c11)
  rec('DECISION 3: a later claim by the same flat that matches the rejected one is linked to it automatically', (await st(c11)).previous_claim_id === c10 && (await rules(c11)).some((x) => x.startsWith('previous_claim')), J(await rules(c11)))

  // ══ 8. Nobody eligible: the claim waits ══
  const cb = await claim(U.ownerB, FL[201], 350, '2026-11-15', null, 'Gate lock paid by 201', B); await doc(U.ownerB, B, cb, sha('cb')); await W(U.ownerB, 'public.biz_submit_expense($1)', [cb]); await W(U.adminB, `public.biz_decide_recovery($1,'none')`, [cb])
  const dsb = await see(U.adminB, 'select decision from public.biz_v_expense_claim_review where expense_id = $1', [cb])
  rec('WAIT: in B the only administrator co-owns the paying flat: approve, return and reject are refused (42501), the view says 0 eligible deciders',
    await code(U.adminB, 'public.biz_approve_expense($1)', [cb]) === '42501' && await code(U.adminB, `public.biz_return_expense($1,'please correct the amount')`, [cb]) === '42501' && dsb[0].decision.eligible_deciders === 0, J(dsb))
  rec('WAIT: waiting never approves: the claim is still submitted, nothing posted for it', (await st(cb)).status === 'submitted' && (await S(`select count(*)::int n from public.fnd_ledger_transactions where idempotency_key like $1`, ['biz:exp:' + cb + '%']))[0].n === 0)

  // ══ 9. Views and isolation ══
  const ids = async (u, v) => (await see(u, `select expense_id from public.${v}`)).map((x) => x.expense_id)
  const o1 = await ids(U.owner1, 'biz_v_my_expense_claims'), co = await ids(U.co101, 'biz_v_my_expense_claims'), o2 = await ids(U.owner2, 'biz_v_my_expense_claims')
  rec('ISOLATION: 101\'s owner sees 101\'s claims, none of 102\'s or 103\'s', o1.includes(c1) && o1.includes(c7) && !o1.includes(c4) && !o1.includes(c5) && !o1.includes(cb))
  rec('ISOLATION: 101\'s tenant sees 101\'s claims (the flat\'s), 102\'s owner does not', co.includes(c1) && !co.includes(c4) && !o2.includes(c1) && o2.includes(c4))
  rec('ISOLATION: B\'s people and an outsider see none of A\'s claims, settlements or history', (await ids(U.adminB, 'biz_v_my_expense_claims')).every((x) => x === cb || false) && !(await ids(U.ownerB, 'biz_v_my_expense_claims')).includes(c1)
    && (await ids(U.outsider, 'biz_v_my_expense_claims')).length === 0 && (await ids(U.outsider, 'biz_v_my_claim_settlements')).length === 0 && (await ids(U.outsider, 'biz_v_my_claim_events')).length === 0 && (await ids(U.outsider, 'biz_v_expense_claim_review')).length === 0)
  rec('ISOLATION: the managers\' view is for managers: residents see nothing, B\'s administrator sees only B, A\'s auditor sees A read-only',
    (await ids(U.owner1, 'biz_v_expense_claim_review')).length === 0 && J(await ids(U.adminB, 'biz_v_expense_claim_review')) === J([cb])
    && (await see(U.audit, 'select decision from public.biz_v_expense_claim_review where expense_id = $1', [c1]))[0].decision.may_decide === false)
  rec('ISOLATION: no client reads the new tables directly (42501)', (await err(() => see(U.admin1, 'select * from public.biz_expense_events'))).code === '42501' && (await err(() => see(U.admin1, 'select * from public.biz_expense_duplicate_matches'))).code === '42501')
  rec('ISOLATION: visitors read no view (42501)', await (async () => { await c.query('begin'); await c.query('set local role anon'); const e = await err(() => c.query('select * from public.biz_v_my_expense_claims')); await c.query('rollback'); return e && e.code === '42501' })())
  await c.query(`update public.fnd_memberships set status = 'revoked', revoked_at = now(), revoked_by = $1, revoke_reason = 'moved out' where user_id = $2 and apartment_id = $3`, [U.admin1, U.co101, A])
  rec('ISOLATION: a revoked membership sees no claim any more', (await ids(U.co101, 'biz_v_my_expense_claims')).length === 0)

  // ══ 10. Concurrency ══
  { const e = await claim(U.owner1, FL[101], 1200, '2026-10-20', null, 'Tank cleaning'); await doc(U.owner1, A, e, sha('cc1')); await ready(U.owner1, e)
    const k1 = await caller(), k2 = await caller()
    const r = await Promise.allSettled([as(k1, U.admin1, 'select public.biz_approve_expense($1)', [e]), as(k2, U.treas, 'select public.biz_approve_expense($1)', [e])]); await k1.end(); await k2.end()
    rec('CONCURRENCY: two approvals at once (two needed): approved once, two approvals, one "approved" event', r.every((x) => x.status === 'fulfilled') && (await st(e)).status === 'approved' && (await events(e)).filter((x) => x === 'approved').length === 1, J(r.map((x) => x.status))) }
  { const e = await claim(U.owner1, FL[101], 90, '2026-10-21', null, 'Bulb'); await doc(U.owner1, A, e, sha('cc2')); await ready(U.owner1, e); await W(U.treas, `public.biz_return_expense($1,'please add the shop name to the claim')`, [e])
    const k1 = await caller(), k2 = await caller()
    const r = await Promise.allSettled([as(k1, U.owner1, 'select public.biz_submit_expense($1)', [e]), as(k2, U.owner1, 'select public.biz_submit_expense($1)', [e])]); await k1.end(); await k2.end()
    rec('CONCURRENCY: a double-clicked resubmission: one succeeds, the other is refused (55000); round 2 exactly once', r.filter((x) => x.status === 'fulfilled').length === 1 && r.find((x) => x.status === 'rejected').reason.code === '55000' && (await st(e)).claim_round === 2
      && (await S('select count(*)::int n from public.biz_expense_round_policies where expense_id = $1', [e]))[0].n === 1) }
  { const e = await claim(U.owner1, FL[101], 95, '2026-10-22', null, 'Tap'); await doc(U.owner1, A, e, sha('cc3')); await ready(U.owner1, e)
    const k1 = await caller(), k2 = await caller()
    const r = await Promise.allSettled([as(k1, U.treas, `select public.biz_return_expense($1,'please add the shop name to the claim')`, [e]), as(k2, U.admin1, 'select public.biz_approve_expense($1)', [e])]); await k1.end(); await k2.end()
    const s = (await st(e)).status
    rec('CONCURRENCY: return and approval at once: exactly one wins and the state matches it', r.filter((x) => x.status === 'fulfilled').length === 1 && ((r[0].status === 'fulfilled' && s === 'returned') || (r[1].status === 'fulfilled' && s === 'approved')), J({ s, r: r.map((x) => x.status) })) }

  // ══ 11. Lifecycle, recovery switch, audit, reconciliation ══
  { const e = await err(() => W(U.adminL, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,null,'x',100,'2026-11-20','2026-11-20','operating','resident',$2,null)`, [L, FL[301]]))
    rec('LIFECYCLE: a claim cannot be made in an apartment that keeps its earlier records (' + (e && e.code) + ': ' + (e && e.message.slice(0, 80)) + ')', e !== null && e.code !== '42883' && e.code !== '42703' && (await S('select count(*)::int n from public.biz_expenses where apartment_id = $1', [L]))[0].n === 0) }
  await c.query(fs.readFileSync(dir + 'resident-claims-forward-recovery.sql', 'utf8'))
  { const e = await claim(U.owner1, FL[101], 97, '2026-10-23', null, 'Hinge'); await doc(U.owner1, A, e, sha('rec1')); await ready(U.owner1, e)
    rec('RECOVERY SWITCH: return, change and review are switched off (42501); approval still works with its protections', await code(U.treas, `public.biz_return_expense($1,'please add the shop name to the claim')`, [e]) === '42501'
      && await code(U.owner1, 'public.biz_update_expense_claim($1,1)', [e]) === '42501' && await code(U.admin2, 'public.biz_approve_expense($1)', [e]) === '42501' && await code(U.admin1, 'public.biz_approve_expense($1)', [e]) === null)
    await c.query(fs.readFileSync(dir + 'resident-claims-forward-recovery-reenable.sql', 'utf8'))
    rec('RECOVERY SWITCH: re-enabled, the functions work again, for signed-in users only', (await S(`select has_function_privilege('authenticated', 'public.biz_return_expense(uuid,text)', 'EXECUTE') a, has_function_privilege('anon', 'public.biz_return_expense(uuid,text)', 'EXECUTE') b`))[0].a === true
      && (await S(`select has_function_privilege('anon', 'public.biz_return_expense(uuid,text)', 'EXECUTE') b`))[0].b === false) }
  const acts = (await S(`select distinct action from public.fnd_audit_events where action like 'expense%'`)).map((x) => x.action)
  rec('AUDIT: returning, changing, flagging and reviewing are in the audit trail', ['expense_returned', 'expense_claim_updated', 'expense_duplicate_flagged', 'expense_duplicate_reviewed'].every((a) => acts.includes(a)), J(acts))
  const cv2 = await S(fs.readFileSync(dir + 'cumulative-verification.sql', 'utf8'))
  rec('END: the cumulative verification still passes', cv2[0].status === 'PASS', J(cv2.filter((x) => x.status === 'FAIL')))
  const rf = await reconFails()
  rec('END: the strict financial reconciliation has no FAIL (the ledger balances, claims settle within their amounts)', rf.length === 0, J(rf))
  rec('END: every claim settled within its amount', (await S(`select count(*)::int n from public.biz_expenses e where (select coalesce(sum(amount), 0) from public.biz_expense_payments p where p.expense_id = e.id and p.status = 'posted') > e.amount`))[0].n === 0)

  const out = process.argv[2]; if (out) fs.writeFileSync(out, J({ suite: 'living-resident-claims', at: new Date().toISOString(), passed: results.length - fails, failed: fails, results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`)
  await c.end(); process.exit(fails ? 1 : 0)
})().catch(async (e) => { console.error('UNEXPECTED ERROR', e); try { await c.end() } catch { /* already closed */ } process.exit(2) })
