/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS test runner */
// Package 7r: what each person agreed to is kept. Existing consents are copied as they are, the next agreement adds a line, retries and double clicks add nothing, nobody can change a line, and a person
// sees only their own. Runs on a throwaway local PostgreSQL.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-consent-history-test.cjs
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { Client } = require('pg')
const { createDb, MIGRATIONS, readMigration, run, urlFor } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const DB = 'nivenxa_consent_history', V = '2026-10-22-terms', V2 = '2027-01-01-test'
const uid = (n) => `${String(n).padStart(2, '0')}000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const U = { admin: uid(1), agreed: uid(2), never: uid(3), old: uid(4), noversion: uid(5), otherAdmin: uid(6), outsider: uid(7), race: uid(8), chess: uid(9) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 900))) }
const J = JSON.stringify
const S = async (sql, p) => (await c.query(sql, p)).rows
const call = async (cl, u, sql, p) => { try { return { ok: true, r: await run(cl, u, async () => (await cl.query(sql, p)).rows, true) } } catch (e) { return { ok: false, code: e.code, m: e.message } } }
const agree = (u, v = V, l = 'en', cl = c) => call(cl, u, 'select public.living_accept_terms($1,$2) r', [v, l])
const mem = async (u) => (await S('select consent_at::text at, consent_policy_version v from public.living_memberships where user_id = $1', [u]))[0]
const lines = (u) => S('select version v, language l, accepted_at::text at, recorded_how how, terms_document_id is not null t, privacy_document_id is not null p, membership_id, apartment_id from public.living_consents where user_id = $1 order by accepted_at, recorded_at', [u])
const tx = async (fn) => { await c.query('begin'); try { return await fn() } finally { await c.query('rollback') } }
const strip = (s) => s.replace(/^begin;/m, '').replace(/commit;\s*$/, '')

;(async () => {
  c = await createDb(BASE, DB)
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u, j] of [[A, 'One', U.admin, 'JA'], [B, 'Two', U.otherAdmin, 'JB']]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$4,$3)`, [id, n, u, j])
  for (const [u, a, r, at, v] of [[U.admin, A, 'admin', '2026-10-25 10:00:00+00', V], [U.agreed, A, 'treasurer', '2026-11-02 04:05:06.789+00', V], [U.never, A, 'treasurer', null, null], [U.old, A, 'treasurer', '2026-10-01 00:00:00+00', 'earlier-test-text'],
    [U.noversion, A, 'treasurer', '2026-09-01 00:00:00+00', null], [U.otherAdmin, B, 'admin', '2026-10-26 00:00:00+00', V], [U.race, B, 'treasurer', null, null]])
    await c.query(`insert into public.living_memberships (user_id, apartment_id, role, consent_at, consent_policy_version) values ($1,$2,$3,$4,$5)`, [u, a, r, at, v])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  const install = async (p) => { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), i = pk.findIndex((p) => p.key === '7r')
  for (const p of pk.slice(0, i)) await install(p)

  // ── BEFORE: the defects ──
  await tx(async () => {
    await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [U.agreed])
    await c.query(`select public.living_record_consent('an-invented-version')`); await c.query('reset role')
    const m = await mem(U.agreed); rec('BEFORE: agreeing again replaces the earlier date and version, and an invented version is stored', m.v === 'an-invented-version' && !m.at.startsWith('2026-11-02'), J(m))
  })

  const lvl = await call(c, U.admin, 'select public.living_database_level() v'); rec('MISSING PACKAGES: a database without 7r cannot name its level, which is how the application recognises it and stops', !lvl.ok && lvl.code === '42883', J(lvl))

  // ── the installation ──
  const memSig = async () => (await S(`select md5(string_agg(t::text, '|' order by t::text)) h from public.living_memberships t`))[0].h
  const chess = async () => (await S(`select md5(coalesce(string_agg(t::text, '|' order by t::text), '') || (select string_agg(pg_get_functiondef(p.oid), '' order by p.oid::regprocedure::text) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'chess%')) h from public.chess_profiles t`))[0].h
  await c.query(`insert into public.chess_profiles (user_id, account_type, consent_policy_version) values ($1, 'adult', 'chess-test') on conflict do nothing`, [U.chess]).catch((e) => console.log('     no sample chess profile: ' + e.message))
  const pre = await S(readMigration('consent-history-pre-check.sql')); rec('PRE-CHECK passes, and names the consents that cannot be matched to an archived text', pre[0].status === 'PASS' && /consents=5 current_version=3/.test(J(pre)) && /consents=2/.test(pre.find((x) => x.seq === 50).detail), J(pre))
  const m0 = await memSig(), ch0 = await chess(); await install(pk[i])
  rec('EXISTING CONSENT STAYS VALID: no membership changed, so nobody is asked again', await memSig() === m0)
  const post = await S(readMigration('consent-history-post-deploy-verification.sql')); rec('POST-CHECK passes', post[0].status === 'PASS', J(post.filter((x) => x.status === 'FAIL')))
  const again = await c.query('begin').then(() => c.query(strip(readMigration(pk[i].file)))).then(() => 'installed', (e) => e.message); await c.query('rollback'); rec('a second installation is refused', /already installed/.test(again), again)
  for (const p of pk.slice(i + 1)) await install(p)

  const lv2 = await call(c, U.outsider, 'select public.living_database_level() v'); rec('the level can be read by every signed-in person and is at least 1 (later packages raise it)', lv2.ok && lv2.r[0].v >= 1, J(lv2))
  const all = await S('select * from public.living_consents'); rec('HISTORY: every recorded consent was copied, and only those (5 of 7 memberships)', all.length === 5 && all.every((x) => x.recorded_how === 'carried_over'), all.length)
  const l1 = (await lines(U.agreed))[0], o1 = (await lines(U.old))[0], n1 = (await lines(U.noversion))[0]
  rec('HISTORY: person, membership, date to the millisecond and version are as recorded', l1.v === V && l1.at === (await mem(U.agreed)).at && l1.at.includes('04:05:06.789') && l1.apartment_id === A, J(l1))
  rec('HISTORY: nothing is made up: no language and no text reference for a copied line', [l1, o1, n1].every((x) => x.l === null && !x.t && !x.p), J([l1, o1, n1]))
  rec('HISTORY: a version that is not in the archive is kept and marked as such; a consent without a version stays without', o1.v === 'earlier-test-text' && n1.v === null && (await S(`select text_known k, is_current i from public.living_legal_versions where version = 'earlier-test-text'`)).every((x) => !x.k && !x.i), J([o1, n1]))
  const arch = path.join(__dirname, '..', '..', 'docs', 'legal-archive', 'living', V), sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(arch, f), 'utf8').replace(/\r/g, '')).digest('hex')
  const docs = await S('select document d, language l, sha256 s from public.living_legal_documents order by 1'); rec('TEXTS: the registered checksums are those of the archived files, English only', docs.length === 2 && docs[0].s === sha('privacy-policy.md') && docs[1].s === sha('terms-of-use.md') && docs.every((d) => d.l === 'en'), J(docs))

  // ── agreeing ──
  const x1 = await agree(U.agreed), after = await lines(U.agreed)
  rec('REPEAT by a person who already agreed: nothing is added, the first date stays', x1.ok && x1.r[0].r.recorded === false && after.length === 1 && after[0].at === l1.at && (await mem(U.agreed)).at === l1.at, J([x1, after]))
  const y1 = await agree(U.never), yl = await lines(U.never), ym = await mem(U.never)
  rec('FIRST CONSENT: the line names the version, the language and both exact texts; the membership carries the same date', y1.ok && y1.r[0].r.recorded === true && yl.length === 1 && yl[0].l === 'en' && yl[0].t && yl[0].p && yl[0].how === 'in_app' && ym.at === yl[0].at && ym.v === V, J([y1, yl, ym]))
  const ref = (await S(`select t.document td, t.version tv, p.document pd from public.living_consents x join public.living_legal_documents t on t.id = x.terms_document_id join public.living_legal_documents p on p.id = x.privacy_document_id where x.user_id = $1`, [U.never]))[0]; rec('the two references point to the Terms and to the Privacy Policy of that version', ref.td === 'terms_of_use' && ref.pd === 'privacy_policy' && ref.tv === V, J(ref))
  const z1 = await agree(U.old), zl = await lines(U.old); rec('AGREEING TO THE CURRENT VERSION AFTER AN EARLIER ONE: both lines are there', z1.ok && zl.length === 2 && zl[0].v === 'earlier-test-text' && zl[0].at === o1.at && zl[1].v === V, J(zl))
  const q1 = await call(c, U.noversion, 'select public.living_record_consent($1) r', [V]), ql = await lines(U.noversion); rec('THE EARLIER APPLICATION (which does not say the language) still works; the language stays empty', q1.ok && ql.length === 2 && ql[1].l === null && !ql[1].t && ql[1].how === 'in_app', J([q1, ql]))
  for (const [name, v, l, re, code] of [['an invented version', 'an-invented-version', 'en', /not the current version/, '22023'], ['an earlier version', 'earlier-test-text', 'en', /not the current version/, '22023'], ['a malformed version', 'x y', 'en', /invalid policy version/, '22023'], ['no version', null, 'en', /invalid policy version/, '22023'],
    ['a language in which the texts are not published', V, 'te', /not published in that language/, '22023']]) { const r = await agree(U.agreed, v, l); rec(`REFUSED: ${name}`, !r.ok && r.code === code && re.test(r.m), J(r)) }
  const no = await agree(U.outsider), an = await call(c, '', 'select public.living_accept_terms($1,$2) r', [V, 'en']); rec('REFUSED: a person without a membership, and a call without a person', !no.ok && no.code === '42501' && !an.ok && an.code === '28000', J([no, an]))
  const chessPerson = await agree(U.chess); rec('OTHER APPLICATIONS: an account known only to Chess cannot get a Living consent, and the Chess records and functions are unchanged', !chessPerson.ok && (await lines(U.chess)).length === 0 && await chess() === ch0, J(chessPerson))

  // ── ten at once ──
  const cls = await Promise.all(Array.from({ length: 10 }, async () => { const k = new Client({ connectionString: urlFor ? urlFor(BASE, DB) : Object.assign(new URL(BASE), { pathname: '/' + DB }).toString() }); await k.connect(); return k }))
  const rr = await Promise.all(cls.map((k) => agree(U.race, V, 'en', k))); await Promise.all(cls.map((k) => k.end()))
  rec('TEN REQUESTS AT ONCE: one line, all ten get the same date, exactly one says it recorded it', rr.every((r) => r.ok) && (await lines(U.race)).length === 1 && new Set(rr.map((r) => r.r[0].r.accepted_at)).size === 1 && rr.filter((r) => r.r[0].r.recorded).length === 1, J(rr))

  // ── who sees what ──
  const see = async (u) => (await call(c, u, 'select user_id from public.living_consents')).r.map((x) => x.user_id)
  const s1 = await see(U.agreed), s2 = await see(U.admin), s3 = await see(U.outsider); rec('A PERSON SEES ONLY THEIR OWN: not a neighbour\'s, not even as administrator', s1.length === 1 && s1[0] === U.agreed && s2.length === 1 && s2[0] === U.admin && s3.length === 0, J([s1, s2, s3]))
  const cur = await call(c, U.agreed, 'select * from public.living_my_current_consent()'), cu2 = await call(c, U.outsider, 'select * from public.living_my_current_consent()'); rec('THE CURRENT CONSENT: one row for a person who agreed, none for an outsider', cur.ok && cur.r.length === 1 && cur.r[0].version === V && cu2.ok && cu2.r.length === 0, J([cur, cu2]))
  const anon = await tx(async () => { await c.query('set local role anon'); const r = []; for (const q of ['select 1 from public.living_consents', 'select 1 from public.living_legal_documents', `select public.living_accept_terms('${V}','en')`, 'select * from public.living_my_current_consent()']) { await c.query('savepoint a'); r.push(await c.query(q).then(() => 'open', (e) => e.code)); await c.query('rollback to a') } return r }); rec('VISITORS: every table and function is closed', anon.every((x) => x === '42501'), J(anon))

  // ── nobody changes a line ──
  const own = []; for (const q of [`update public.living_consents set accepted_at = now()`, 'delete from public.living_consents', `insert into public.living_consents (user_id, membership_id, apartment_id, version, accepted_at, recorded_how) select user_id, id, apartment_id, '${V}', now(), 'in_app' from public.living_memberships limit 1`, `update public.living_legal_versions set is_current = false`]) own.push((await call(c, U.admin, q)).code)
  rec('A SIGNED-IN PERSON cannot add, change or remove a line', own.every((x) => x === '42501'), J(own))
  const root = []; for (const q of ['update public.living_consents set accepted_at = now()', 'delete from public.living_consents', 'truncate public.living_consents', `update public.living_legal_documents set sha256 = repeat('0',64)`, 'delete from public.living_legal_documents', `update public.living_legal_versions set note = 'x'`, 'delete from public.living_legal_versions', 'truncate public.living_legal_versions cascade']) root.push(await c.query(q).then(() => 'done', (e) => e.code))
  rec('THE DATABASE OWNER is stopped too: lines, texts and versions', root.every((x) => x === '55000'), J(root))
  const ad = []; for (const q of [`update public.living_memberships set consent_at = now() where user_id = '${U.agreed}'`, `update public.living_memberships set consent_policy_version = 'x' where user_id = '${U.admin}'`, `update public.living_memberships set consent_at = null where user_id = '${U.agreed}'`]) ad.push(await call(c, U.admin, q))
  rec('AN ADMINISTRATOR cannot record, change or clear a consent on a membership, another person\'s or their own', ad.every((x) => !x.ok && x.code === '42501') && (await mem(U.agreed)).at === l1.at, J(ad))
  const svc = await tx(async () => { await c.query('set local role service_role'); return c.query(`update public.living_memberships set consent_at = now() where user_id = $1`, [U.agreed]).then((r) => 'done ' + r.rowCount, (e) => e.code) }); rec('the service key cannot either', svc === '42501', svc)

  // ── leaving, and coming back ──
  await tx(async () => {
    await c.query('set local session_replication_role = replica'); await c.query('delete from public.living_memberships where user_id = $1', [U.never]); await c.query('set local session_replication_role = origin')
    const k = await lines(U.never); await c.query(`insert into public.living_memberships (user_id, apartment_id, role) values ($1,$2,'treasurer')`, [U.never, B])
    await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [U.never]); const cc = (await c.query('select * from public.living_my_current_consent()')).rows.length; await c.query(`select public.living_accept_terms($1,'en')`, [V]); await c.query('reset role')
    const z = await lines(U.never); rec('LEAVING keeps the line; in another apartment the person is asked once and gets a second line', k.length === 1 && cc === 0 && z.length === 2 && new Set(z.map((x) => x.apartment_id)).size === 2, J([k, cc, z]))
  })

  // ── a later version (in a transaction that is rolled back: nothing is published) ──
  await tx(async () => {
    await c.query('update public.living_legal_versions set is_current = false where is_current'); await c.query('insert into public.living_legal_versions (version, is_current) values ($1, true)', [V2])
    for (const d of ['terms_of_use', 'privacy_policy']) for (const l of ['en', 'te']) await c.query('insert into public.living_legal_documents (version, document, language, sha256) values ($1,$2,$3,$4)', [V2, d, l, crypto.createHash('sha256').update(d + l).digest('hex')])
    const go = async (v, l) => { await c.query('savepoint g'); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [U.agreed]); const r = await c.query('select public.living_accept_terms($1,$2) r', [v, l]).then((x) => x.rows[0].r, (e) => e.message); if (typeof r === 'string') await c.query('rollback to g'); await c.query('reset role'); return r }
    const late = await go(V, 'en'), ok = await go(V2, 'te'), z = await lines(U.agreed), m = await mem(U.agreed)
    rec('A LATER VERSION: the old one is no longer accepted, the new one adds a line in the language that was shown, and the proof of the first agreement is unchanged', /not the current version/.test(late) && ok.recorded === true && z.length === 2 && J(z[0]) === J(l1) && z[1].v === V2 && z[1].l === 'te' && m.v === V2, J([late, ok, z]))
    const two = await c.query('savepoint h').then(() => c.query(`update public.living_legal_versions set is_current = true where version = $1`, [V])).then(() => 'two', (e) => e.code); await c.query('rollback to h'); rec('two current versions at once are impossible', two === '23505', two)
  })

  // ── the switch ──
  await c.query(readMigration('consent-history-forward-recovery.sql')); await c.query(readMigration('consent-history-forward-recovery.sql'))
  await tx(async () => { await c.query(`update public.living_memberships set consent_at = '2026-08-01', consent_policy_version = 'only-on-the-membership' where user_id = $1`, [U.outsider]); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [U.never]); const r = (await c.query(`select public.living_accept_terms('a-version-not-registered','en') r`)).rows[0].r; await c.query('reset role'); const z = await lines(U.never)
    rec('EMERGENCY SWITCH: people get in whatever the registry says, and the replaced consent is in the history', r.recorded === true && z.length === 1 && z[0].v === V && (await mem(U.never)).v === 'a-version-not-registered', J([r, z])) })
  await c.query(readMigration('consent-history-forward-recovery-reenable.sql')); const b = await agree(U.agreed, 'a-version-not-registered')
  const post2 = await S(readMigration('consent-history-post-deploy-verification.sql')); rec('SWITCHED BACK: the rules apply again and the post-check passes', !b.ok && post2[0].status === 'PASS', J([b, post2.filter((x) => x.status === 'FAIL')]))
})().catch((e) => { rec('the suite ran to the end', false, e.stack) }).finally(async () => {
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], J(results, null, 2))
  if (c) await c.end().catch(() => {}); process.exit(fails ? 1 : 0)
})
