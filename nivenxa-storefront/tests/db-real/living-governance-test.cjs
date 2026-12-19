/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Approval governance (package 6y) on REAL local PostgreSQL, synthetic data: nobody becomes a one-person approver by removing the others. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-governance-test.cjs [results.json]
const fs = require('fs')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${String(n).padStart(2, '0')}000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const U = { admin1: uid(1), treas: uid(2), admin2: uid(3), owner1: uid(4), other: uid(6), c1: uid(11), c2: uid(12), c3: uid(13), d1: uid(21), d2: uid(22), newbie: uid(30), c4: uid(14), res: uid(31) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', C = 'c0000000-0000-4000-8000-00000000000c', D = 'd0000000-0000-4000-8000-00000000000d'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 201: 'f4000000-0000-4000-8000-000000000004' }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 700))) }
const J = JSON.stringify
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const err = async (f) => { try { await f(); return null } catch (e) { return e } }
const code = async (u, sql, p) => (await err(() => W(u, sql, p)) || {}).code ?? null
const S = async (sql, p) => (await c.query(sql, p)).rows
const mem = async (u, a) => (await S('select id from public.fnd_memberships where user_id = $1 and apartment_id = $2', [u, a]))[0].id
const exp = (u, a, amt) => W(u, `public.biz_create_expense($1,'SECURITY',null,'Vendor','Test spending',$2,'2026-10-05','2026-10-05','operating','bank',null,'OPERATING')`, [a, amt])
const prep = async (u, a, amt) => { const id = await exp(u, a, amt); await W(u, `public.biz_decide_recovery($1,'none')`, [id]); await W(u, 'public.biz_submit_expense($1)', [id]); return id }
const status = async (id) => (await S('select status from public.biz_expenses where id = $1', [id]))[0].status
const ask = (u, a, kind, m, role, single = false) => W(u, `public.biz_request_governance_change($1,$2,$3,$4,$5,'synthetic governance test')`, [a, kind, m, role, single])
const decide = (u, id, ok = true) => code(u, `public.biz_decide_governance_change($1,$2,'decided in test')`, [id, ok])
const gstatus = async (id) => (await S('select status from public.biz_governance_requests where id = $1', [id]))[0].status
const posters = async (a) => (await S('select public.biz_i_posters($1) n', [a]))[0].n

;(async () => {
  c = await createDb(BASE, 'wb_governance')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  for (const [id, n, u] of [[A, 'A', U.admin1], [B, 'B', U.other], [C, 'C', U.c1], [D, 'D', U.d1]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'x','x',$3,$4)`, [id, n, 'J' + n, u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.admin2, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.other, B, 'admin', null],
    [U.c1, C, 'admin', null], [U.c2, C, 'admin', null], [U.c3, C, 'treasurer', null], [U.d1, D, 'admin', null], [U.d2, D, 'treasurer', null], [U.newbie, A, 'owner', null], [U.c4, C, 'owner', null], [U.res, A, 'owner', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B], [U.c1, C], [U.d1, D]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query("update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')")
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '6y')
  const load = async (p) => { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  for (const p of pk.slice(0, at)) await load(p)

  // ══ 0. The gap, before the package (negative control, rolled back) ══
  const before = await run(c, U.admin1, async () => {
    for (const u of [U.treas, U.admin2]) await c.query(`select public.biz_remove_role((select id from public.fnd_memberships where user_id = $1 and apartment_id = $2), (select role from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id where m.user_id = $1 and m.apartment_id = $2 and upper_inf(r.valid_during) limit 1))`, [u, A])
    const id = (await c.query(`select public.biz_create_expense($1,'SECURITY',null,'Vendor','my own spending',900,'2026-10-05','2026-10-05','operating','bank',null,'OPERATING') r`, [A])).rows[0].r
    await c.query(`select public.biz_decide_recovery($1,'none')`, [id]); await c.query('select public.biz_submit_expense($1)', [id]); await c.query('select public.biz_approve_expense($1)', [id])
    return (await c.query('select status from public.biz_expenses where id = $1', [id])).rows[0].status
  }, false)
  rec('BEFORE THE PACKAGE (negative control): one administrator removed the other two and approved their own spending at once', before === 'approved', before)
  const ledger0 = J(await S('select id, amount from public.fnd_ledger_entries order by id'))
  for (const p of pk.slice(at)) await load(p)
  rec('THE PACKAGE changes no financial record and no role', J(await S('select id, amount from public.fnd_ledger_entries order by id')) === ledger0 && await posters(A) === 3)
  const sec = (await S(`select (select relrowsecurity and not has_table_privilege('authenticated', oid, 'INSERT,UPDATE,DELETE') and not has_table_privilege('anon', oid, 'SELECT') from pg_class where relname = 'biz_governance_requests') t,
    (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'biz\\_i\\_%' and has_function_privilege('authenticated',p.oid,'EXECUTE') or (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%') and has_function_privilege('anon',p.oid,'EXECUTE'))) f`))[0]
  rec('SECURITY: row-level security, no client writes, no internal helper callable, nothing open to anonymous users', sec.t && Number(sec.f) === 0, J(sec))
  rec('SECURITY: a request cannot be written directly', (await err(() => run(c, U.admin1, () => c.query(`update public.biz_governance_requests set status = 'approved'`), true)))?.code === '42501')

  // ══ 1. Changing who can approve needs a second person while two or more can ══
  const mT = await mem(U.treas, A), mA2 = await mem(U.admin2, A), mO = await mem(U.owner1, A), mN = await mem(U.newbie, A)
  rec('DIRECT: an administrator cannot remove another person\'s treasurer or administrator role alone', await code(U.admin1, `public.biz_remove_role($1,'treasurer')`, [mT]) === '55000' && await code(U.admin1, `public.biz_remove_role($1,'admin')`, [mA2]) === '55000')
  rec('DIRECT: nor end the membership of a person who can approve', await code(U.admin1, `public.fnd_revoke_membership($1,'gone')`, [mT]) === '55000')
  rec('DIRECT: nor give somebody a role that can approve money', await code(U.admin1, `public.biz_grant_role($1,'treasurer')`, [mO]) === '55000' && await code(U.admin1, `public.biz_grant_role($1,'admin')`, [mT]) === '55000')
  rec('DIRECT: nor invite somebody straight into such a role; an invitation without one still works', await code(U.admin1, `public.fnd_invite($1,'x@example.invalid',null,null,'treasurer')`, [A]) === '55000' && await code(U.admin1, `public.fnd_invite($1,'y@example.invalid',$2,'owner',null)`, [A, FL[101]]) === null)
  rec('NOT FINANCIAL: a secretary role is still given and removed directly', await code(U.admin1, `public.biz_grant_role($1,'secretary')`, [mO]) === null && await code(U.admin1, `public.biz_remove_role($1,'secretary')`, [mO]) === null)
  rec('WHO ASKS: a treasurer, a resident and an outsider cannot ask', await code(U.treas, `public.biz_request_governance_change($1,'remove_role',$2,'admin',false,'x y z')`, [A, mA2]) === '42501' && await code(U.owner1, `public.biz_request_governance_change($1,'remove_role',$2,'admin',false,'x y z')`, [A, mA2]) === '42501' && await code(U.other, `public.biz_request_governance_change($1,'remove_role',$2,'admin',false,'x y z')`, [A, mA2]) === '42501')
  const pr = await W(U.admin2, `public.biz_propose_approval_policy($1,'single',null,'waiting rule request')`, [A])
  const g1 = await ask(U.admin1, A, 'remove_role', mT, 'treasurer')
  rec('REQUEST: asking changes nothing; asking twice is refused', await posters(A) === 3 && await code(U.admin1, `public.biz_request_governance_change($1,'remove_role',$2,'treasurer',false,'again please')`, [A, mT]) === '55000')
  rec('REQUEST: the person who asked, a resident and an outsider cannot approve it; the outsider is refused exactly as for an id that does not exist (7n, CS-03)', await decide(U.admin1, g1) === '42501' && await decide(U.owner1, g1) === '42501'
    && await decide(U.other, g1) === 'PT404' && await decide(U.other, 'ffffffff-0000-4000-8000-000000000000') === 'PT404')
  rec('REQUEST: the person concerned may approve their own removal; it takes effect at once', await decide(U.treas, g1) === null && await gstatus(g1) === 'approved' && await posters(A) === 2)
  rec('REVALIDATION: a rule change that was waiting is closed with "ask again"', (await S('select status, decision_note from public.biz_approval_policy_requests where id = $1', [pr]))[0].status === 'withdrawn')
  rec('REQUEST: a decided request cannot be decided again', await decide(U.admin2, g1) === '55000')
  const g2 = await ask(U.admin1, A, 'grant_role', mN, 'treasurer'), g4 = await ask(U.admin1, A, 'remove_role', mA2, 'admin')
  rec('LAST OTHER APPROVER: their agreement is needed, and given', await decide(U.admin2, g4) === null && await posters(A) === 1)
  rec('REVALIDATION: a request made before the approvers changed is closed and cannot be approved', await gstatus(g2) === 'stale' && await decide(U.admin2, g2) === '42501' && await posters(A) === 1)

  // ══ 2. No quiet change to one-person approval ══
  const e1 = await prep(U.admin1, A, 700)
  rec('NO SILENT SWITCH: alone now, the administrator still cannot approve their own spending', await code(U.admin1, 'public.biz_approve_expense($1)', [e1]) === '42501' && await status(e1) === 'submitted')
  rec('NO SILENT SWITCH: nor set one-person approval directly', await code(U.admin1, `public.biz_set_approval_policy($1,'single',null,'just me now')`, [A]) === '55000')
  const cap = await W(U.admin1, 'public.biz_approval_capacity($1)', [A])
  rec('CAPACITY: managers are told nothing can be approved and that recovery is possible', cap.needs_recovery === true && cap.warnings.length === 1, J(cap))
  rec('RECOVERY: a short reason is refused; a treasurer or resident cannot ask', await code(U.admin1, `public.biz_request_governance_recovery($1,'short')`, [A]) === '22023' && await code(U.owner1, `public.biz_request_governance_recovery($1,'the others have left')`, [A]) === '42501')
  const rq = await W(U.admin1, `public.biz_request_governance_recovery($1,'the other two committee members moved out in October')`, [A])
  const note = await run(c, U.owner1, async () => (await c.query(`select title, body from public.biz_v_my_notifications where apartment_id = $1 and kind = 'governance'`, [A])).rows, false).catch((e) => e.message)
  rec('RECOVERY: every member is told in the app at once (a resident sees it)', Array.isArray(note) && note.length === 1 && /approve their own entries/.test(note[0].body), J(note))
  const inc0 = await W(U.admin1, `public.biz_record_income($1,'gov-inc-1','2026-10-10','MISC',250,'BANK','OPERATING','outside','upi','Hall booking')`, [A]).catch((e) => ({ err: e.message }))
  rec('PENDING INCOME: income entered alone while a second person is required waits for one', inc0.status === 'waiting', J(inc0))
  rec('RECOVERY: it cannot be completed before 7 days, nor by somebody else', await code(U.admin1, 'public.biz_complete_governance_recovery($1)', [rq]) === '55000' && await code(U.owner1, 'public.biz_complete_governance_recovery($1)', [rq]) === '42501' && await decide(U.treas, rq) === '42501')
  const conf = (u, ok = true, n = 'I checked with the committee and agree') => code(u, 'public.biz_confirm_governance_recovery($1,$2,$3)', [rq, ok, n])
  rec('CONFIRM: the administrator who asked cannot confirm their own request', await conf(U.admin1) === '42501')
  rec('CONFIRM: a member who owns no flat and holds no committee role cannot confirm; an outsider cannot see it', await conf(U.newbie) === '42501' && await conf(U.other) === 'PT404')
  await W(U.admin1, `public.biz_grant_role($1,'secretary')`, [mN])
  rec('CONFIRM: a committee role given after the request was made does not let that person confirm', await conf(U.newbie) === '42501')
  await c.query(`update public.biz_governance_requests set effective_after = now() - interval '1 second' where id = $1`, [rq])
  rec('WAITING IS NOT ENOUGH: after 7 days with no confirmation nothing can be completed', await code(U.admin1, 'public.biz_complete_governance_recovery($1)', [rq]) === '55000' && (await S('select count(*)::int n from public.biz_approval_policies where apartment_id = $1', [A]))[0].n === 0)
  rec('OBJECT: the person who asked cannot object; a short objection is refused', await code(U.admin1, `public.biz_object_governance_recovery($1,'I object to this')`, [rq]) === '42501' && await code(U.newbie, `public.biz_object_governance_recovery($1,'no')`, [rq]) === '22023')
  const ob1 = await W(U.newbie, `public.biz_object_governance_recovery($1,'We were not told why the treasurer left')`, [rq])
  rec('OBJECT: any member may object; an open objection blocks confirmation and completion', !!ob1 && await conf(U.owner1) === '55000' && await code(U.admin1, 'public.biz_complete_governance_recovery($1)', [rq]) === '55000')
  rec('OBJECTION: the administrator who asked cannot close it; a short answer is refused', await code(U.admin1, `public.biz_close_recovery_objection($1,'answered it myself')`, [ob1]) === '42501' && await code(U.owner1, `public.biz_close_recovery_objection($1,'ok')`, [ob1]) === '22023')
  rec('OBJECTION: a member who may confirm answers and closes it, with a note and (package 7d) a reference to the evidence; without the evidence it stays open', await code(U.owner1, `public.biz_close_recovery_objection($1,'The treasurer resigned on 30 Sept; the letter is with the secretary')`, [ob1]) === '22023' && (await W(U.owner1, `public.biz_close_recovery_objection($1,'The treasurer resigned on 30 Sept; the letter is with the secretary','Resignation letter of 30 Sept')`, [ob1])) === 'resolved')
  rec('CONFIRM: a flat owner who was a member before the request confirms it', await conf(U.owner1) === null && (await S('select confirmed_by from public.biz_governance_requests where id = $1', [rq]))[0].confirmed_by === U.owner1)
  const ob2 = await W(U.newbie, `public.biz_object_governance_recovery($1,'I want to see the resignation letter first')`, [rq])
  rec('REVALIDATION: a new objection cancels the confirmation given so far', (await S('select confirmed_by from public.biz_governance_requests where id = $1', [rq]))[0].confirmed_by === null)
  rec('OBJECTION: the person who objected may withdraw it', (await W(U.newbie, `public.biz_close_recovery_objection($1,null)`, [ob2])) === 'withdrawn')
  rec('CONFIRM: confirmed again; the member may take it back and give it again', await conf(U.owner1) === null && await code(U.owner1, `public.biz_revoke_recovery_confirmation($1,'pressed too early')`, [rq]) === null && await conf(U.owner1) === null)
  const rv = await run(c, U.owner1, async () => (await c.query('select * from public.biz_v_governance_recovery')).rows, false), rvo = await run(c, U.other, async () => (await c.query('select * from public.biz_v_governance_recovery')).rows, false)
  rec('VIEW: residents of the apartment see the recovery request and its state; other apartments see nothing', rv.length === 1 && rv[0].i_confirmed === true && rv[0].open_objections === 0 && rvo.length === 0, J(rv))
  rec('RECOVERY: after 7 days, confirmed and with no open objection, the administrator completes it: one-person approval for new spending', (await W(U.admin1, 'public.biz_complete_governance_recovery($1)', [rq])) === 'completed' && (await S(`select mode from public.biz_approval_policies where apartment_id = $1 order by set_at desc limit 1`, [A]))[0].mode === 'single' && await code(U.admin1, 'public.biz_approve_expense($1)', [await prep(U.admin1, A, 80)]) === null)
  rec('PENDING INCOME: income that waited for a second person still needs one after recovery', await code(U.admin1, `public.biz_decide_money_entry($1,true,'approve my own')`, [inc0.entry_id]) === '42501')
  const done = await run(c, U.owner1, async () => (await c.query(`select title, body from public.biz_v_my_notifications where apartment_id = $1 and kind = 'governance' order by created_at`, [A])).rows, false)
  rec('NOTICES: members are told about the objection, the confirmation and the completion', ['objected', 'confirmed', 'can now approve'].every((w) => done.some((n) => n.title.includes(w))), J(done.map((n) => n.title)))
  rec('RECOVERY: spending submitted while two people were required still needs a second person', await code(U.admin1, 'public.biz_approve_expense($1)', [e1]) === '42501')

  // ══ 3. Recovery that goes stale; a single administrator who never had help ══
  const mD2 = await mem(U.d2, D)
  await decide(U.d2, await ask(U.d1, D, 'remove_role', mD2, 'treasurer'))
  rec('RECOVERY (package 7d, G5): with nobody who could confirm (no secretary, auditor or flat owner of 30 days), a recovery request is refused', await code(U.d1, `public.biz_request_governance_recovery($1,'our treasurer resigned last week')`, [D]) === '55000')
  // setup: D's former treasurer has been the auditor since January, so somebody can confirm
  await c.query(`insert into public.fnd_management_roles (apartment_id, membership_id, role, valid_during, recorded_on) values ($1, $2, 'auditor', daterange('2026-01-01', null, '[)'), '2026-01-01')`, [D, mD2])
  const rd = await W(U.d1, `public.biz_request_governance_recovery($1,'our treasurer resigned last week')`, [D])
  await W(U.d1, `public.biz_grant_role($1,'treasurer')`, [mD2])
  await c.query(`update public.biz_governance_requests set effective_after = now() - interval '1 second' where id = $1`, [rd])
  rec('RECOVERY: adding a second approver while it waits closes it; completing it is refused and changes nothing', await gstatus(rd) === 'stale' && await code(U.d1, 'public.biz_complete_governance_recovery($1)', [rd]) === '55000' && (await S('select count(*)::int n from public.biz_approval_policies where apartment_id = $1', [D]))[0].n === 0)
  rec('SINGLE ADMINISTRATOR: an apartment that never had a second approver works as before (own approval allowed, recovery refused)', await code(U.other, 'public.biz_approve_expense($1)', [await prep(U.other, B, 300)]) === null && await code(U.other, `public.biz_request_governance_recovery($1,'nobody else is here at all')`, [B]) === '55000')

  // ══ 4. Removal with agreed one-person approval; approvals from removed people do not count ══
  rec('THRESHOLD RULE: looser than two people for everything, so it is asked for and approved by another', await code(U.c1, `public.biz_set_approval_policy($1,'threshold',100,'two approvals above 100')`, [C]) === '55000' && await code(U.c2, `public.biz_decide_approval_policy($1,true,'agreed')`, [await W(U.c1, `public.biz_propose_approval_policy($1,'threshold',100,'two approvals above 100')`, [C])]) === null)
  const e2 = await prep(U.c1, C, 500); await W(U.c2, 'public.biz_approve_expense($1)', [e2])
  const mC2 = await mem(U.c2, C), mC3 = await mem(U.c3, C)
  rec('YOURSELF: removing your own role needs nobody, even while others can approve', await code(U.c2, `public.biz_remove_role($1,'admin')`, [mC2]) === null && await posters(C) === 2)
  rec('CAPACITY: with two approvers left the threshold rule is flagged as impossible above 100', /can never be approved/.test(J((await W(U.c1, 'public.biz_approval_capacity($1)', [C])).warnings)))
  await W(U.c3, 'public.biz_approve_expense($1)', [e2])
  rec('REVALIDATION: an approval from someone who can no longer approve does not count', await status(e2) === 'submitted')
  const gC = await ask(U.c1, C, 'grant_role', await mem(U.c4, C), 'treasurer')
  rec('GRANT: a role approved by a second person works', await decide(U.c3, gC) === null && (await S('select public.biz_i_is_poster($1,$2) p', [C, U.c4]))[0].p === true && await posters(C) === 3)
  const g5 = await ask(U.c1, C, 'remove_role', mC3, 'treasurer', true)
  rec('AGREED: removing the last other approver together with one-person approval, approved by that person', await decide(U.c3, g5) === null && (await S(`select mode from public.biz_approval_policies where apartment_id = $1 order by set_at desc limit 1`, [C]))[0].mode === 'single')
  rec('AGREED: the remaining administrator may now approve alone', await code(U.c1, 'public.biz_approve_expense($1)', [await prep(U.c1, C, 50)]) === null)

  // ══ 5. Audit, removing yourself, the read view ══
  const aud = await S(`select distinct action from public.fnd_audit_events where action like 'governance\\_%' order by 1`)
  rec('AUDIT: asked, approved, recovery asked and completed are recorded', ['governance_approved', 'governance_recovery_completed', 'governance_recovery_confirmed', 'governance_recovery_objected', 'governance_recovery_objection_resolved', 'governance_recovery_requested', 'governance_requested'].every((x) => aud.some((a) => a.action === x)), J(aud))
  const view = await run(c, U.res, async () => (await c.query('select * from public.biz_v_governance_requests')).rows, false), viewA = await run(c, U.admin1, async () => (await c.query('select * from public.biz_v_governance_requests')).rows, false)
  rec('VIEW: managers see their own apartment\'s requests; a resident sees none', view.length === 0 && viewA.length > 0 && viewA.every((r) => r.apartment_id === A))
  rec('LEDGER still balances', Number((await S(`select count(*) n from (select txn_id from public.fnd_ledger_entries group by txn_id having sum(case side when 'debit' then amount else -amount end) <> 0) q`))[0].n) === 0)
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch((e) => { console.error('CRASH', e.message, e.where || '', e.stack); process.exit(2) })
