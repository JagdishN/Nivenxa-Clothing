/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Static safety gate for the production READ-ONLY assessment scripts. It is a second line of defence: the runner ALSO wraps the script in an explicit READ ONLY
// transaction that is always rolled back, so the database itself refuses any write. This gate refuses a script that is not exactly one SELECT-style statement,
// that contains a write/DDL/transaction-control/side-effect keyword, or that calls a function known to have side effects. Comments and string literals are
// stripped first so that words inside them do not trigger (or hide) anything.
const crypto = require('crypto')

const FORBIDDEN_WORDS = ['insert', 'update', 'delete', 'merge', 'drop', 'alter', 'create', 'truncate', 'grant', 'revoke', 'copy', 'call', 'do', 'execute', 'lock', 'vacuum', 'analyze', 'refresh', 'reindex', 'cluster', 'comment', 'set', 'reset', 'listen', 'notify', 'unlisten', 'discard', 'prepare', 'deallocate', 'begin', 'commit', 'rollback', 'savepoint', 'release', 'declare', 'fetch', 'load', 'import', 'security', 'checkpoint']
// Functions with side effects, or that read server files or reach other servers.
const FORBIDDEN_FUNCTIONS = ['nextval', 'setval', 'pg_advisory_lock', 'pg_advisory_xact_lock', 'pg_try_advisory_lock', 'pg_try_advisory_xact_lock', 'pg_terminate_backend', 'pg_cancel_backend', 'pg_reload_conf', 'pg_sleep', 'set_config', 'pg_read_file', 'pg_read_binary_file', 'pg_ls_dir', 'lo_import', 'lo_export', 'lo_unlink', 'dblink', 'dblink_exec', 'pg_notify', 'pg_switch_wal', 'pg_create_restore_point', 'pg_logical_emit_message', 'pg_stat_reset', 'pg_stat_statements_reset', 'txid_current', 'pg_current_xact_id', 'gen_random_uuid_unsafe']

function stripCommentsAndStrings(sql) {
  let s = sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ')
  s = s.replace(/'(?:[^']|'')*'/g, "''") // string literals
  s = s.replace(/"(?:[^"]|"")*"/g, '""') // quoted identifiers
  return s
}

/** Returns { ok, problems[], functions[] } and never throws. */
function checkReadOnlyScript(sql) {
  const problems = []
  const clean = stripCommentsAndStrings(sql)
  const body = clean.trim().replace(/;\s*$/, '')
  if (body.includes(';')) problems.push('more than one statement (a semicolon appears before the end)')
  if (!/^(with|select)\b/i.test(body)) problems.push('the statement does not start with WITH or SELECT')
  const words = clean.toLowerCase().match(/[a-z_][a-z0-9_]*/g) || []
  const wordSet = new Set(words)
  for (const w of FORBIDDEN_WORDS) {
    // 'set' / 'do' / 'security' / 'comment' / 'release' / 'load' / 'import' / 'fetch' / 'declare' are only a problem as statements; none of the assessment scripts use them as words at all
    if (wordSet.has(w)) problems.push(`forbidden keyword: ${w}`)
  }
  const calls = [...clean.matchAll(/([a-zA-Z_][a-zA-Z0-9_.]*)\s*\(/g)].map((m) => m[1].toLowerCase().replace(/^.*\./, ''))
  const functions = [...new Set(calls)].filter((f) => !['select', 'with', 'from', 'where', 'on', 'and', 'or', 'in', 'not', 'exists', 'case', 'when', 'then', 'else', 'end', 'as', 'values', 'over', 'filter', 'by', 'group', 'order', 'having', 'union', 'all', 'join', 'left', 'inner', 'any', 'distinct', 'lateral', 'is', 'between', 'like', 'limit'].includes(f))
  for (const f of functions) if (FORBIDDEN_FUNCTIONS.includes(f)) problems.push(`forbidden function: ${f}()`)
  return { ok: problems.length === 0, problems, functions: functions.sort() }
}

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex')
module.exports = { checkReadOnlyScript, sha256, FORBIDDEN_WORDS, FORBIDDEN_FUNCTIONS }
