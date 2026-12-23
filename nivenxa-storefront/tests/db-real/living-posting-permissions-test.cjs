/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Financial posting permissions (package 6v) on REAL local PostgreSQL, synthetic data: nobody gets round expense approval. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-posting-permissions-test.cjs [results.json]
const fs = require('fs')
const { Client } = require('pg')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), admin2: uid(3), owner1: uid(4), other: uid(6), sole: uid(7) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', S1 = 'c0000000-0000-4000-8000-00000000000c'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 201: 'f4000000-0000-4000-8000-000000000004' }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 700))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { try { await W(u, sql, p); return null } catch (e) { return e.code } }
const S = async (sql, p) => (await c.query(sql, p)).rows
const direct = async (u, sql, p) => { try { await run(c, u, () => c.query(sql, p), true); return null } catch (e) { return e.code } }
const exp = (u, amt, o = {}) => W(u, `public.biz_create_expense($1,'SECURITY',null,'Vendor','Test spending',$2,'2026-10-05','2026-10-05','operating',$3,null,'OPERATING')`, [o.apt ?? A, amt, o.funding ?? 'bank'])
const prep = async (u, amt, o) => { const id = await exp(u, amt, o); await W(u, `public.biz_decide_recovery($1,'none')`, [id]); await W(u, 'public.biz_submit_expense($1)', [id]); return id }
const pol = (u, mode, th, a = A) => code(u, `public.biz_set_approval_policy($1,$2,$3,'changing the rule')`, [a, mode, th])
const ask = (u, mode, th, a = A) => W(u, `public.biz_propose_approval_policy($1,$2,$3,'changing the rule')`, [a, mode, th])
const decide = (u, id, ok = true) => code(u, `public.biz_decide_approval_policy($1,$2,'decided')`, [id, ok])
const ledger = async () => num((await S('select count(*) n from public.fnd_ledger_transactions'))[0].n)

;(async () => {
  c = await createDb(BASE, 'wb_posting')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  for (const [id, n, u] of [[A, 'A', U.admin1], [B, 'B', U.other], [S1, 'S', U.sole]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'x','x',$3,$4)`, [id, n, 'J' + n, u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.admin2, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.other, B, 'admin', null], [U.sole, S1, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B], [U.sole, S1]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '6v')
  const load = async (p) => { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  for (const p of pk.slice(0, at)) await load(p)
  const low = [
    ['post_transaction', `public.fnd_post_transaction($1,'k-tx','2026-10-05','adjustment','x',null,null,'[{"account":"EXPENSE","side":"debit","amount":5},{"account":"BANK","side":"credit","amount":5}]')`],
    ['post_expense', `public.fnd_post_expense($1,'k-ex','2026-10-05',500,'SECURITY','operating','bank',null,'hidden')`], ['post_vendor_payment', `public.fnd_post_vendor_payment($1,'k-vp','2026-10-05',5,null)`],
    ['post_prepaid_release', `public.fnd_post_prepaid_release($1,'k-pr','2026-10-05',5,'SECURITY')`], ['post_recovery_billing', `public.fnd_post_recovery_billing($1,'k-rb','2026-10-05','[{"flat":"${FL[101]}","amount":5}]')`],
    ['post_resident_payment', `public.fnd_post_resident_payment($1,'k-rp','2026-10-05','${FL[101]}',5)`], ['post_reversal', `public.fnd_post_reversal($1,'k-rv','${uid(9)}','2026-10-05','undo it')`]]

  // ══ 1. The gap, proved before the fix, and closed by it ══
  rec('BEFORE THE FIX (negative control): a treasurer could post spending with no approval', await code(U.treas, low[1][1], [A]) === null && await ledger() === 1)
  const flip = async () => { const id = await prep(U.admin1, 900); const a = await code(U.admin1, 'public.biz_approve_expense($1)', [id]); await pol(U.admin1, 'single', null); const id2 = await prep(U.admin1, 900); return { a, b: await code(U.admin1, 'public.biz_approve_expense($1)', [id2]) } }
  const before = await flip(); rec('BEFORE THE FIX (negative control): an administrator could switch the approval rule and approve their own spending', before.a === '42501' && before.b === null, J(before))
  await W(U.admin1, `public.biz_set_approval_policy($1,'maker_checker',null,'back again')`, [A])
  const n0 = await ledger(); for (const p of pk.slice(at).filter((p) => !['6y', '6z', '7a', '7b', '7c', '7d', '7e', '7f', '7g', '7h', '7k', '7l', '7m', '7n', '7o', '7p', '7q', '7r', '7s', '7t', '7u'].includes(p.key))) await load(p)   // 6y governs role changes differently: tested in living-governance-test
  rec('THE PACKAGE changes no financial record', await ledger() === n0)
  const got = []; for (const u of [U.admin1, U.treas, U.owner1, U.other]) for (const [, s] of low) got.push(await code(u, s, [A]))
  rec('DIRECT CALLS: all seven low-level posting functions refuse an administrator, a treasurer, a resident and an outsider (28 attempts)', got.length === 28 && got.every((x) => x === '42501'), J(got))
  const priv = await S(`select p.oid::regprocedure s from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'fnd\\_post\\_%' and exists (select 1 from unnest(array['anon','authenticated','service_role']) r where exists (select 1 from pg_roles where rolname = r) and has_function_privilege(r, p.oid, 'EXECUTE'))`)
  rec('DIRECT CALLS: no client role, including the server key, may execute them', priv.length === 0, J(priv))
  rec('DIRECT WRITES to the ledger, expenses, approvals, approval rules and requests are refused', (await direct(U.admin1, `insert into public.fnd_ledger_transactions (apartment_id) values ('${A}')`)) === '42501' && (await direct(U.admin1, `update public.biz_expenses set status = 'approved'`)) === '42501' && (await direct(U.admin1, `insert into public.biz_expense_approvals (apartment_id) values ('${A}')`)) === '42501' && (await direct(U.admin1, `insert into public.biz_approval_policies (apartment_id, mode, reason, set_by) values ('${A}','single','sneaky','${U.admin1}')`)) === '42501' && (await direct(U.admin1, `update public.biz_approval_policy_requests set status = 'approved'`)) === '42501')
  rec('DIRECT WRITES to roles and memberships are refused, so nobody promotes themselves', (await direct(U.owner1, `insert into public.fnd_management_roles (apartment_id, membership_id, role) select apartment_id, id, 'admin' from public.fnd_memberships where user_id = '${U.owner1}'`)) === '42501' && (await direct(U.treas, `update public.fnd_management_roles set role = 'admin'`)) === '42501')
  const mem = (await S(`select id, user_id from public.fnd_memberships where apartment_id = $1`, [A])).reduce((o, r) => ({ ...o, [r.user_id]: r.id }), {})
  rec('ESCALATION: a treasurer, a resident and an outsider cannot grant a role', (await Promise.resolve(await code(U.treas, `public.biz_grant_role($1,'admin')`, [mem[U.treas]]))) === '42501' && await code(U.owner1, `public.biz_grant_role($1,'treasurer')`, [mem[U.owner1]]) === '42501' && await code(U.other, `public.biz_grant_role($1,'admin')`, [mem[U.owner1]]) === '42501')

  // ══ 2. Legitimate work still posts ══
  const e1 = await prep(U.treas, 1000)
  rec('APPROVAL: spending cannot be recorded before approval, or approved by the person who submitted it', await code(U.treas, 'public.biz_recognise_expense($1)', [e1]) === '55000' && await code(U.treas, 'public.biz_approve_expense($1)', [e1]) === '42501')
  rec('CROSS-APARTMENT: another apartment\'s administrator cannot approve, record, pay or void it', (await code(U.other, 'public.biz_approve_expense($1)', [e1])) === '42501' && (await code(U.other, 'public.biz_recognise_expense($1)', [e1])) === '42501' && (await code(U.other, `public.biz_pay_expense($1,'x-apt-1','2026-10-06',1)`, [e1])) === '42501' && (await code(U.other, `public.biz_void_expense($1,'steal it')`, [e1])) === '42501')
  rec('CROSS-APARTMENT: a resident payment for another apartment\'s flat is refused', await code(U.treas, `public.biz_record_resident_payment_v2($1,'x-flat-1','2026-10-06',$2,10,'BANK','upi','manager_confirmed_bank_statement',null,null)`, [A, FL[201]]) === '22023')
  await W(U.admin1, 'public.biz_approve_expense($1)', [e1]); const r1 = await W(U.treas, 'public.biz_recognise_expense($1)', [e1])
  rec('LEGITIMATE: approved spending posts through the business function', !!r1.txn_id)
  rec('REPLAY: recording it again posts nothing more', (await W(U.treas, 'public.biz_recognise_expense($1)', [e1])).replayed === true)
  const p1 = await W(U.treas, `public.biz_record_resident_payment_v2($1,'pay-ok-1','2026-10-06',$2,750,'BANK','upi','manager_confirmed_bank_statement','REF1',null)`, [A, FL[101]])
  rec('LEGITIMATE: a resident payment, its reversal and voiding spending still post', !!p1.payment_id && !!(await W(U.treas, `public.biz_reverse_resident_payment($1,'rev-ok-1','wrong flat')`, [p1.payment_id])).txn_id && !!(await W(U.treas, `public.biz_void_expense($1,'entered twice')`, [e1])).txn_id)
  rec('LEDGER still balances for every transaction', num((await S(`select count(*) n from (select txn_id from public.fnd_ledger_entries group by txn_id having sum(case side when 'debit' then amount else -amount end) <> 0) q`))[0].n) === 0)

  // ══ 3. The approval rule cannot be weakened alone ══
  rec('RULE: one administrator cannot weaken maker-checker to single or to a threshold', await pol(U.admin1, 'single', null) === '55000' && await pol(U.admin1, 'threshold', 100) === '55000')
  rec('RULE: a treasurer and a resident cannot set or ask for a rule', await pol(U.treas, 'single', null) === '42501' && await code(U.treas, `public.biz_propose_approval_policy($1,'single',null,'please do')`, [A]) === '42501' && await code(U.owner1, `public.biz_propose_approval_policy($1,'single',null,'please do')`, [A]) === '42501')
  const q1 = await ask(U.admin1, 'single', null)
  rec('REQUEST: asking changes nothing; a second request while one waits is refused', (await S(`select mode from public.biz_v_approval_policy where false`)).length === 0 && (await S(`select mode from public.biz_approval_policies where apartment_id = $1 order by set_at desc limit 1`, [A]))[0].mode === 'maker_checker' && await code(U.admin2, `public.biz_propose_approval_policy($1,'single',null,'me too')`, [A]) === '55000')
  rec('REQUEST: the person who asked, a resident and an outsider cannot approve it', await decide(U.admin1, q1) === '42501' && await decide(U.owner1, q1) === '42501' && await decide(U.other, q1) === '42501')
  const e2 = await prep(U.admin1, 800)
  rec('REQUEST: a treasurer approves it and it takes effect', await decide(U.treas, q1) === null && (await S(`select mode, set_by from public.biz_approval_policies where apartment_id = $1 order by set_at desc limit 1`, [A]))[0].mode === 'single')
  rec('STALE: spending submitted under the stricter rule still needs a second person', await code(U.admin1, 'public.biz_approve_expense($1)', [e2]) === '42501' && await code(U.admin2, 'public.biz_approve_expense($1)', [e2]) === null)
  rec('REQUEST: a decided request cannot be decided again', await decide(U.admin2, q1) === '55000')
  rec('RULE: making it stricter is immediate', await pol(U.admin1, 'threshold', 500) === null && await pol(U.admin1, 'threshold', 200) === null)
  rec('RULE: raising the threshold, or leaving the two-approval threshold for one approval, is weaker', await pol(U.admin1, 'threshold', 300) === '55000' && await pol(U.admin1, 'maker_checker', null) === '55000')
  const q2 = await ask(U.admin1, 'single', null); await pol(U.admin2, 'threshold', 100)
  rec('STALE: a request made against an older rule cannot be approved', await decide(U.treas, q2) === '55000')
  rec('REQUEST: the person who asked may withdraw it', await decide(U.admin1, q2, false) === null && (await S('select status from public.biz_approval_policy_requests where id = $1', [q2]))[0].status === 'withdrawn')
  const q3 = await ask(U.admin2, 'single', null); await W(U.admin1, `public.biz_remove_role($1,'admin')`, [mem[U.admin2]]); await c.query(`update public.fnd_management_roles set valid_during = daterange(lower(valid_during) - 2, current_date, '[)') where membership_id = $1`, [mem[U.admin2]])
  rec('STALE: a request from someone who is no longer an administrator cannot be approved', await decide(U.treas, q3) === '55000' && await decide(U.treas, q3, false) === null)
  rec('ESCALATION: a removed administrator can no longer approve, post or ask', await code(U.admin2, `public.biz_propose_approval_policy($1,'single',null,'still here')`, [A]) === '42501' && await code(U.admin2, 'public.biz_recognise_expense($1)', [e2]) === '42501')
  const q4 = await ask(U.admin1, 'maker_checker', null)
  const race = await Promise.all([1, 2].map(async () => { const x = new Client({ connectionString: BASE.replace(/\/[^/?]+(\?|$)/, '/wb_posting$1') }); await x.connect(); try { return await run(x, U.treas, async () => (await x.query(`select public.biz_decide_approval_policy($1,true,'at once') r`, [q4])).rows[0].r, true) } catch (e) { return e.code } finally { await x.end() } }))
  rec('RACE: two approvals at the same moment: one succeeds, one is refused, one rule is recorded', race.filter((x) => x === 'approved').length === 1 && race.includes('55000') && num((await S('select count(*) n from public.biz_approval_policies p join public.biz_approval_policy_requests q on q.policy_id = p.id where q.id = $1', [q4]))[0].n) === 1, J(race))
  rec('SOLE ADMINISTRATOR: with nobody else to ask, the rule is set directly and asking is refused', await pol(U.sole, 'single', null, S1) === null && await code(U.sole, `public.biz_propose_approval_policy($1,'single',null,'nobody here')`, [S1]) === '55000')
  const aud = await S(`select distinct action from public.fnd_audit_events where action like 'approval\\_policy%' order by 1`)
  rec('AUDIT: asked, approved, rejected, withdrawn and set are all recorded', aud.length === 5, J(aud))

  // ══ 4. The approval covers what was approved ══
  const e3 = await prep(U.treas, 50); await W(U.admin1, 'public.biz_approve_expense($1)', [e3])
  rec('APPROVED SPENDING: who pays for it can no longer be changed', await code(U.treas, `public.biz_decide_recovery($1,'recover')`, [e3]) === '55000' && await code(U.treas, `public.biz_override_expense_recovery($1,'recover','change my mind')`, [e3]) === '55000')
  rec('SUBMITTED SPENDING: it still can', await (async () => { const id = await prep(U.treas, 60); return await code(U.treas, `public.biz_decide_recovery($1,'recover')`, [id]) === null })())
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch((e) => { console.error('CRASH', e.message, e.where || '', e.stack); process.exit(2) })
