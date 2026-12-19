/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// CR-02 guard (19 Dec 2026): no Living migration may leave an object open to anonymous callers, whatever the schema's default privileges say.
// Production's default privileges (postgres / public), READ on 18 Dec 2026 by the approved read-only PG-D3 assessment (section "13 platform defaults";
// D:/NIVENXA-Backups/Production/20261218-pgd3-stage1 and -stage2), give anon, authenticated and service_role ALL on every new table, USAGE/SELECT/UPDATE on every new
// sequence and EXECUTE on every new function: exactly what the local baseline's stub (scripts/staging/build-baseline-local.cjs) writes. Staging, measured 18 Dec 2026
// (D:/NIVENXA-Backups/Staging/20261219-cr02a/inventory-before.json), gives TRUNCATE, REFERENCES, TRIGGER and MAINTAIN on new tables and nothing on new sequences or
// functions (doc 42 CR-02). TRUNCATE ignores row-level security, so a package
// that forgets its explicit revoke would let anyone with SQL access empty a table. Until the defaults are closed (CR-02 part B, separate approval), every package
// must close what it creates. This test installs the WHOLE release stack (document 17: the earlier fixes, L1, then every manifest package) on each platform's
// defaults and checks every Living table, view, sequence and function:
//   anon: no privilege on any Living relation; no EXECUTE on a Living function except the three identity helpers that L1 keeps open on purpose;
//   authenticated: never TRUNCATE, REFERENCES, TRIGGER or MAINTAIN on a Living table;
//   sequences: all 16 Living identity sequences (living_*, biz_*, fnd_*); under production's defaults they are pinned as open (CR-02 part A), so a NEW open sequence fails;
//   under staging's measured defaults none may be open, and part A must change nothing there (the already-compliant rehearsal).
// It then rehearses the CR-02 proposal: pre-check, part A, part B, verification, identity inserts still working, and the pre-check's restore statements bringing back
// exactly the privileges read before. Finally it proves the guard itself catches a careless table and function. LOCAL synthetic databases only; never production.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-privilege-guard-test.cjs [results.json]
const fs = require('fs'), path = require('path')
const { createDb, MIGRATIONS, readMigration } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
if (manifest.verify().length) { console.error('the migration manifest does not verify: ' + manifest.verify().join('; ')); process.exit(3) }
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 600))) }
const SUP = path.join(__dirname, '..', '..', 'supabase')
const readRepo = (f) => fs.readFileSync(path.join(SUP, f), 'utf8').replace(/\r/g, '')
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
// The release order (document 17 §2): the earlier fixes, the recovery publication package, L1 (legacy privilege hardening), then the manifest packages.
const PRE = ['migrations/20261203100000_d1_security_containment.sql', 'migrations/20261203110000_chess_ai_usage_controls.sql', 'proposed/20261203120000_living_nxp018_authorization_fix.sql',
  'proposed/20261205100000_living_nxp020_023_authorization_hardening.sql', 'proposed/20261208100000_living_recovery_atomic_publication.sql', 'proposed/20261209100000_living_legacy_privilege_hardening.sql']
// Default privileges for each variant, applied ON TOP of the local baseline's stub (which the template already carries: tables ALL, sequences rwU, functions X).
// Corrected 19 Dec 2026 (CR-02 follow-up, R-A4): the first variant was labelled "production ... read 15 Dec 2026". The values are right but no 15 Dec reading exists:
// they were read on 18 Dec 2026 (PG-D3 assessment, section 13). The stub is therefore a measured state, not an assumption.
const DEFAULTS = {
  production_measured: [],   // production as read 18 Dec 2026 = the baseline stub
  production_plus_dxtm: ['alter default privileges for role postgres in schema public grant truncate, references, trigger, maintain on tables to anon, authenticated, service_role'],   // production's defaults plus staging's table defaults: the widest combination, kept as a stricter case (not a real environment)
  staging_measured: [   // staging as read on 18 Dec 2026 (postgres / public): sequences {postgres=rwU}, functions {postgres=X}, tables {postgres=arwdDxtm, anon=Dxtm, authenticated=Dxtm, service_role=Dxtm}
    'alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role',
    'alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated, service_role',
    'alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role',
    'alter default privileges for role postgres in schema public grant truncate, references, trigger, maintain on tables to anon, authenticated, service_role',
  ],
}
// L1 (20261209100000, header): the storage policies call these, so anon keeps EXECUTE; they answer nothing without a signed-in caller.
const KEPT_OPEN_FUNCTIONS = ['living_my_apartment_id()', 'living_my_role()', 'living_owner_flat_id()']
// CR-02 part A: identity sequences that no package closes when the defaults open new sequences (production's). Pinned, so any NEW open sequence fails this test.
// Revision 2 (19 Dec 2026, R-A2) adds the two foundation sequences the first filter missed. Under staging's measured defaults the expected list is EMPTY.
const OPEN_UNDER_PRODUCTION_DEFAULTS = ['fnd_audit_events_id_seq', 'fnd_ledger_entries_id_seq', 'biz_adjustment_allocations_id_seq', 'biz_allocation_events_id_seq', 'biz_expense_approvals_id_seq', 'biz_expense_duplicate_reviews_id_seq', 'biz_expense_events_id_seq',
  'biz_late_charge_allocations_id_seq', 'biz_legacy_records_id_seq', 'biz_meter_fault_events_id_seq', 'biz_money_entry_decisions_id_seq', 'biz_opening_review_log_id_seq', 'biz_payment_allocations_id_seq',
  'biz_payment_remainders_id_seq', 'biz_reading_photo_events_id_seq', 'biz_reimbursement_modes_id_seq']
const LIVING = `(c.relname like 'living\\_%' or c.relname like 'biz\\_%')`
const LIVING_SEQ = `(c.relname like 'living\\_%' or c.relname like 'biz\\_%' or c.relname like 'fnd\\_%')`   // all 16 Living sequences (R-A2)
const expectedOpen = (variant) => (variant === 'staging_measured' ? [] : OPEN_UNDER_PRODUCTION_DEFAULTS)
async function findings(c) {
  const v = Number((await c.query('show server_version_num')).rows[0].server_version_num)
  const extra = v >= 170000 ? ['MAINTAIN'] : []
  const anonRel = (await c.query(`select c.relname::text || ' (' || c.relkind::text || '): ' || string_agg(p, ',') x from pg_class c cross join unnest($1::text[]) p
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m','f') and ${LIVING} and has_table_privilege('anon', c.oid, p) group by c.relname, c.relkind order by 1`,
  [['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', ...extra]])).rows.map((r) => r.x)
  const authRel = (await c.query(`select c.relname::text || ': ' || string_agg(p, ',') x from pg_class c cross join unnest($1::text[]) p
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and ${LIVING} and has_table_privilege('authenticated', c.oid, p) group by c.relname order by 1`,
  [['TRUNCATE', 'REFERENCES', 'TRIGGER', ...extra]])).rows.map((r) => r.x)
  const seq = (await c.query(`select c.relname::text x from pg_class c where c.relkind = 'S' and c.relnamespace = 'public'::regnamespace and ${LIVING_SEQ}
      and (has_sequence_privilege('anon', c.oid, 'USAGE') or has_sequence_privilege('anon', c.oid, 'SELECT') or has_sequence_privilege('anon', c.oid, 'UPDATE') or has_sequence_privilege('authenticated', c.oid, 'UPDATE')) order by 1`)).rows.map((r) => r.x)
  const fn = (await c.query(`select p.oid::regprocedure::text x from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'living\\_%' or p.proname like 'biz\\_%')
      and (has_function_privilege('anon', p.oid, 'EXECUTE') or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')) order by 1`)).rows.map((r) => r.x)
  const counts = (await c.query(`select (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m','S') and ${LIVING})::int rels,
      (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'living\\_%' or p.proname like 'biz\\_%'))::int fns`)).rows[0]
  return { anonRel, authRel, seq, fn, counts }
}
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
const preCheck = async (c) => (await c.query(readRepo('proposed/cr02-secure-defaults-pre-check.sql'))).rows
;(async () => {
  for (const [variant, defaults] of Object.entries(DEFAULTS)) {
    const c = await createDb(BASE, 'nivenxa_privguard_' + variant)
    try {
      for (const d of defaults) await c.query(d)
      await c.query('grant select, insert, update, delete on storage.objects to anon, authenticated')   // Supabase grants the API roles this (rows decided by storage policies)
      for (const f of PRE) await c.query(readRepo(f))
      for (const m of MIGRATIONS) await c.query(readMigration(m))
      for (const p of manifest.ordered()) { if (['1', '2', '3', '4', '5'].includes(p.key)) continue; if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
      const f = await findings(c)
      rec(`${variant}: the whole release stack (${PRE.length} earlier files, ${manifest.ordered().length} packages) installed; ${f.counts.rels} Living relations and ${f.counts.fns} Living functions checked`, f.counts.rels > 50 && f.counts.fns > 50, JSON.stringify(f.counts))
      rec(`${variant}: anon holds no privilege on any Living table or view`, f.anonRel.length === 0, f.anonRel.join('; '))
      rec(`${variant}: authenticated holds no TRUNCATE, REFERENCES, TRIGGER or MAINTAIN on any Living table`, f.authRel.length === 0, f.authRel.join('; '))
      rec(`${variant}: no Living function is executable by anon or PUBLIC, except the three identity helpers L1 keeps open`, same(f.fn, KEPT_OPEN_FUNCTIONS), f.fn.filter((x) => !KEPT_OPEN_FUNCTIONS.includes(x)).join('; ') || 'missing: ' + KEPT_OPEN_FUNCTIONS.filter((x) => !f.fn.includes(x)).join(', '))
      const KNOWN_OPEN_SEQUENCES = expectedOpen(variant)
      const seqCount = Number((await c.query(`select count(*) n from pg_class c where c.relkind = 'S' and c.relnamespace = 'public'::regnamespace and ${LIVING_SEQ}`)).rows[0].n)
      rec(`${variant}: all 16 Living sequences exist and are checked (living_*, biz_*, fnd_*)`, seqCount === 16, seqCount)
      rec(`${variant}: open Living sequences are exactly the ${KNOWN_OPEN_SEQUENCES.length} expected for these defaults (a new one fails here)`, same(f.seq, KNOWN_OPEN_SEQUENCES), 'new: ' + f.seq.filter((x) => !KNOWN_OPEN_SEQUENCES.includes(x)).join(', ') + ' | gone: ' + KNOWN_OPEN_SEQUENCES.filter((x) => !f.seq.includes(x)).join(', '))

      // The guard must catch a package that forgets to close what it creates.
      await c.query('begin')
      await c.query('create table public.biz_guard_probe (id bigint generated always as identity primary key, v int)')
      await c.query('create function public.biz_guard_probe_fn() returns int language sql as $$ select 1 $$')
      const g = await findings(c)
      await c.query('rollback')
      rec(`${variant}: a new table left open is caught`, g.anonRel.some((x) => x.startsWith('biz_guard_probe ')) || g.authRel.some((x) => x.startsWith('biz_guard_probe:')), JSON.stringify({ anon: g.anonRel, auth: g.authRel }))
      if (variant === 'staging_measured') rec(`${variant}: a new identity sequence starts closed under these defaults (nothing for the guard to catch)`, !g.seq.includes('biz_guard_probe_id_seq'), g.seq.join(', '))
      else rec(`${variant}: a new identity sequence left open is caught`, g.seq.includes('biz_guard_probe_id_seq'), g.seq.join(', '))
      rec(`${variant}: a new function left open to PUBLIC is caught`, g.fn.includes('biz_guard_probe_fn()'), g.fn.join('; '))

      // Rehearsal of the CR-02 proposal on this copy.
      const before = await preCheck(c)
      const summary = before.find((r) => r.section === 'Part A summary')
      const compliant = KNOWN_OPEN_SEQUENCES.length === 0
      rec(`${variant}: the pre-check's part A summary says "${compliant ? 'already compliant' : 'part A needed'}" for all 16 sequences`, !!summary && summary.object.startsWith('16 Living sequences;') && summary.privilege.startsWith(compliant ? 'already compliant' : 'part A needed'), JSON.stringify(summary))
      await c.query(readRepo('proposed/cr02a-living-sequence-privileges.sql'))
      await c.query(readRepo('proposed/cr02a-living-sequence-privileges.sql'))   // idempotent
      const afterA = await findings(c)
      rec(`${variant} + part A: no Living sequence is open any more (twice applied)`, afterA.seq.length === 0, afterA.seq.join(', '))
      if (compliant) {
        // the already-compliant scenario (staging): part A must change NO privilege at all; nothing would justify installing it or recording it in the migration history
        const afterOnCompliant = await preCheck(c)
        rec(`${variant} + part A: already compliant, so part A changed no privilege row (${before.length} rows identical before and after)`, JSON.stringify(afterOnCompliant) === JSON.stringify(before), `before ${before.length}, after ${afterOnCompliant.length}`)
      }
      const verA = (await c.query(readRepo('proposed/cr02-secure-defaults-post-deploy-verification.sql'))).rows
      rec(`${variant} + part A: verification checks 1-3 pass, part B checks still fail`, verA.filter((r) => r.seq >= 1 && r.seq <= 3).every((r) => r.status === 'PASS') && verA.filter((r) => r.seq >= 4).some((r) => r.status === 'FAIL'), JSON.stringify(verA))
      // Identity columns need no privilege on their sequence: a signed-in caller can still insert after part A.
      await c.query('begin')
      await c.query('create table public.biz_guard_identity (id bigint generated always as identity primary key, v int)')
      await c.query(readRepo('proposed/cr02a-living-sequence-privileges.sql'))
      await c.query('grant insert, select on public.biz_guard_identity to authenticated')
      await c.query('set local role authenticated')
      const ins = await c.query('insert into public.biz_guard_identity (v) values (1), (2) returning id')
      await c.query('rollback')
      rec(`${variant} + part A: inserts into an identity table still work for authenticated with the sequence closed`, ins.rows.length === 2, JSON.stringify(ins.rows))
      await c.query(readRepo('proposed/cr02b-public-default-privileges.sql'))
      await c.query(readRepo('proposed/cr02b-public-default-privileges.sql'))   // idempotent
      const verB = (await c.query(readRepo('proposed/cr02-secure-defaults-post-deploy-verification.sql'))).rows
      rec(`${variant} + parts A and B: every verification check passes`, verB.every((r) => r.status === 'PASS'), JSON.stringify(verB.filter((r) => r.status !== 'PASS')))
      await c.query('begin')
      await c.query('create table public.biz_guard_after (id bigint generated always as identity primary key)')
      const after = (await c.query(`select has_table_privilege('anon', 'public.biz_guard_after', 'TRUNCATE') at, has_table_privilege('authenticated', 'public.biz_guard_after', 'TRUNCATE') aut,
          has_sequence_privilege('anon', 'public.biz_guard_after_id_seq', 'UPDATE') su`)).rows[0]
      await c.query('rollback')
      rec(`${variant} + part B: a table created afterwards starts without TRUNCATE for anon or authenticated, and its sequence closed to anon`, !after.at && !after.aut && !after.su, JSON.stringify(after))
      // Rollback: the pre-check's restore statements give back exactly the privileges read before.
      for (const r of before) if (r.restore_sql) await c.query(r.restore_sql)
      const restored = await preCheck(c)
      rec(`${variant}: the pre-check's restore statements return the privileges exactly to the state read before (${before.length} rows)`, JSON.stringify(restored) === JSON.stringify(before), `before ${before.length} rows, after ${restored.length}`)
    } finally { await c.end() }
  }
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ when: new Date().toISOString(), fails, results }, null, 1))
  console.log(`\n${results.length - fails} passed, ${fails} failed`)
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })
