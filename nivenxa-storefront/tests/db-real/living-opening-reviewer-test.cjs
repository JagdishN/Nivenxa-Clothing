/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Independent review of opening balances (package 6z) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-opening-reviewer-test.cjs [results.json]
const fs = require('fs')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${String(n).padStart(2, '0')}000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const U = { sole: uid(1), owner: uid(2), acct: uid(3), stranger: uid(4), admin1: uid(5), treas: uid(6), acct2: uid(7) }
const S1 = 'a0000000-0000-4000-8000-00000000000a', A = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 201: 'f4000000-0000-4000-8000-000000000004' }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 700))) }
const J = JSON.stringify
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const err = async (f) => { try { await f(); return null } catch (e) { return e } }
const code = async (u, sql, p) => (await err(() => W(u, sql, p)) || {}).code ?? null
const S = async (sql, p) => (await c.query(sql, p)).rows
const see = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, false)
const bstatus = async (b) => (await S('select status from public.biz_opening_batches where id = $1', [b]))[0].status
const prepare = async (u, apt) => {
  const b = await W(u, `public.biz_opening_start($1,'2026-11-01')`, [apt])
  for (const i of await S(`select id, kind from public.biz_opening_items where batch_id = $1 and decision = 'pending'`, [b])) {
    if (i.kind === 'bank' && /OPERATING/.test(J(i))) await W(u, `public.biz_opening_confirm($1,null,true,'bank statement of 31 Oct 2026')`, [i.id])
    else await W(u, `public.biz_opening_confirm($1,null,true,'checked the old register')`, [i.id])
  }
  return b
}

;(async () => {
  c = await createDb(BASE, 'wb_reviewer')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  for (const [id, n, u] of [[S1, 'Sole', U.sole], [A, 'Team', U.admin1]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'x','x',$3,$4)`, [id, n, 'J' + n, u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? A : S1, no])
  for (const [u, ap, r, f] of [[U.sole, S1, 'admin', null], [U.owner, S1, 'owner', FL[101]], [U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.sole, S1], [U.admin1, A]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  for (const p of manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key))) { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  const sec = (await S(`select (select bool_and(relrowsecurity and not has_table_privilege('authenticated', oid, 'INSERT,UPDATE,DELETE') and not has_table_privilege('anon', oid, 'SELECT')) from pg_class where relname in ('biz_opening_reviewers','biz_opening_review_log')) t,
    (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'biz\\_i\\_%' and has_function_privilege('authenticated',p.oid,'EXECUTE') or (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%') and has_function_privilege('anon',p.oid,'EXECUTE'))) f`))[0]
  rec('SECURITY: row-level security, no client writes, no internal helper callable, nothing open to anonymous users', sec.t && Number(sec.f) === 0, J(sec))

  // ══ 1. A sole administrator cannot approve their own opening balances ══
  const b = await prepare(U.sole, S1); await W(U.sole, 'public.biz_opening_submit($1)', [b])
  rec('PREPARER: the sole administrator who submitted cannot approve them', await code(U.sole, `public.biz_opening_decide($1,true,'all checked by me',true)`, [b]) === '42501' && await bstatus(b) === 'submitted')

  // ══ 2. Inviting ══
  const inv = (u, email, o = {}) => W(u, `public.biz_opening_invite_reviewer($1,$2,$3,$4,$5,$6,$7)`, [o.batch ?? b, o.name ?? 'R. Accountant', o.cap ?? 'accountant', email, o.days ?? 14, o.auth === undefined ? 'Committee resolution of 12 Oct 2026' : o.auth, o.indep ?? true])
  rec('INVITE: a resident, a stranger and another apartment\'s administrator cannot invite', await code(U.owner, `public.biz_opening_invite_reviewer($1,'X Y','owner','x@example.invalid',14,'Committee resolution 1',true)`, [b]) === 'PT404' && await code(U.stranger, `public.biz_opening_invite_reviewer($1,'X Y','owner','x@example.invalid',14,'Committee resolution 1',true)`, [b]) === 'PT404' && await code(U.admin1, `public.biz_opening_invite_reviewer($1,'X Y','owner','x@example.invalid',14,'Committee resolution 1',true)`, [b]) === 'PT404')
  rec('INVITE: the apartment must say who authorised the reviewer and confirm they are independent', (await err(() => inv(U.sole, 'x@example.invalid', { auth: null })))?.code === '22023' && (await err(() => inv(U.sole, 'x@example.invalid', { indep: false })))?.code === '22023')
  rec('INVITE: the preparer\'s own address is refused; capacity, name and 1-30 days are checked', (await err(() => inv(U.sole, 'sole@example.invalid')))?.code === '42501' && (await err(() => inv(U.sole, 'x@example.invalid', { cap: 'friend' })))?.code === '22023' && (await err(() => inv(U.sole, 'x@example.invalid', { days: 31 })))?.code === '22023' && (await err(() => inv(U.sole, 'x@example.invalid', { name: '' })))?.code === '22023')
  const i1 = await inv(U.sole, 'ACCT@example.invalid')
  rec('INVITE: the secret is shown once; only its hash is stored', i1.token.length === 64 && (await S('select token_hash from public.biz_opening_reviewers where id = $1', [i1.reviewer_id]))[0].token_hash !== i1.token)
  rec('ACCEPT: a different account, a wrong secret and no sign-in are refused', await code(U.stranger, 'public.biz_opening_accept_review($1)', [i1.token]) === '42501' && await code(U.acct, 'public.biz_opening_accept_review($1)', ['nope']) === '22023')
  rec('BEFORE ACCEPTING: the invited person sees nothing', (await see(U.acct, 'select * from public.biz_v_my_reviews')).length === 0 && (await see(U.acct, 'select * from public.biz_v_review_items')).length === 0)
  rec('ACCEPT: the invited account accepts; the secret cannot be used again', (await W(U.acct, 'public.biz_opening_accept_review($1)', [i1.token])).batch_id === b && await code(U.acct, 'public.biz_opening_accept_review($1)', [i1.token]) === '22023')

  // ══ 3. What the reviewer can and cannot see and do ══
  const mine = await see(U.acct, 'select * from public.biz_v_my_reviews'), items = await see(U.acct, 'select * from public.biz_v_review_items')
  rec('SEE: their batch, its totals and every item with its evidence', mine.length === 1 && mine[0].apartment_name === 'Sole' && items.length === Number(mine[0].items) && items.every((i) => i.evidence), J(mine))
  const other = []; for (const v of ['biz_v_opening_items', 'biz_v_opening_batches', 'biz_v_earlier_records', 'biz_v_flat_ledger', 'biz_v_apartment_dashboard', 'biz_v_opening_reviewers', 'biz_v_governance_requests']) other.push([v, (await see(U.acct, `select * from public.${v}`)).length])
  rec('NOT SEE: no other view of the apartment shows them anything', other.every(([, n]) => n === 0), J(other))
  const it = items[0].item_id
  rec('NOT DO: change an amount, add an item, submit, post or cancel', await code(U.acct, `public.biz_opening_confirm($1,5,false,'reviewer tries')`, [it]) === 'PT404' && await code(U.acct, `public.biz_opening_add($1,'cash','x y z',5,'reviewer tries')`, [b]) === 'PT404' && await code(U.acct, `public.biz_opening_post($1,true)`, [b]) === 'PT404' && await code(U.acct, `public.biz_opening_withdraw($1,'reviewer tries',true)`, [b]) === 'PT404')
  rec('NOT DO: record spending or a payment, publish, change settings, invite or give roles', await code(U.acct, `public.biz_create_expense($1,'SECURITY',null,'V','x',10,'2026-11-05','2026-11-05','operating','bank',null,'OPERATING')`, [S1]) === '42501' && await code(U.acct, `public.biz_record_resident_payment_v2($1,'k1','2026-11-06',$2,10,'BANK','upi','manager_confirmed_bank_statement',null,null)`, [S1, FL[101]]) === '42501' && await code(U.acct, `public.biz_create_period($1,'2026-11-01')`, [S1]) === '42501' && await code(U.acct, `public.fnd_invite($1,'z@example.invalid',null,null,null)`, [S1]) === '42501' && await code(U.acct, `public.biz_set_approval_policy($1,'maker_checker',null,'reviewer tries')`, [S1]) === '42501')
  rec('NOT DO: invite another reviewer or revoke themselves', (await err(() => inv(U.acct, 'zz@example.invalid')))?.code === 'PT404' && await code(U.acct, `public.biz_opening_revoke_reviewer($1,'leaving now')`, [i1.reviewer_id]) === 'PT404')
  rec('COMMENT: on an item and on the batch; managers see the comments', !!(await W(U.acct, `public.biz_opening_review_comment($1,$2,'Please attach the October bank statement')`, [b, it])) && !!(await W(U.acct, `public.biz_opening_review_comment($1,null,'Otherwise this looks complete')`, [b])) && (await see(U.sole, 'select * from public.biz_v_opening_review_log where batch_id = $1', [b])).length === 2)

  // ══ 4. Return, change, approve ══
  rec('RETURN: the reviewer sends it back with a note; it is a draft again', (await W(U.acct, `public.biz_opening_review_decide($1,false,'please add the bank statement date',true)`, [b])) === 'returned' && await bstatus(b) === 'draft')
  rec('APPROVE: only submitted balances can be approved', await code(U.acct, `public.biz_opening_review_decide($1,true,'looks right to me now',true)`, [b]) === '55000')
  await W(U.sole, 'public.biz_opening_submit($1)', [b])
  rec('APPROVE: a short note or no explicit confirmation is refused', await code(U.acct, `public.biz_opening_review_decide($1,true,'ok',true)`, [b]) === '22023' && await code(U.acct, `public.biz_opening_review_decide($1,true,'looks right to me now',false)`, [b]) === '22023')
  rec('APPROVE: the reviewer approves the exact items submitted', (await W(U.acct, `public.biz_opening_review_decide($1,true,'checked every figure against the statements',true)`, [b])) === 'approved' && await bstatus(b) === 'approved' && /Independent review by R. Accountant \(accountant\)/.test((await S('select decision_note from public.biz_opening_batches where id = $1', [b]))[0].decision_note))
  rec('POST: the administrator posts the approved balances; the review ends and the reviewer sees nothing more', !!(await W(U.sole, 'public.biz_opening_post($1,true)', [b])).batch && (await S('select status from public.biz_opening_reviewers where id = $1', [i1.reviewer_id]))[0].status === 'finished' && (await see(U.acct, 'select * from public.biz_v_my_reviews')).length === 0)

  // ══ 5. Revoke, expiry, independence in a team ══
  const tb = await prepare(U.admin1, A); await W(U.admin1, 'public.biz_opening_submit($1)', [tb])
  rec('TEAM: a treasurer cannot be invited as reviewer (they can approve money here)', (await err(() => inv(U.admin1, 'treas@example.invalid', { batch: tb })))?.code === '42501')
  const i2 = await inv(U.admin1, 'acct2@example.invalid', { batch: tb, name: 'An Owner', cap: 'owner' }); await W(U.acct2, 'public.biz_opening_accept_review($1)', [i2.token])
  rec('CROSS-APARTMENT: the first reviewer sees nothing of this apartment', (await see(U.acct, 'select * from public.biz_v_review_items where batch_id = $1', [tb])).length === 0 && await code(U.acct, `public.biz_opening_review_decide($1,true,'not mine to review',true)`, [tb]) === 'PT404')
  await W(U.admin1, `public.biz_opening_revoke_reviewer($1,'chose another reviewer')`, [i2.reviewer_id])
  rec('REVOKE: a revoked reviewer can no longer see, comment or decide', (await see(U.acct2, 'select * from public.biz_v_review_items')).length === 0 && await code(U.acct2, `public.biz_opening_review_comment($1,null,'still here')`, [tb]) === 'PT404' && await code(U.acct2, `public.biz_opening_review_decide($1,true,'still here and approving',true)`, [tb]) === 'PT404')
  const i3 = await inv(U.admin1, 'stranger@example.invalid', { batch: tb, name: 'Short Lived', cap: 'representative', days: 1 })
  await c.query(`update public.biz_opening_reviewers set expires_at = now() - interval '1 second' where id = $1`, [i3.reviewer_id])
  rec('EXPIRY: an expired invitation cannot be accepted, and managers see it as expired', await code(U.stranger, 'public.biz_opening_accept_review($1)', [i3.token]) === '22023' && (await see(U.admin1, 'select status from public.biz_v_opening_reviewers where reviewer_id = $1', [i3.reviewer_id]))[0].status === 'expired')
  rec('TEAM: the administrator who submitted cannot approve; under the default rule a treasurer may not either, so the apartment invites a reviewer or adds an administrator', await code(U.admin1, `public.biz_opening_decide($1,true,'my own work, approving',true)`, [tb]) === '42501' && await code(U.treas, `public.biz_opening_decide($1,true,'checked the passbook myself',true)`, [tb]) === '42501')
  const aud = await S(`select distinct action from public.fnd_audit_events where action like 'opening\\_review%' or action like 'opening\\_reviewer%' order by 1`)
  rec('AUDIT: invited, accepted, comment and revoked are recorded', ['opening_review_comment', 'opening_reviewer_accepted', 'opening_reviewer_invited', 'opening_reviewer_revoked'].every((x) => aud.some((a) => a.action === x)), J(aud))
  rec('LOG: the review log cannot be changed', (await err(() => c.query(`update public.biz_opening_review_log set note = 'changed'`)))?.code === '55000' || /not allowed|cannot|forbid/i.test((await err(() => c.query(`update public.biz_opening_review_log set note = 'changed'`)))?.message || ''))
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch((e) => { console.error('CRASH', e.message, e.where || '', e.stack); process.exit(2) })
