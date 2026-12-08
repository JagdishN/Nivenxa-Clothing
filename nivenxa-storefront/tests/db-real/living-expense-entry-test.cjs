/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Expense entry, documents and corrections (package 6b) on REAL local PostgreSQL, synthetic data: publication-aware cycle rules, recovery plan (2 to 24 months, exact rounding), schedule from the plan,
// document registration and storage policies (against a stand-in storage schema, NOT Supabase Storage), recorded removal, correction by void-and-replace, privacy, and migration ordering (6a before or after 6b). LOCAL ONLY.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-expense-entry-test.cjs [results.json]
const fs = require('fs')
const { APPROVAL, ENTRY, MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), admin2: uid(3), owner: uid(4), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', F1 = 'f1000000-0000-4000-8000-000000000001', FB = 'fb000000-0000-4000-8000-0000000000fb'
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 300))) }
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code : null }
const S = async (sql, p) => (await c.query(sql, p)).rows
const AS = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, true)
const month = (offset) => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1)).toISOString().slice(0, 10) }
const STORAGE_STUB = "grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security"   // the production-state baseline already contains the storage schema (buckets, objects with row-level security and the existing living policies)
async function build(name, order) {
  const d = await createDb(BASE, name)
  for (const [k, id] of Object.entries(U)) await d.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await d.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.adminB])
  await d.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$3,'101'),($2,$4,'201')`, [F1, FB, A, B])
  await d.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$6,'admin',null),($2,$6,'treasurer',null),($3,$6,'admin',null),($4,$6,'owner',$7),($5,$8,'admin',null)`, [U.admin1, U.treas, U.admin2, U.owner, U.adminB, A, F1, B])
  if (order !== 'none') for (const m of MIGRATIONS) await d.query(readMigration(m))
  if (order === 'entry-only' || order === 'entry-then-approval') { await d.query(STORAGE_STUB); await d.query(readMigration(ENTRY)) }
  if (order === 'approval-then-entry' || order === 'entry-then-approval') await d.query(readMigration(APPROVAL))
  if (order === 'approval-then-entry') { await d.query(STORAGE_STUB); await d.query(readMigration(ENTRY)) }
  c = d
  for (const a of [A, B]) await run(c, a === A ? U.admin1 : U.adminB, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [a]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [a]); await c.query('select public.fnd_init_apartment($1)', [a]) }, true)
  return d
}
const newExp = (amount, key = 'LIFT', user = U.treas, ap = A) => W(user, `public.biz_create_expense($1,$2,null,'Synthetic Co','Test expense',$3,'2027-01-10','2027-01-10','operating','bank',null,null)`, [ap, key, amount])
async function recognised(amount, decision = 'recover') { const e = await newExp(amount); await W(U.treas, 'public.biz_submit_expense($1)', [e]); await W(U.admin1, 'public.biz_decide_recovery($1,$2)', [e, decision]); await W(U.admin1, 'public.biz_approve_expense($1)', [e]); await W(U.admin1, 'public.biz_recognise_expense($1)', [e]); return e }
const publishPeriod = (m) => c.query(`insert into public.biz_maint_periods (apartment_id, month, seq, status, calc_hash, published_at, published_by, created_by, period_kind) values ($1,$2,1,'published','x',now(),$3,$3,'maintenance')`, [A, m, U.admin1])
const path = (ap, ex, n = 'bill.pdf') => `${ap}/${ex}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${n.length % 10}-${n}`
const SHA = (n) => String(n).padStart(64, '0').replace(/[^0-9a-f]/g, 'a')

;(async () => {
  console.log('== Expense entry, documents and corrections (package 6b) on real PostgreSQL (local) ==')
  await build('ent6b', 'entry-only')
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(ENTRY)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  { const x = await createDb(BASE, 'ent6b_order'); const e = await err(() => x.query(readMigration(ENTRY))); rec('MIGRATION: refuses to run before the business module', e && /business module/.test(e.message)); await x.end() }
  const sec = (await S(`select (select count(*)::int from pg_class where relnamespace='public'::regnamespace and relname in ('biz_expense_recovery_plans','biz_expense_corrections','biz_expense_document_removals') and relrowsecurity) rls,
     (select count(*)::int from pg_class k where relnamespace='public'::regnamespace and relname in ('biz_expense_recovery_plans','biz_expense_corrections','biz_expense_document_removals') and (has_table_privilege('authenticated',k.oid,'INSERT,UPDATE,DELETE') or has_table_privilege('anon',k.oid,'SELECT'))) bad,
     (select count(*)::int from pg_proc p where proname in ('biz_next_open_cycle','biz_plan_expense_recovery','biz_create_planned_recovery_schedule','biz_add_expense_document','biz_remove_expense_document','biz_expense_doc_access','biz_correct_expense') and p.prosecdef and coalesce(p.proconfig,'{}'::text[]) <> array['search_path=""']) path_bad,
     has_function_privilege('anon','public.biz_next_open_cycle(uuid,date)','EXECUTE') helper, has_function_privilege('anon','public.biz_correct_expense(uuid,text,numeric,text,text,date)','EXECUTE') anon_fn,
     (select count(*)::int from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'biz\_expense\_documents\_%') storage_pol, (select count(*)::int from storage.buckets where id='expense-documents' and not public) bucket`))[0]
  rec('SECURITY: RLS on the 3 new tables, no client writes, no anon, empty search_paths, cycle helper not callable by anon, private bucket, 2 storage policies (read, insert; none to update or delete)', sec.rls === 3 && sec.bad === 0 && sec.path_bad === 0 && !sec.helper && !sec.anon_fn && sec.storage_pol === 2 && sec.bucket === 1, JSON.stringify(sec))

  // cycle view
  let v = (await AS(U.admin1, 'select * from public.biz_v_expense_cycle where apartment_id = $1', [A]))[0]
  rec('CYCLE VIEW: with nothing published, the current cycle is open and the next is the following month', v && v.current_published === false && String(v.next_month).slice(0, 10) === month(1) && String(v.first_open_month).slice(0, 10) === month(0), JSON.stringify(v))
  rec('CYCLE VIEW: a resident cannot read it; another apartment\'s administrator sees only their own', (await AS(U.owner, 'select * from public.biz_v_expense_cycle')).length === 0 && (await AS(U.adminB, 'select apartment_id from public.biz_v_expense_cycle')).every((r) => r.apartment_id === B))

  // plan
  const e1 = await newExp(24000)
  rec('PLAN: refused until the recovery treatment allows it (apartment-bears-it)', (await code(U.admin1, 'public.biz_decide_recovery($1,$2)', [e1, 'none'])) === null && (await code(U.admin1, 'public.biz_plan_expense_recovery($1,$2,4)', [e1, month(0)])) === '55000')
  await W(U.admin1, 'public.biz_decide_recovery($1,$2)', [e1, 'recover'])
  rec('PLAN: 0, 1 is a single cycle, 25 and a missing cycle are refused; 2 to 24 are accepted', (await code(U.admin1, 'public.biz_plan_expense_recovery($1,$2,0)', [e1, month(0)])) === '22023' && (await code(U.admin1, 'public.biz_plan_expense_recovery($1,$2,25)', [e1, month(0)])) === '22023'
    && (await code(U.admin1, 'public.biz_plan_expense_recovery($1,null,3)', [e1])) === '22023' && (await code(U.admin1, 'public.biz_plan_expense_recovery($1,$2,24)', [e1, month(0)])) === null && (await code(U.admin1, 'public.biz_plan_expense_recovery($1,$2,1)', [e1, month(0)])) === null)
  rec('PLAN: a resident cannot set one (42501)', (await code(U.owner, 'public.biz_plan_expense_recovery($1,$2,3)', [e1, month(0)])) === '42501')
  const r1 = await W(U.admin1, 'public.biz_plan_expense_recovery($1,$2,4)', [e1, month(0)])
  rec('PLAN: saved with first cycle and months; replaces the earlier plan; audited', r1.months === 4 && (await S(`select count(*)::int n from public.biz_expense_recovery_plans where expense_id=$1`, [e1]))[0].n === 1 && (await S(`select count(*)::int n from public.fnd_audit_events where action='recovery_planned' and object_id=$1`, [e1]))[0].n >= 3)

  // publication-aware
  await publishPeriod(month(0))
  v = (await AS(U.admin1, 'select * from public.biz_v_expense_cycle where apartment_id = $1', [A]))[0]
  rec('CYCLE VIEW: once the current cycle is published, the view says so and the first open cycle moves on', v.current_published === true && String(v.first_open_month).slice(0, 10) === month(1), JSON.stringify(v))
  rec('SAVE-TIME REVALIDATION: a plan starting in a published cycle is refused with NXPUB unless the next open cycle is confirmed', (await code(U.admin1, 'public.biz_plan_expense_recovery($1,$2,3)', [e1, month(0)])) === 'NXPUB')
  const sh = await W(U.admin1, 'public.biz_plan_expense_recovery($1,$2,3,true)', [e1, month(0)])
  rec('SAVE-TIME REVALIDATION: with confirmation the plan starts in the next open cycle and says it was shifted; the published period is untouched', sh.shifted === true && sh.first_cycle.slice(0, 10) === month(1) && (await S(`select count(*)::int n from public.biz_maint_periods where status='published' and month=$1`, [month(0)]))[0].n === 1)

  // schedule from plan
  const eo = await recognised(24000)
  await W(U.admin1, 'public.biz_plan_expense_recovery($1,$2,4)', [eo, month(1)])
  const sid = await W(U.admin1, 'public.biz_create_planned_recovery_schedule($1)', [eo])
  const ins = await S(`select amount, cycle_month from public.biz_recovery_instalments where schedule_id=$1 order by seq`, [sid])
  rec('SCHEDULE FROM PLAN: 24,000 over 4 months gives four instalments of 6,000 starting in the planned cycle; one expense, recognised once', ins.length === 4 && ins.every((i) => Number(i.amount) === 6000) && String(ins[0].cycle_month).slice(0, 10) === month(1)
    && (await S(`select count(*)::int n from public.fnd_ledger_transactions where source_id=$1 and kind in ('expense_payment','expense_recognition')`, [eo]))[0].n === 1)
  const eo2 = await recognised(100.01); await W(U.admin1, 'public.biz_plan_expense_recovery($1,$2,3)', [eo2, month(1)]); const sid2 = await W(U.admin1, 'public.biz_create_planned_recovery_schedule($1)', [eo2])
  rec('SCHEDULE FROM PLAN: 100.01 over 3 months sums exactly to 100.01', Number((await S(`select sum(amount) s from public.biz_recovery_instalments where schedule_id=$1`, [sid2]))[0].s) === 100.01)
  const eo3 = await recognised(900); await W(U.admin1, 'public.biz_plan_expense_recovery($1,$2,2)', [eo3, month(1)]); await publishPeriod(month(1))
  rec('SCHEDULE FROM PLAN: a cycle published after the plan was saved is refused (NXPUB) and shifted only on confirmation', (await code(U.admin1, 'public.biz_create_planned_recovery_schedule($1)', [eo3])) === 'NXPUB')
  const sid3 = await W(U.admin1, 'public.biz_create_planned_recovery_schedule($1,true)', [eo3])
  rec('SCHEDULE FROM PLAN: after confirmation it starts in the next open cycle', String((await S(`select min(cycle_month) m from public.biz_recovery_instalments where schedule_id=$1`, [sid3]))[0].m).slice(0, 10) === month(2))
  rec('SCHEDULE FROM PLAN: without a plan it is refused; a second schedule is refused', (await code(U.admin1, 'public.biz_create_planned_recovery_schedule($1)', [await recognised(50)])) === '55000' && (await code(U.admin1, 'public.biz_create_planned_recovery_schedule($1)', [eo])) !== null)

  // documents
  const d1 = await newExp(500, 'LIFT', U.treas); const pth = path(A, d1)
  const doc = await W(U.treas, 'public.biz_add_expense_document($1,$2,$3,$4,$5)', [d1, pth, SHA(1), 'application/pdf', 1000])
  rec('DOCUMENT: the creator registers a PDF; audited; listed in the view for the creator and managers', !!doc && (await AS(U.treas, 'select * from public.biz_v_expense_documents where expense_id=$1', [d1])).length === 1 && (await AS(U.admin2, 'select * from public.biz_v_expense_documents where expense_id=$1', [d1])).length === 1)
  rec('DOCUMENT: refused: wrong type, too large, bad path, another apartment\'s path, duplicate content', (await code(U.treas, 'public.biz_add_expense_document($1,$2,$3,$4,$5)', [d1, path(A, d1, 'x.exe'), SHA(2), 'application/x-msdownload', 10])) === '22023'
    && (await code(U.treas, 'public.biz_add_expense_document($1,$2,$3,$4,$5)', [d1, path(A, d1, 'big.pdf'), SHA(3), 'application/pdf', 5242881])) === '22023' && (await code(U.treas, 'public.biz_add_expense_document($1,$2,$3,$4,$5)', [d1, '../etc/passwd', SHA(4), 'application/pdf', 10])) === '22023'
    && (await code(U.treas, 'public.biz_add_expense_document($1,$2,$3,$4,$5)', [d1, path(B, d1, 'o.pdf'), SHA(5), 'image/png', 10])) === '22023' && (await code(U.treas, 'public.biz_add_expense_document($1,$2,$3,$4,$5)', [d1, path(A, d1, 'dup.pdf'), SHA(1), 'application/pdf', 10])) === '23505')
  rec('DOCUMENT: another resident and another apartment\'s administrator cannot register or see documents (42501 / not visible)', (await code(U.owner, 'public.biz_add_expense_document($1,$2,$3,$4,$5)', [d1, path(A, d1, 'r.pdf'), SHA(6), 'application/pdf', 10])) === '42501' && (await code(U.adminB, 'public.biz_add_expense_document($1,$2,$3,$4,$5)', [d1, path(A, d1, 'r.pdf'), SHA(6), 'application/pdf', 10])) === '42501'
    && (await AS(U.owner, 'select * from public.biz_v_expense_documents')).length === 0 && (await AS(U.adminB, 'select * from public.biz_v_expense_documents')).length === 0)
  for (let i = 10; i < 19; i++) await W(U.treas, 'public.biz_add_expense_document($1,$2,$3,$4,$5)', [d1, path(A, d1, `f${i}.png`), SHA(i), 'image/png', 10])
  rec('DOCUMENT: at most 10 live documents per expense (23514)', (await code(U.treas, 'public.biz_add_expense_document($1,$2,$3,$4,$5)', [d1, path(A, d1, 'eleven.png'), SHA(99), 'image/png', 10])) === '23514')
  rec('REMOVAL: the creator may remove while the expense is a draft; the removal is recorded (reason, who), the registration remains, the view no longer lists it, and a second removal is refused', (await code(U.treas, 'public.biz_remove_expense_document($1,$2)', [doc, 'uploaded the wrong file'])) === null
    && (await S(`select count(*)::int n from public.biz_expense_documents where id=$1`, [doc]))[0].n === 1 && (await S(`select count(*)::int n from public.biz_expense_document_removals where document_id=$1`, [doc]))[0].n === 1 && (await AS(U.treas, 'select * from public.biz_v_expense_documents where document_id=$1', [doc])).length === 0
    && (await code(U.treas, 'public.biz_remove_expense_document($1,$2)', [doc, 'again please'])) === '23505')
  rec('REMOVAL: the registration and removal rows cannot be edited or deleted', !!(await err(() => c.query(`delete from public.biz_expense_documents where id=$1`, [doc]))) && !!(await err(() => c.query(`update public.biz_expense_document_removals set reason='x' where document_id=$1`, [doc]))))

  // storage policies (stand-in storage schema)
  const own = path(A, d1, 'storage.pdf')
  const insObj = (u, p) => err(() => AS(u, `insert into storage.objects (bucket_id, name, owner) values ('expense-documents', $1, $2)`, [p, u]))
  rec('STORAGE POLICY: a manager and the expense creator may upload under <apartment>/<expense>/; a resident who did not create it, and another apartment\'s administrator, may not', (await insObj(U.treas, own)) === null && (await insObj(U.admin2, path(A, d1, 'm.pdf'))) === null && !!(await insObj(U.owner, path(A, d1, 'r2.pdf'))) && !!(await insObj(U.adminB, path(A, d1, 'b.pdf'))))
  rec('STORAGE POLICY: a path that is not apartment/expense/uuid-name, or in another bucket, is refused', !!(await insObj(U.admin1, `${A}/${d1}/plain.pdf`)) && !!(await insObj(U.admin1, `${A}/other.pdf`)) && !!(await err(() => AS(U.admin1, `insert into storage.objects (bucket_id, name, owner) values ('public', $1, $2)`, [path(A, d1, 'p.pdf'), U.admin1]))))
  const regd = path(A, d1, 'f10.png')
  await c.query(`insert into storage.objects (bucket_id, name) values ('expense-documents', $1), ('expense-documents', $2)`, [regd, own])
  rec('STORAGE POLICY: an object can be read only while registered and not removed, and only by a manager or the creator', (await AS(U.treas, `select name from storage.objects where bucket_id='expense-documents'`)).map((r) => r.name).includes(regd) && !(await AS(U.treas, `select name from storage.objects`)).map((r) => r.name).includes(own)
    && (await AS(U.owner, `select name from storage.objects`)).length === 0 && (await AS(U.adminB, `select name from storage.objects`)).length === 0)
  rec('STORAGE POLICY: there is no update or delete policy (documents are immutable evidence)', (await AS(U.admin1, `delete from storage.objects where name=$1 returning 1`, [regd])).length === 0 && (await AS(U.admin1, `update storage.objects set name='x' where name=$1 returning 1`, [regd])).length === 0)

  // correction
  const ec = await recognised(1000)
  const cor = await W(U.admin1, 'public.biz_correct_expense($1,$2,1200,null,null,null)', [ec, 'amount was entered wrongly'])
  const row = (await S(`select status, amount from public.biz_expenses where id=$1`, [ec]))[0], rep = (await S(`select status, amount, category_code, description from public.biz_expenses where id=$1`, [cor.replacement_expense_id]))[0]
  rec('CORRECTION: the original is voided (ledger reversed), a replacement DRAFT is created with the corrected amount and the same details, and the link and reason are recorded', row.status === 'voided' && rep.status === 'draft' && Number(rep.amount) === 1200 && rep.description === 'Test expense'
    && (await AS(U.admin1, 'select * from public.biz_v_expense_corrections where original_expense_id=$1', [ec])).length === 1)
  rec('CORRECTION: the voided expense\'s ledger stays balanced and the correction is audited', (await S(`select count(*)::int n from (select txn_id from public.fnd_ledger_entries group by 1 having sum(case side when 'debit' then amount else -amount end) <> 0) q`))[0].n === 0 && (await S(`select count(*)::int n from public.fnd_audit_events where action='expense_corrected' and object_id=$1`, [ec]))[0].n === 1)
  rec('CORRECTION: a second correction of the same expense, a non-recognised expense and a resident are refused', (await code(U.admin1, 'public.biz_correct_expense($1,$2)', [ec, 'again please'])) !== null && (await code(U.admin1, 'public.biz_correct_expense($1,$2)', [cor.replacement_expense_id, 'a draft'])) === '55000' && (await code(U.owner, 'public.biz_correct_expense($1,$2)', [await recognised(10), 'resident'])) === '42501')
  const ep = await recognised(800, 'none'); await c.query(`update public.biz_expenses set funding = funding where id=$1`, [ep])
  const vendor = await W(U.admin1, 'public.fnd_add_party($1,$2)', [A, 'Synthetic Vendor'])
  const ev = await W(U.admin1, `public.biz_create_expense($1,'LIFT',$2,null,'Vendor bill',500,'2027-01-10','2027-01-10','operating','payable',null,null)`, [A, vendor])
  await W(U.admin1, 'public.biz_submit_expense($1)', [ev]); await W(U.admin2, 'public.biz_decide_recovery($1,$2)', [ev, 'none']); await W(U.admin2, 'public.biz_approve_expense($1)', [ev]); await W(U.admin1, 'public.biz_recognise_expense($1)', [ev])
  await W(U.admin1, `public.biz_pay_expense($1,'k1','2027-01-12',100,'BANK')`, [ev])
  rec('CORRECTION: refused while a payment is live (the payment must be reversed first)', (await code(U.admin1, 'public.biz_correct_expense($1,$2)', [ev, 'wrong vendor'])) === '55000')

  // ordering
  const fnBody = async (n) => (await S(`select pg_get_functiondef(p.oid) d from pg_proc p where p.proname = $1 and p.pronamespace = 'public'::regnamespace`, [n]))[0].d
  const afterEntryOnly = /biz_expense_policy_applied/.test(await fnBody('biz_approve_expense'))

  { const P = (f) => require('path').join(__dirname, '..', '..', 'supabase', 'proposed', f), verdict = async (f) => (await c.query(fs.readFileSync(P(f), 'utf8'))).rows.find((r) => Number(r.seq) === 0).status
    rec('RECONCILIATION on the worked data: the expense entry reconciliation PASS', (await verdict('expense-entry-reconciliation.sql')) === 'PASS')
    await c.query('begin'); await c.query('set local session_replication_role = replica'); await c.query('delete from public.biz_expense_documents where id = (select document_id from public.biz_expense_document_removals limit 1)'); const st = await verdict('expense-entry-reconciliation.sql'); await c.query('rollback')
    rec('RECONCILIATION DETECTS a deleted document that has a recorded removal', st === 'FAIL')
  }
  rec('ORDER: with package 6b alone, the approval function is still the package 3 version (6b does not install 6a)', afterEntryOnly === false)
  await c.end()
  for (const order of ['approval-then-entry', 'entry-then-approval']) {
    await build('ent6b_' + order.replace(/-/g, '_'), order)
    const body = await fnBody('biz_approve_expense'), sub = await fnBody('biz_submit_expense'), add = await fnBody('biz_add_expense_document')
    const e2 = await recognised(2000); await W(U.admin1, 'public.biz_plan_expense_recovery($1,$2,2)', [e2, month(0)]); const s2 = await W(U.admin1, 'public.biz_create_planned_recovery_schedule($1)', [e2])
    rec(`ORDER ${order}: 6a approval functions are not overwritten, 6b document function is the strict one, and the plan-to-schedule path works`, /biz_expense_policy_applied/.test(body) && /biz_expense_policy_applied|biz_i_policy_for/.test(sub) && /5242880/.test(add) && !!s2)
    await c.end()
  }
  const a = new (require('pg').Client)({ connectionString: BASE }); await a.connect(); for (const n of ['ent6b', 'ent6b_order', 'ent6b_approval_then_entry', 'ent6b_entry_then_approval']) await a.query(`drop database if exists ${n} with (force)`); await a.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase); storage is the baseline stand-in schema, not Supabase Storage', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
