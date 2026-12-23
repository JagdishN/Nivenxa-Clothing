/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Takes a verified, ONLINE, read-only backup of the database behind port 3100 (nivenxa_synthetic_ui, cluster on localhost:54317), kept apart from the port-3102 acceptance backups.
// It never writes to that database, never stops or moves its cluster or server, and never touches the live data directory except to read it. Only that one database is copied (the cluster also holds ~150 throwaway test databases).
//   node scripts/dev/backup-port-3100-database.cjs [label]
// Method: PostgreSQL's own base-backup API (pg_backup_start / pg_backup_stop; pg_dump is not installed), then the copy is recovered on a spare port and every table's row count and content hash is compared with the original.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { spawnSync } = require('child_process')
const { Client } = require('pg')
const OUT = process.env.UI3100_BACKUP_HOME || 'D:\\NIVENXA-Backups\\Living\\Port-3100', SHARED = 'D:\\NIVENXA-Backups\\Living\\Manual-Acceptance'
const BIN = path.join(SHARED, 'pg-runtime', 'bin', 'pg_ctl.exe'), PORT = 54317, SPARE = 54329, DB = 'nivenxa_synthetic_ui'
const pw = fs.readFileSync(path.join(SHARED, '.secret', 'pg-password.txt'), 'utf8').trim()
const withClient = async (port, db, fn, ro = true) => { const c = new Client({ host: 'localhost', port, user: 'postgres', password: pw, database: db, options: ro ? '-c default_transaction_read_only=on' : undefined }); await c.connect(); try { return await fn(c) } finally { await c.end() } }
const qi = (s) => '"' + s.replace(/"/g, '""') + '"'
async function fingerprint(c) {
  const out = {}
  for (const { s, t } of (await c.query(`select n.nspname s, c.relname t from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r','p') and n.nspname not in ('pg_catalog','information_schema') and n.nspname !~ '^pg_toast' order by 1, 2`)).rows) {
    const r = (await c.query(`select count(*)::int n, md5(coalesce(string_agg(md5(x::text), '' order by md5(x::text)), '')) h from ${qi(s)}.${qi(t)} x`)).rows[0]; out[`${s}.${t}`] = r.n + ':' + r.h
  }
  out['#objects'] = JSON.stringify((await c.query(`select (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public') fns, (select count(*)::int from pg_trigger where not tgisinternal) trg, (select count(*)::int from pg_policy) pol`)).rows[0])
  return out
}
const differs = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k])
const EMPTY = new Set(['pg_dynshmem', 'pg_notify', 'pg_serial', 'pg_snapshots', 'pg_stat_tmp', 'pg_subtrans', 'pg_replslot', 'pg_wal'])
function copy(src, dst, keep) {
  fs.mkdirSync(dst, { recursive: true })
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name)
    if (/^postmaster\.(pid|opts)$/.test(e.name)) continue
    if (EMPTY.has(e.name)) { fs.mkdirSync(d, { recursive: true }); continue }
    if (e.name === 'base') { fs.mkdirSync(d); for (const b of fs.readdirSync(s)) if (keep.has(b)) fs.cpSync(path.join(s, b), path.join(d, b), { recursive: true, filter: (f) => !/pg_internal\.init$/.test(f) }); continue }
    fs.cpSync(s, d, { recursive: true, filter: (f) => !/pgsql_tmp|pg_internal\.init$|\.log$/.test(f) })
  }
}
;(async () => {
  const id = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15).replace('T', '-') + (process.argv[2] ? '-' + process.argv[2].replace(/[^\w-]/g, '') : '')
  const dest = path.join(OUT, id), data = path.join(dest, 'pgdata')
  if (fs.existsSync(dest)) throw new Error('exists: ' + dest)
  const src = await withClient(PORT, 'postgres', async (c) => ({ dir: (await c.query('show data_directory')).rows[0].data_directory, keep: new Set((await c.query(`select oid::text o from pg_database where datname in ('template0','template1','postgres',$1)`, [DB])).rows.map((r) => r.o)), v: (await c.query('show server_version')).rows[0].server_version }))
  if (src.keep.size !== 4) throw new Error('database ' + DB + ' not found on ' + PORT)
  console.log('reading from', src.dir)
  const before = await withClient(PORT, DB, fingerprint)
  await withClient(PORT, 'postgres', async (c) => {
    await c.query(`select pg_backup_start($1, true)`, ['port-3100-backup']); let l
    try { copy(src.dir, data, src.keep) } finally { l = (await c.query('select labelfile, spcmapfile from pg_backup_stop(false)')).rows[0] }
    fs.writeFileSync(path.join(data, 'backup_label'), l.labelfile); if (l.spcmapfile) fs.writeFileSync(path.join(data, 'tablespace_map'), l.spcmapfile)
    fs.cpSync(path.join(src.dir, 'pg_wal'), path.join(data, 'pg_wal'), { recursive: true })
  }, false)
  const after = await withClient(PORT, DB, fingerprint), moved = differs(before, after)
  const tmp = path.join(OUT, 'verify-tmp-' + id); fs.cpSync(data, tmp, { recursive: true })
  const log = path.join(OUT, 'verify-' + id + '.log'), fd = fs.openSync(log, 'w')
  const r = spawnSync(BIN, ['start', '-D', tmp, '-o', `-p ${SPARE} -c listen_addresses=localhost -c shared_buffers=32MB`, '-w', '-t', '180'], { windowsHide: true, stdio: ['ignore', fd, fd] }); fs.closeSync(fd)
  let bad
  try { if (r.status !== 0) throw new Error('the copy did not recover; see ' + log); bad = differs(await withClient(SPARE, DB, fingerprint), after).filter((k) => !moved.includes(k)) }
  finally { spawnSync(BIN, ['stop', '-D', tmp, '-m', 'fast', '-w', '-t', '120'], { windowsHide: true, stdio: 'ignore' }); fs.rmSync(tmp, { recursive: true, force: true }) }
  const files = {}; let size = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { const b = fs.readFileSync(p); size += b.length; files[path.relative(data, p).replace(/\\/g, '/')] = crypto.createHash('sha256').update(b).digest('hex') } } }; walk(data)
  const rows = Object.entries(after).filter(([k]) => k[0] !== '#').reduce((a, [, v]) => a + Number(v.split(':')[0]), 0)
  fs.writeFileSync(path.join(dest, 'files.sha256.json'), JSON.stringify(files, null, 1))
  fs.writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify({ id, database: DB, source: src.dir, serverVersion: src.v, takenAt: new Date().toISOString(), sizeBytes: size, rows, changedDuringBackup: moved, mismatched: bad, ok: !bad.length, tables: after }, null, 1))
  console.log(`${bad.length ? 'NOT VERIFIED' : 'BACKUP VERIFIED'} ${dest}: ${Object.keys(after).length - 1} tables, ${rows} rows, ${(size / 1048576).toFixed(0)} MB; changed while running: ${moved.length}; mismatched: ${bad.length}`)
  process.exit(bad.length ? 2 : 0)
})().catch((e) => { console.error('ERROR: ' + e.message); process.exit(1) })
