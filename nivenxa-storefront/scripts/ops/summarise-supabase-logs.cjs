/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Summarises exported Supabase log files (JSON) WITHOUT printing or storing anything sensitive.
//   node scripts/ops/summarise-supabase-logs.cjs <file.json> [more files] [--out summary.json] [--watch table1,table2,...]
// What it prints: time span, counts by HTTP method, status and role (from the request's JWT claim, never the token), counts of requests
// to the watched tables/functions, and the requests that matter for the D1 exposure (writes by the anon role, calls to the rate-limit
// function, reads of the protected tables). Client addresses are only COUNTED (distinct values, via a one-way hash with a random per-run
// salt); no IP address, user agent, token, key, email or request body is ever printed or written to the summary.
// It reads the files with a streaming-free JSON parse: for very large exports split the file first.
const fs = require('fs'), crypto = require('crypto')
const WATCH_DEFAULT = ['chess_profiles', 'chess_ai_rate_limits', 'puzzles', 'chess_ai_rate_limit_increment', 'chess_ai_requests', 'chess_profile_classification_log']

function* walk(node, depth = 0) {
  if (depth > 12 || node === null || typeof node !== 'object') return
  yield node
  for (const v of Array.isArray(node) ? node : Object.values(node)) yield* walk(v, depth + 1)
}
const first = (rec, keys) => { for (const n of walk(rec)) for (const k of keys) if (typeof n[k] === 'string' || typeof n[k] === 'number') return n[k]; return null }

function decodeRole(rec) {
  // Prefer a decoded payload's role claim; fall back to a plain "role" string next to a "payload" or in sb.jwt structures.
  for (const n of walk(rec)) {
    if (n && typeof n === 'object' && n.payload && typeof n.payload === 'object') {
      for (const p of walk(n.payload)) if (typeof p.role === 'string') return p.role
    }
  }
  for (const n of walk(rec)) if (typeof n.role === 'string' && ['anon', 'authenticated', 'service_role'].includes(n.role)) return n.role
  return 'unknown'
}

function summarise(rows, watch = WATCH_DEFAULT) {
  const salt = crypto.randomBytes(8).toString('hex')
  const hash = (v) => crypto.createHash('sha256').update(salt + String(v)).digest('hex').slice(0, 8)
  const out = { rows: 0, first: null, last: null, byMethod: {}, byStatus: {}, byRole: {}, watched: {}, flagged: [], distinctClients: 0 }
  const clients = new Set()
  const flagged = {}
  for (const rec of rows) {
    out.rows++
    const method = String(first(rec, ['method']) || '').toUpperCase()
    const path = String(first(rec, ['path', 'url']) || '')
    const status = first(rec, ['status_code', 'status'])
    const role = decodeRole(rec)
    const ts = first(rec, ['timestamp', 'time']) 
    if (ts !== null) { const t = typeof ts === 'number' ? (ts > 1e14 ? ts / 1000 : ts) : Date.parse(ts); if (Number.isFinite(t)) { if (out.first === null || t < out.first) out.first = t; if (out.last === null || t > out.last) out.last = t } }
    const ip = first(rec, ['cf_connecting_ip', 'x_real_ip', 'x_forwarded_for', 'client_ip', 'remote_addr'])
    if (ip) clients.add(hash(String(ip).split(',')[0].trim()))
    if (method) out.byMethod[method] = (out.byMethod[method] || 0) + 1
    if (status !== null) out.byStatus[status] = (out.byStatus[status] || 0) + 1
    out.byRole[role] = (out.byRole[role] || 0) + 1
    const target = watch.find((w) => path.includes('/' + w) || path.includes(w + '?') || path.endsWith(w))
    if (target) {
      const k = `${method || '?'} ${target} role=${role} status=${status}`
      out.watched[k] = (out.watched[k] || 0) + 1
      const isWrite = method && !['GET', 'HEAD', 'OPTIONS'].includes(method)
      const isRpc = /\/rpc\//.test(path)
      if ((isWrite || isRpc) && role !== 'service_role') flagged[k] = (flagged[k] || 0) + 1
    }
  }
  out.distinctClients = clients.size
  out.flagged = Object.entries(flagged).map(([k, n]) => ({ request: k, count: n }))
  out.first = out.first === null ? null : new Date(out.first).toISOString()
  out.last = out.last === null ? null : new Date(out.last).toISOString()
  return out
}

function loadRows(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (Array.isArray(j)) return j
  for (const k of ['result', 'results', 'rows', 'data', 'logs']) if (Array.isArray(j[k])) return j[k]
  return [j]
}

module.exports = { summarise, loadRows, WATCH_DEFAULT }

if (require.main === module) {
  const args = process.argv.slice(2)
  const files = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out' && args[i - 1] !== '--watch')
  const outFile = args.includes('--out') ? args[args.indexOf('--out') + 1] : null
  const watch = args.includes('--watch') ? args[args.indexOf('--watch') + 1].split(',') : WATCH_DEFAULT
  if (!files.length) { console.error('usage: node scripts/ops/summarise-supabase-logs.cjs <file.json>... [--out summary.json] [--watch a,b]'); process.exit(2) }
  const result = {}
  for (const f of files) { try { result[require('path').basename(f)] = summarise(loadRows(f), watch) } catch (e) { result[require('path').basename(f)] = { error: 'could not read as JSON: ' + e.message.slice(0, 80) } } }
  const text = JSON.stringify(result, null, 2)
  console.log(text)
  if (outFile) fs.writeFileSync(outFile, text)
}
