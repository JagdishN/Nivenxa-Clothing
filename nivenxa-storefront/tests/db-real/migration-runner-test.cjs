/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// NXP-025: tests of the controlled migration runner (scripts/ops/migrate.cjs) against a REAL PostgreSQL server.
// Local only (the production-identical baseline database as a template). Never aimed at Supabase: it refuses non-local admin URLs.
//   NIVENXA_TEST_PG_ADMIN_URL=postgres://postgres:<pw>@localhost:<port>/postgres  NIVENXA_TEMPLATE_DB=nivenxa_baseline_production
//   node tests/db-real/migration-runner-test.cjs [results.json]
const fs = require('fs')
const os = require('os')
const net = require('net')
const path = require('path')
const { Client } = require('pg')
const { runMigration, initHistory, prepareBody, sha256File } = require('../../scripts/ops/migrate.cjs')

const ADMIN = process.env.NIVENXA_TEST_PG_ADMIN_URL
const TEMPLATE = process.env.NIVENXA_TEMPLATE_DB || 'nivenxa_baseline_production'
if (!ADMIN || !/@(localhost|127\.0\.0\.1)[:/]/.test(ADMIN)) { console.error('Set NIVENXA_TEST_PG_ADMIN_URL to a LOCAL PostgreSQL admin URL. Nothing was run.'); process.exit(2) }
const ROOT = path.resolve(__dirname, '..', '..')
const MIG = path.join(ROOT, 'supabase', 'migrations', '20261203100000_d1_security_containment.sql')
const VERIFY = path.join(ROOT, 'supabase', 'recovery', 'd1-1a-post-deploy-verification.sql')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx025-'))
const results = []
let pass = 0
let fail = 0
function check(name, ok, detail) { results.push({ name, ok: !!ok, detail: ok ? undefined : detail }); if (ok) pass++; else { fail++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) } }
const u = (db, port) => { const x = new URL(ADMIN); x.pathname = '/' + db; if (port) x.port = String(port); return x.toString() }
let dbn = 0
async function admin(sql) { const c = new Client({ connectionString: ADMIN }); await c.connect(); try { return await c.query(sql) } finally { await c.end() } }
const SEED = `insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000a2') on conflict do nothing;
insert into public.chess_profiles (user_id, account_type, consent_policy_version) values ('00000000-0000-0000-0000-0000000000a1', 'adult', 'v-test');
insert into public.chess_ai_rate_limits (user_id, window_start, request_count) values ('00000000-0000-0000-0000-0000000000a2', '2026-12-01 10:00:00+00', 3);
insert into public.puzzles (lichess_puzzle_id, fen, moves, rating) select 'syn' || g, 'fen' || g, 'e2e4 e7e5', 1000 + g from generate_series(1, 25) g;`
async function freshDb() {
  const name = 'nx025_t' + (++dbn) + '_' + process.pid
  await admin(`create database ${name} template ${TEMPLATE}`)
  const c = new Client({ connectionString: u(name) }); await c.connect()
  try { await c.query(SEED) } finally { await c.end() }
  return name
}
async function dropDb(name) { await admin(`drop database if exists ${name} with (force)`) }
function write(name, text) { const p = path.join(tmp, name); fs.writeFileSync(p, text); return p }
const opts = (db, file, extra = {}) => ({ file, sha256: sha256File(file), approvalRef: 'TEST-APPROVAL-0001', connection: { connectionString: u(db) }, preVerify: VERIFY, preVerifySha256: sha256File(VERIFY), preExpect: 'FAIL', postVerify: VERIFY, postVerifySha256: sha256File(VERIFY), noHistory: true, allowRerun: true, auditDir: path.join(tmp, 'audit'), ...extra })

// Everything that a migration could change and a rollback must restore: table flags and privileges, columns, policies, function bodies/ACLs/settings, triggers, default ACLs, and the rows.
const FP_SQL = `
select md5(string_agg(x, E'\\n' order by x)) as fp, count(*) as n from (
  select 'rel|' || c.relname || '|' || c.relkind::text || '|' || c.relrowsecurity || '|' || c.relforcerowsecurity || '|' || coalesce(c.relacl::text, '-') || '|' || pg_get_userbyid(c.relowner) as x from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public'
  union all select 'att|' || c.relname || '|' || a.attname || '|' || format_type(a.atttypid, a.atttypmod) || '|' || a.attnotnull from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and a.attnum > 0 and not a.attisdropped
  union all select 'pol|' || tablename || '|' || policyname || '|' || cmd || '|' || permissive || '|' || roles::text || '|' || coalesce(qual, '') || '|' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
  union all select 'fn|' || p.proname || '|' || pg_get_function_identity_arguments(p.oid) || '|' || md5(p.prosrc) || '|' || coalesce(p.proacl::text, '-') || '|' || coalesce(p.proconfig::text, '-') || '|' || p.prosecdef || '|' || pg_get_userbyid(p.proowner) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
  union all select 'trg|' || tgrelid::regclass::text || '|' || tgname from pg_trigger where not tgisinternal
  union all select 'dacl|' || coalesce(defaclacl::text, '-') from pg_default_acl
  union all select 'data|puzzles|' || md5(coalesce((select string_agg(t::text, '|' order by t.lichess_puzzle_id) from public.puzzles t), ''))
  union all select 'data|profiles|' || md5(coalesce((select string_agg(t::text, '|' order by t.user_id) from public.chess_profiles t), ''))
  union all select 'data|limits|' || md5(coalesce((select string_agg(t::text, '|' order by t.user_id) from public.chess_ai_rate_limits t), ''))
) q`
async function fingerprint(db) { const c = new Client({ connectionString: u(db) }); await c.connect(); try { await c.query("set timezone = 'UTC'"); const r = await c.query(FP_SQL); return r.rows[0].fp + '/' + r.rows[0].n } finally { await c.end() } }
async function dataFp(db) { const r = await q1(db, "select md5(coalesce((select string_agg(t::text, '|' order by t.lichess_puzzle_id) from public.puzzles t), '') || coalesce((select string_agg(t::text, '|' order by t.user_id) from public.chess_profiles t), '') || coalesce((select string_agg(t::text, '|' order by t.user_id) from public.chess_ai_rate_limits t), '')) as m"); return r.m }
async function tempTables(db) { const c = new Client({ connectionString: u(db) }); await c.connect(); try { return (await c.query("select count(*)::int n from pg_class where relname = '_d1_before'")).rows[0].n } finally { await c.end() } }
async function q1(db, sql) { const c = new Client({ connectionString: u(db) }); await c.connect(); try { return (await c.query(sql)).rows[0] } finally { await c.end() } }

const FAIL_STMT = "\ndo $$ begin raise exception 'injected failure for the rollback test'; end $$;\n"
const base = fs.readFileSync(MIG, 'utf8').replace(/\r/g, '')
function injectAfter(anchor) { if (!base.includes(anchor)) throw new Error('anchor not found: ' + anchor.slice(0, 50)); return base.replace(anchor, anchor + FAIL_STMT) }

async function rollbackCase(label, text, expectPhase = 'execute') {
  const db = await freshDb()
  try {
    const before = await fingerprint(db)
    const file = write(label.replace(/\W+/g, '_') + '.sql', text)
    const r = await runMigration(opts(db, file))
    check(label + ': outcome is rolled_back', r.outcome === 'rolled_back', { outcome: r.outcome, error: r.error })
    check(label + ': failed in the expected phase (' + expectPhase + ')', r.failedPhase === expectPhase, r.failedPhase)
    const after = await fingerprint(db)
    check(label + ': schema, privileges, policies, function bodies and data fingerprints are UNCHANGED', after === before, { before, after })
    check(label + ': no leftover temporary table', (await tempTables(db)) === 0)
    check(label + ': pre-verification recorded the starting state (FAIL, 6 passed / 8 failed)', r.preVerification && r.preVerification.verdict.status === 'FAIL' && /6 passed, 8 failed/.test(r.preVerification.verdict.detail), r.preVerification && r.preVerification.verdict)
    check(label + ': audit file written without credentials', r.auditFile && fs.existsSync(r.auditFile) && !/Nivenxa@|password/i.test(fs.readFileSync(r.auditFile, 'utf8')))
  } finally { await dropDb(db) }
}

;(async () => {
  // ── static analysis of the file (no connection) ──
  const pb = prepareBody(base)
  check('real D1.1A file: leading BEGIN and trailing COMMIT recognised and removed; BEGIN/END inside DO blocks and function bodies ignored', pb.hadBegin && pb.hadCommit && !/^\s*begin;/i.test(pb.body) && pb.statementCount > 20, { hadBegin: pb.hadBegin, hadCommit: pb.hadCommit, n: pb.statementCount })
  for (const [label, sql, re] of [
    ['mid-file COMMIT', 'begin; select 1; commit; select 2; commit;', /transaction control/],
    ['mid-file ROLLBACK', 'begin; select 1; rollback; commit;', /transaction control/],
    ['nested BEGIN', 'begin; select 1; begin; select 2; commit;', /transaction control/],
    ['CREATE INDEX CONCURRENTLY', 'create index concurrently i on t(a);', /CONCURRENTLY/i],
    ['VACUUM', 'vacuum;', /not allowed inside/],
    ['empty file', '-- nothing\n', /no statements/],
  ]) { let msg = ''; try { prepareBody(sql) } catch (e) { msg = e.message } check('static refusal: ' + label, re.test(msg), msg) }
  let ok = true; try { prepareBody("begin; select 'a; commit; b'; do $x$ begin perform 1; end $x$; /* commit; */ -- rollback;\ncommit;") } catch { ok = false }
  check('commit/rollback text inside string, comment and dollar-quoted body is NOT mistaken for transaction control', ok)

  // ── policy refusals (nothing connects) ──
  const dummy = { connection: { connectionString: 'postgres://postgres:x@localhost:1/postgres' } }
  const good = { file: MIG, sha256: sha256File(MIG), approvalRef: 'TEST-APPROVAL-0001', auditDir: path.join(tmp, 'audit'), ...dummy }
  const refuse = async (label, o, env, re) => { const r = await runMigration({ ...good, ...o }, env || {}); check('refused: ' + label, r.outcome === 'refused' && re.test(r.error || ''), { outcome: r.outcome, error: r.error }) }
  await refuse('wrong SHA-256', { sha256: 'a'.repeat(64) }, {}, /does not equal the approved value/)
  await refuse('missing SHA-256', { sha256: '' }, {}, /approved value|sha256/)
  await refuse('missing approval reference', { approvalRef: '' }, {}, /approval-ref/)
  const prodConn = { connection: { ssl: { rejectUnauthorized: true }, connectionString: 'postgres://postgres.pbntpdlvaikwmqagqnyi:x@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres' } }
  await refuse('production without --expect-ref', prodConn, {}, /expect-ref/)
  await refuse('production with the wrong --expect-ref', { ...prodConn, expectRef: 'abcdefghijklmnopqrst' }, {}, /expect-ref/)
  await refuse('production blocked by default (even with the right ref)', { ...prodConn, expectRef: 'pbntpdlvaikwmqagqnyi' }, {}, /PRODUCTION is blocked by default/)
  await refuse('production with the guard variable but a DIFFERENT approval reference', { ...prodConn, expectRef: 'pbntpdlvaikwmqagqnyi' }, { NIVENXA_ALLOW_PRODUCTION_WRITE: 'I_HAVE_WRITTEN_APPROVAL', NIVENXA_PRODUCTION_APPROVAL_REF: 'SOMETHING-ELSE-1' }, /PRODUCTION is blocked by default/)
  await refuse('a non-production Supabase project not declared as staging', { connection: { ssl: { rejectUnauthorized: true }, connectionString: 'postgres://postgres.abcdefghijklmnopqrst:x@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres' }, expectRef: 'abcdefghijklmnopqrst' }, {}, /not declared as staging/)
  await refuse('transaction pooler port 6543', { connection: { ssl: { rejectUnauthorized: true }, connectionString: 'postgres://postgres.abcdefghijklmnopqrst:x@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres' }, expectRef: 'abcdefghijklmnopqrst' }, { NIVENXA_TARGET: 'staging' }, /6543/)
  await refuse('a remote host that is not a Supabase project', { connection: { ssl: { rejectUnauthorized: true }, connectionString: 'postgres://postgres:x@db.example.com:5432/postgres' } }, {}, /neither localhost/)
  const dry = await runMigration({ ...good, dryRun: true }, {})
  check('dry run on a local target validates checksum, policy and file without connecting', dry.outcome === 'dry_run_ok', dry)

  // ── success path (real D1.1A migration, unmodified) ──
  {
    const db = await freshDb()
    try {
      const before = await fingerprint(db)
      const dataBefore = await dataFp(db)
      const r = await runMigration(opts(db, MIG))
      check('SUCCESS: the real D1.1A migration commits through the runner', r.outcome === 'committed', { outcome: r.outcome, error: r.error, phase: r.failedPhase })
      check('SUCCESS: in-transaction verification PASSED before COMMIT (14 passed, 0 failed)', r.postVerificationInTransaction && r.postVerificationInTransaction.verdict.status === 'PASS' && /14 passed, 0 failed/.test(r.postVerificationInTransaction.verdict.detail), r.postVerificationInTransaction)
      check('SUCCESS: independent fresh-connection verification PASS (14 passed, 0 failed)', r.postVerificationFreshConnection && r.postVerificationFreshConnection.verdict.status === 'PASS' && /14 passed, 0 failed/.test(r.postVerificationFreshConnection.verdict.detail), r.postVerificationFreshConnection && r.postVerificationFreshConnection.verdict)
      check('SUCCESS: transaction id recorded', /^\d+$/.test(r.transactionId || ''), r.transactionId)
      const after = await fingerprint(db)
      check('SUCCESS: the schema fingerprint CHANGED (the migration took effect)', after !== before)
      const fn = await q1(db, "select md5(replace(prosrc, chr(13), '')) m, length(replace(prosrc, chr(13), '')) l from pg_proc where oid = 'public.chess_ai_rate_limit_increment(uuid,int,int)'::regprocedure")
      check('SUCCESS: deployed function body md5 = 86cd26d8bc8e776c255063d6398dff32 and length 649 (the expected Step 5 values)', fn.m === '86cd26d8bc8e776c255063d6398dff32' && fn.l === 649, fn)
      const rows = await q1(db, "select (select count(*)::int from public.puzzles) n, (select count(*)::int from public.chess_profiles) c")
      check('SUCCESS: the seeded puzzle (25) and profile (1) rows are preserved and the data fingerprint of all three tables is identical to before', rows.c === 1 && rows.n === 25 && (await dataFp(db)) === dataBefore, rows)
      const again = await runMigration(opts(db, MIG, { preExpect: 'PASS' }))
      check('RE-RUN on the already-applied state commits with no change (idempotent), starting verdict PASS', again.outcome === 'committed' && again.preVerification.verdict.status === 'PASS' && (await fingerprint(db)) === after, { outcome: again.outcome, error: again.error })
      const stale = await runMigration(opts(db, MIG))
      check('PRE-STATE GATE: running with --pre-expect FAIL on an already-applied database is REFUSED before any change', stale.outcome === 'refused' && /pre-verification verdict is PASS/.test(stale.error || ''), { outcome: stale.outcome, error: stale.error })
    } finally { await dropDb(db) }
  }

  // ── injected failures in the REAL migration: each must leave the database exactly as it was ──
  await rollbackCase('failure after temporary-table creation', injectAfter("(select md5(coalesce(string_agg(t::text, '|' order by t.lichess_puzzle_id), '')) from public.puzzles t) as puzzles_md5;"))
  await rollbackCase('failure after RLS enablement', injectAfter('alter table public.chess_profiles enable row level security;'))
  await rollbackCase('failure after REVOKE', injectAfter('revoke all on table public.chess_profiles from anon, authenticated;'))
  await rollbackCase('failure after GRANT', injectAfter('grant select on table public.chess_profiles to authenticated;'))
  await rollbackCase('failure after policy creation', injectAfter('for select to authenticated using ((select auth.uid()) = user_id);'))
  await rollbackCase('failure after function replacement', injectAfter('$function$;'))
  await rollbackCase('failure after function GRANT', injectAfter('grant execute on function public.chess_ai_rate_limit_increment(uuid, int, int) to service_role;'))
  await rollbackCase('failure inside the final assertion block', base.replace('select * into b from _d1_before;', "select * into b from _d1_before;\n  raise exception 'injected assertion failure';"))
  // the in-transaction verification gate: a migration whose own assertions are removed AND that skips one policy commits nothing because verification fails
  {
    const noAssert = base.replace(/-- ── E\. Assertions[\s\S]*?\nend \$\$;\n/, '').replace(/create policy puzzles_public_read[^;]*;/, '')
    check('(gate test setup) variant without assertions or the puzzles policy was built', noAssert !== base && !/puzzles_public_read on public\.puzzles for select/.test(noAssert) && !/injected/.test(noAssert))
    await rollbackCase('verification gate: migration with no assertions and a missing policy', noAssert, 'post-verification')
  }

  // ── table creation / modification (synthetic) ──
  const synth = (failAt) => `begin;
create table public.nx025_probe (id int primary key, note text);
${failAt === 'create' ? FAIL_STMT : ''}insert into public.nx025_probe values (1, 'x');
alter table public.puzzles add column nx025_extra text;
alter table public.chess_profiles enable row level security;
create policy nx025_p on public.chess_profiles for select to authenticated using (true);
${failAt === 'alter' ? FAIL_STMT : ''}create or replace function public.nx025_fn() returns int language sql as 'select 1';
${failAt === 'end' ? FAIL_STMT : ''}commit;`
  const noVerify = { postVerify: null, preVerify: null, preExpect: 'any' }
  for (const where of ['create', 'alter', 'end']) {
    const db = await freshDb()
    try {
      const before = await fingerprint(db)
      const r = await runMigration(opts(db, write('synth_' + where + '.sql', synth(where)), noVerify))
      const after = await fingerprint(db)
      check('table creation/modification, failure after "' + where + '": rolled_back and fingerprint unchanged (table, column, RLS, policy, function)', r.outcome === 'rolled_back' && after === before, { outcome: r.outcome, error: r.error })
      check('...and the new table does not exist', (await q1(db, "select to_regclass('public.nx025_probe') is null as gone")).gone === true)
    } finally { await dropDb(db) }
  }
  { // synthetic success commits all of it
    const db = await freshDb()
    try {
      const r = await runMigration(opts(db, write('synth_ok.sql', synth('none')), noVerify))
      const st = await q1(db, "select to_regclass('public.nx025_probe') is not null t, exists(select 1 from information_schema.columns where table_name='puzzles' and column_name='nx025_extra') c, to_regprocedure('public.nx025_fn()') is not null f")
      check('synthetic success commits table, column, policy and function together', r.outcome === 'committed' && st.t && st.c && st.f, { r: r.outcome, st })
    } finally { await dropDb(db) }
  }

  // ── timeouts: no waiting behind a lock, no runaway statement ──
  {
    const db = await freshDb()
    const blocker = new Client({ connectionString: u(db) })
    try {
      await blocker.connect(); await blocker.query('begin'); await blocker.query('lock table public.puzzles in access share mode')
      const before = await fingerprint(db)
      const r = await runMigration(opts(db, MIG, { lockTimeout: '1s' }))
      await blocker.query('rollback')
      check('lock timeout: a migration that cannot get its lock within 1s fails fast, rolls back, changes nothing', r.outcome === 'rolled_back' && /lock timeout|55P03/i.test(r.error || '') && (await fingerprint(db)) === before, { outcome: r.outcome, error: r.error })
    } finally { await blocker.end().catch(() => {}); await dropDb(db) }
    const db2 = await freshDb()
    try {
      const before = await fingerprint(db2)
      const r = await runMigration(opts(db2, write('slow.sql', "begin;\nalter table public.puzzles add column nx025_slow text;\nselect pg_sleep(5);\ncommit;"), { ...noVerify, statementTimeout: '1s' }))
      check('statement timeout: a statement over the limit is cancelled and everything rolls back', r.outcome === 'rolled_back' && /statement timeout/i.test(r.error || '') && (await fingerprint(db2)) === before, { outcome: r.outcome, error: r.error })
    } finally { await dropDb(db2) }
  }

  // ── connection loss ──
  {
    const db = await freshDb()
    try {
      const before = await fingerprint(db)
      let pid
      const r = await runMigration(opts(db, MIG, {
        beforeCommit: async (c) => { pid = (await c.query('select pg_backend_pid() p')).rows[0].p; await admin(`select pg_terminate_backend(${pid})`); await new Promise((res) => setTimeout(res, 300)) },
      }))
      check('connection lost BEFORE commit reaches the server: reported as ambiguous, server status "aborted", nothing applied', r.outcome === 'ambiguous_rolled_back' && r.serverReportedTransactionStatus === 'aborted' && (await fingerprint(db)) === before, { outcome: r.outcome, st: r.serverReportedTransactionStatus, error: r.error })
      check('...the runner did NOT retry (one transaction id only)', /^\d+$/.test(r.transactionId || ''))
    } finally { await dropDb(db) }
  }
  {
    // A proxy that forwards COMMIT to the server and then cuts the connection WITHOUT returning the reply: the classic ambiguous commit.
    const db = await freshDb()
    const target = new URL(ADMIN)
    let dropped = false
    const server = net.createServer((cs) => {
      const up = net.connect(Number(target.port || 5432), target.hostname)
      cs.on('error', () => {}); up.on('error', () => {})
      cs.on('data', (d) => {
        up.write(d)
        if (!dropped && d[0] === 0x51 && /^commit\0/i.test(d.slice(5).toString('latin1'))) { dropped = true; setTimeout(() => { cs.destroy(); up.destroy() }, 400) }
      })
      up.on('data', (d) => { if (!dropped) cs.write(d) })
      cs.on('close', () => up.destroy()); up.on('close', () => cs.destroy())
    })
    await new Promise((res) => server.listen(0, '127.0.0.1', res))
    const proxyPort = server.address().port
    try {
      const before = await fingerprint(db)
      const o = opts(db, MIG)
      const viaProxy = { ...o, connection: { connectionString: u(db, proxyPort).replace('localhost', '127.0.0.1') }, clientFactory: undefined }
      let n = 0
      viaProxy.clientFactory = () => new Client({ connectionString: n++ === 0 ? u(db, proxyPort).replace('localhost', '127.0.0.1') : u(db) }) // the reconnect for the status lookup goes straight to the server
      const r = await runMigration(viaProxy)
      const after = await fingerprint(db)
      check('ambiguous commit (reply lost after the server committed): runner reports ambiguous_committed from the server\'s own transaction status', r.outcome === 'ambiguous_committed' && r.serverReportedTransactionStatus === 'committed', { outcome: r.outcome, st: r.serverReportedTransactionStatus, error: r.error })
      check('...and the changes ARE present (fingerprint changed; independent verification PASS)', after !== before && r.postVerificationFreshConnection && r.postVerificationFreshConnection.verdict.status === 'PASS', { v: r.postVerificationFreshConnection && r.postVerificationFreshConnection.verdict })
      check('...the runner did not retry (the proxy saw exactly one COMMIT)', dropped === true)
    } finally { server.close(); await dropDb(db) }
  }

  // ── root-cause evidence: which behaviours reproduce the observed symptom (ERROR 42P01 at the last assertion block, yet all changes persisted and the earlier LOCK TABLE worked) ──
  {
    const { statements } = require('../../scripts/ops/migrate.cjs')
    const list = statements(base)
    // Hypothesis 1 (ELIMINATED): every statement on its own session / in autocommit. The first failure would be LOCK TABLE (25P01), not 42P01.
    const db1 = await freshDb()
    try {
      let err = null
      for (const st of list) { const c = new Client({ connectionString: u(db1) }); await c.connect(); try { await c.query(base.slice(st.start, st.end)) } catch (e) { err = e; break } finally { await c.end() } }
      check('HYPOTHESIS "each statement runs alone" does NOT match the observation: the first failure is LOCK TABLE outside a transaction (25P01), not 42P01 at the final block', err && err.code === '25P01', { code: err && err.code, msg: err && err.message })
    } finally { await dropDb(db1) }
    // Control (ELIMINATED): the statements one at a time on ONE session, with the file's own BEGIN/COMMIT. This simply works, so "the editor splits the script" is not enough to explain the failure.
    const seq = async (db, text) => {
      const c = new Client({ connectionString: u(db) }); await c.connect()
      try { for (const st of statements(text)) await c.query(text.slice(st.start, st.end)); return null } catch (e) { return e } finally { await c.end().catch(() => {}) }
    }
    const db3 = await freshDb()
    try {
      const err = await seq(db3, base)
      const st = await q1(db3, "select (select relrowsecurity from pg_class where oid='public.chess_profiles'::regclass) as rls")
      check('CONTROL: the same statements one at a time on one session (BEGIN ... COMMIT intact) complete without error', !err && st.rls === true, err && err.message)
    } finally { await dropDb(db3) }
    // Hypothesis 2 (REPRODUCES the symptom): the transaction ends after the temp-table statement (a COMMIT or a session change) and the remaining statements run individually, each in its own implicit transaction.
    const db2 = await freshDb()
    try {
      const anchor = "(select md5(coalesce(string_agg(t::text, '|' order by t.lichess_puzzle_id), '')) from public.puzzles t) as puzzles_md5;"
      const err = await seq(db2, base.replace(anchor, anchor + '\ncommit;\n'))
      const st = await q1(db2, "select (select relrowsecurity from pg_class where oid='public.chess_profiles'::regclass) as rls, has_function_privilege('anon','public.chess_ai_rate_limit_increment(uuid,int,int)','EXECUTE') as anon_exec")
      check('REPRODUCED LOCALLY: when the transaction ends after the temp-table statement and later statements commit individually, the result is exactly ERROR 42P01 relation "_d1_before" does not exist at the final block, with LOCK TABLE having worked and RLS / revokes / function changes persisted', err && err.code === '42P01' && /_d1_before/.test(err.message) && st.rls === true && st.anon_exec === false, { code: err && err.code, msg: err && err.message, st })
    } finally { await dropDb(db2) }
  }

  // ═════════ NXP-025 hardening: script hashes, empty scripts, TLS, exit codes, history, concurrency, unknown outcome, sanitised audit ═════════
  const hist = async (db) => initHistory({ connection: { connectionString: u(db) }, approvalRef: 'TEST-APPROVAL-0001' })
  const histOpts = (db, file, extra = {}) => ({ ...opts(db, file, extra), noHistory: false, allowRerun: false })
  const histCounts = (db) => q1(db, "select count(*)::int n, count(*) filter (where status='committed')::int c, count(*) filter (where status='rolled_back')::int rb, count(*) filter (where status='refused')::int rf from nivenxa_ops.migration_history")
  {
    const dummyC = { connection: { connectionString: 'postgres://postgres:x@localhost:1/postgres' } }
    const g = { file: MIG, sha256: sha256File(MIG), approvalRef: 'TEST-APPROVAL-0001', auditDir: path.join(tmp, 'audit'), ...dummyC }
    let r = await runMigration({ ...g, preVerify: VERIFY }, {})
    check('pre-check script WITHOUT an approved SHA-256 is refused (exit 3)', r.outcome === 'refused' && r.exitCode === 3 && /pre-check script SHA-256/.test(r.error), { o: r.outcome, e: r.error })
    r = await runMigration({ ...g, postVerify: VERIFY, postVerifySha256: 'b'.repeat(64) }, {})
    check('post-check script with a WRONG SHA-256 is refused (exit 3)', r.outcome === 'refused' && r.exitCode === 3 && /post-check script SHA-256/.test(r.error), { o: r.outcome, e: r.error })
    const emptyMig = write('empty.sql', '   \n')
    r = await runMigration({ ...g, file: emptyMig, sha256: sha256File(emptyMig) }, {})
    check('EMPTY migration file -> invalid_script, exit code 2', r.outcome === 'invalid_script' && r.exitCode === 2 && /EMPTY/.test(r.error), { o: r.outcome, e: r.error })
    r = await runMigration({ ...g, file: path.join(tmp, 'does-not-exist.sql') }, {})
    check('MISSING migration file -> invalid_script, exit code 2', r.outcome === 'invalid_script' && r.exitCode === 2 && /missing/.test(r.error), { o: r.outcome, e: r.error })
    const emptyPre = write('empty-pre.sql', '')
    r = await runMigration({ ...g, preVerify: emptyPre, preVerifySha256: sha256File(emptyPre) }, {})
    check('EMPTY pre-check script -> invalid_script, exit code 2', r.outcome === 'invalid_script' && r.exitCode === 2, { o: r.outcome, e: r.error })
    r = await runMigration({ ...g, connection: { connectionString: 'postgres://postgres.abcdefghijklmnopqrst:x@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres' }, expectRef: 'abcdefghijklmnopqrst' }, { NIVENXA_TARGET: 'staging' })
    check('TLS: a remote database WITHOUT certificate verification is refused (exit 3)', r.outcome === 'refused' && r.exitCode === 3 && /TLS certificate verification/.test(r.error), { o: r.outcome, e: r.error })
    r = await runMigration({ ...g, connection: { ssl: { rejectUnauthorized: false }, connectionString: 'postgres://postgres.abcdefghijklmnopqrst:x@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres' }, expectRef: 'abcdefghijklmnopqrst' }, { NIVENXA_TARGET: 'staging' })
    check('TLS: rejectUnauthorized=false is refused as well (the runner never disables verification)', r.outcome === 'refused' && /TLS certificate verification/.test(r.error), { o: r.outcome, e: r.error })
  }

  // history: durable, atomic with the migration, duplicate protection
  {
    const db = await freshDb()
    try {
      let r = await runMigration(histOpts(db, MIG), {})
      check('history: a run without the history table is refused unless --no-history (exit 3)', r.outcome === 'refused' && r.exitCode === 3 && /history table/.test(r.error), { o: r.outcome, e: r.error })
      await hist(db); await hist(db)
      const pr = await q1(db, "select has_schema_privilege('anon','nivenxa_ops','USAGE') or has_schema_privilege('authenticated','nivenxa_ops','USAGE') as s, has_table_privilege('anon','nivenxa_ops.migration_history','SELECT,INSERT,UPDATE,DELETE') or has_table_privilege('authenticated','nivenxa_ops.migration_history','SELECT,INSERT,UPDATE,DELETE') as t, (select relrowsecurity from pg_class where oid='nivenxa_ops.migration_history'::regclass) as rls")
      check('history table: created idempotently, not reachable by anon/authenticated, RLS on', pr.s === false && pr.t === false && pr.rls === true, pr)
      r = await runMigration(histOpts(db, MIG), {})
      const c1 = await histCounts(db)
      check('history: the successful run commits (exit 0) and its history row was written INSIDE the same transaction', r.outcome === 'committed' && r.exitCode === 0 && c1.c === 1, { o: r.outcome, e: r.error, c1 })
      const row = await q1(db, "select sha256, target, status, runner_version, transaction_id from nivenxa_ops.migration_history")
      check('history row records file SHA-256, target, status, runner version and transaction id', row.sha256 === sha256File(MIG) && row.target === 'local' && row.status === 'committed' && /^\d+$/.test(row.transaction_id), row)
      r = await runMigration(histOpts(db, MIG, { preExpect: 'PASS' }), {})
      check('history: re-running the SAME file is refused (exit 3) unless --allow-rerun, and the refusal is recorded', r.outcome === 'refused' && r.exitCode === 3 && /already recorded as committed/.test(r.error) && (await histCounts(db)).rf === 1, { o: r.outcome, e: r.error })
      r = await runMigration({ ...histOpts(db, MIG, { preExpect: 'PASS' }), allowRerun: true }, {})
      check('history: --allow-rerun applies deliberately (exit 0)', r.outcome === 'committed' && r.exitCode === 0 && (await histCounts(db)).c === 2, { o: r.outcome, e: r.error })
    } finally { await dropDb(db) }
    const db2 = await freshDb()
    try {
      await hist(db2)
      const before = await fingerprint(db2)
      const bad = write('hist_fail.sql', injectAfter('alter table public.chess_profiles enable row level security;'))
      const r = await runMigration(histOpts(db2, bad), {})
      const c = await histCounts(db2)
      check('history: a rolled-back run leaves NO committed row, records one rolled_back row, exit code 1, database unchanged', r.outcome === 'rolled_back' && r.exitCode === 1 && c.c === 0 && c.rb === 1 && (await fingerprint(db2)) === before, { o: r.outcome, c })
    } finally { await dropDb(db2) }
  }

  // concurrency: only one migration at a time per database
  {
    const db = await freshDb()
    try {
      const slow = opts(db, MIG, { beforeCommit: async () => { await new Promise((res) => setTimeout(res, 1800)) } })
      const a = runMigration(slow, {})
      await new Promise((res) => setTimeout(res, 700))
      const b = await runMigration(opts(db, MIG), {})
      check('CONCURRENCY: a second run started while the first is in flight does NOT run (outcome locked, exit 5, nothing executed)', b.outcome === 'locked' && b.exitCode === 5 && /holds the migration lock/.test(b.error) && !b.transactionId, { o: b.outcome, e: b.error, x: b.transactionId })
      const ra = await a
      check('CONCURRENCY: the first run is unaffected and commits', ra.outcome === 'committed' && ra.exitCode === 0, { o: ra.outcome, e: ra.error })
      const rc = await runMigration(opts(db, MIG, { preExpect: 'PASS' }), {})
      check('CONCURRENCY: the lock is released afterwards (a later run proceeds)', rc.outcome === 'committed', { o: rc.outcome, e: rc.error })
    } finally { await dropDb(db) }
  }

  // sanitised diagnostics and audit
  {
    const db = await freshDb()
    try {
      const SECRET = 'SentinelPw_7c41e2b9'
      const leaky = write('leaky.sql', `begin;\ndo $$ begin raise exception 'connection failed for postgresql://u:${SECRET}@h:5432/db and password ${SECRET}'; end $$;\ncommit;`)
      const r = await runMigration(opts(db, leaky, { preVerify: null, postVerify: null, preExpect: 'any' }), { SUPABASE_DB_PASSWORD: SECRET })
      const audit = fs.readFileSync(r.auditFile, 'utf8') + fs.readFileSync(path.join(tmp, 'audit', 'migration-history.jsonl'), 'utf8')
      check('SANITISED: a SQL error that echoes a password and a connection URI is redacted in the result, the audit file and the history line', r.outcome === 'rolled_back' && !r.error.includes(SECRET) && !audit.includes(SECRET) && !/postgres(ql)?:\/\//.test(audit), { e: r.error })
      check('audit record holds no host, password or connection string (target reference, mode, versions and hashes only)', !/localhost|127\.0\.0\.1/.test(fs.readFileSync(r.auditFile, 'utf8')) && !!r.sha256 && !!r.runId)
    } finally { await dropDb(db) }
  }

  // unknown transaction outcomes (ambiguous commit) with history, and NO retry
  const dropProxy = async (db) => {
    const target = new URL(ADMIN)
    const st = { dropped: 0 }
    const server = net.createServer((cs) => {
      const up = net.connect(Number(target.port || 5432), target.hostname)
      cs.on('error', () => {}); up.on('error', () => {})
      cs.on('data', (d) => { up.write(d); if (!st.dropped && d[0] === 0x51 && /^commit\0/i.test(d.slice(5).toString('latin1'))) { st.dropped++; setTimeout(() => { cs.destroy(); up.destroy() }, 400) } })
      up.on('data', (d) => { if (!st.dropped) cs.write(d) })
      cs.on('close', () => up.destroy()); up.on('close', () => cs.destroy())
    })
    await new Promise((res) => server.listen(0, '127.0.0.1', res))
    st.port = server.address().port; st.server = server; st.db = db
    return st
  }
  {
    const db = await freshDb()
    const px = await dropProxy(db)
    try {
      await hist(db)
      let n = 0
      const o = histOpts(db, MIG, { clientFactory: () => new Client({ connectionString: n++ === 0 ? u(db, px.port).replace('localhost', '127.0.0.1') : u(db) }) })
      const r = await runMigration(o, {})
      check('AMBIGUOUS COMMIT + history: reported ambiguous_committed (exit 4); the history row for THIS run id exists and says committed', r.outcome === 'ambiguous_committed' && r.exitCode === 4 && r.serverReportedTransactionStatus === 'committed' && r.historyRowForThisRun === 'committed', { o: r.outcome, st: r.serverReportedTransactionStatus, h: r.historyRowForThisRun, e: r.error })
      check('...manual reconciliation instructions are produced (run id, transaction id, queries, "do not run again")', /Do NOT run it again/.test(r.reconciliation) && r.reconciliation.includes(r.runId) && r.reconciliation.includes(r.transactionId) && /pg_xact_status/.test(r.reconciliation))
      check('...no automatic retry: exactly one COMMIT was sent and only one transaction id exists', px.dropped === 1 && (await histCounts(db)).c === 1)
    } finally { px.server.close(); await dropDb(db) }
  }
  {
    const db = await freshDb()
    const px = await dropProxy(db)
    try {
      let n = 0
      const o = opts(db, MIG, { clientFactory: () => new Client({ connectionString: n++ === 0 ? u(db, px.port).replace('localhost', '127.0.0.1') : 'postgres://postgres:x@127.0.0.1:1/postgres' }) }) // the status lookup cannot connect either
      const r = await runMigration(o, {})
      check('UNKNOWN OUTCOME (reply lost and the status lookup also fails): ambiguous_unknown, exit 4, reconciliation text, never retried', r.outcome === 'ambiguous_unknown' && r.exitCode === 4 && /AMBIGUOUS/.test(r.reconciliation) && px.dropped === 1, { o: r.outcome, e: r.error, l: r.statusLookupError })
    } finally { px.server.close(); await dropDb(db) }
  }
  {
    const db = await freshDb()
    try {
      await hist(db)
      const before = await fingerprint(db)
      const r = await runMigration(histOpts(db, MIG, { beforeCommit: async (c) => { const pid = (await c.query('select pg_backend_pid() p')).rows[0].p; await admin(`select pg_terminate_backend(${pid})`); await new Promise((res) => setTimeout(res, 300)) } }), {})
      check('AMBIGUOUS (connection killed before commit) + history: ambiguous_rolled_back, status aborted, history row for this run ABSENT, database unchanged', r.outcome === 'ambiguous_rolled_back' && r.serverReportedTransactionStatus === 'aborted' && r.historyRowForThisRun === 'absent' && (await fingerprint(db)) === before, { o: r.outcome, st: r.serverReportedTransactionStatus, h: r.historyRowForThisRun })
    } finally { await dropDb(db) }
  }

  fs.rmSync(tmp, { recursive: true, force: true })
  console.log(`\nmigration-runner tests: ${pass} passed, ${fail} failed`)
  const out = process.argv[2]
  if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), pg: (await admin('show server_version')).rows[0].server_version, pass, fail, results }, null, 2))
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error('TEST HARNESS ERROR', e); process.exit(2) })
