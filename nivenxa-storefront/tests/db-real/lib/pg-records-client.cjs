/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS test helper */
// LOCAL TEST HELPER: the part of the Supabase client that the earlier-records code (src/lib/living/queries.ts) uses, running every request on REAL local PostgreSQL as the role `authenticated` with the
// caller's user id, each in its own transaction: row-level security, triggers and refusals are the real ones. It is NOT Supabase/PostgREST and proves nothing about them.
const { types } = require('pg')
const { run } = require('./pg-caller-client.cjs')
for (const t of [1700, 20, 701]) types.setTypeParser(t, Number)      // PostgREST sends numbers as JSON numbers
types.setTypeParser(1184, (v) => new Date(v).toISOString())
const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error('not supported by the test client: ' + s); return s }
const val = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v)
const fail = (e) => ({ data: null, error: { code: e.code, message: e.message }, count: null })
function recordsClient(c, user) {
  return {
    async rpc(fn, args = {}) {
      const keys = Object.keys(args)
      try { const r = await run(c, user, () => c.query(`select public.${ident(fn)}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => val(args[k]))), true); return { data: r.rows[0].r, error: null } } catch (e) { return fail(e) }
    },
    from(table) {
      ident(table); const w = [], p = [], ord = []; let op = 'select', values, o = {}, cols = null, count = false, head = false, one = false, lim = null, off = 0
      const add = (v) => { p.push(val(v)); return '$' + p.length }
      const cmp = (sql) => (k, v) => { w.push(`${ident(k)} ${sql} ${add(v)}`); return b }
      const write = (name) => (v, opts) => { op = name; values = v; o = opts || {}; return b }
      const b = {
        select: (s, x) => { cols = s || '*'; if (x && x.count) count = true; if (x && x.head) head = true; return b },
        eq: cmp('='), neq: cmp('<>'), lt: cmp('<'), lte: cmp('<='), gt: cmp('>'), gte: cmp('>='),
        is: (k) => { w.push(`${ident(k)} is null`); return b }, not: (k) => { w.push(`${ident(k)} is not null`); return b },
        in: (k, vs) => { w.push(`${ident(k)}::text in (${vs.length ? vs.map(add).join(', ') : 'null'})`); return b },
        order: (k, x) => { ord.push(`${ident(k)} ${x && x.ascending === false ? 'desc' : 'asc'}`); return b },
        limit: (n) => { lim = n; return b }, range: (a, z) => { off = a; lim = z - a + 1; return b }, maybeSingle: () => { one = true; return b },
        insert: write('insert'), upsert: write('upsert'), update: write('update'), delete: write('delete'),
        async go() {
          // the one related record that is asked for with its owner: the billing period of a statement
          const rel = /, (\w+):living_maintenance_months\(\*\)$/.exec(cols || ''); if (rel) cols = cols.slice(0, rel.index)
          const list = cols && cols !== '*' ? cols.split(',').map((x) => ident(x.trim())).join(', ') : '*', back = cols ? ' returning ' + list : '', where = w.length ? ' where ' + w.join(' and ') : ''
          try {
            return await run(c, user, async () => {
              if (op === 'select') {
                const total = count ? (await c.query(`select count(*) n from public.${table}${where}`, p)).rows[0].n : null
                if (head) return { data: null, error: null, count: total }
                const r = await c.query(`select ${list} from public.${table}${where}${ord.length ? ' order by ' + ord.join(', ') : ''}${lim !== null ? ' limit ' + Number(lim) : ''} offset ${Number(off)}`, p)
                if (rel) for (const row of r.rows) row[rel[1]] = (await c.query('select * from public.living_maintenance_months where id = $1', [row.maintenance_month_id])).rows[0] ?? null
                return { data: one ? (r.rows[0] ?? null) : r.rows, error: null, count: total }
              }
              let r
              if (op === 'delete') r = await c.query(`delete from public.${table}${where}${back}`, p)
              else if (op === 'update') { const set = Object.keys(values).map((k) => `${ident(k)} = ${add(values[k])}`).join(', '); r = await c.query(`update public.${table} set ${set}${where}${back}`, p) }
              else {
                const rows = Array.isArray(values) ? values : [values], keys = Object.keys(rows[0])
                const sql = rows.map((x) => `(${keys.map((k) => add(x[k])).join(', ')})`).join(', ')
                const conflict = op === 'upsert' ? ` on conflict (${o.onConflict.split(',').map((x) => ident(x.trim())).join(', ')}) do ${o.ignoreDuplicates ? 'nothing' : 'update set ' + keys.map((k) => `${ident(k)} = excluded.${ident(k)}`).join(', ')}` : ''
                r = await c.query(`insert into public.${table} (${keys.map(ident).join(', ')}) values ${sql}${conflict}${back}`, p)
              }
              return { data: cols ? r.rows : null, error: null, count: null }
            }, true)
          } catch (e) { return fail(e) }
        },
        then: (res, rej) => queue(c, () => b.go()).then(res, rej),
      }
      return b
    },
  }
}
// the code asks for several things at once; one connection can only hold one transaction at a time
const tails = new WeakMap()
function queue(c, fn) { const next = (tails.get(c) || Promise.resolve()).then(fn, fn); tails.set(c, next.catch(() => undefined)); return next }
module.exports = { recordsClient: (c, user) => { const r = recordsClient(c, user); return { from: r.from, rpc: (fn, args) => queue(c, () => r.rpc(fn, args)) } } }
