/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// The exceptional recovery route (package 7d, its days changed by 7q) with EVERY package installed, from the request to the completion, in an apartment whose own day is NOT the UTC day at the moment the test runs.
// REAL local PostgreSQL, synthetic data, its own database. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-exceptional-recovery-test.cjs [results.json]
const fs = require('fs')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`, U = { admin: uid(1), treas: uid(2), o1: uid(3), o2: uid(4), outsider: uid(5) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', F1 = 'f1000000-0000-4000-8000-000000000001', F2 = 'f2000000-0000-4000-8000-000000000002'
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { const d = typeof detail === 'string' ? detail : JSON.stringify(detail); results.push({ name, ok: !!ok, detail: ok ? '' : d }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + d.slice(0, 900))) }
const S = async (s, p) => (await c.query(s, p)).rows
const W = async (u, sql, p) => { try { return { ok: true, r: await run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true) } } catch (e) { return { ok: false, code: e.code, m: e.message } } }
;(async () => {
  c = await createDb(BASE, 'nivenxa_exceptional_recovery')
  for (const [n, id] of Object.entries(U)) await S('insert into auth.users (id, email) values ($1,$2)', [id, n + '@example.invalid'])
  for (const [id, n, u] of [[A, 'A', U.admin], [B, 'B', U.outsider]]) await S(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'x','x',$3,$4)`, [id, n, 'J' + n, u])
  for (const [id, n] of [[F1, '101'], [F2, '102']]) await S('insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)', [id, A, n])
  for (const [u, a, r, f] of [[U.admin, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.o1, A, 'owner', F1], [U.o2, A, 'owner', F2], [U.outsider, B, 'admin', null]]) await S('insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)', [u, a, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, a] of [[U.admin, A], [U.outsider, B]]) await W(u, 'public.fnd_backfill_from_legacy($1)', [a])
  // the zone whose day differs from the UTC day now: ahead of UTC in the (UTC) afternoon and evening, behind it before noon
  const tz = (await S(`select case when (now() at time zone 'Pacific/Kiritimati')::date <> (now() at time zone 'UTC')::date then 'Pacific/Kiritimati' else 'Etc/GMT+12' end z`))[0].z
  await S(`insert into public.fnd_apartment_settings (apartment_id, effective_from, country_code, currency_code, timezone, fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods, created_by)
    select $1, '2026-01-01', country_code, currency_code, $2, fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods, $3 from public.fnd_regional_templates where code = 'IN'`, [A, tz, U.admin])
  await W(U.admin, 'public.fnd_init_apartment($1)', [A])
  for (const t of ['fnd_management_roles', 'fnd_memberships', 'fnd_flat_relationships']) await S(`update public.${t} set valid_during = daterange('2026-01-01', null, '[)')`)
  for (const p of manifest.ordered().filter((x) => !['1', '2', '3', '4', '5'].includes(x.key))) { if (p.key === '6b') await S('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  const d = (await S(`select public.fnd_local_today($1)::text l, (now() at time zone 'utc')::date::text u`, [A]))[0]; rec(`SETUP: every package is installed; the apartment's day (${tz}) is ${d.l}, the UTC day is ${d.u}`, d.l !== d.u, d)
  const rq = await W(U.admin, `public.biz_propose_approval_policy($1,'single',null,'one person sets up this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq.r])
  const pol = await W(U.admin, `public.biz_set_approval_policy($1,'threshold',150,'two people above 150')`, [A]); rec('SETUP: two people must approve above 150', pol.ok, pol)

  /** both owners joined (and were recorded) this many days before the apartment's own day */
  const joined = async (u, days) => { for (const t of ['fnd_memberships', 'fnd_flat_relationships']) { await S(`alter table public.${t} disable trigger user`); await S(`update public.${t} x set recorded_on = public.fnd_local_today($1) - $3::int, valid_during = daterange(public.fnd_local_today($1) - $3::int, null, '[)') from public.fnd_memberships m where m.user_id = $2 and m.id = x.${t === 'fnd_memberships' ? 'id' : 'membership_id'}`, [A, u, days]); await S(`alter table public.${t} enable trigger user`) } }
  const ASK = (u, why = 'the treasurer moved away last month', basis = 'every owner here joined less than 30 days ago') => W(u, 'public.biz_request_governance_recovery_exceptional($1,$2,$3)', [A, why, basis])
  await joined(U.o1, 12); await joined(U.o2, 12)
  let r = await ASK(U.admin); rec('NOT NEEDED while a second person can approve (the treasurer is here)', !r.ok && /only for an apartment that needs two people/.test(r.m), r)
  // the treasurer leaves
  await S(`update public.fnd_management_roles x set valid_during = daterange('2026-01-01', public.fnd_local_today($1) - 1, '[)'), valid_period = tstzrange(lower(x.valid_period), now() - interval '1 day', '[)') from public.fnd_memberships m where m.id = x.membership_id and m.user_id = $2`, [A, U.treas])
  rec('SETUP: only one person can approve now', (await S('select public.biz_i_needs_recovery($1) x', [A]))[0].x === true)

  // ── the changed lines: which day counts ──
  await joined(U.o1, 30); r = await ASK(U.admin); rec('AN OWNER OF EXACTLY 30 DAYS on the apartment\'s own day: the exceptional route is refused and names the standard one', !r.ok && /use the standard route: 1 member/.test(r.m), r)
  const std = await W(U.admin, `public.biz_request_governance_recovery($1,'the treasurer moved away last month')`, [A]); rec('and the standard route is open on the same day (the two never refuse each other)', std.ok, std); await W(U.admin, `public.biz_withdraw_governance_recovery($1,'trying the other way')`, [std.r])
  await joined(U.o1, 29); r = await W(U.admin, `public.biz_request_governance_recovery($1,'the treasurer moved away last month')`, [A]); rec('29 DAYS: the standard route is refused and names the exceptional one', !r.ok && /exceptional route/.test(r.m), r)
  await joined(U.o2, 0); r = await ASK(U.admin); rec('AN OWNER WHO JOINED TODAY (the apartment\'s day) does not count as a confirmer: two are needed', !r.ok && /needs two members/.test(r.m), r)
  await joined(U.o2, 1); for (const [n, u, code] of [['an owner', U.o1, '42501'], ['the administrator of another apartment', U.outsider, '42501']]) { r = await ASK(u); rec(`${n} cannot ask`, !r.ok && r.code === code, r) }
  for (const [n, a] of [['no reason', ['short', 'every owner here joined recently']], ['no basis', ['the treasurer moved away', 'x']]]) { r = await ASK(U.admin, ...a); rec(`${n}: refused`, !r.ok && r.code === '22023', r) }
  r = await ASK(U.admin); const g = r.r; rec('THE REQUEST IS MADE (the lines after the refusals): owners of 29 days and of 1 day', r.ok && !!g, r)
  const q = (await S(`select route, status, round(extract(epoch from effective_after - requested_at) / 86400)::int days, route_basis from public.biz_governance_requests where id = $1`, [g]))[0]; rec('it is recorded as exceptional, with its reason and a wait of 14 days', q.route === 'exceptional' && q.status === 'waiting' && q.days === 14 && /joined less than 30 days/.test(q.route_basis), q)
  const note = await S(`select * from public.fnd_audit_events where action = 'governance_recovery_requested' and object_id = $1`, [String(g)]); rec('it is in the audit history', note.length === 1 && note[0].detail.route === 'exceptional', note)
  const told = await run(c, U.o2, async () => (await c.query(`select title, body from public.biz_v_my_notifications where title like '%exceptional route%'`)).rows, false); const day = (await S(`select to_char(effective_after at time zone $2, 'DD Mon YYYY') l, to_char(effective_after at time zone 'UTC', 'DD Mon YYYY') u from public.biz_governance_requests where id = $1`, [g, tz]))[0]
  rec("every member is told, with the apartment's own day, time and zone", told.length === 1 && told[0].body.includes(day.l) && told[0].body.includes(`(${tz})`) && !told[0].body.includes('UTC'), [told, day])
  r = await ASK(U.admin); rec('A SECOND REQUEST while one waits is refused', !r.ok && /already waiting/.test(r.m), r)

  // ── to the end ──
  const C = (u, auth = 'committee resolution 4') => W(u, `public.biz_confirm_governance_recovery($1,true,'I agree with this request',$2)`, [g, auth])
  r = await C(U.admin); rec('the administrator who asked cannot confirm', !r.ok && r.code === '42501', r); r = await C(U.o1, null); rec('a confirmation needs a written authorisation', !r.ok && r.code === '22023', r)
  r = await C(U.o1); rec('the first owner confirms', r.ok && r.r === 'confirmed', r); r = await C(U.o1); rec('not twice', !r.ok && r.code === '55000', r); r = await C(U.o2); rec('the second owner (a member since yesterday, on the apartment\'s day) confirms', r.ok, r)
  r = await W(U.admin, 'public.biz_complete_governance_recovery($1)', [g]); rec("BEFORE THE 14 DAYS ARE OVER it cannot be completed, and the message names the apartment's own day, time and zone", !r.ok && r.code === '55000' && r.m.includes(day.l) && r.m.includes(`(${tz})`), r)
  await S(`update public.biz_governance_requests set effective_after = now() - interval '1 second' where id = $1`, [g]); r = await W(U.admin, 'public.biz_complete_governance_recovery($1)', [g])
  rec('AFTER THE WAIT it is completed: one person may approve', r.ok && r.r === 'completed' && (await S('select public.biz_i_needs_recovery($1) x', [A]))[0].x === false, r)
  rec('nothing was posted to the accounts by any of this', Number((await S('select count(*) n from public.fnd_ledger_entries'))[0].n) === 0)
  await c.end(); if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', zone: tz, results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
