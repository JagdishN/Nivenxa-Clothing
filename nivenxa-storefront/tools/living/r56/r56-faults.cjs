// Repository copy (CR-10, 18 Dec 2026) of tools/r56/r56-faults.cjs from the report folder; the report-folder original is kept until this copy is verified.
// R56 PLANTED-FAULT TESTS. LOCAL ONLY (localhost:54331 copies of the b4 staging backup). Every case runs in ONE transaction that is ROLLED BACK.
// For each case: optional fixture (synthetic expense ledger rows so the report-view row checks are not vacuous), the fault, then the three
// verification scripts; the FAIL checks are compared with the same database's clean baseline (same fixture, no fault) and with the expectation.
//   node r56-faults.cjs <repo>   -> prints one line per case and writes r56-faults.json next to the cwd
const R = process.argv[2] || (require('path').resolve(__dirname, '../../..').split(require('path').sep).join('/') + '/')
const { Client } = require(R + '/node_modules/pg'); const fs = require('fs')
const P = R + '/supabase/proposed/'
const CUM = fs.readFileSync(P + 'cumulative-verification.sql', 'utf8')
const PROBE = fs.readFileSync(P + 'authorisation-semantics-probe.sql', 'utf8')
const PC = "select set_config('nivenxa.expected_lifecycle', '{\"a0000000-0000-0000-0000-00000000000a\": \"active\", \"b0000000-0000-0000-0000-00000000000b\": \"legacy\"}', true);\n" + fs.readFileSync(P + 'lifecycle-activation-post-cutover-verification.sql', 'utf8')
const A = 'a0000000-0000-0000-0000-00000000000a', B = 'b0000000-0000-0000-0000-00000000000b'
const FIXTURE = `set local session_replication_role = replica;
insert into public.fnd_ledger_accounts (id, apartment_id, code, name, type) select gen_random_uuid(), a.id, 'R56_EXP', 'R56 probe expense', 'expense' from public.living_apartments a where not exists (select 1 from public.fnd_ledger_accounts x where x.apartment_id = a.id and x.type = 'expense');
with t as (insert into public.fnd_ledger_transactions (id, apartment_id, period_id, txn_date, kind, currency_code, idempotency_key, payload_hash, posted_by)
  select gen_random_uuid(), a.id, gen_random_uuid(), v.d, 'expense_recognition', 'INR', 'r56:' || a.id || ':' || v.d, 'r56', gen_random_uuid() from public.living_apartments a, (values (date '2026-10-15'), (date '2026-11-15')) v(d) returning id, apartment_id)
insert into public.fnd_ledger_entries (txn_id, apartment_id, line_no, account_id, fund_id, side, amount) select t.id, t.apartment_id, 1, (select x.id from public.fnd_ledger_accounts x where x.apartment_id = t.apartment_id and x.type = 'expense' limit 1), gen_random_uuid(), 'debit', 100 from t;
set local session_replication_role = origin;`
const viewSwap = (from, to) => async (c) => { const d = (await c.query("select pg_get_viewdef('public.biz_v_report_spending'::regclass) v")).rows[0].v; const nd = d.replace(from, to); if (nd === d) throw new Error('pattern not found'); await c.query('create or replace view public.biz_v_report_spending with (security_barrier=true) as ' + nd) }
const R46F = ' AND COALESCE((e.apartment_id IN ( SELECT fnd_managed_apartment_ids() AS ids)), false)'
const helper = (name, body) => async (c) => { const d = (await c.query(`select pg_get_functiondef('public.${name}()'::regprocedure) d`)).rows[0].d; const nd = body(d); if (nd === d) throw new Error('body pattern not found'); await c.query(nd) }
const cases = [
  // the four planted faults kept from 16 Dec (expectations are for the corrected checks)
  ['h_b4', 0, 'kept 1: R46 installed, spending view loses its manager filter', viewSwap(R46F, ' AND true'), { cum: [450] }],
  ['h_b4', 0, 'kept 2: R46 installed, one of its five helpers missing (renamed)', async (c) => c.query('alter function public.fnd_my_flats() rename to x_fnd_my_flats'), { cum: [20, 450] }],
  ['h_final', 0, 'kept 3: no R46, a single stray helper appears', async (c) => c.query("create function public.fnd_member_apartment_ids() returns setof uuid language sql stable security definer set search_path = '' as $$ select null::uuid where false $$; revoke all on function public.fnd_member_apartment_ids() from public, anon"), { cum: [20] }],
  ['h_final', 0, 'kept 4: no R46, spending view loses its manager filter', viewSwap(' AND fnd_is_manager(e.apartment_id)', ' AND true'), { cum: [450] }],
  // functions: unexpected additions, missing functions, permissions
  ['h_b4', 0, 'unexpected function added (fnd_extra)', async (c) => c.query("create function public.fnd_extra() returns int language sql as 'select 1'; revoke all on function public.fnd_extra() from public, anon"), { cum: [20] }],
  ['h_b4', 0, 'R46 helper gets a second overload', async (c) => c.query("create function public.fnd_managed_apartment_ids(p int) returns setof uuid language sql stable security definer set search_path = '' as $$ select null::uuid where false $$; revoke all on function public.fnd_managed_apartment_ids(int) from public, anon"), { cum: [20, 450] }],
  ['h_final', 0, 'existing function missing (biz_activation_preview renamed)', async (c) => c.query('alter function public.biz_activation_preview(uuid) rename to x_biz_activation_preview'), { cum: [20, 470] }],
  ['h_b4', 0, 'permission: anonymous visitors may execute an R46 helper', async (c) => c.query('grant execute on function public.fnd_managed_apartment_ids() to anon'), { cum: [20, 40, 450], probe: [70] }],
  ['h_b4', 0, 'permission: service_role may execute an R46 helper', async (c) => c.query('grant execute on function public.fnd_posting_apartment_ids() to service_role'), { cum: [20, 450] }],
  ['h_b4', 0, 'permission: PUBLIC may execute an R46 helper', async (c) => c.query('grant execute on function public.fnd_admin_apartment_ids() to public'), { cum: [20, 40, 450], probe: [70] }],
  ['h_b4', 0, 'security mode: an R46 helper becomes SECURITY INVOKER', async (c) => c.query('alter function public.fnd_member_apartment_ids() security invoker'), { cum: [20, 450] }],
  ['h_b4', 0, 'ownership: an R46 helper owned by another role', async (c) => { await c.query('create role r56_other'); await c.query('alter function public.fnd_my_flats() owner to r56_other') }, { cum: [20, 450], probe: ['ERR'] }],
  // weakened manager authorisation and cross-apartment access (populated copy with report rows)
  ['r46_equiv', 1, 'helper weakened: revoked and suspended memberships still count as managers', helper('fnd_managed_apartment_ids', (d) => d.replace("and m.status = 'active' ", '')), { cum: [20, 450], probe: [30, 40, 50] }],
  ['r46_equiv', 1, 'helper weakened: owners count as managers', helper('fnd_managed_apartment_ids', (d) => d.replace("array['admin', 'treasurer', 'secretary', 'auditor']", "array['admin', 'treasurer', 'secretary', 'auditor', 'owner']")), { cum: [20, 450] }],
  ['r46_equiv', 1, 'view widened with OR true', viewSwap(R46F, ' AND (COALESCE((e.apartment_id IN ( SELECT fnd_managed_apartment_ids() AS ids)), false) OR true)'), { cum: [450], probe: [40, 50] }],
  ['r46_equiv', 1, 'cross-apartment: view filters by membership instead of management', viewSwap(R46F, ' AND COALESCE((e.apartment_id IN ( SELECT fnd_member_apartment_ids() AS ids)), false)'), { cum: [450], probe: [40, 50] }],
  ['r46_equiv', 1, 'view filter removed (no authorisation at all)', viewSwap(R46F, ''), { cum: [450], probe: [40, 50] }],
  ['r46_equiv', 1, 'positive check: managers lose rows (filter made always false)', viewSwap(R46F, ' AND false'), { cum: [450], probe: [50] }],
  ['h_final', 0, 'no R46: fnd_is_manager widened to every member', async (c) => c.query("create or replace function public.fnd_is_manager(p_apartment uuid) returns boolean language sql stable security definer set search_path = '' as $$ select public.fnd_is_member(p_apartment) $$"), { probe: [20, 60] }],
  ['h_b4', 0, 'activation records readable by every signed-in user', async (c) => c.query('alter policy biz_apartment_activations_manager_read on public.biz_apartment_activations using (true)'), { probe: [60] }],
  // unauthorised activation
  ['h_b4', 0, 'B activated by a direct insert (no posted batch of its own)', async (c) => { await c.query('set local session_replication_role = replica'); await c.query(`insert into public.biz_apartment_activations select '${B}', gen_random_uuid(), cutover_date, activated_by, activated_at, note, recon_sha256, apartment_result, shared_integrity, environment_result, evidence from public.biz_apartment_activations where apartment_id = '${A}'`); await c.query('set local session_replication_role = origin') }, { pc: [20, 70] }],
  ['h_b4', 0, "A's activation rewritten as made by the treasurer", async (c) => { await c.query('set local session_replication_role = replica'); await c.query(`update public.biz_apartment_activations set activated_by = '2cf2da00-0fcb-4037-8aa3-4e961ae827b3' where apartment_id = '${A}'`); await c.query('set local session_replication_role = origin') }, { pc: [20] }],
  ['h_b4', 0, "A's activation names a reconciliation script other than the stored one", async (c) => { await c.query('set local session_replication_role = replica'); await c.query(`update public.biz_apartment_activations set recon_sha256 = repeat('0', 64) where apartment_id = '${A}'`); await c.query('set local session_replication_role = origin') }, { pc: [20] }],
  ['h_b4', 0, 'B made active through the new-apartment path (its earlier-records mark deleted, settings copied from A)', async (c) => { await c.query('set local session_replication_role = replica'); await c.query(`delete from public.biz_earlier_record_marks where apartment_id = '${B}'`); await c.query(`insert into public.fnd_apartment_settings select * from json_populate_record(null::public.fnd_apartment_settings, (select (to_jsonb(s) || jsonb_build_object('apartment_id', '${B}', 'id', gen_random_uuid()))::json from public.fnd_apartment_settings s where s.apartment_id = '${A}'))`); await c.query('set local session_replication_role = origin') }, { pc: [40, 70] }],
  ['h_b4', 0, 'activation guard on the ledger disabled', async (c) => c.query('alter table public.fnd_ledger_transactions disable trigger biz_activation_guard'), { cum: [470], pc: [60] }],
]
async function runAll(c, fixture) {
  const out = {}
  for (const [k, sql] of [['cum', CUM], ['probe', PROBE], ['pc', PC]]) {
    await c.query('savepoint v')
    try { const r = await c.query(sql); const rows = (Array.isArray(r) ? r[r.length - 1] : r).rows; out[k] = rows.filter((x) => x.status === 'FAIL' && Number(x.seq) !== 0).map((x) => Number(x.seq)); if (k === 'probe') out.probeDetail = rows.filter((x) => [40, 50].includes(Number(x.seq))).map((x) => x.detail) }
    catch (e) { out[k] = ['ERR ' + e.message.slice(0, 120)]; await c.query('rollback to savepoint v') }
  }
  return out
}
const localDb=(db)=>{let u;try{u=new URL(process.env.NIVENXA_TOOL_PG_URL||'')}catch{throw new Error('Set NIVENXA_TOOL_PG_URL to a localhost PostgreSQL server, for example the throwaway cluster on port 54331')};if(!['localhost','127.0.0.1','[::1]'].includes(u.hostname))throw new Error('NIVENXA_TOOL_PG_URL must point at localhost: this tool never runs against a hosted database');u.pathname='/'+encodeURIComponent(db);return u.toString()}
const conn = (db) => new Client({ connectionString: localDb(db) })
;(async () => {
  const base = {}, results = []
  for (const db of ['h_b4', 'h_final', 'r46_equiv']) for (const fx of [0, 1]) {
    const c = conn(db); await c.connect(); await c.query('begin'); if (fx) await c.query(FIXTURE); base[db + fx] = await runAll(c, fx); await c.query('rollback'); await c.end()
    console.log('BASELINE', db, fx ? 'with report rows' : 'as restored', JSON.stringify(base[db + fx]))
  }
  let bad = 0
  for (const [db, fx, name, mut, expect] of cases) {
    const c = conn(db); await c.connect(); let got
    try { await c.query('begin'); if (fx) await c.query(FIXTURE); await mut(c); got = await runAll(c, fx) } catch (e) { got = { error: e.message } } finally { await c.query('rollback').catch(() => {}); await c.end() }
    const b = base[db + fx], delta = {}
    for (const k of ['cum', 'probe', 'pc']) delta[k] = got.error ? ['ERR'] : got[k].map((x) => (String(x).startsWith('ERR') ? 'ERR' : x)).filter((x) => !b[k].includes(x))
    const ok = !got.error && ['cum', 'probe', 'pc'].every((k) => JSON.stringify(delta[k]) === JSON.stringify(expect[k] || []))
    if (!ok) bad++
    results.push({ db, fixture: !!fx, name, expect, newFails: delta, error: got.error }); console.log(ok ? 'OK ' : 'BAD', db, '|', name, '| new FAIL checks', JSON.stringify(delta), got.error ? 'ERROR ' + got.error : '')
  }
  fs.writeFileSync('r56-faults.json', JSON.stringify({ at: new Date().toISOString(), baseline: base, results }, null, 1))
  console.log(bad ? bad + ' case(s) did not match the expectation' : 'all ' + cases.length + ' cases matched'); process.exit(bad ? 1 : 0)
})().catch((e) => { console.error('ERR', e.message); process.exit(2) })
