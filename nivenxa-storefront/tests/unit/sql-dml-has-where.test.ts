import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// R55-C1 (18 Dec 2026): hosted Supabase loads pg-safeupdate for API sessions, which refuses an UPDATE or DELETE without a WHERE clause
// ("DELETE requires a WHERE clause", 21000). Local PostgreSQL does not have it, so every local suite passed while package 7l's
// "delete from pg_temp.claim_match;" stopped every resident claim from being submitted on hosted staging. This check fails on any such
// statement in a SQL file, so the gap between local and hosted databases cannot hide it again.
const dirs = ['supabase/proposed', 'supabase/migrations']
// statements that were corrected by a later package stay in the earlier file (history is never rewritten); each one is listed with its correction
const CORRECTED: Record<string, string> = {
  '20261231999700_living_resident_expense_claims.sql: delete from pg_temp.claim_match': 'r55c1-claim-detect-safeupdate.sql',
  // the reverse of R55-C1 restores the 7l body on purpose
  'r55c1-reverse.sql: delete from pg_temp.claim_match': 'deliberate (reverse script)',
}

/** UPDATE and DELETE statements with no WHERE clause, after removing comments and string literals (whose ; would end a statement early). */
export function dmlWithoutWhere(sql: string): string[] {
  // one pass, left to right: line and block comments are dropped, string literals emptied; dollar quotes only delimit function bodies, which are checked
  // like any other text (an apostrophe in a comment must not open a string, nor a "--" in a string start a comment)
  let s = ''
  for (let i = 0; i < sql.length; ) {
    if (sql.startsWith('--', i)) { const e = sql.indexOf('\n', i); i = e < 0 ? sql.length : e; continue }
    if (sql.startsWith('/*', i)) { const e = sql.indexOf('*/', i + 2); i = e < 0 ? sql.length : e + 2; continue }
    if (sql[i] === "'") { let j = i + 1; while (j < sql.length && !(sql[j] === "'" && sql[j + 1] !== "'")) j += sql[j] === "'" ? 2 : 1; s += "''"; i = j + 1; continue }
    const dq = /^\$[a-z0-9_]*\$/i.exec(sql.slice(i, i + 40)); if (dq) { s += ' '; i += dq[0].length; continue }
    s += sql[i]; i++
  }
  const out: string[] = []
  for (const m of s.matchAll(/\b(delete\s+from|update)\s+([a-z_."0-9]+)([\s\S]*?);/gi)) {
    const rest = m[3]
    if (/^\s*(on|of)\b/i.test(rest)) continue // "before update on t", "update of col"
    if (m[1].toLowerCase() === 'update' && !/\bset\b/i.test(rest)) continue // grant update, for update, etc.
    if (/\bwhere\b/i.test(rest)) continue
    out.push(`${m[1].toLowerCase().replace(/\s+/, ' ')} ${m[2]}`)
  }
  return out
}

test('the detector finds a DELETE without WHERE and accepts one with WHERE', () => {
  assert.deepEqual(dmlWithoutWhere("create function f() returns void language plpgsql as $$ begin delete from pg_temp.t; end $$;"), ['delete from pg_temp.t'])
  assert.deepEqual(dmlWithoutWhere("create function f() returns void language plpgsql as $$ begin delete from pg_temp.t where true; end $$;"), [])
  assert.deepEqual(dmlWithoutWhere("update public.x set note = 'a; b' where id = 1;"), [])
  assert.deepEqual(dmlWithoutWhere("update public.x set note = 1;"), ['update public.x'])
  assert.deepEqual(dmlWithoutWhere('create trigger t before update on public.x for each row execute function f();'), [])
  // an apostrophe in a comment must not hide what follows (the first version of this check missed 7l this way)
  assert.deepEqual(dmlWithoutWhere("-- the claimant's receipt\ncreate function f() returns void language plpgsql as $$ begin delete from pg_temp.t; end $$;"), ['delete from pg_temp.t'])
})

test('no SQL package updates or deletes without a WHERE clause (refused by pg-safeupdate on hosted Supabase)', () => {
  const offenders: string[] = []
  for (const d of dirs) {
    for (const f of readdirSync(join(process.cwd(), d)).filter((n) => n.endsWith('.sql'))) {
      for (const st of dmlWithoutWhere(readFileSync(join(process.cwd(), d, f), 'utf8'))) {
        const key = `${f}: ${st}`
        if (!CORRECTED[key]) offenders.push(key)
      }
    }
  }
  assert.deepEqual(offenders, [], 'UPDATE or DELETE without WHERE (add a WHERE clause; "where true" is accepted):\n' + offenders.join('\n'))
})
