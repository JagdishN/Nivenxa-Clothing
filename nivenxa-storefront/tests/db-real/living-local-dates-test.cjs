/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS test runner */
// Package 7q (DT-01, DT-02): "today" is the apartment's own day. The clock is CONTROLLED: this throwaway database gets a fnd_now() that reads a setting, so every case runs at the instant it names and
// the result does not depend on when the test runs. The part before the installation shows the defects with the same data: it uses an apartment in a zone whose day differs from the UTC day at that moment
// (Pacific/Kiritimati, UTC+14, or Etc/GMT+12): one of the two always does.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-local-dates-test.cjs
const fs = require('fs')
const { createDb, MIGRATIONS, readMigration, run } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${String(n).padStart(2, '0')}000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const U = { admin1: uid(1), treas: uid(2), owner1: uid(4), owner2: uid(5), ny: uid(6), none: uid(7), edge: uid(8), stranger: uid(9), founder: uid(10) }
const ap = (x) => `${x}0000000-0000-4000-8000-00000000000${x}`
const A = ap('a'), N = ap('b'), Z = ap('c'), X = ap('d'), T = ap('e')   // A India, N New York, Z no settings, X a zone whose day is not the UTC day, T created during the test
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 201: 'f4000000-0000-4000-8000-000000000004', 301: 'f5000000-0000-4000-8000-000000000005', 401: 'f6000000-0000-4000-8000-000000000006' }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 900))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const S = async (sql, p) => (await c.query(sql, p)).rows
const as = async (u) => { await c.query('reset role'); if (u) { await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [u]) } else await c.query(`select set_config('request.jwt.claim.sub', '', true)`) }
const D = (v) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : v)
const F = async (u, sql, p) => { await as(u); const r = (await c.query(`select ${sql} as r`, p)).rows[0].r; await as(null); return D(r) }
const E = async (u, sql, p) => { await c.query('savepoint e'); try { const r = await F(u, sql, p); await c.query('release savepoint e'); return { ok: true, r } } catch (e) { await c.query('rollback to savepoint e'); await c.query('reset role'); return { ok: false, code: e.code, m: e.message } } }
const tx = async (fn) => { await c.query('begin'); try { return await fn() } finally { await c.query('rollback') } }
const at = (iso) => c.query(`select set_config('nvx.clock', $1, true)`, [iso])
const at_ = (iso, fn) => tx(async () => { await at(iso); return fn() })
const today = (a) => F(null, 'public.fnd_local_today($1)', [a])
const plus = async (d, n) => D((await S('select $1::date + $2::int d', [d, n]))[0].d)
const SETTING = `insert into public.fnd_apartment_settings (apartment_id, effective_from, country_code, currency_code, timezone, fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods, created_by)
  select $1, $2, country_code, currency_code, $3, fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods, $4 from public.fnd_regional_templates where code = 'IN'`

;(async () => {
  c = await createDb(BASE, 'nivenxa_local_dates')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'India', U.admin1], [N, 'New York', U.ny], [Z, 'No zone', U.none], [X, 'Edge', U.edge]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + id[0], u])
  for (const [no, a] of [[101, A], [102, A], [201, N], [301, Z], [401, X]]) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [FL[no], a, String(no)])
  for (const [u, a, r, f] of [[U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.ny, N, 'admin', null], [U.none, Z, 'admin', null], [U.edge, X, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, a, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, a] of [[U.admin1, A], [U.ny, N], [U.none, Z], [U.edge, X]]) await W(u, 'public.fnd_backfill_from_legacy($1)', [a])
  await W(U.admin1, `public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [A]); await W(U.admin1, 'public.fnd_init_apartment($1)', [A])
  const other = async (a, u, tz, from) => { await c.query(SETTING, [a, from, tz, u]); await W(u, 'public.fnd_init_apartment($1)', [a]) }
  await other(N, U.ny, 'America/New_York', '2026-01-01')
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  const install = async (p) => { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), q7 = pk.findIndex((p) => p.key === '7q'), last = q7 === pk.length - 1
  for (const p of pk.slice(0, q7)) await install(p)

  // data that exists before the package
  const rq0 = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person sets up this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq0])
  const M1 = await W(U.treas, `public.biz_water_add_meter($1,'flat',$2,null,'SN-1','2026-01-01')`, [A, FL[101]])
  const RECON_NEW = readMigration('financial-acceptance-reconciliation.sql')
  const RECON_7P = (await S('select body from public.biz_recon_definitions order by installed_at desc, sha256 limit 1'))[0].body
  const failing = (rows) => rows.filter((x) => x.status === 'FAIL' && num(x.seq) > 1).map((x) => x.seq + ':' + x.detail)   // 0 and 1 are the summary rows

  // ── BEFORE: the defects, at whatever moment this runs ──
  const edgeTz = (await S(`select case when (now() at time zone 'Pacific/Kiritimati')::date <> (now() at time zone 'UTC')::date then 'Pacific/Kiritimati' else 'Etc/GMT+12' end z`))[0].z
  const dayX = D((await S('select (now() at time zone $1)::date d', [edgeTz]))[0].d), dayU = D((await S('select current_date d'))[0].d), ahead = dayX > dayU
  console.log(`     edge zone ${edgeTz}: its day ${dayX}, the UTC day ${dayU}`)
  await other(X, U.edge, edgeTz, ahead ? dayX : '2026-01-01')
  const money = (a, flat) => `public.biz_record_resident_payment_v2('${a}','ld-first',$1,'${flat}',500,'BANK','upi','manager_confirmed_bank_statement','REF','[]'::jsonb,array['advance']::text[])`
  if (ahead) {
    await W(U.edge, money(X, FL[401]), [dayX])
    const before = failing(await S(RECON_7P)), after = failing(await S(RECON_NEW))
    rec('BEFORE, DT-01, real clock: an apartment configured from its own today is called unconfigured (a false integrity failure); the corrected script, same data and moment, passes', before.length > 0 && after.length === 0, J({ before, after }))
  }
  const mx = await W(U.edge, `public.biz_water_add_meter($1,'flat',$2,null,'SN-X','2026-01-01')`, [X, FL[401]])
  const read = async (u, a, m, d) => { const r = await E(u, `public.biz_water_bulk_readings($1, date_trunc('month', $2::date)::date, $3::jsonb, false, false)`, [a, d, J([{ meter: m, closing: '12', opening: '0', date: d }])]); return { ...r, t: J(r) } }
  const FUT = /reading date is in the future/
  await tx(async () => {
    const r = await read(U.edge, X, mx, ahead ? dayX : await plus(dayX, 1))
    if (ahead) rec('BEFORE, DT-02, real clock: a reading dated the apartment\'s own today is refused as "in the future"', r.ok && FUT.test(r.t), r.t)
    else rec('BEFORE, DT-02, real clock (the other way round): a reading dated the apartment\'s TOMORROW is accepted', r.ok && !FUT.test(r.t), r.t)
  })

  // ── the installation ──
  const sig = async () => (await S(`select md5(string_agg(x, '|' order by x)) h from (select 'm'||t::text x from public.fnd_memberships t union all select 'r'||t::text from public.fnd_management_roles t union all select 'f'||t::text from public.fnd_flat_relationships t union all select 'p'||t::text from public.fnd_flat_responsibility t
    union all select 's'||t::text from public.fnd_apartment_settings t union all select 'l'||t::text from public.fnd_ledger_transactions t union all select 'a'||t::text from public.fnd_audit_events t union all select 'w'||t::text from public.biz_water_meters t) q`))[0].h
  const pre = await S(readMigration('local-dates-pre-check.sql')); rec('PRE-CHECK passes before 7q', pre[0].status === 'PASS', J(pre.filter((x) => x.status === 'FAIL')))
  const h0 = await sig(); await install(pk[q7])
  rec('HISTORY: no membership, role, link, responsibility, setting, ledger entry, meter or audit event changed by the installation', await sig() === h0)
  const again = await c.query('begin').then(() => c.query(readMigration(pk[q7].file).replace(/^begin;/m, '').replace(/commit;\s*$/, ''))).then(() => 'installed', (e) => e.message); await c.query('rollback'); rec('7q refuses a second installation', /already installed/.test(again), again)
  const POST = readMigration('local-dates-post-deploy-verification.sql'), post = await S(POST); rec('POST-CHECK passes after 7q', post[0].status === 'PASS', J(post.filter((x) => x.status === 'FAIL')))
  for (const p of pk.slice(q7 + 1)) await install(p)
  await tx(async () => {
    const r = await read(U.edge, X, mx, dayX), r2 = await read(U.edge, X, mx, await plus(dayX, 1))
    rec('AFTER, DT-02, real clock: the apartment\'s today is accepted, its tomorrow is refused', r.ok && !FUT.test(r.t) && r2.ok && FUT.test(r2.t), r.t + r2.t)
  })

  // from here on the clock is the test's
  await c.query(`create or replace function public.fnd_now() returns timestamptz language sql stable as $$ select coalesce(nullif(current_setting('nvx.clock', true), '')::timestamptz, now()) $$`)

  // ── the day itself ──
  for (const [name, iso, want, a] of [
    ['one second before midnight in India', '2026-12-20T18:29:59Z', '2026-12-20', A], ['midnight in India', '2026-12-20T18:30:00Z', '2026-12-21', A], ['one second before the UTC day changes (05:29:59 in India)', '2026-12-20T23:59:59Z', '2026-12-21', A],
    ['the UTC day changes (05:30 in India): the Indian day does not', '2026-12-21T00:00:00Z', '2026-12-21', A], ['month end, 23:59:59', '2027-01-31T18:29:59Z', '2027-01-31', A], ['the 1st, 00:00', '2027-01-31T18:30:00Z', '2027-02-01', A],
    ['year end, 23:59:59', '2026-12-31T18:29:59Z', '2026-12-31', A], ['New Year, 00:00', '2026-12-31T18:30:00Z', '2027-01-01', A], ['a leap day, 00:15', '2028-02-28T18:45:00Z', '2028-02-29', A],
    ['New York, 23:59:59 in winter', '2027-01-15T04:59:59Z', '2027-01-14', N], ['New York, midnight in winter', '2027-01-15T05:00:00Z', '2027-01-15', N], ['New York, 23:59:59 in summer time', '2027-07-15T03:59:59Z', '2027-07-14', N], ['New York, midnight in summer time', '2027-07-15T04:00:00Z', '2027-07-15', N],
    ['New York, the end of the day the clocks go forward', '2027-03-15T03:59:59Z', '2027-03-14', N], ['New York, the end of the day the clocks go back', '2027-11-08T04:59:59Z', '2027-11-07', N]])
    await at_(iso, async () => { const d = await today(a); rec(`DAY: ${name} (${iso}) is ${want}`, d === want, d) })
  await at_('2026-12-20T18:45:00Z', async () => {
    const a = []; for (const z of ['UTC', 'America/Los_Angeles', 'Pacific/Kiritimati']) { await c.query(`set local timezone = '${z}'`); a.push(await today(A)) }
    rec('the time zone of the connection (or of a browser) plays no part', a.every((d) => d === '2026-12-21'), J(a))
    const h = [await F(null, 'public.biz_i_local_today($1)', [A]), await F(null, 'public.biz_i_report_today($1)', [A]), await F(U.admin1, 'public.biz_apartment_today($1)', [A])]; rec('every existing helper gives the same day', h.every((d) => d === '2026-12-21'), J(h))
  })

  // ── DT-02: readings and faults ──
  for (const [name, iso, ok] of [['00:00 in India', '2026-12-20T18:30:00Z', '2026-12-21'], ['03:00 in India', '2026-12-20T21:30:00Z', '2026-12-21'], ['05:29:59 in India', '2026-12-20T23:59:59Z', '2026-12-21'], ['05:30 in India', '2026-12-21T00:00:00Z', '2026-12-21'],
    ['23:59:59 in India', '2026-12-21T18:29:59Z', '2026-12-21'], ['the 1st of a month at 00:10', '2027-01-31T18:40:00Z', '2027-02-01'], ['New Year at 00:10', '2026-12-31T18:40:00Z', '2027-01-01']])
    await at_(iso, async () => {
      const no = await plus(ok, 1), g = await read(U.treas, A, M1, ok), y = await read(U.treas, A, M1, await plus(ok, -1)), b = await read(U.treas, A, M1, no)
      rec(`READING at ${name}: today (${ok}) and yesterday are accepted, tomorrow (${no}) is refused`, g.ok && !FUT.test(g.t) && y.ok && !FUT.test(y.t) && b.ok && FUT.test(b.t), g.t + b.t)
    })
  await at_('2026-12-20T18:45:00Z', async () => {
    const g = await E(U.treas, `public.biz_meter_fault_report($1,'2026-12-22','the dial does not turn')`, [M1]); rec('FAULT at 00:15: tomorrow is refused', !g.ok && /in the future/.test(g.m), J(g))
    const f = await E(U.treas, `public.biz_meter_fault_report($1,'2026-12-21','the dial does not turn')`, [M1]); rec('FAULT at 00:15: reported with today\'s date', f.ok, J(f))
    const k = await E(U.treas, `public.biz_meter_fault_confirm($1,400,'an authorised estimate')`, [f.r]), fr = (await S('select confirmed_on from public.biz_meter_faults where id = $1', [f.r]))[0]
    rec('FAULT at 00:15: confirmed on the Indian day', k.ok && D(fr.confirmed_on) === '2026-12-21', J(k) + D(fr && fr.confirmed_on))
  })

  // ── posting dates (document 52 §4.1) ──
  for (const [name, iso, want] of [['New Year at 00:15 in India (the UTC day is still 31 December)', '2026-12-31T18:45:00Z', '2027-01-01'], ['31 December at 23:45 in India', '2026-12-31T18:15:00Z', '2026-12-31'], ['1 February at 00:15 in India', '2027-01-31T18:45:00Z', '2027-02-01']])
    await at_(iso, async () => {
      const p = await E(U.treas, `public.biz_record_resident_payment_v2($1,'ld-pay','2026-12-10',$2,500,'BANK','upi','manager_confirmed_bank_statement','REF','[]'::jsonb,array['advance']::text[])`, [A, FL[101]])
      let r = p.ok ? await E(U.treas, `public.biz_reverse_resident_payment($1,'ld-rev','recorded against the wrong flat')`, [p.r.payment_id]) : p
      if (r.ok && r.r && r.r.status === 'waiting') r = await E(U.admin1, `public.biz_decide_financial_request($1,true,'agreed after checking the statement')`, [r.r.request_id])
      const t = await S(`select txn_date from public.fnd_ledger_transactions where apartment_id = $1 and kind = 'reversal'`, [A])
      rec(`POSTING, ${name}: a reversal without a date is posted on ${want}`, r.ok && t.length === 1 && D(t[0].txn_date) === want, J([p, r, t]))
    })

  // ── DT-01: the integrity check at a controlled instant ──
  const clocked = (body, iso) => body.replace(/\bnow\(\)/g, `timestamptz '${iso}'`).replace(/\bcurrent_date\b/g, `(timestamptz '${iso}' at time zone 'UTC')::date`)
  for (const [name, iso, from] of [['00:15 in India', '2026-12-20T18:45:00Z', '2026-12-21'], ['New Year, 00:15 in India', '2026-12-31T18:45:00Z', '2027-01-01']])
    await at_(iso, async () => {
      // the edge apartment X may itself start after the UTC day of this instant (when its real day is ahead of UTC): count what the earlier script reports before T exists
      const count = (rows) => num((/^6:.*unconfigured_apartments_with_records=(\d+)/.exec(rows[0] || '') || [0, 0])[1]), base = count(failing(await S(clocked(RECON_7P, iso))))
      await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'Tonight','1 Test Road','x','JE',$2)`, [T, U.founder])
      await c.query(`insert into public.fnd_memberships (user_id, apartment_id) values ($1,$2)`, [U.founder, T]); await c.query(`insert into public.fnd_management_roles (apartment_id, membership_id, role, valid_period) select apartment_id, id, 'admin', tstzrange('2026-01-01', null) from public.fnd_memberships where apartment_id = $1`, [T])
      const s = await E(U.founder, `public.fnd_apply_regional_template($1,'IN')`, [T]), st = (await S('select effective_from from public.fnd_apartment_settings where apartment_id = $1', [T]))[0]
      rec(`SETTINGS "from today" at ${name} start on the Indian day`, s.ok && D(st.effective_from) === from, J(s))
      const init = await E(U.founder, 'public.fnd_init_apartment($1)', [T])
      await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ('f7000000-0000-4000-8000-000000000007',$1,'501',1000)`, [T])
      const pay = await E(U.founder, money(T, 'f7000000-0000-4000-8000-000000000007'), [from])
      const oldF = failing(await S(clocked(RECON_7P, iso))), newF = failing(await S(clocked(RECON_NEW, iso)))
      rec(`INTEGRITY at ${name}, same data: the earlier script reports a false failure, the corrected one passes`, init.ok && pay.ok && oldF.length === 1 && count(oldF) === base + 1 && newF.length === 0, J({ init, pay, base, oldF, newF }))
    })
  if (last) rec('the stored script used by activation is the corrected one: the same text as the file in the repository', (await S('select body from public.biz_recon_definitions order by installed_at desc, sha256 limit 1'))[0].body.replace(/\r/g, '') === RECON_NEW.replace(/\r/g, ''))

  // ── access ──
  const rel = (await S('select id from public.fnd_flat_relationships where flat_id = $1', [FL[102]]))[0], m1 = (await S('select id from public.fnd_memberships where user_id = $1 and apartment_id = $2', [U.owner1, A]))[0].id
  const covers = (iso) => at_(iso, async () => {
    await c.query(`update public.fnd_flat_relationships set valid_during = daterange('2026-01-01','2027-01-01','[)') where id = $1`, [rel.id])
    await c.query(`insert into public.fnd_flat_relationships (apartment_id, flat_id, membership_id, relationship, valid_during) values ($1,$2,$3,'tenant',daterange('2027-01-01', null, '[)'))`, [A, FL[102], m1])
    const has = async (u) => { await as(u); const r = (await c.query('select public.fnd_my_flat_ids($1) f', [A])).rows.some((x) => x.f === FL[102]), v = (await c.query('select flats from public.biz_v_my_contexts where apartment_id = $1', [A])).rows[0]; await as(null); return [r, /102/.test(J(v && v.flats))] }
    return { out: await has(U.owner2), in: await has(U.owner1) }
  })
  const b1 = await covers('2026-12-31T18:29:59Z'), b2 = await covers('2026-12-31T18:30:00Z')
  rec('ACCESS: at 23:59:59 on 31 December the outgoing person still sees the flat and the incoming one does not (function and view agree)', b1.out.every(Boolean) && !b1.in.some(Boolean), J(b1))
  rec('ACCESS: at local midnight both change together', !b2.out.some(Boolean) && b2.in.every(Boolean), J(b2))
  await tx(async () => {
    await c.query(`update public.fnd_memberships set valid_during = daterange('2026-01-01','2027-01-01','[)') where user_id = $1 and apartment_id = $2`, [U.owner2, A])
    await at('2026-12-31T18:29:59Z'); const x = await F(U.owner2, 'public.fnd_is_member($1)', [A]); await at('2026-12-31T18:30:00Z'); const y = await F(U.owner2, 'public.fnd_is_member($1)', [A])
    rec('ACCESS: a membership that ends on 1 January ends at local midnight', x === true && y === false, `${x} ${y}`)
  })
  for (const iso of ['2026-12-20T18:45:00Z', '2026-12-20T09:59:00Z', '2026-12-20T10:01:00Z', '2026-12-21T00:00:00Z']) await at_(iso, async () => {
    const n = (await S(`select count(*) n, count(*) filter (where public.fnd_covers_today(x.r, z.a) is distinct from (x.r @> public.fnd_local_today(z.a))) bad from (values ($1::uuid), ($2::uuid), ($3::uuid)) z(a), generate_series(timestamp '2026-12-16', timestamp '2026-12-25', interval '1 day') f, generate_series(0, 5) l,
      lateral (select case when l = 5 then daterange(f::date, null, '[)') else daterange(f::date, f::date + l, '[)') end r) x`, [A, N, X]))[0]
    rec(`ACCESS: the shortcut gives the same answer as the day itself (${n.n} periods around ${iso}, three zones)`, num(n.bad) === 0 && num(n.n) === 180, J(n))
  })

  // ── opening the records of an apartment of the earlier system whose members joined TODAY (the three calls of onboarding.ts, ensureFoundation), at every part of the day ──
  for (const iso of ['2026-12-20T00:10:00Z', '2026-12-20T06:35:00Z', '2026-12-20T11:59:00Z', '2026-12-20T12:01:00Z', '2026-12-20T18:45:00Z', '2026-12-20T23:50:00Z']) for (const zone of ['IN', 'US']) await at_(iso, async () => {
    const id = ap('9'), u = '7d000000-0000-4000-8000-0000000000f9', fl = 'f9000000-0000-4000-8000-000000000009'
    await c.query(`insert into auth.users (id, email) values ($1, 'late@example.invalid') on conflict do nothing`, [u])
    await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'Opened today','x','x','LATE01',$2)`, [id, u])
    await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,'901',1000)`, [fl, id]); await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id, created_at) values ($1,$2,'admin',$3,$4)`, [u, id, fl, iso])
    if (zone === 'US') await c.query(`update public.fnd_regional_templates set timezone = 'America/Los_Angeles' where code = 'IN'`)   // a zone behind UTC, through the same calls; rolled back
    const r = []; for (const f of [`public.fnd_backfill_from_legacy($1)`, `public.fnd_apply_regional_template($1,'IN')`, `public.fnd_init_apartment($1)`]) r.push(await E(u, f, [id]))
    const held = await F(u, 'public.fnd_is_admin($1)', [id]), mem = await F(u, 'public.fnd_is_member($1)', [id]), d = D((await S('select lower(valid_during) d from public.fnd_memberships where apartment_id = $1', [id]))[0]?.d)
    rec(`OPENING THE RECORDS on the day the apartment was created works at ${iso} (${zone === 'IN' ? 'India' : 'a zone behind UTC'}), the administrator is a member at once and their flat has its payer`, r.every((x) => x.ok) && held === true && mem === true && num(r[0].r?.responsibility) === 1, J({ r: r.map((x) => x.m ?? x.r), held, mem, d }))
  })

  // ── a flat changes hands, and the payer is changed, with no date given: it happens on the apartment's own day ──
  for (const [iso, want] of [['2027-03-10T18:29:00Z', '2027-03-10'], ['2027-03-10T18:31:00Z', '2027-03-11']]) await at_(iso, async () => {
    const mem = async (u) => (await S('select id from public.fnd_memberships where apartment_id = $1 and user_id = $2', [A, u]))[0].id, o1 = await mem(U.owner1), o2 = await mem(U.owner2)
    const r = await E(U.admin1, `public.biz_transition_flat($1,$2,$3,'owner','owner')`, [FL[101], o1, o2])
    const pay = (await S('select membership_id m, lower(valid_during) d from public.fnd_flat_responsibility where flat_id = $1 and upper_inf(valid_during)', [FL[101]]))[0]
    rec(`A FLAT CHANGES HANDS without a date at ${iso}: the new payer starts on ${want}`, r.ok && pay?.m === o2 && D(pay.d) === want, J({ r, pay }))
    const r2 = await E(U.admin1, `public.biz_set_responsible($1,$2,'other')`, [FL[102], o2]), pay2 = (await S('select basis b, lower(valid_during) d from public.fnd_flat_responsibility where flat_id = $1 and upper_inf(valid_during)', [FL[102]]))[0]
    rec(`THE PAYER IS CHANGED without a date at ${iso}: from ${want}`, r2.ok && pay2?.b === 'other' && D(pay2.d) === want, J({ r2, pay2 }))
  })

  // ── functions 7q changed that no other suite calls after 7q: each one works on the full set of packages, at 00:40 in India (the day before by UTC) ──
  await at_('2027-03-10T19:10:00Z', async () => {
    const DAY = '2027-03-11', one = async (sql, p) => D(Object.values((await S(sql, p))[0] ?? {})[0]), ok = (name, r, more = true) => rec(`AFTER 7q WORKS: ${name}`, r.ok && more, J({ r, more }))
    const mem = async (u) => one('select id from public.fnd_memberships where apartment_id = $1 and user_id = $2', [A, u])
    const code = 'JINDIA'; await c.query('update public.living_apartments set join_code = $1 where id = $2', [code, A])
    let r = await E(U.stranger, `public.biz_request_membership($1,$2,'tenant')`, [code, FL[102]]); r = r.ok ? await E(U.admin1, `public.biz_decide_join_request($1,true,'welcome')`, [r.r]) : r
    ok('a join request is approved; the membership starts today', r, await one('select lower(valid_during) from public.fnd_memberships where id = $1', [r.r?.membership_id]) === DAY)
    r = await E(U.founder, `public.fnd_accept_invitation('no such token')`); rec('AFTER 7q WORKS: an unknown invitation is refused for the right reason', !r.ok && /not valid/.test(r.m), J(r))
    r = await E(U.admin1, `public.fnd_invite($1,'founder@example.invalid',$2,'family',null)`, [A, FL[102]])
    if (r.ok) { const token = typeof r.r === 'string' ? r.r : r.r.token; r = await E(U.founder, `public.fnd_accept_invitation($1)`, [token]) }
    ok('an invitation is accepted; the membership starts today', r, await one('select lower(valid_during) from public.fnd_memberships where id = $1', [r.r?.membership_id]) === DAY)
    const guest = await mem(U.founder)
    r = await E(U.admin1, `public.biz_add_flat_relationship($1,$2,$3,'tenant')`, [A, FL[101], guest]); ok('a person is linked to a flat with no date: from today', r, await one('select lower(valid_during) from public.fnd_flat_relationships where id = $1', [r.r]) === DAY)
    const ex = await one(`insert into public.biz_expected_residents (apartment_id, flat_id, full_name, email, relationship, responsible, created_by) values ($1,$2,'Expected person','x@example.invalid','tenant',true,$3) returning id`, [A, FL[102], U.admin1])
    r = await E(U.admin1, `public.biz_expected_resident_link($1,$2)`, [ex, guest]); ok('an expected resident is linked and becomes the payer, with no date: from today', r, await one('select lower(valid_during) from public.fnd_flat_responsibility where id = $1', [r.r?.responsibility_id]) === DAY)
    const leaver = await mem(U.owner2); await c.query(`select public.biz_i_do_revoke_membership($1,'moved out',$2)`, [leaver, U.admin1]); rec('AFTER 7q WORKS: a membership is revoked; it ends today', await one('select upper(valid_during) from public.fnd_memberships where id = $1', [leaver]) === DAY)
    const spend = async () => { const x = await E(U.treas, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,'Cleaner','cleaning',900,$2,$2,'operating','bank')`, [A, DAY]); if (!x.ok) return x; await E(U.treas, `public.biz_decide_recovery($1,'none')`, [x.r]); for (const f of ['biz_submit_expense', 'biz_approve_expense', 'biz_recognise_expense']) { const y = await E(U.treas, `public.${f}($1)`, [x.r]); if (!y.ok && (await one('select status from public.biz_expenses where id = $1', [x.r])) !== 'recognised') return { ...y, at: f } } return x }
    const e1 = await spend(), e2 = await spend(); ok('two expenses dated today are recorded', e1, e2.ok)
    r = await E(U.treas, `public.biz_void_expense($1,'entered twice')`, [e1.r]); ok('an expense is voided with no date: today', r, await one('select txn_date from public.fnd_ledger_transactions where id = $1', [r.r?.txn_id]) === DAY)
    r = await E(U.treas, `public.biz_correct_expense($1,'wrong amount',800)`, [e2.r]); ok('an expense is corrected: the correction is dated today', r, await one('select txn_date from public.fnd_ledger_transactions where id = $1', [r.r?.void_txn_id]) === DAY)
    r = await E(U.treas, `public.biz_expense_cycle_for($1,$2)`, [A, DAY]); ok('the billing month offered for an expense is this month', r, r.r?.default_month === '2027-03-01' && r.r?.default_is_current_month === true)
    const bound = (await c.query(`select * from public.fnd_i_role_bound($1,'2027-03-12')`, [A])).rows[0]; rec('AFTER 7q WORKS: a role that starts tomorrow starts at midnight in India', bound.at?.toISOString() === '2027-03-11T18:30:00.000Z' && bound.tz === 'Asia/Kolkata', J(bound))
    const sch = await one(`insert into public.biz_recovery_schedules (apartment_id, expense_id, total_amount, allocation_method, created_by) select apartment_id, id, 900, 'equal', $2 from public.biz_expenses where id = $1 returning id`, [e1.r, U.treas])
    r = await E(U.treas, `public.biz_reschedule_recovery($1,$2::jsonb,'committee deferred it')`, [sch, J([{ cycle_month: '2027-04-01', amount: 400 }, { cycle_month: '2027-05-01', amount: 500 }])]); ok('a recovery is rescheduled', r, r.r === 2)
    r = await E(U.admin1, `public.biz_propose_late_charge_policy($1,'2027-03-01',true,'percentage',2,'monthly',5,100,false,false,'meeting of 1 March')`, [A])
    await c.query(`update public.biz_late_charge_policies set status = 'waiting', decided_by = null, decided_at = null where id = $1`, [r.r?.policy_id])
    r = await E(U.treas, `public.biz_decide_late_charge_policy($1,true,'agreed')`, [r.r?.policy_id]); ok('a late-charge rule from this month is approved by a second person', r, r.r === 'active')
    const cm = await F(U.treas, `public.biz_water_add_meter($1,'common',null,null,'SN-C','2026-01-01')`, [A])
    r = await E(U.treas, `public.biz_utility_fault_report($1,$2,'pointer stuck')`, [cm, DAY]); ok('a broken common meter is reported today', r); const uf = r.r
    r = await E(U.treas, `public.biz_utility_fault_report($1,'2027-03-12','pointer stuck')`, [cm]); rec('AFTER 7q WORKS: a report dated tomorrow is refused', !r.ok && /not in the future/.test(r.m), J(r))
    r = await E(U.treas, `public.biz_utility_fault_confirm($1,50,'from the tanker deliveries')`, [uf]); ok('the estimate is confirmed today', r, await one('select confirmed_on from public.biz_utility_meter_faults where id = $1', [uf]) === DAY)
    await F(U.treas, `public.biz_water_enter_reading($1,'2027-02-01',20,'2027-02-28',0,false,null)`, [cm])
    r = await E(U.treas, `public.biz_utility_fault_apply_estimate($1,'2027-03-01')`, [uf]); ok('the estimate becomes a reading dated today', r, await one('select reading_date from public.biz_water_readings where id = $1', [r.r]) === DAY)
    r = await E(U.admin1, `public.biz_request_governance_recovery_exceptional($1,'nobody else can approve here','the standard route is not possible')`, [A]); rec('AFTER 7q WORKS: the exceptional recovery is refused for its own reason when it is not needed', !r.ok && /only for an apartment that needs two people/.test(r.m), J(r))
  })

  // ── no zone, and an invalid zone ──
  const NOZONE = /has no time zone yet: complete its regional settings first/, BAD = /time zone recorded for this apartment is not valid/
  await at_('2026-12-20T18:45:00Z', async () => {
    const r = await E(null, 'public.fnd_local_today($1)', [Z]); rec('NO ZONE: the day is refused with the reason (never the UTC day)', !r.ok && r.code === '22023' && NOZONE.test(r.m), J(r))
    const m = await S(`insert into public.biz_water_meters (apartment_id, scope, flat_id, serial, installed_on) values ($1,'flat',$2,'SN-Z','2026-01-01') returning id`, [Z, FL[301]])
    const w = await read(U.none, Z, m[0].id, '2026-12-20'); rec('NO ZONE: a reading is refused with the same reason', !w.ok && NOZONE.test(w.m), w.t)
    rec('NO ZONE: the administrator still gets in, to complete the settings', await F(U.none, 'public.fnd_is_admin($1)', [Z]) === true)
    await as(U.none); const ctx = await c.query('select * from public.biz_v_my_contexts'), set = await c.query('select apartment_id from public.biz_v_apartment_setup'), prof = await c.query('select * from public.biz_v_apartment_profile'); await as(null)
    rec('NO ZONE: the pages of a person whose apartment has no zone still open', ctx.rows.length === 1 && set.rows.length === 1 && prof.rows.length === 1, J([ctx.rows.length, set.rows.length, prof.rows.length]))
    rec('NO ZONE: biz_apartment_today says nothing, not the UTC day', await F(U.none, 'public.biz_apartment_today($1)', [Z]) === null)
    const r1 = await F(null, `public.fnd_covers_today(daterange('2026-01-01','2026-12-21','[)'), $1)`, [Z]), r2 = await F(null, `public.fnd_covers_today(daterange('2026-01-01','2026-12-22','[)'), $1)`, [Z])
    rec('NO ZONE: access that ends on 21 December is over once the 21st has begun anywhere; access until the 22nd continues', r1 === false && r2 === true, `${r1} ${r2}`)
    const st = await F(null, 'public.fnd_i_start_day($1)', [Z]); rec('NO ZONE: a record the system dates itself never starts in the future anywhere', st === '2026-12-20', st)
  })
  await at_('2026-12-20T18:45:00Z', async () => {
    await c.query('set local session_replication_role = replica'); await c.query(SETTING, [Z, '2026-01-01', 'Asia/Nowhere', U.none]); await c.query('set local session_replication_role = origin')
    const r = await E(null, 'public.fnd_local_today($1)', [Z]); rec('INVALID ZONE: refused with the reason', !r.ok && r.code === '22023' && BAD.test(r.m), J(r))
    rec('INVALID ZONE: the other apartments are not affected, and its administrator still gets in', await today(A) === '2026-12-21' && await F(U.none, 'public.fnd_is_admin($1)', [Z]) === true)
  })
  const bad = await tx(() => c.query(SETTING, [Z, '2026-01-01', 'Asia/Nowhere', U.none]).then(() => 'stored', (e) => e.message))
  rec('INVALID ZONE: it cannot be stored in the first place', /unknown IANA time zone/.test(bad), bad)

  // ── the zone changes later ──
  await at_('2027-06-30T18:45:00Z', async () => {
    const d0 = await today(A); await c.query(SETTING, [A, '2027-07-02', 'America/New_York', U.admin1])
    const d1 = await today(A); await at('2027-07-02T03:59:59Z'); const d2 = await today(A); await at('2027-07-02T04:00:00Z'); const d3 = await today(A)
    rec('A LATER ZONE: the old zone decides until the new setting\'s day has begun in the new zone', d0 === '2027-07-01' && d1 === d0 && d2 === '2027-07-02' && d3 === '2027-07-02', J([d0, d1, d2, d3]))
  })

  // ── start days, creation, outsiders ──
  await at_('2026-12-31T18:45:00Z', async () => {
    const r = await E(U.founder, `public.biz_create_apartment('Midnight Court','1 Test Road','x')`), id = r.ok && r.r.apartment_id
    const x = id && (await S(`select lower(m.valid_during) a, m.recorded_on b, lower(g.valid_during) c, g.recorded_on d, s.effective_from e from public.fnd_memberships m join public.fnd_management_roles g on g.membership_id = m.id join public.fnd_apartment_settings s on s.apartment_id = m.apartment_id where m.apartment_id = $1`, [id]))[0]
    rec('A NEW APARTMENT at 00:15 on New Year: membership, role and settings all start on 1 January, and its creator can administer it at once', r.ok && Object.values(x).every((v) => D(v) === '2027-01-01') && await F(U.founder, 'public.fnd_is_admin($1)', [id]) === true, J([r, x]))
    const bt = await E(U.founder, `public.biz_create_apartment('Nowhere Court','1 Test Road','x','ZZ')`); rec('an unknown regional template is refused as before', !bt.ok && /unknown regional template ZZ/.test(bt.m), J(bt))
    const mem = (await S(`insert into public.fnd_memberships (user_id, apartment_id) values ($1,$2) returning lower(valid_during) a, recorded_on b`, [U.stranger, A]))[0]; rec('a new membership starts, and is recorded, on the apartment\'s day', D(mem.a) === '2027-01-01' && D(mem.b) === '2027-01-01', J(mem))
    const e = await E(U.admin1, `public.biz_end_flat_relationship($1)`, [rel.id]), u = (await S('select upper(valid_during) u from public.fnd_flat_relationships where id = $1', [rel.id]))[0].u; rec('ending a link "today" ends it on the apartment\'s day', e.ok && D(u) === '2027-01-01', J(e) + D(u))
  })
  await at_('2026-12-20T18:45:00Z', async () => {
    const unknown = '99999999-0000-4000-8000-000000000009', r = `daterange('2026-01-01','2026-12-21','[)')`, ans = async (a) => J([await F(U.stranger, 'public.fnd_access_day($1)', [a]), await F(U.stranger, `public.fnd_covers_today(${r}, $1)`, [a]), await F(U.stranger, 'public.biz_apartment_day($1, now())', [a]), await F(U.stranger, 'public.biz_apartment_today($1)', [a])])
    const x = [await ans(A), await ans(N), await ans(unknown)]; rec('CS-03: to an outsider a real apartment and an unknown id give the same answers', x[0] === x[2] && x[1] === x[2], J(x))
    const p = []; for (const f of ['fnd_local_today($1)', 'fnd_i_zone($1, now())', 'fnd_i_local_day($1, now())', 'fnd_i_start_day($1)']) p.push((await E(U.admin1, 'public.' + f, [A])).code); rec('the internal functions are closed to signed-in people', p.every((v) => v === '42501'), J(p))
  })

  // ── the day the screens ask for (living_apartment_today) ──
  await at_('2026-12-31T18:45:00Z', async () => {
    const L = 'f0000000-0000-4000-8000-00000000000f', unknown = '99999999-0000-4000-8000-000000000009', q = 'public.living_apartment_today($1)'
    await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'Earlier','1 Test Road','x','JL',$2)`, [L, U.stranger]); await c.query(`insert into public.living_memberships (user_id, apartment_id, role) values ($1,$2,'admin')`, [U.stranger, L])
    rec('SCREENS: a member gets the apartment\'s own day, in India and in New York', await F(U.owner1, q, [A]) === '2027-01-01' && await F(U.ny, q, [N]) === '2026-12-31')
    rec('SCREENS: an apartment of the earlier system, without any regional setting, has the day of the regional template', await F(U.stranger, q, [L]) === '2027-01-01')
    const o = [await F(U.stranger, q, [A]), await F(U.stranger, q, [unknown])]; rec('SCREENS: an outsider gets nothing, the same as for an unknown apartment', o[0] === null && o[1] === null, J(o))
    await c.query('set local session_replication_role = replica'); await c.query(SETTING, [L, '2026-01-01', 'Asia/Nowhere', U.stranger]); await c.query('set local session_replication_role = origin')
    const e = await E(U.stranger, q, [L]); rec('SCREENS: an invalid zone is refused with the reason, not replaced by the template', !e.ok && BAD.test(e.m), J(e))
  })
  // ── paying an expense without a date ──
  await at_('2026-12-31T18:45:00Z', async () => {
    const x = await E(U.treas, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,null,'Pump repair paid by the owner of 101',100,'2026-12-20','2026-12-20','operating','resident',$2,null)`, [A, FL[101]])
    for (const [u, f] of [[U.treas, 'public.biz_submit_expense($1)'], [U.treas, `public.biz_decide_recovery($1,'none')`], [U.admin1, 'public.biz_approve_expense($1)'], [U.treas, 'public.biz_recognise_expense($1)']]) { const r = await E(u, f, [x.r]); if (!r.ok) rec('the expense for the payment test: ' + f, false, J(r)) }
    const id = x.r, pay = (k, d) => E(U.treas, `public.biz_pay_expense($1,$2,$3,100,'BANK')`, [id, k, d])
    const p1 = await pay('ld-exp', null); await at('2027-01-01T18:45:00Z'); const p2 = await pay('ld-exp', null), p3 = await pay('ld-exp', '2026-12-30')
    const t = await S('select paid_date from public.biz_expense_payments where expense_id = $1', [id || null])
    rec('EXPENSE PAYMENT without a date at 00:15 on New Year is dated 1 January; the same request repeated the next day is recognised; with another date it is refused', p1.ok && p2.ok && p2.r.replayed === true && !p3.ok && p3.code === '23505' && t.length === 1 && D(t[0].paid_date) === '2027-01-01', J([x, p1, p2, p3, t]))
  })

  // ── the switch ──
  await c.query(readMigration('local-dates-forward-recovery.sql')); await c.query(readMigration('local-dates-forward-recovery.sql'))
  await at_('2026-12-20T18:45:00Z', async () => rec('EMERGENCY SWITCH: the UTC day for every apartment, as before the package', await today(A) === '2026-12-20'))
  await c.query(readMigration('local-dates-forward-recovery-reenable.sql'))
  await at_('2026-12-20T18:45:00Z', async () => rec('SWITCHED BACK: the apartment\'s own day again; without a zone a refusal again', await today(A) === '2026-12-21' && NOZONE.test((await E(null, 'public.fnd_local_today($1)', [Z])).m || '')))
  await c.query(`create or replace function public.fnd_now() returns timestamptz language sql stable as $$ select now() $$`)
  const post2 = await S(POST); rec('POST-CHECK passes again with the real clock restored', post2[0].status === 'PASS' || (!last && post2.filter((x) => x.status === 'FAIL').every((x) => [0, 70].includes(Number(x.seq)))), J(post2.filter((x) => x.status === 'FAIL')))
})().catch((e) => { rec('the suite ran to the end', false, e.stack) }).finally(async () => {
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], J(results, null, 2))
  if (c) await c.end().catch(() => {}); process.exit(fails ? 1 : 0)
})
