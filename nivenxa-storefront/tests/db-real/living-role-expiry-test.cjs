/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// CS-02 (19 Dec 2026): role expiry at the APARTMENT's local time (package 7m), against REAL local PostgreSQL with the whole release stack, signed in as the caller (the identity
// PostgREST would set). First the stack WITHOUT 7m with roles written the old way (the staging situation), then 7m with its own pre-check and verification, then the behaviour:
// local midnight, two zones on the same date, daylight saving (a day whose midnight does not exist), no zone, an invalid zone, the template fall-back, a zone change after an
// end was set, a role given and removed on the same day, a governance removal, a revocation, the last-administrator and second-person rules, the preview and the role
// details view, privileges. The real crossing of a local midnight (tokens, sessions) is tests/db-real/living-role-expiry-live-test.cjs. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-role-expiry-test.cjs [results.json]
const fs = require('fs'), path = require('path')
const { createDb, MIGRATIONS, readMigration, run } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
if (manifest.verify().length) { console.error('the migration manifest does not verify: ' + manifest.verify().join('; ')); process.exit(3) }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 600))) }
const J = JSON.stringify
const SUP = path.join(__dirname, '..', '..', 'supabase')
const readRepo = (f) => fs.readFileSync(path.join(SUP, f), 'utf8').replace(/\r/g, '')
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const PRE = ['migrations/20261203100000_d1_security_containment.sql', 'migrations/20261203110000_chess_ai_usage_controls.sql', 'proposed/20261203120000_living_nxp018_authorization_fix.sql',
  'proposed/20261205100000_living_nxp020_023_authorization_hardening.sql', 'proposed/20261208100000_living_recovery_atomic_publication.sql', 'proposed/20261209100000_living_legacy_privilege_hardening.sql']
const uid = (n) => `c5020000-0000-4000-8000-${String(n).padStart(12, '0')}`
const U = { pa: uid(1), ps: uid(2), pt: uid(3), pu: uid(4), aa: uid(10), as: uid(11), la: uid(20), ls: uid(21), sa: uid(30), na: uid(40), ns: uid(41), xa: uid(50), xs: uid(51), ya: uid(60), ys: uid(61),
  ta: uid(70), ts: uid(71), g1: uid(80), g2: uid(81), gt: uid(82), outsider: uid(90) }
const S = async (sql, p = []) => (await c.query(sql, p)).rows
const W = async (u, call, p = []) => run(c, u, async () => (await c.query(`select ${call} as r`, p)).rows[0].r, true)
const E = async (u, call, p = []) => { try { await W(u, call, p); return null } catch (e) { return { code: e.code, message: e.message } } }
const createApt = async (u, name, tpl, from) => (await W(u, `public.biz_create_apartment($1,'x','x',$2,$3::date)`, [name, tpl, from])).apartment_id
const member = async (u, apt) => (await S(`insert into public.fnd_memberships (user_id, apartment_id, valid_during) values ($1,$2,daterange('2026-01-01', null, '[)')) returning id`, [u, apt]))[0].id
const memOf = async (u, apt) => (await S('select id from public.fnd_memberships where user_id = $1 and apartment_id = $2', [u, apt]))[0].id
const role = async (u, apt, r) => (await S(`select r.* , to_char(lower(r.valid_period) at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS') s_utc, to_char(upper(r.valid_period) at time zone 'UTC', 'YYYY-MM-DD HH24:MI') e_utc
   from public.fnd_management_roles r join public.fnd_memberships m on m.id = r.membership_id where m.user_id = $1 and m.apartment_id = $2 and r.role = $3 order by r.id`, [u, apt, r]))
const has = async (u, apt, roles) => run(c, u, async () => (await c.query('select public.fnd_has_role($1,$2::text[]) r', [apt, roles])).rows[0].r, false)
const utcOfLocalMidnight = async (d, tz) => (await S(`select to_char(($1::date::timestamp at time zone $2) at time zone 'UTC', 'YYYY-MM-DD HH24:MI') x`, [d, tz]))[0].x
const localTomorrow = async (tz) => (await S(`select ((now() at time zone $1)::date + 1)::text d`, [tz]))[0].d

;(async () => {
  c = await createDb(BASE, 'nivenxa_role_expiry')
  try {
    await c.query('grant select, insert, update, delete on storage.objects to anon, authenticated')
    for (const f of PRE) await c.query(readRepo(f))
    for (const m of MIGRATIONS) await c.query(readMigration(m))
    const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7m')
    rec('the manifest has package 7m right after 7l', at > 0 && pk[at - 1].key === '7l' && pk[at].file === '20261231999800_living_role_expiry_apartment_time.sql', J(pk.slice(-3).map((p) => p.key)))
    for (const p of pk.slice(0, at)) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
    for (const [k, id] of Object.entries(U)) await c.query('insert into auth.users (id, email) values ($1,$2)', [id, `${k}@example.invalid`])
    await c.query(`insert into public.fnd_regional_templates select 'GB-T', 'GB', 'GBP', 'Europe/London', 4, 1, 'en', 'en-GB', 'sq_m', 'litre', array['bank_transfer'] where not exists (select 1 from public.fnd_regional_templates where code = 'GB-T')`)
    await c.query(`insert into public.fnd_regional_templates values ('CL-T', 'CL', 'USD', 'America/Santiago', 1, 1, 'en', 'en-US', 'sq_m', 'litre', array['bank_transfer']), ('BAD-T', 'IN', 'INR', 'Nowhere/Land', 4, 1, 'en', 'en-IN', 'sq_ft', 'litre', array['upi'])`)

    // ══ A. BEFORE 7m: roles written the old way (the staging situation), then the package ══
    const P = await createApt(U.pa, 'Pre Apartment', 'IN', '2026-01-01')
    const mps = await member(U.ps, P), mpt = await member(U.pt, P), mpu = await member(U.pu, P)
    await W(U.pa, `public.biz_grant_role($1,'secretary','2026-12-01')`, [mps])
    await W(U.pa, `public.biz_grant_role($1,'secretary','2026-11-01')`, [mpt]); await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-11-01', '2026-12-10', '[)') where membership_id = $1`, [mpt])
    await W(U.pa, `public.biz_grant_role($1,'auditor','2026-12-01')`, [mpu]); await W(U.pa, `public.biz_remove_role($1,'auditor',(current_date + 2))`, [mpu])
    const before = { ps: await has(U.ps, P, ['secretary']), pt: await has(U.pt, P, ['secretary']), pu: await has(U.pu, P, ['auditor']), pa: await has(U.pa, P, ['admin']) }
    const pre = await S(readRepo('proposed/role-expiry-pre-check.sql'))
    rec('PRE-CHECK passes on the stack without 7m', pre[0].status === 'PASS', J(pre.filter((r) => r.status === 'FAIL')))
    const pre80 = pre.find((r) => r.seq === 80).detail
    rec('PRE-CHECK lists both roles with an end (the ended one and the one ending in two days), each at the UTC midnight of its date', (pre80.match(/ends /g) || []).length === 2 && pre80.includes('2026-12-10 00:00 UTC'), pre80)
    await c.query('begin')
    await c.query(readMigration(pk[at].file))
    const post = await S(readRepo('proposed/role-expiry-post-deploy-verification.sql'))
    await c.query('commit')
    rec('THE PACKAGE installs and its verification passes inside the same transaction', post[0].status === 'PASS', J(post.filter((r) => r.status === 'FAIL')))
    const norm = (s) => s.split('; ').map((x) => x.replace(/ \[.*?\) /, ' ')).sort().join('; ')
    rec('V6 EXISTING ROWS: the verification lists the same rows at exactly the instants the pre-check listed', norm(post.find((r) => r.seq === 30).detail) === norm(pre80), post.find((r) => r.seq === 30).detail + ' | ' + pre80)
    const afterHas = { ps: await has(U.ps, P, ['secretary']), pt: await has(U.pt, P, ['secretary']), pu: await has(U.pu, P, ['auditor']), pa: await has(U.pa, P, ['admin']) }
    rec('V6 EXISTING ROWS: every existing role is in force exactly as before (open, ended, ending in two days, administrator)', J(afterHas) === J(before) && before.ps && !before.pt && before.pu && before.pa, J({ before, afterHas }))
    const pu = (await role(U.pu, P, 'auditor'))[0]
    const puEnd = (await S(`select to_char((current_date + 2)::timestamp, 'YYYY-MM-DD') || ' 00:00' x`))[0].x
    rec('V6 NOT SHORTENED OR EXTENDED: the role ending in two days still ends at that date\'s UTC midnight (05:30 in India), marked as converted, no zone claimed', pu.e_utc === puEnd && pu.period_source === 'utc_dates_before_7m' && pu.ends_timezone === null, J(pu))
    const pv = await run(c, U.pa, async () => (await c.query(`select role, to_char(ends_at at time zone display_timezone, 'YYYY-MM-DD HH24:MI') local_end, display_timezone from public.biz_v_member_roles where membership_id = $1`, [mpu])).rows, false)
    rec('V6 DISPLAY: the converted end is shown at its true instant in the apartment\'s zone (05:30 Asia/Kolkata)', pv.length === 1 && pv[0].display_timezone === 'Asia/Kolkata' && pv[0].local_end.endsWith('05:30'), J(pv))

    // ══ B. V1: a date ends at local midnight; the preview shows it before; two zones on the same date (V10) ══
    const A = await createApt(U.aa, 'Kolkata Apartment', 'IN', '2026-01-01'), L = await createApt(U.la, 'London Apartment', 'GB-T', '2026-01-01')
    const mas = await member(U.as, A), mls = await member(U.ls, L)
    await W(U.aa, `public.biz_grant_role($1,'secretary')`, [mas]); await W(U.la, `public.biz_grant_role($1,'secretary')`, [mls])
    const g = (await role(U.as, A, 'secretary'))[0]
    rec('GRANT TODAY: starts now (not at a midnight), open-ended, written in apartment time', g.period_source === 'apartment_time' && g.valid_period.endsWith(',)') && Math.abs(new Date(g.s_utc + 'Z') - Date.now()) < 120000, J(g))
    const dA = await localTomorrow('Asia/Kolkata'), dL = await localTomorrow('Europe/London')
    const prev = await W(U.aa, `public.biz_preview_role_end($1,'secretary',$2::date)`, [mas, dA])
    const expA = await utcOfLocalMidnight(dA, 'Asia/Kolkata')
    const prevUtc = (await S(`select to_char(($1::timestamptz) at time zone 'UTC', 'YYYY-MM-DD HH24:MI') x`, [prev.ends_at]))[0].x
    rec('PREVIEW: before anything is written, the administrator sees the exact end instant and its zone', prevUtc === expA && prev.timezone === 'Asia/Kolkata' && prev.immediate === false && (await role(U.as, A, 'secretary'))[0].valid_period === g.valid_period, J(prev))
    await W(U.aa, `public.biz_remove_role($1,'secretary',$2::date)`, [mas, dA]); await W(U.la, `public.biz_remove_role($1,'secretary',$2::date)`, [mls, dL])
    const rA = (await role(U.as, A, 'secretary'))[0], rL = (await role(U.ls, L, 'secretary'))[0]
    rec('V1 LOCAL MIDNIGHT: the role ends at the start of that date in Asia/Kolkata (18:30 UTC the day before), recorded with its zone; it is still in force now', rA.e_utc === expA && expA.endsWith('18:30') && rA.ends_timezone === 'Asia/Kolkata' && await has(U.as, A, ['secretary']), J(rA))
    rec('V10 TWO ZONES: the London apartment\'s role ends at London midnight of its date', rL.e_utc === await utcOfLocalMidnight(dL, 'Europe/London') && rL.ends_timezone === 'Europe/London', J(rL))
    const dv = await run(c, U.aa, async () => (await c.query(`select to_char(ends_at at time zone display_timezone, 'YYYY-MM-DD HH24:MI') l, display_timezone z from public.biz_v_member_roles where membership_id = $1`, [mas])).rows[0], false)
    rec('ROLE DETAILS: the view gives the end as the local date and 00:00 with its zone', dv.l === dA + ' 00:00' && dv.z === 'Asia/Kolkata', J(dv))
    rec('NO EXTENSION: a later end date never moves an earlier end', (await W(U.aa, `public.biz_preview_role_end($1,'secretary',($2::date + 5))`, [mas, dA])).unchanged === true
      && await E(U.aa, `public.biz_remove_role($1,'secretary',($2::date + 5))`, [mas, dA]) === null && (await role(U.as, A, 'secretary'))[0].e_utc === expA)
    rec('EARLIER END: an earlier date than the scheduled end is applied (removal "today" ends it now)', await E(U.aa, `public.biz_remove_role($1,'secretary')`, [mas]) === null && !(await has(U.as, A, ['secretary'])), J(await role(U.as, A, 'secretary')))

    // ══ B2. A zone BEHIND UTC, whose date is often yesterday's (found by the live test: a role given "today" used to start at the next local midnight there) ══
    await c.query(`insert into public.fnd_regional_templates values ('PP-T', 'AS', 'USD', 'Pacific/Pago_Pago', 1, 1, 'en', 'en-US', 'sq_m', 'litre', array['bank_transfer'])`)
    const PP = await createApt(uid(100), 'Behind UTC', 'PP-T', '2026-01-01').catch(async () => { await c.query('insert into auth.users (id, email) values ($1,$2), ($3,$4)', [uid(100), 'pp@example.invalid', uid(101), 'pps@example.invalid']); return createApt(uid(100), 'Behind UTC', 'PP-T', '2026-01-01') })
    rec('BEHIND UTC: the administrator of a new apartment holds the role at once', await has(uid(100), PP, ['admin']))
    const mpp = await member(uid(101), PP)
    await W(uid(100), `public.biz_grant_role($1,'secretary')`, [mpp])
    rec('BEHIND UTC: a role given with no date is in force at once', await has(uid(101), PP, ['secretary']), J(await role(uid(101), PP, 'secretary')))
    const dPP = await localTomorrow('Pacific/Pago_Pago')
    await W(uid(100), `public.biz_remove_role($1,'secretary',$2::date)`, [mpp, dPP])
    const rPP = (await role(uid(101), PP, 'secretary'))[0]
    rec('BEHIND UTC: it ends at the next local midnight (11:00 UTC) and is in force until then', rPP.e_utc === await utcOfLocalMidnight(dPP, 'Pacific/Pago_Pago') && rPP.e_utc.endsWith('11:00') && await has(uid(101), PP, ['secretary']), J(rPP))
    await W(uid(100), `public.biz_remove_role($1,'secretary')`, [mpp])
    rec('BEHIND UTC: a removal with no date ends it at once, not at the next local midnight', !(await has(uid(101), PP, ['secretary'])))
    const dPP2 = (await S(`select ($1::date + 1)::text d`, [dPP]))[0].d
    await W(uid(100), `public.biz_grant_role($1,'auditor',$2::date)`, [mpp, dPP2])
    const aPP = (await role(uid(101), PP, 'auditor'))[0]
    rec('FUTURE START: a role given from a later date starts at that local midnight, not before', aPP.s_utc.slice(0, 16) === await utcOfLocalMidnight(dPP2, 'Pacific/Pago_Pago') && !(await has(uid(101), PP, ['auditor'])), J(aPP))

    // ══ C. V11 daylight saving, through the apartment's settings (Santiago: 6 Sep 2026 has no 00:00; London: both change days) ══
    const SA = await createApt(U.sa, 'Santiago Apartment', 'CL-T', '2026-01-01')
    const bound = async (apt, d) => (await S(`select to_char(b.at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') u, b.tz from public.fnd_i_role_bound($1, $2::date) b`, [apt, d]))[0]
    // fnd_i_role_bound never returns earlier than now(); these dates lie in the future (2027) so the conversion itself is visible
    const s1 = await bound(SA, '2027-09-05'), s2 = await bound(SA, '2027-04-04'), l1 = await bound(L, '2027-03-28'), l2 = await bound(L, '2027-10-31')
    rec('V11 DAYLIGHT SAVING: a local day without 00:00 (Santiago, 5 Sep 2027) ends at its first instant, 01:00 local = 04:00 UTC; no gap, no double hour', s1.u === '2027-09-05 04:00' && s1.tz === 'America/Santiago', J(s1))
    rec('V11 DAYLIGHT SAVING: the day the clocks go back (Santiago, 4 Apr 2027) ends at its single midnight (04:00 UTC)', s2.u === '2027-04-04 04:00', J(s2))
    rec('V11 DAYLIGHT SAVING: London on both change days (28 Mar 2027 at 00:00 GMT; 31 Oct 2027 at 00:00 BST = 23:00 UTC the day before)', l1.u === '2027-03-28 00:00' && l2.u === '2027-10-30 23:00', J({ l1, l2 }))

    // ══ D. V8 no zone; invalid zones; the template fall-back ══
    const N = (await S(`insert into public.living_apartments (name, address, admin_contact, join_code, created_by) values ('No Zone','x','x','NOZONE01',$1) returning id`, [U.na]))[0].id
    const mna = (await S(`insert into public.fnd_memberships (user_id, apartment_id) values ($1,$2) returning id`, [U.na, N]))[0].id
    await S(`insert into public.fnd_management_roles (apartment_id, membership_id, role) values ($1,$2,'admin')`, [N, mna])
    const mns = await member(U.ns, N)
    rec('NO ZONE: a role from today can still be given (it starts now; no zone is needed)', await E(U.na, `public.biz_grant_role($1,'secretary')`, [mns]) === null && await has(U.ns, N, ['secretary']))
    const tomorrowN = (await S('select (current_date + 1)::text d'))[0].d
    const e8 = await E(U.na, `public.biz_remove_role($1,'secretary',$2::date)`, [mns, tomorrowN])
    rec('V8 NO ZONE: a future end date is REFUSED with the explanation; nothing is written (no fall-back to UTC or the browser)', e8 && e8.code === '22023' && /set the apartment's time zone first/.test(e8.message) && (await role(U.ns, N, 'secretary'))[0].valid_period.endsWith(',)'), J(e8))
    rec('V8 NO ZONE: the preview refuses the same way', (await E(U.na, `public.biz_preview_role_end($1,'secretary',$2::date)`, [mns, tomorrowN]))?.code === '22023')
    rec('V8 NO ZONE: a role starting on a future date is refused too', (await E(U.na, `public.biz_grant_role($1,'auditor',$2::date)`, [mns, tomorrowN]))?.code === '22023' && (await role(U.ns, N, 'auditor')).length === 0)
    rec('V8 NO ZONE: removal now needs no zone and ends the role now', await E(U.na, `public.biz_remove_role($1,'secretary')`, [mns]) === null && !(await has(U.ns, N, ['secretary'])))
    const X = await createApt(U.xa, 'Invalid Zone', 'IN', '2026-01-01'), mxs = await member(U.xs, X)
    await W(U.xa, `public.biz_grant_role($1,'secretary')`, [mxs])
    await c.query('alter table public.fnd_apartment_settings disable trigger fnd_settings_guard')
    await c.query(`insert into public.fnd_apartment_settings (apartment_id, effective_from, country_code, currency_code, timezone, fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods)
                   select apartment_id, current_date, country_code, currency_code, 'Mars/Olympus', fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods from public.fnd_apartment_settings where apartment_id = $1`, [X])
    await c.query('alter table public.fnd_apartment_settings enable trigger fnd_settings_guard')
    const eX = await E(U.xa, `public.biz_remove_role($1,'secretary',(current_date + 3))`, [mxs])
    rec('INVALID ZONE in the settings: a future end is refused, naming the invalid zone; the recorded template (Asia/Kolkata) is NOT used instead', eX?.code === '22023' && /Mars\/Olympus/.test(eX.message), J(eX))
    const Y = (await S(`insert into public.living_apartments (name, address, admin_contact, join_code, created_by) values ('Bad Template','x','x','BADTPL01',$1) returning id`, [U.ya]))[0].id
    const mya = (await S(`insert into public.fnd_memberships (user_id, apartment_id) values ($1,$2) returning id`, [U.ya, Y]))[0].id
    await S(`insert into public.fnd_management_roles (apartment_id, membership_id, role) values ($1,$2,'admin')`, [Y, mya])
    await S(`insert into public.fnd_audit_events (apartment_id, action, object_type, detail) values ($1,'regional_template_applied','apartment_settings','{"template":"BAD-T"}')`, [Y])
    const mys = await member(U.ys, Y); await W(U.ya, `public.biz_grant_role($1,'secretary')`, [mys])
    const eY = await E(U.ya, `public.biz_remove_role($1,'secretary',(current_date + 3))`, [mys])
    rec('INVALID ZONE in the template: refused, naming it', eY?.code === '22023' && /Nowhere\/Land/.test(eY.message), J(eY))
    const T = await createApt(U.ta, 'Template Only', 'GB-T', (await S('select (current_date + 30)::text d'))[0].d), mts = await member(U.ts, T)
    await W(U.ta, `public.biz_grant_role($1,'secretary')`, [mts])
    const dT = await localTomorrow('Europe/London')
    await W(U.ta, `public.biz_remove_role($1,'secretary',$2::date)`, [mts, dT])
    const rT = (await role(U.ts, T, 'secretary'))[0]
    rec('TEMPLATE FALL-BACK: settings not yet in force on the date, so the zone of the recorded regional template (Europe/London) is used', rT.ends_timezone === 'Europe/London' && rT.e_utc === await utcOfLocalMidnight(dT, 'Europe/London'), J(rT))

    // ══ E. V7 the apartment changes its zone after an end was set ══
    const rL0 = (await role(U.ls, L, 'secretary'))[0]
    await c.query(`insert into public.fnd_apartment_settings (apartment_id, effective_from, country_code, currency_code, timezone, fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods)
                   select apartment_id, current_date, country_code, currency_code, 'Asia/Tokyo', fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods from public.fnd_apartment_settings where apartment_id = $1 order by effective_from desc limit 1`, [L])
    const rL1 = (await role(U.ls, L, 'secretary'))[0]
    rec('V7 ZONE CHANGE: the end already set does not move, and keeps the zone it was set in', rL1.valid_period === rL0.valid_period && rL1.ends_timezone === 'Europe/London', J({ rL0: rL0.valid_period, rL1: rL1.valid_period }))
    const ml2 = await member(uid(22), L).catch(async () => { await c.query('insert into auth.users (id, email) values ($1,$2)', [uid(22), 'l2@example.invalid']); return member(uid(22), L) })
    await W(U.la, `public.biz_grant_role($1,'auditor')`, [ml2]); const dTk = await localTomorrow('Asia/Tokyo'); await W(U.la, `public.biz_remove_role($1,'auditor',$2::date)`, [ml2, dTk])
    rec('V7 ZONE CHANGE: an end set after the change uses the new zone (Asia/Tokyo)', (await S(`select ends_timezone z, to_char(upper(valid_period) at time zone 'UTC', 'YYYY-MM-DD HH24:MI') e from public.fnd_management_roles where membership_id = $1`, [ml2]))[0].e === await utcOfLocalMidnight(dTk, 'Asia/Tokyo'))

    // ══ F. V9 same day; governance removal; revocation; V12 the unchanged rules ══
    const mas2 = await memOf(U.as, A)
    await W(U.aa, `public.biz_grant_role($1,'auditor')`, [mas2])
    const t0 = Date.now(); await W(U.aa, `public.biz_remove_role($1,'auditor')`, [mas2])
    const r9 = (await role(U.as, A, 'auditor'))[0]
    rec('V9 SAME DAY: a role given and removed the same day ends at the removal (not at the next UTC midnight)', !(await has(U.as, A, ['auditor'])) && Math.abs(new Date(r9.e_utc + 'Z') - t0) < 120000, J(r9))
    rec('V9 SAME DAY: it can be given again the same day (the overlap rule is on the instants)', await E(U.aa, `public.biz_grant_role($1,'auditor')`, [mas2]) === null && await has(U.as, A, ['auditor']))
    const G = await createApt(U.g1, 'Governed', 'IN', '2026-01-01'), mg2 = await member(U.g2, G), mgt = await member(U.gt, G)
    await W(U.g1, `public.biz_grant_role($1,'admin')`, [mg2])
    const req = await W(U.g1, `public.biz_request_governance_change($1,'grant_role',$2,'treasurer',false,'needs a treasurer')`, [G, mgt]); await W(U.g2, `public.biz_decide_governance_change($1,true,'agreed')`, [req])
    rec('V12 SECOND PERSON (unchanged): with two people who can approve, removing the treasurer directly is refused', (await E(U.g1, `public.biz_remove_role($1,'treasurer')`, [mgt]))?.code === '55000' && await has(U.gt, G, ['treasurer']))
    const req2 = await W(U.g1, `public.biz_request_governance_change($1,'remove_role',$2,'treasurer',false,'moved away')`, [G, mgt])
    rec('GOVERNANCE: while the removal waits, the treasurer keeps the role', await has(U.gt, G, ['treasurer']))
    const t1 = Date.now(); await W(U.g2, `public.biz_decide_governance_change($1,true,'agreed')`, [req2])
    const rg = (await role(U.gt, G, 'treasurer')).pop()
    rec('GOVERNANCE: approved, the role ends at the moment of approval (a decision without a date), no zone claimed', !(await has(U.gt, G, ['treasurer'])) && Math.abs(new Date(rg.e_utc + 'Z') - t1) < 120000 && rg.ends_timezone === null, J(rg))
    rec('V12 LAST ADMINISTRATOR (unchanged): the only administrator cannot remove their own role', (await E(U.aa, `public.biz_remove_role($1,'admin')`, [await memOf(U.aa, A)]))?.code === '55000' && await has(U.aa, A, ['admin']))
    await W(U.aa, `public.fnd_revoke_membership($1,'moved away')`, [mas2])
    rec('REVOCATION: ending a membership ends its roles now', !(await has(U.as, A, ['auditor', 'secretary'])) && (await role(U.as, A, 'auditor')).every((r) => r.e_utc !== null))

    // ══ G. Who may see and call what ══
    rec('PRIVILEGES: an outsider and a non-administrator cannot preview; the role details are for the apartment\'s administrators only',
      (await E(U.outsider, `public.biz_preview_role_end($1,'secretary',current_date)`, [mls]))?.code === '42501' && (await E(U.ls, `public.biz_preview_role_end($1,'secretary',current_date)`, [mls]))?.code === '42501'
      && (await run(c, U.ls, async () => (await c.query('select count(*)::int n from public.biz_v_member_roles')).rows[0].n, false)) === 0
      && (await run(c, U.la, async () => (await c.query('select count(distinct apartment_id)::int n from public.biz_v_member_roles')).rows[0].n, false)) === 1)
    const pr = (await S(`select has_function_privilege('anon','public.biz_preview_role_end(uuid,text,date)','EXECUTE') a, has_function_privilege('authenticated','public.fnd_i_role_bound(uuid,date)','EXECUTE') b,
      has_function_privilege('authenticated','public.fnd_i_role_timezone(uuid,date)','EXECUTE') t, has_table_privilege('anon','public.biz_v_member_roles','SELECT') v`))[0]
    rec('PRIVILEGES: nothing is open to anonymous callers; the internal zone functions are not callable by signed-in users', !pr.a && !pr.b && !pr.t && !pr.v, J(pr))
    const ctx = await run(c, U.ls, async () => (await c.query('select management_roles from public.biz_v_my_contexts where apartment_id = $1', [L])).rows[0], false)
    rec('MY CONTEXTS (the screens\' roles in another apartment) follow the instant: the London secretary still has the role until London midnight', J(ctx.management_roles) === J(['secretary']), J(ctx))
    rec('GUARD: only the two reviewed functions change role rows', Number((await S(`select count(*) n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosrc ~* 'update public\\.fnd_management_roles'`))[0].n) === 2)
    rec('NOTHING POSTS: no ledger transaction was written by any role change', Number((await S('select count(*) n from public.fnd_ledger_transactions'))[0].n) === 0)
  } catch (e) { rec('the test ran to the end', false, e.stack || e.message) } finally { await c.end() }
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ test: 'living-role-expiry', at: new Date().toISOString(), passed: results.length - fails, total: results.length, results }, null, 2))
  process.exit(fails ? 1 : 0)
})()
