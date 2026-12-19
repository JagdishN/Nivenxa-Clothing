/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// NXP-025: validation of the controlled migration runner against the ACTUAL Supabase STAGING project (session pooler, strict TLS).
// Run only through the staging launcher:   npm run staging:runner-validation
// Synthetic scratch objects live in schema nx025_probe (removed at the end). The REAL D1.1A migration is used ONLY for rollback / fault-injection
// cases against the pre-D1.1A baseline (each must leave the database unchanged); it is NOT applied by this script (see runner-apply-d11a.cjs).
// Nothing here touches production. The script refuses to run unless the target is the declared staging project.
// RETIRED FOR HOSTED USE (CR-08, 19 Dec 2026): this run left 42 test entries in staging's migration history (document 50). The runner now refuses test files on every hosted database, so this script stops at its first case there.
// The same guarantees are tested locally by tests/db-real/migration-runner-test.cjs and migration-history-test.cjs.
const fs = require('fs')
const os = require('os')
const path = require('path')
const tls = require('tls')
const REPO = path.resolve(__dirname, '..', '..')
const { Client } = require(path.join(REPO, 'node_modules', 'pg'))
const { runMigration, initHistory, sha256File } = require(path.join(REPO, 'scripts', 'ops', 'migrate.cjs'))
const { tlsOptions, sanitise } = require(path.join(REPO, 'scripts', 'lib', 'conn-diagnostics.cjs'))
const { markValidated } = require(path.join(REPO, 'scripts', 'lib', 'validation-marker.cjs'))

const e = process.env
const STAGING_REF = 'ynmqvpkkygbekowbodun'
if (e.NIVENXA_TARGET !== 'staging' || !String(e.SUPABASE_URL || '').includes(STAGING_REF) || !String(e.SUPABASE_user || '').endsWith(STAGING_REF)) { console.error('REFUSED: this validation runs only against the declared staging project through the staging launcher. Nothing was run.'); process.exit(3) }
if (e.SUPABASE_host === 'localhost' || Number(e.SUPABASE_port) === 6543) { console.error('REFUSED: expects the remote SESSION pooler (5432).'); process.exit(3) }

const MIG = path.join(REPO, 'supabase', 'migrations', '20261203100000_d1_security_containment.sql')
const VERIFY = path.join(REPO, 'supabase', 'recovery', 'd1-1a-post-deploy-verification.sql')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nxstg-'))
const AUDIT = path.resolve(REPO, '..', '..', 'Stage1-Reports', 'Migration-Audit', 'staging-validation-' + new Date().toISOString().slice(0, 10))
const OUT = path.resolve(REPO, '..', '..', 'Stage1-Reports', 'D1-Release', 'staging-runner-validation-results.json')
const APPROVAL = 'STAGING-VALIDATION-2026-12-04'
const CONN = () => ({ host: e.SUPABASE_host, port: Number(e.SUPABASE_port), database: e.SUPABASE_database || 'postgres', user: e.SUPABASE_user, password: e.SUPABASE_DB_PASSWORD, ssl: tlsOptions(e, e.SUPABASE_host).ssl })
const STARTED = new Date().toISOString()
const RUN = Date.now()
const results = []
let pass = 0
let fail = 0
const outputs = [] // everything the runner returned or printed, scanned for secrets at the end
function check(name, ok, detail) { results.push({ name, ok: !!ok, detail: ok ? undefined : detail }); if (ok) pass++; else { fail++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 400)) } else_log(name, ok) }
function else_log(name, ok) { if (ok) console.log('PASS', name) }
const write = (name, text) => { const p = path.join(tmp, name); fs.writeFileSync(p, text); return p }
const opts = (file, extra = {}) => ({ file, sha256: sha256File(file), approvalRef: APPROVAL, expectRef: STAGING_REF, connection: CONN(), auditDir: AUDIT, ...extra })
const withVerify = { preVerify: VERIFY, preVerifySha256: sha256File(VERIFY), postVerify: VERIFY, postVerifySha256: sha256File(VERIFY) }
const run = async (o) => { const r = await runMigration(o, e); outputs.push(JSON.stringify(r)); return r }
async function q(sql, params) { const c = new Client(CONN()); await c.connect(); try { return await c.query(sql, params) } finally { await c.end().catch(() => {}) } }
const FP_SQL = `select md5(string_agg(x, E'\\n' order by x)) as fp, count(*) as n from (
  select 'rel|' || c.relname || '|' || c.relkind::text || '|' || c.relrowsecurity || '|' || c.relforcerowsecurity || '|' || coalesce(c.relacl::text, '-') || '|' || pg_get_userbyid(c.relowner) as x from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public'
  union all select 'att|' || c.relname || '|' || a.attname || '|' || format_type(a.atttypid, a.atttypmod) || '|' || a.attnotnull from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and a.attnum > 0 and not a.attisdropped
  union all select 'pol|' || tablename || '|' || policyname || '|' || cmd || '|' || permissive || '|' || roles::text || '|' || coalesce(qual, '') || '|' || coalesce(with_check, '') from pg_policies where schemaname = 'public'
  union all select 'fn|' || p.proname || '|' || pg_get_function_identity_arguments(p.oid) || '|' || md5(p.prosrc) || '|' || coalesce(p.proacl::text, '-') || '|' || coalesce(p.proconfig::text, '-') || '|' || p.prosecdef || '|' || pg_get_userbyid(p.proowner) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
  union all select 'trg|' || tgrelid::regclass::text || '|' || tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where not tgisinternal and n.nspname = 'public'
  union all select 'data|puzzles|' || md5(coalesce((select string_agg(t::text, '|' order by t.lichess_puzzle_id) from public.puzzles t), ''))
  union all select 'data|profiles|' || md5(coalesce((select string_agg(t::text, '|' order by t.user_id) from public.chess_profiles t), ''))
  union all select 'data|limits|' || md5(coalesce((select string_agg(t::text, '|' order by t.user_id) from public.chess_ai_rate_limits t), ''))
) z`
const fingerprint = async () => { const c = new Client(CONN()); await c.connect(); try { await c.query("set timezone = 'UTC'"); const r = await c.query(FP_SQL); return r.rows[0].fp + '/' + r.rows[0].n } finally { await c.end().catch(() => {}) } }
const FAIL_STMT = "\ndo $$ begin raise exception 'injected failure for the rollback test'; end $$;\n"
const base = fs.readFileSync(MIG, 'utf8').replace(/\r/g, '')
const injectAfter = (a) => { if (!base.includes(a)) throw new Error('anchor not found'); return base.replace(a, a + FAIL_STMT) }
const scratchTable = async (n) => (await q("select to_regclass('nx025_probe." + n + "') is not null as x")).rows[0].x

;(async () => {
  await q('drop schema if exists nx025_probe cascade')
  console.log('== NXP-025 runner validation on ACTUAL Supabase staging (' + STAGING_REF + '), session pooler, strict TLS ==')
  const idr = (await q("select current_database() d, split_part(version(),' ',2) v, (select count(*)::int from information_schema.tables where table_schema='public' and table_type='BASE TABLE') t, (select count(*)::int from auth.users) u")).rows[0]
  check('target verified: PostgreSQL ' + idr.v + ', ' + idr.t + ' public tables (the 41-table baseline), ' + idr.u + ' synthetic auth users', idr.t === 41 && idr.u === 9, idr)

  // ── strict TLS / policy refusals (no connection is made for the first group) ──
  let r = await run(opts(MIG, { connection: { ...CONN(), ssl: { rejectUnauthorized: false } } }))
  check('TLS: the runner REFUSES a connection without certificate verification (exit 3)', r.outcome === 'refused' && r.exitCode === 3 && /TLS certificate verification/.test(r.error), r.error)
  r = await run(opts(MIG, { connection: { ...CONN(), ssl: { ca: tls.rootCertificates[0], rejectUnauthorized: true } }, noHistory: true }))
  check('TLS: a WRONG CA is rejected by the real pooler (certificate error, nothing run)', r.outcome === 'refused' && /self-signed|SELF_SIGNED|certificate/i.test(r.error || ''), r.error)
  r = await run(opts(MIG, { sha256: 'a'.repeat(64) }))
  check('checksum: wrong migration SHA-256 refused (exit 3), no connection', r.outcome === 'refused' && /does not equal the approved value/.test(r.error), r.error)
  r = await run(opts(MIG, { ...withVerify, preVerifySha256: 'b'.repeat(64) }))
  check('checksum: wrong PRE-check SHA-256 refused (exit 3)', r.outcome === 'refused' && /pre-check script SHA-256/.test(r.error), r.error)
  r = await run(opts(MIG, { ...withVerify, postVerifySha256: 'c'.repeat(64) }))
  check('checksum: wrong POST-check SHA-256 refused (exit 3)', r.outcome === 'refused' && /post-check script SHA-256/.test(r.error), r.error)
  r = await run(opts(MIG, { expectRef: 'abcdefghijklmnopqrst' }))
  check('identity: a wrong --expect-ref is refused', r.outcome === 'refused' && /expect-ref/.test(r.error), r.error)
  r = await run(opts(MIG, { connection: { ...CONN(), port: 6543 } }))
  check('connection mode: the transaction pooler (6543) is refused by default', r.outcome === 'refused' && /6543/.test(r.error), r.error)

  // ── history table: created, protected ──
  await initHistory({ connection: CONN(), approvalRef: APPROVAL, expectRef: STAGING_REF }, e)
  await initHistory({ connection: CONN(), approvalRef: APPROVAL, expectRef: STAGING_REF }, e)
  const pr = (await q(`select has_schema_privilege('anon','nivenxa_ops','USAGE') or has_schema_privilege('authenticated','nivenxa_ops','USAGE') or has_schema_privilege('service_role','nivenxa_ops','USAGE') as s,
     has_table_privilege('anon','nivenxa_ops.migration_history','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_table_privilege('authenticated','nivenxa_ops.migration_history','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as t,
     (select relrowsecurity from pg_class where oid = 'nivenxa_ops.migration_history'::regclass) as rls,
     (select count(*)::int from pg_policies where schemaname = 'nivenxa_ops') as pols,
     (select string_agg(nspname, ',') from pg_namespace where nspname = 'nivenxa_ops' and has_schema_privilege('public', nspname, 'USAGE')) as public_usage`)).rows[0]
  check('history: protected schema nivenxa_ops; anon/authenticated/service_role hold no schema or table privilege; RLS on; no policy', pr.s === false && pr.t === false && pr.rls === true && pr.pols === 0, pr)

  // ── fault injection on the REAL D1.1A migration, pre-D1.1A baseline: each must leave the database exactly as it was ──
  const before = await fingerprint()
  const cases = [
    ['failure after temp-table creation', injectAfter("(select md5(coalesce(string_agg(t::text, '|' order by t.lichess_puzzle_id), '')) from public.puzzles t) as puzzles_md5;"), 'execute'],
    ['failure after RLS enablement', injectAfter('alter table public.chess_profiles enable row level security;'), 'execute'],
    ['failure after REVOKE', injectAfter('revoke all on table public.chess_profiles from anon, authenticated;'), 'execute'],
    ['failure after GRANT', injectAfter('grant select on table public.chess_profiles to authenticated;'), 'execute'],
    ['failure after policy creation', injectAfter('for select to authenticated using ((select auth.uid()) = user_id);'), 'execute'],
    ['failure after function replacement', injectAfter('$function$;'), 'execute'],
    ['failure after function GRANT', injectAfter('grant execute on function public.chess_ai_rate_limit_increment(uuid, int, int) to service_role;'), 'execute'],
    ['failure inside the final assertion block', base.replace('select * into b from _d1_before;', "select * into b from _d1_before;\n  raise exception 'injected assertion failure';"), 'execute'],
    ['verification gate: no assertions and a missing policy', base.replace(/-- ── E\. Assertions[\s\S]*?\nend \$\$;\n/, '').replace(/create policy puzzles_public_read[^;]*;/, ''), 'post-verification'],
  ]
  for (const [label, text, phase] of cases) {
    const f = write(label.replace(/\W+/g, '_') + '.sql', text)
    r = await run(opts(f, withVerify))
    const after = await fingerprint()
    check('ROLLBACK on staging: ' + label + ' -> rolled_back, failed in "' + phase + '", fingerprint of schema/privileges/policies/functions/data unchanged', r.outcome === 'rolled_back' && r.failedPhase === phase && after === before && r.preVerification && /6 passed, 8 failed/.test(r.preVerification.verdict.detail), { o: r.outcome, p: r.failedPhase, e: r.error, same: after === before })
  }
  const hc = (await q("select count(*) filter (where status='rolled_back')::int rb, count(*) filter (where status='committed')::int c from nivenxa_ops.migration_history where started_at >= $1", [STARTED])).rows[0]
  check('history: every rolled-back attempt recorded as rolled_back, none as committed', hc.rb === cases.length && hc.c === 0, hc)

  // ── synthetic scratch migrations (schema nx025_probe) ──
  const S = (name, body) => write(name + '.sql', '-- run ' + RUN + '\nbegin;\ncreate schema if not exists nx025_probe;\n' + body + '\ncommit;\n')
  // atomicity of table creation / modification
  const bad1 = S('syn_fail', 'create table nx025_probe.syn_a (id int);\ndo $$ begin raise exception \'boom\'; end $$;\ncreate table nx025_probe.syn_b (id int);')
  r = await run(opts(bad1))
  check('ATOMICITY: a failing synthetic migration (create schema, table, then error) rolls back everything', r.outcome === 'rolled_back' && !(await scratchTable('syn_a')) && !(await scratchTable('syn_b')) && (await q("select to_regnamespace('nx025_probe') is null as gone")).rows[0].gone, { o: r.outcome, e: r.error })
  const ok1 = S('syn_ok', 'create table if not exists nx025_probe.syn_ok_t (id int);\nalter table nx025_probe.syn_ok_t add column if not exists note text;')
  r = await run(opts(ok1))
  check('SUCCESS: a synthetic migration commits through the session pooler and its history row is written in the same transaction', r.outcome === 'committed' && r.exitCode === 0 && (await scratchTable('syn_ok_t')) && (await q("select count(*)::int n from nivenxa_ops.migration_history where run_id = $1 and status = 'committed'", [r.runId])).rows[0].n === 1, { o: r.outcome, e: r.error })

  r = await run(opts(ok1))
  check('DUPLICATE: the same file (same SHA-256) is rejected on this target (exit 3, recorded as refused)', r.outcome === 'refused' && r.exitCode === 3 && /already recorded as committed/.test(r.error), { o: r.outcome, e: r.error })
  r = await run({ ...opts(ok1), allowRerun: true })
  check('DUPLICATE: --allow-rerun applies deliberately (idempotent file; committed)', r.outcome === 'committed', { o: r.outcome, e: r.error })

  // temp-table lifecycle inside the runner transaction
  const tmpf = S('syn_temp', "create temp table nx_tmp_life on commit drop as select 42 as v;\ndo $$ begin if (select v from nx_tmp_life) <> 42 then raise exception 'wrong'; end if; end $$;\ncreate table nx025_probe.tmp_life_t (id int);")
  r = await run(opts(tmpf))
  const gone = (await q("select to_regclass('pg_temp.nx_tmp_life') is null as g")).rows[0].g
  check('TEMP TABLE LIFECYCLE: a temp table (ON COMMIT DROP) created early IS readable by a later DO block in the same transaction, and is gone after commit', r.outcome === 'committed' && gone && (await scratchTable('tmp_life_t')), { o: r.outcome, e: r.error })

  // timeouts
  const blocker = new Client(CONN()); await blocker.connect(); await blocker.query('begin'); await blocker.query('lock table public.puzzles in access share mode')
  const fp0 = await fingerprint().catch(() => 'blocked')
  r = await run(opts(MIG, { ...withVerify, lockTimeout: '1500ms', allowRerun: true }))
  await blocker.query('rollback'); await blocker.end().catch(() => {})
  check('LOCK TIMEOUT on staging: a migration that cannot get its lock within 1.5s fails fast and rolls back (nothing changed)', r.outcome === 'rolled_back' && /lock timeout|55P03/i.test(r.error || '') && (await fingerprint()) === before && fp0 !== undefined, { o: r.outcome, e: r.error })
  const slow = S('syn_slow', 'create table nx025_probe.slow_t (id int);\nselect pg_sleep(6);')
  r = await run(opts(slow, { statementTimeout: '1500ms' }))
  check('STATEMENT TIMEOUT on staging: a long statement is cancelled and everything rolls back', r.outcome === 'rolled_back' && /statement timeout/i.test(r.error || '') && !(await scratchTable('slow_t')), { o: r.outcome, e: r.error })

  // concurrency + advisory lock
  const conc1 = S('syn_conc1', 'create table nx025_probe.conc_1 (id int);')
  const conc2 = S('syn_conc2', 'create table nx025_probe.conc_2 (id int);')
  const pA = run(opts(conc1, { beforeCommit: async () => { await new Promise((res) => setTimeout(res, 4000)) } }))
  await new Promise((res) => setTimeout(res, 1500))
  const lockHolder = (await q("select count(*)::int n from pg_locks where locktype = 'advisory' and ((classid::bigint << 32) | objid::bigint) = 7261903455 and granted")).rows[0].n
  const rB = await run(opts(conc2))
  const rA = await pA
  check('ADVISORY LOCK: while run A is in flight the migration lock is held (pg_locks shows it) on the real pooler session', lockHolder >= 1, { lockHolder })
  check('CONCURRENCY: a second migration started during run A does NOT run (locked, exit 5, nothing executed); run A commits', rB.outcome === 'locked' && rB.exitCode === 5 && !(await scratchTable('conc_2')) && rA.outcome === 'committed' && (await scratchTable('conc_1')), { b: rB.outcome, a: rA.outcome, ea: rA.error })
  const afterLock = (await q("select count(*)::int n from pg_locks where locktype = 'advisory' and ((classid::bigint << 32) | objid::bigint) = 7261903455")).rows[0].n
  check('ADVISORY LOCK: released after the run (no lock left behind)', afterLock === 0, { afterLock })
  const simultaneous = await Promise.all([run(opts(S('syn_sim1', 'create table nx025_probe.sim_1 (id int);'))), run(opts(S('syn_sim2', 'create table nx025_probe.sim_2 (id int);')))])
  const outcomes = simultaneous.map((x) => x.outcome).sort().join(',')
  check('CONCURRENCY: two runs started at the same instant: exactly one proceeds or both serialise safely (never two at once)', ['committed,locked', 'committed,committed'].includes(outcomes), { outcomes })

  // connection loss / ambiguous commit
  const sampleDelays = [0, 3, 12, 40, 120]
  let amb = 0
  let ambTotal = 0
  for (const d of sampleDelays) {
    const name = 'amb_' + d
    const f = S('syn_' + name, `create table nx025_probe.${name} (id int);`)
    let n = 0
    const o = opts(f, { clientFactory: () => { const c = new Client(CONN()); if (n++ === 0) { const orig = c.query.bind(c); c.query = (qq, ...a) => { if (typeof qq === 'string' && qq.trim().toLowerCase() === 'commit') { const p = orig(qq, ...a); setTimeout(() => { try { c.connection.stream.destroy() } catch { /* closed */ } }, d); return p } return orig(qq, ...a) } } return c } })
    r = await run(o)
    const exists = await scratchTable(name)
    const histRow = (await q("select status from nivenxa_ops.migration_history where run_id = $1", [r.runId])).rows[0]
    ambTotal++
    const consistent = (r.outcome === 'committed' && exists) || (r.outcome === 'ambiguous_committed' && exists && r.serverReportedTransactionStatus === 'committed' && histRow && histRow.status === 'committed') || (r.outcome === 'ambiguous_rolled_back' && !exists && r.serverReportedTransactionStatus === 'aborted' && (!histRow || histRow.status !== 'committed')) || (r.outcome === 'ambiguous_unknown')
    if (r.outcome.startsWith('ambiguous')) amb++
    check(`AMBIGUOUS COMMIT (socket cut ${d} ms after COMMIT was sent): outcome "${r.outcome}" is consistent with the actual database state (object ${exists ? 'exists' : 'absent'}, server status ${r.serverReportedTransactionStatus || 'n/a'}), reconciliation text present when ambiguous, no retry`, consistent && (!r.outcome.startsWith('ambiguous') || /Do NOT run it again/.test(r.reconciliation || '')), { o: r.outcome, exists, st: r.serverReportedTransactionStatus, h: histRow, e: r.error })
  }
  check('AMBIGUOUS COMMIT: at least one of the sampled cuts produced a genuinely ambiguous outcome that the runner classified from the server\'s own transaction status', amb >= 1, { amb, ambTotal })
  const killf = S('syn_kill', 'create table nx025_probe.kill_t (id int);')
  r = await run(opts(killf, { beforeCommit: async (c) => { const pid = (await c.query('select pg_backend_pid() p')).rows[0].p; await q('select pg_terminate_backend($1)', [pid]); await new Promise((res) => setTimeout(res, 800)) } }))
  check('CONNECTION LOSS before COMMIT (backend terminated): ambiguous_rolled_back, server status aborted, nothing applied, no committed history row', r.outcome === 'ambiguous_rolled_back' && r.serverReportedTransactionStatus === 'aborted' && !(await scratchTable('kill_t')) && (await q("select count(*)::int n from nivenxa_ops.migration_history where run_id = $1 and status='committed'", [r.runId])).rows[0].n === 0, { o: r.outcome, st: r.serverReportedTransactionStatus, e: r.error })

  // credential sanitisation: the runner returned/printed objects and audit files must not contain a credential
  const secrets = [e.SUPABASE_DB_PASSWORD, e.SUPABASE_SECRET_KEY].filter((x) => x && x.length > 3)
  let auditText = ''
  for (const f of fs.readdirSync(AUDIT)) auditText += fs.readFileSync(path.join(AUDIT, f), 'utf8')
  const hay = outputs.join('\n') + auditText
  check('SANITISATION: no password, secret key or connection string in any runner result or audit file (' + fs.readdirSync(AUDIT).length + ' audit files scanned)', secrets.every((s) => !hay.includes(s)) && !/postgres(ql)?:\/\//i.test(hay), { audits: fs.readdirSync(AUDIT).length })

  // clean-up: only objects this script created (scratch schema); the history table is kept as evidence
  await q('drop schema if exists nx025_probe cascade')
  const final = await fingerprint()
  check('CLEAN-UP: the public schema is exactly as it was before the programme (fingerprint identical); scratch schema removed', final === before && (await q("select to_regnamespace('nx025_probe') is null as g")).rows[0].g, { same: final === before })

  fs.rmSync(tmp, { recursive: true, force: true })
  console.log(`\nactual-staging runner validation: ${pass} passed, ${fail} failed (this is NOT the transaction-pooler assessment or the Auth/PostgREST tests; those are separate scripts)`)
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), target: 'ACTUAL Supabase staging ' + STAGING_REF + ', session pooler 5432, strict TLS', pass, fail, results }, null, 2))
  if (!fail) markValidated('runner-validation', { pass })
  process.exit(fail ? 1 : 0)
})().catch((err) => { console.error('HARNESS ERROR', sanitise(err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : String(err))); process.exit(2) })
