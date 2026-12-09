/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS test helper */
// LOCAL TEST HELPER: a minimal stand-in for the caller's Supabase client that runs each call on REAL local PostgreSQL as the role `authenticated` with the caller's user id
// (exactly the identity PostgREST would set), in its own transaction. It supports only what the finance handlers use: rpc(fn, namedArgs) and from(view).select().eq().limit().
// This lets the real API handler code and the real proposed SQL run together. It is NOT Supabase/PostgREST and proves nothing about them.
const fs = require('fs'), path = require('path')
const { Client, types } = require('pg')
// PostgREST returns dates as 'YYYY-MM-DD' strings: match that so handler tests see the same shapes as the real API
types.setTypeParser(1082, (v) => v)
const repo = path.resolve(__dirname, '..', '..', '..')
const MIGRATIONS = ['20261210100000_living_foundation_identity_regional_ledger.sql', '20261211100000_living_identity_workflows.sql', '20261212100000_living_business_expenses_maintenance_payments.sql', '20261213100000_living_payment_allocation_and_water.sql', '20261214100000_living_readiness_checks.sql']
const APPROVAL = '20261216100000_living_expense_approval_policy.sql'
const ENTRY = '20261217100000_living_expense_entry_documents_corrections.sql'
const WATER6 = '20261215100000_living_water_extensions.sql'
const CYCLE = '20261218100000_living_expense_cycle_selection.sql'
const POLICY = '20261219100000_living_maintenance_policies.sql'
const REPORT = '20261220100000_living_period_financial_report.sql'
const FACILITIES = '20261221100000_living_facilities_services.sql'
const TIMING = '20261222100000_living_billing_timing.sql'
const RESPONSIBILITY = '20261223100000_living_responsibility_and_funding.sql'
const COMPLETION = '20261224100000_living_billing_timing_completion.sql'
const LIFECYCLE = '20261225100000_living_approval_lifecycle.sql'
const REALLOC = '20261226100000_living_reallocation_ledger.sql'
const BUDGET = '20261227100000_living_budget_maintenance.sql'
const WATERCFG = '20261227200000_living_water_configuration_impact.sql'
const urlFor = (base, db) => { const u = new URL(base); u.pathname = '/' + db; return u.toString() }
const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error('bad identifier'); return s }

async function createDb(base, name) {
  const a = new Client({ connectionString: base }); await a.connect()
  await a.query(`drop database if exists ${ident(name)} with (force)`); await a.query(`create database ${name} template nivenxa_baseline_production encoding 'UTF8'`); await a.end()
  const c = new Client({ connectionString: urlFor(base, name) }); await c.connect(); await c.query(`set timezone = 'UTC'`); return c
}
async function run(c, user, fn, commit) {
  await c.query('begin'); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user])
  try { const r = await fn(); await c.query(commit ? 'commit' : 'rollback'); return r } catch (e) { await c.query('rollback'); throw e }
}
function callerClient(c, user) {
  return {
    async rpc(fn, args) {
      const keys = Object.keys(args || {}), vals = keys.map((k) => (Array.isArray(args[k]) && args[k].some((x) => x && typeof x === 'object') ? JSON.stringify(args[k]) : args[k]))
      try { const r = await run(c, user, () => c.query(`select public.${ident(fn)}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(', ')}) as r`, vals), true); return { data: r.rows[0].r, error: null } }
      catch (e) { return { data: null, error: { code: e.code, message: e.message } } }
    },
    from(view) {
      const filters = []; let lim = 1000, off = 0, ord = ''
      const b = { select: () => b, limit: (n) => { lim = n; return b }, order: (col) => { ord = ` order by ${ident(col)}`; return b }, range: (from, to) => { off = Number(from); lim = Number(to) - Number(from) + 1; return b }, eq: (col, v) => { filters.push([ident(col), v]); return b },
        then(res, rej) { return run(c, user, () => c.query(`select * from public.${ident(view)} ${filters.length ? 'where ' + filters.map(([k], i) => `${k} = $${i + 1}`).join(' and ') : ''}${ord} limit ${Number(lim)} offset ${Number(off)}`, filters.map(([, v]) => v)), false)
          .then((r) => ({ data: r.rows, error: null }), (e) => ({ data: null, error: { code: e.code, message: e.message } })).then(res, rej) } }
      return b
    },
  }
}
module.exports = { APPROVAL, ENTRY, WATER6, CYCLE, POLICY, REPORT, FACILITIES, TIMING, RESPONSIBILITY, COMPLETION, LIFECYCLE, REALLOC, BUDGET, WATERCFG, MIGRATIONS, createDb, callerClient, run, repo, readMigration: (f) => fs.readFileSync(path.join(repo, 'supabase', 'proposed', f), 'utf8') }
