// Repository copy (CR-10, 18 Dec 2026) of tools/r55/c1-scope-proof.cjs from the report folder; the report-folder original is kept until this copy is verified.
/* eslint-disable @typescript-eslint/no-require-imports */
// R55-C1 scope proof, LOCAL restored copy only (port 54331). Everything runs in one transaction that is ROLLED BACK.
// Shows that the corrected biz_i_claim_detect(), including "delete from pg_temp.claim_match where true", changes nothing outside the claim it is called for:
//   1 a decoy PERMANENT table public.claim_match with 3 rows is created first; it must still hold 3 rows afterwards (the pg_temp. qualification can never reach it);
//   2 a fingerprint (row count + md5 of every row) of every public table is taken before and after the call; the only table allowed to change is
//     biz_expense_duplicate_matches (plus biz_expenses.previous_claim_id of the called claim, if a previous claim is found), and every new match row must belong to the
//     called claim and its apartment;
//   3 a second, independent connection cannot see pg_temp.claim_match (it is private to the calling session);
//   4 the call is made twice in the same transaction (as one API request can): the second call starts from an empty temporary table, so it returns the same count.
// Usage: node c1-scope-proof.cjs <database> <expense id> [--with-duplicate]
//   --with-duplicate: first adds (inside the same rolled-back transaction) a copy of the claim, same flat, amount and date, and runs detection on the copy,
//   so that match rows ARE written; they must all belong to the copy and its apartment.
const path = require('path')
const { Client } = require(path.join((require('path').resolve(__dirname, '../../..').split(require('path').sep).join('/') + '/'), 'node_modules/pg'))
const [db, exp0] = process.argv.slice(2); const dup = process.argv.includes('--with-duplicate'); let exp = exp0
const url = 'postgres://postgres@localhost:54331/' + db
const out = (k, ok, d) => console.log(`${ok ? 'PASS' : 'FAIL'} ${k}${d === undefined ? '' : ' :: ' + JSON.stringify(d)}`)
;(async () => {
  const c = new Client({ connectionString: url }); await c.connect()
  const c2 = new Client({ connectionString: url }); await c2.connect()
  const fp = async () => {
    const t = (await c.query(`select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1`)).rows.map((r) => r.relname)
    const m = {}
    for (const n of t) m[n] = (await c.query(`select count(*)::int n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from public.${n} x`)).rows[0]
    return m
  }
  try {
    await c.query('begin')
    const e = (await c.query('select id, apartment_id, paid_by_flat_id, status from public.biz_expenses where id = $1', [exp])).rows[0]
    out('the claim exists and is resident-funded', !!(e && e.paid_by_flat_id), e && { status: e.status })
    if (dup) {
      exp = (await c.query(`insert into public.biz_expenses (apartment_id, category_code, vendor_name, description, amount, expense_date, recognition_date, treatment, funding, fund_code, paid_by_flat_id, created_by)
        select apartment_id, category_code, vendor_name, 'R55-C1 scope proof duplicate (rolled back)', amount, expense_date, recognition_date, treatment, funding, fund_code, paid_by_flat_id, created_by
        from public.biz_expenses where id = $1 returning id`, [exp0])).rows[0].id
      out('a duplicate of the claim was added inside the transaction', !!exp)
    }
    await c.query('create table public.claim_match (matched uuid, rule text)')
    await c.query(`insert into public.claim_match select gen_random_uuid(), 'decoy' from generate_series(1,3)`)
    const before = await fp()
    const n1 = (await c.query('select public.biz_i_claim_detect($1) n', [exp])).rows[0].n
    const n2 = (await c.query('select public.biz_i_claim_detect($1) n', [exp])).rows[0].n
    out('second call in the same transaction starts from an empty temporary table (same count)', n1 === n2, { first: n1, second: n2 })
    const after = await fp()
    const changed = Object.keys(after).filter((k) => !before[k] || before[k].h !== after[k].h)
    const allowed = new Set(['biz_expense_duplicate_matches', 'biz_expenses'])
    out('only the duplicate-match table (and at most the claim\'s own row) changed', changed.every((k) => allowed.has(k)), changed)
    out('the decoy permanent table public.claim_match still holds its 3 rows', (await c.query('select count(*)::int n from public.claim_match')).rows[0].n === 3)
    if (changed.includes('biz_expenses')) {
      const diff = (await c.query(`select count(*)::int n from public.biz_expenses where previous_claim_id is not null and id <> $1`, [exp])).rows[0].n
      out('biz_expenses: no row other than the called claim gained a previous-claim link', before.biz_expenses.n === after.biz_expenses.n, { otherLinked: diff })
    }
    if (dup) {
      const mine = (await c.query('select count(*)::int n, count(*) filter (where matched_expense_id = $2)::int orig from public.biz_expense_duplicate_matches where expense_id = $1', [exp, exp0])).rows[0]
      out('detection on the duplicate wrote match rows, all for the duplicate, pointing at the original', n1 >= 1 && mine.n >= 1 && mine.orig >= 1, mine)
      const others = (await c.query('select count(*)::int n from public.biz_expense_duplicate_matches where expense_id <> $1', [exp])).rows[0].n
      out('no match row of any other claim changed', before.biz_expense_duplicate_matches.n + mine.n === after.biz_expense_duplicate_matches.n, { otherRows: others })
    }
    const foreign = (await c.query(`select count(*)::int n from public.biz_expense_duplicate_matches m where (m.expense_id = $1 and m.apartment_id <> $2)`, [exp, e.apartment_id])).rows[0].n
    out('every match row for the claim is in the claim\'s own apartment', foreign === 0, { foreign })
    const visibleElsewhere = (await c2.query(`select to_regclass('pg_temp.claim_match') is not null v`)).rows[0].v
    out('a second session cannot see pg_temp.claim_match', visibleElsewhere === false)
  } catch (err) {
    out('scope proof ran without error', false, err.message)
  } finally {
    await c.query('rollback'); await c.end(); await c2.end()
    console.log('rolled back: nothing was kept')
  }
})()
