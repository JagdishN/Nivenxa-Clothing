/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// CR-11 + CS-03 (19 Dec 2026): builds package 7n (supabase/proposed/20261231999850_living_payment_lines_and_existence_answers.sql) from the INSTALLED release stack (through 7m).
// CS-03 adds ONE line after the "not found" refusal of every client-callable function that looks a record up by its id. The list of functions, the exact text each one had
// before and has afterwards (md5) are computed here and written into the package, which refuses to install over anything else. The package is a static, reviewed file;
// this script is how it was produced and how a reviewer reproduces it byte for byte.
// LOCAL PostgreSQL only (a throwaway database is created and dropped). Never staging or production.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node scripts/dev/build-payment-lines-package.cjs [--check]
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const { createDb, MIGRATIONS, readMigration } = require('../../tests/db-real/lib/pg-caller-client.cjs')
const manifest = require('../lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const SUP = path.join(__dirname, '..', '..', 'supabase'), OUT = path.join(SUP, 'proposed', '20261231999850_living_payment_lines_and_existence_answers.sql')
const readRepo = (f) => fs.readFileSync(path.join(SUP, f), 'utf8').replace(/\r/g, '')
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex')
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const PRE = ['migrations/20261203100000_d1_security_containment.sql', 'migrations/20261203110000_chess_ai_usage_controls.sql', 'proposed/20261203120000_living_nxp018_authorization_fix.sql',
  'proposed/20261205100000_living_nxp020_023_authorization_hardening.sql', 'proposed/20261208100000_living_recovery_atomic_publication.sql', 'proposed/20261209100000_living_legacy_privilege_hardening.sql']

const NOT_FOUND = /raise exception 'not found'[^;]*;\s*end if;/
// Already answer "not found" to outsiders, or look the record up inside an apartment the caller has already been checked for: nothing to add.
const SAFE = {
  'biz_opening_review_comment(uuid,uuid,text)': 'looks up only the caller\'s own review', 'biz_opening_review_decide(uuid,boolean,text,boolean)': 'looks up only the caller\'s own review',
  'biz_record_income(uuid,text,date,text,numeric,text,text,text,text,text,uuid,text,text,boolean,uuid,uuid)': 'the apartment is checked first', 'biz_set_category_active(uuid,text,boolean)': 'the apartment is checked first',
}
// Internal functions that do the lookup for client-callable ones (biz_water_map_meter, biz_water_unmap_meter).
const INTERNAL = ['biz_i_water_map_write']
// People who keep their own precise answer although they may no longer be members: the author of a claim or of a request.
const WHO = { 'biz_submit_expense(uuid)': 'e.created_by', 'biz_update_expense_claim(uuid,numeric,date,text,text,text,uuid)': 'e.created_by', 'biz_withdraw_change(uuid,text)': 'q.proposed_by',
  'biz_withdraw_governance_recovery(uuid,text)': 'q.requested_by', 'biz_complete_governance_recovery(uuid)': 'q.requested_by' }
const added = (expr) => { const [a, who] = expr.split('|'); return `\n  ${who ? `if ${who} is distinct from auth.uid() then perform public.fnd_i_known(${a}); end if;` : `perform public.fnd_i_known(${a});`}   -- CS-03` }

async function main() {
  const c = await createDb(BASE, 'nivenxa_payment_lines_build')
  try {
    await c.query('grant select, insert, update, delete on storage.objects to anon, authenticated')
    for (const f of PRE) await c.query(readRepo(f))
    for (const m of MIGRATIONS) await c.query(readMigration(m))
    for (const p of manifest.ordered({ until: '7m' }).filter((x) => !['1', '2', '3', '4', '5'].includes(x.key))) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
    const fns = (await c.query(`select p.oid::regprocedure::text sig, p.prosrc src, p.prosecdef sd from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%')
      and p.prosrc ~ 'raise exception ''not found''' and (has_function_privilege('authenticated', p.oid, 'EXECUTE') or p.proname = any ($1)) order by 1`, [INTERNAL])).rows
    const rows = [], inCond = []
    for (const { sig, src, sd } of fns) {
      if (SAFE[sig]) continue
      const m = src.match(NOT_FOUND)
      if (!m || src.split("raise exception 'not found'").length !== 2) throw new Error('expected exactly one "not found" refusal in ' + sig)
      if (!sd) throw new Error(sig + ' is not SECURITY DEFINER: the helper would not be callable')
      const cond = src.slice(0, m.index).match(/if ((?:(?!\bif\b)[^;])*) then\s*$/)
      if (!cond) throw new Error('no condition found for ' + sig)
      if (/fnd_is_(member|manager|admin)\((\w+\.apartment_id)\)/.test(cond[1])) { inCond.push(sig); continue }   // outsiders already get "not found"
      const v = cond[1].match(/^(\w+)(\.id)? is null/); if (!v) throw new Error('no apartment expression for ' + sig + ': ' + cond[1])
      const expr = (v[2] ? v[1] + '.apartment_id' : v[1]) + (WHO[sig] ? '|' + WHO[sig] : '')
      const [a, who] = expr.split('|'), at = m.index + m[0].length
      const out = src.slice(0, at) + added(expr) + src.slice(at)
      rows.push({ sig, a, who: who || '', before: md5(src), after: md5(out) })
    }
    for (const k of [...Object.keys(WHO), ...Object.keys(SAFE)]) if (!fns.some((f) => f.sig === k)) throw new Error('listed but not in the stack: ' + k)
    const view = (await c.query("select md5(pg_get_viewdef('public.biz_v_payment_settlements'::regclass)) v, (select md5(prosrc) from pg_proc where oid = 'public.living_apartment_has_members(uuid)'::regprocedure) h")).rows[0]
    const sql = template(rows, view)
    if (process.argv.includes('--check')) { const same = fs.existsSync(OUT) && fs.readFileSync(OUT, 'utf8') === sql; console.log(same ? 'the package file is exactly what this script builds' : 'DIFFERENT from the package file'); process.exitCode = same ? 0 : 1 }
    else { fs.writeFileSync(OUT, sql); console.log(`${rows.length} functions; already safe: ${Object.keys(SAFE).length} by lookup order, ${inCond.length} by a membership condition (${inCond.join(', ')}); wrote ${path.basename(OUT)} sha256 ${crypto.createHash('sha256').update(sql).digest('hex')}`) }
  } finally { await c.end() }
}
function template(rows, view) {
  const q = (s) => `'${s.replace(/'/g, "''")}'`
  const oldView = readRepo('proposed/20261231980000_living_payment_settlement.sql').split('\n')
  const s = oldView.findIndex((l) => l.startsWith('create view public.biz_v_payment_settlements')), e = oldView.findIndex((l, i) => i > s && l.startsWith('create view public.biz_v_unapplied_money'))
  const body = oldView.slice(s, e).join('\n')
  const ANCHOR = "case m.kind when 'hold' then m.amount else -m.amount end, m.kind, m.batch_key, m.created_at from public.biz_payment_remainders m)"
  if (body.split(ANCHOR).length !== 2) throw new Error('the view text has changed')
  const newView = body.replace('create view', 'create or replace view').replace(ANCHOR, ANCHOR.slice(0, -1) + `
    -- CR-11: the part kept as the flat's advance, read from the ledger entries the payment itself posted (never worked out from balances):
    --   its own transaction (a payment taken FROM an advance debits the account there: that is where its money came from, not a part of it, so only credits count)
    union all select p.id, 'advance', null, l.amount, case when exists (select 1 from public.biz_payment_requests k where k.payment_id = p.id) then 'explicit' else 'automatic' end, null, t.posted_at
      from public.biz_resident_payments p join public.fnd_ledger_transactions t on t.id = p.txn_id join public.fnd_ledger_entries l on l.txn_id = t.id and l.side = 'credit'
      join public.fnd_ledger_accounts c on c.id = l.account_id and c.code = 'RESIDENT_ADVANCE'
    --   held-back money later kept as an advance
    union all select m.payment_id, 'advance', null, l.amount, 'to_advance', m.batch_key, m.created_at
      from public.biz_payment_remainders m join public.fnd_ledger_entries l on l.txn_id = m.txn_id and l.side = 'credit' join public.fnd_ledger_accounts c on c.id = l.account_id and c.code = 'RESIDENT_ADVANCE'
     where m.kind = 'to_advance'
    --   a reallocation: what it released went to the advance (+), what it allocated came out of the advance (-)
    union all select t.source_id, 'advance', null, case l.side when 'credit' then l.amount else -l.amount end, case l.side when 'credit' then 'release' else 'reallocation' end, t.idempotency_key, t.posted_at
      from public.fnd_ledger_transactions t join public.fnd_ledger_entries l on l.txn_id = t.id join public.fnd_ledger_accounts c on c.id = l.account_id and c.code = 'RESIDENT_ADVANCE'
     where t.source_type = 'payment_reallocation')`)
  return `-- LIVING: EVERY PART OF A PAYMENT IS LISTED, AND ANSWERS DO NOT REVEAL WHETHER A RECORD EXISTS (package 7n, 20261231999850; CR-11 and CS-03). PROPOSED; NOT installed on staging or
-- production. Installs AFTER 7m (20261231999800) and BEFORE 7o and CR-02 Part A. Generated by scripts/dev/build-payment-lines-package.cjs from the installed release stack; reviewed and checksummed like
-- every package.
--
-- PART A, CR-11. biz_v_payment_settlements ("What each payment paid") had no line for money kept as the flat's advance when the payment was recorded, moved to the advance
--   later, or released to it by a reallocation. The lines are added from the ledger entries those steps posted. The columns, the order and who may read what are unchanged.
--   No record, amount or balance is written or changed. For every payment the lines now add up to the payment (the verification counts exceptions).
-- PART B, CS-03. ${rows.length} functions (clients call them, or one client-callable function does) looked a record up by its id and answered "not found" when it did not exist but something else ("not allowed", "a reason is
--   required", a status) when it belonged to an apartment the caller has nothing to do with: a signed-in person holding an id learned that it exists. Each gets one line,
--   right after that refusal: fnd_i_known(apartment) gives the SAME "not found" unless the caller has a connection with the apartment. Members (and people with an earlier
--   Living membership or an active opening-balance reviewer invitation) keep the precise answers they had, and so does the author of a claim or request.
--   living_apartment_has_members (earlier system) answered false for an unknown id and true for a real one; it now answers true for both, which refuses the same inserts.
-- Nothing is granted to anyone. One transaction; refuses to install unless every object is exactly the reviewed version.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fnd_management_roles' and column_name = 'valid_period') then raise exception 'package 7m (role expiry) must be installed first'; end if;
  if to_regprocedure('public.fnd_i_known(uuid)') is not null then raise exception 'this package is already installed'; end if;
  if md5(pg_get_viewdef('public.biz_v_payment_settlements'::regclass)) <> ${q(view.v)} then raise exception 'biz_v_payment_settlements is not the reviewed version'; end if;
  if (select md5(prosrc) from pg_proc where oid = 'public.living_apartment_has_members(uuid)'::regprocedure) <> ${q(view.h)} then raise exception 'living_apartment_has_members is not the reviewed version'; end if;
end $$;

-- ═══ A. CR-11: the advance parts ═══
${newView.trim()}
comment on view public.biz_v_payment_settlements is 'CR-11 (7n): every part of every payment, including what was kept as an advance; the parts of a payment add up to the payment';

-- ═══ B. CS-03: one answer for "does not exist" and "is not yours" ═══
create function public.fnd_i_known(p_apartment uuid) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then return; end if;   -- not a signed-in person (an internal run): the function's own checks decide
  if public.fnd_is_member(p_apartment) or exists (select 1 from public.living_memberships m where m.user_id = auth.uid() and m.apartment_id = p_apartment)
     or exists (select 1 from public.biz_opening_reviewers r where r.user_id = auth.uid() and r.apartment_id = p_apartment and r.status = 'active' and r.expires_at > now()) then return; end if;
  raise exception 'not found' using errcode = 'PT404';
end $$;
revoke all on function public.fnd_i_known(uuid) from public, anon, authenticated;

create temp table cs03 (sig text primary key, apt text not null, who text not null, before_md5 text not null, after_md5 text not null) on commit drop;
insert into cs03 values
${rows.map((r) => `  (${[r.sig, r.a, r.who, r.before, r.after].map(q).join(', ')})`).join(',\n')};
do $$
declare r record; p pg_proc; d text; v_hit text; v_add text; v_new text;
begin
  for r in select * from cs03 order by sig loop
    select * into p from pg_proc where oid = to_regprocedure('public.' || r.sig);
    if p.oid is null or md5(p.prosrc) <> r.before_md5 then raise exception '% is not the reviewed version', r.sig; end if;
    v_hit := substring(p.prosrc from 'raise exception ''not found''[^;]*;\\s*end if;');
    v_add := case when r.who = '' then format(E'\\n  perform public.fnd_i_known(%s);   -- CS-03', r.apt)
                  else format(E'\\n  if %s is distinct from auth.uid() then perform public.fnd_i_known(%s); end if;   -- CS-03', r.who, r.apt) end;
    v_new := replace(p.prosrc, v_hit, v_hit || v_add);
    if md5(v_new) <> r.after_md5 then raise exception 'unexpected result for %', r.sig; end if;
    d := replace(pg_get_functiondef(p.oid), p.prosrc, v_new);
    execute d;
    if (select md5(prosrc) from pg_proc where oid = p.oid) <> r.after_md5 then raise exception '% was not replaced as reviewed', r.sig; end if;
  end loop;
end $$;

create or replace function public.living_apartment_has_members(target_apartment_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  -- CS-03: an unknown id gets the same answer as an apartment with members (the only caller, the first-administrator rule, refuses both)
  select exists (select 1 from living_memberships where apartment_id = target_apartment_id) or not exists (select 1 from living_apartments where id = target_apartment_id)
$$;

do $$
begin
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\\_i\\_%' or p.proname like 'biz\\_i\\_%') and has_function_privilege('authenticated', p.oid, 'EXECUTE')
             and p.proname = 'fnd_i_known') then raise exception 'fnd_i_known is callable by clients'; end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fnd\\_%' or p.proname like 'biz\\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')) then raise exception 'a financial function is callable by anonymous users'; end if;
end $$;
commit;
`
}
main().catch((e) => { console.error(e.message); process.exit(1) })
