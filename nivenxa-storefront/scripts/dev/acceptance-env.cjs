/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Runs and protects the MANUAL ACCEPTANCE environment: its own local PostgreSQL cluster (durable storage, NOT the session scratchpad), the database nivenxa_synthetic_accept, and the port-3102 server.
//   node scripts/dev/acceptance-env.cjs <command>
//     status            what is running, the database size, the latest backup
//     start             start the database cluster (if stopped), then the 3102 server (if stopped). It NEVER seeds or resets anything.
//     stop              stop the 3102 server, then the database cluster (fast, clean shutdown)
//     start-db | stop-db | start-app | stop-app
//     backup [label]    ONLINE physical backup (no downtime) into backups/<stamp>/ + a verification: the copy is recovered on a spare port and every table's row count and content hash is compared
//     verify <stamp>    re-verify an existing backup (file hashes, then recover a clone and fingerprint it)
//     list              the backups taken so far
//     restore <stamp>   ONLY while the database is stopped: the current data directory is renamed (never deleted) and the backup is copied in its place
// Everything lives under ACCEPT_HOME (default D:\NIVENXA-Backups\Living\Manual-Acceptance), completely separate from staging and production. Local only: the cluster listens on localhost.
// pg_dump is not installed on this machine and installing tooling is not allowed, so the backup uses PostgreSQL's own low-level backup API (pg_backup_start / pg_backup_stop), which gives an exact, restorable physical copy.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto')
const { spawnSync, spawn } = require('child_process')
const { Client } = require('pg')

const HOME = process.env.ACCEPT_HOME || 'D:\\NIVENXA-Backups\\Living\\Manual-Acceptance'
const RUNTIME = path.join(HOME, 'pg-runtime'), BIN = path.join(RUNTIME, 'bin'), DATA = path.join(HOME, 'pgdata'), BACKUPS = path.join(HOME, 'backups'), LOGS = path.join(HOME, 'logs')
const PWFILE = path.join(HOME, '.secret', 'pg-password.txt')
const PORT = 54318, SPARE = 54319, APP_PORT = 3102, DBNAME = 'nivenxa_synthetic_accept'
const REPO = path.resolve(__dirname, '..', '..')
const exe = (n) => path.join(BIN, n + '.exe')
// The server process inherits pg_ctl's output pipes, so output of `start` is sent to a file (never a pipe), or spawnSync would wait for the server to exit.
const sh = (cmd, args, o = {}) => spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, ...o })
const shStart = (args) => { const out = path.join(LOGS, 'pg-ctl-out.txt'); fs.mkdirSync(LOGS, { recursive: true }); const fd = fs.openSync(out, 'w'); const r = spawnSync(exe('pg_ctl'), args, { windowsHide: true, stdio: ['ignore', fd, fd] }); fs.closeSync(fd); return { status: r.status, stdout: fs.readFileSync(out, 'utf8'), stderr: '' } }
const password = () => fs.readFileSync(PWFILE, 'utf8').trim()
const url = (port, db = 'postgres') => `postgres://postgres:${encodeURIComponent(password())}@localhost:${port}/${db}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')
const fail = (m) => { console.error('ERROR: ' + m); process.exit(1) }

function dbRunning(dataDir = DATA) { return sh(exe('pg_ctl'), ['status', '-D', dataDir]).status === 0 }
function appPid() { const r = sh('powershell', ['-NoProfile', '-Command', `(Get-NetTCPConnection -LocalPort ${APP_PORT} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`]); return Number(String(r.stdout).trim()) || 0 }

function startDb(dataDir = DATA, port = PORT) {
  if (dbRunning(dataDir)) { console.log('database cluster already running'); return }
  fs.mkdirSync(LOGS, { recursive: true })
  const r = shStart(['start', '-D', dataDir, '-o', `-p ${port}`, '-l', path.join(LOGS, 'pg.log'), '-w', '-t', '180'])
  if (r.status !== 0) fail('the database cluster did not start: ' + (r.stderr || r.stdout))
  console.log(`database cluster running on localhost:${port}`)
}
function stopDb(dataDir = DATA) {
  if (!dbRunning(dataDir)) { console.log('database cluster already stopped'); return }
  const r = sh(exe('pg_ctl'), ['stop', '-D', dataDir, '-m', 'fast', '-w', '-t', '180'])
  if (r.status !== 0) fail('the database cluster did not stop cleanly: ' + (r.stderr || r.stdout))
  console.log('database cluster stopped (clean shutdown)')
}
function startApp() {
  if (appPid()) { console.log(`server already running on ${APP_PORT}`); return }
  if (!dbRunning()) fail('start the database first (start-db)')
  fs.mkdirSync(LOGS, { recursive: true })
  const log = fs.openSync(path.join(LOGS, 'app-3102.log'), 'a')
  const child = spawn(process.execPath, ['scripts/dev/start-synthetic-server.cjs', '--port', String(APP_PORT), '--db', DBNAME], { cwd: REPO, detached: true, windowsHide: true, stdio: ['ignore', log, log], env: { ...process.env, NIVENXA_TEST_DATABASE_URL: url(PORT) } })
  child.unref(); console.log(`server starting on http://localhost:${APP_PORT} (log: ${path.join(LOGS, 'app-3102.log')}); it is ready when the log shows ROUTES-READY`)
}
function stopApp() {
  // only processes that belong to the 3102 server: its launcher, its Next.js process, and whatever listens on 3102
  const r = sh('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'start-synthetic-server\\.cjs.*--port 3102' -or $_.CommandLine -match 'next.*dev --webpack -p 3102' } | Select-Object -ExpandProperty ProcessId`])
  const ids = new Set(String(r.stdout).split(/\s+/).map(Number).filter(Boolean)); const l = appPid(); if (l) ids.add(l)
  if (!ids.size) { console.log('server not running'); return }
  for (const id of ids) sh('taskkill', ['/T', '/F', '/PID', String(id)])
  console.log(`server on ${APP_PORT} stopped`)
}

// ---------- fingerprint: every table's row count and a content hash ----------
async function fingerprint(c) {
  const t = await c.query(`select n.nspname s, c.relname t from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r','p') and n.nspname not in ('pg_catalog','information_schema') and n.nspname !~ '^pg_toast' order by 1, 2`)
  const out = {}
  for (const { s, t: tn } of t.rows) {
    const q = `"${s.replace(/"/g, '""')}"."${tn.replace(/"/g, '""')}"`
    const r = await c.query(`select count(*)::int n, md5(coalesce(string_agg(x::text, E'\\n' order by x::text), '')) h from ${q} x`)
    out[`${s}.${tn}`] = { rows: r.rows[0].n, hash: r.rows[0].h }
  }
  const objs = await c.query(`select (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public')::int fns, (select count(*) from pg_trigger where not tgisinternal)::int triggers, (select count(*) from pg_policy)::int policies`)
  return { tables: out, objects: objs.rows[0] }
}
const diff = (a, b) => { const bad = []; for (const k of new Set([...Object.keys(a.tables), ...Object.keys(b.tables)])) { const x = a.tables[k], y = b.tables[k]; if (!x || !y || x.rows !== y.rows || x.hash !== y.hash) bad.push(k) } return bad }
async function withClient(port, db, fn) { const c = new Client({ connectionString: url(port, db) }); await c.connect(); try { return await fn(c) } finally { await c.end() } }

// ---------- physical copy ----------
const SKIP_TOP = new Set(['postmaster.pid', 'postmaster.opts', 'pg_dynshmem', 'pg_notify', 'pg_serial', 'pg_snapshots', 'pg_stat_tmp', 'pg_subtrans', 'pg_replslot'])
function copyData(src, dst, { keepOids = null, wal = false } = {}) {
  fs.mkdirSync(dst, { recursive: true })
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (SKIP_TOP.has(e.name)) { if (e.isDirectory()) fs.mkdirSync(path.join(dst, e.name), { recursive: true }); continue }   // the folder must exist, empty
    if (e.name === 'pg_wal' && !wal) { fs.mkdirSync(path.join(dst, 'pg_wal'), { recursive: true }); continue }
    const s = path.join(src, e.name), d = path.join(dst, e.name)
    if (e.name === 'base' && keepOids) {
      fs.mkdirSync(d, { recursive: true })
      for (const b of fs.readdirSync(s, { withFileTypes: true })) { if (b.name === 'pgsql_tmp') continue; if (b.isDirectory() && !keepOids.has(b.name)) continue; fs.cpSync(path.join(s, b.name), path.join(d, b.name), { recursive: true, filter: (f) => !f.endsWith('pgsql_tmp') }) }
      continue
    }
    if (e.isDirectory()) fs.cpSync(s, d, { recursive: true, filter: (f) => !/pgsql_tmp|pg_internal\.init$/.test(f) })
    else fs.cpSync(s, d)
  }
}
const copyWal = (src, dst) => { const d = path.join(dst, 'pg_wal'); fs.mkdirSync(d, { recursive: true }); fs.cpSync(path.join(src, 'pg_wal'), d, { recursive: true }) }

// Online physical backup of the cluster at `port` (data directory `dataDir`) into `dest`.
async function onlineBackup(port, dataDir, dest, { keepOids = null } = {}) {
  const c = new Client({ connectionString: url(port) }); await c.connect()
  try {
    await c.query('select pg_backup_start($1, true)', ['nivenxa-acceptance'])
    let label
    try { copyData(dataDir, dest, { keepOids, wal: false }) } finally { label = (await c.query('select labelfile, spcmapfile from pg_backup_stop(true)')).rows[0] }
    fs.writeFileSync(path.join(dest, 'backup_label'), label.labelfile)
    if (label.spcmapfile) fs.writeFileSync(path.join(dest, 'tablespace_map'), label.spcmapfile)
    copyWal(dataDir, dest)
  } finally { await c.end() }
}

function fileHashes(dir) {
  const out = {}
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out[path.relative(dir, p).replace(/\\/g, '/')] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') } }
  walk(dir); return out
}
const dirSize = (d) => { let n = 0; const walk = (x) => { for (const e of fs.readdirSync(x, { withFileTypes: true })) { const p = path.join(x, e.name); if (e.isDirectory()) walk(p); else n += fs.statSync(p).size } }; walk(d); return n }

// Recover a throw-away clone of a backup on the spare port and fingerprint it.
async function recoverAndFingerprint(backupData, label) {
  const tmp = path.join(HOME, 'verify-tmp', label)
  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(path.dirname(tmp), { recursive: true })
  fs.cpSync(backupData, tmp, { recursive: true })
  const auto = path.join(tmp, 'postgresql.auto.conf'); fs.writeFileSync(auto, (fs.existsSync(auto) ? fs.readFileSync(auto, 'utf8') : '') + `\nport = ${SPARE}\n`)
  const r = shStart(['start', '-D', tmp, '-o', `-p ${SPARE}`, '-l', path.join(LOGS, 'pg-verify.log'), '-w', '-t', '180'])
  if (r.status !== 0) { fs.rmSync(tmp, { recursive: true, force: true }); throw new Error('the backup copy did not recover: ' + (r.stderr || r.stdout)) }
  try { return await withClient(SPARE, DBNAME, fingerprint) } finally { sh(exe('pg_ctl'), ['stop', '-D', tmp, '-m', 'fast', '-w', '-t', '120']); fs.rmSync(tmp, { recursive: true, force: true }) }
}

async function backup(label) {
  if (!dbRunning()) fail('the database cluster is not running (start-db)')
  const id = stamp() + (label ? '-' + label.replace(/[^a-z0-9_-]/gi, '').slice(0, 30) : '')
  const dest = path.join(BACKUPS, id), data = path.join(dest, 'pgdata')
  if (fs.existsSync(dest)) fail('backup folder exists: ' + dest)
  fs.mkdirSync(LOGS, { recursive: true })
  console.log('taking an online backup (no downtime) ...')
  const before = await withClient(PORT, DBNAME, fingerprint)
  await onlineBackup(PORT, DATA, data)
  const after = await withClient(PORT, DBNAME, fingerprint)
  const wrote = diff(before, after)
  console.log('files copied; verifying by recovering the copy on a spare port ...')
  const fp = await recoverAndFingerprint(data, id)
  const mismatches = diff(fp, after).filter((k) => !wrote.includes(k))
  const ok = mismatches.length === 0 && fp.objects.fns === after.objects.fns && fp.objects.triggers === after.objects.triggers && fp.objects.policies === after.objects.policies
  const manifest = { id, label: label || null, takenAt: new Date().toISOString(), database: DBNAME, serverVersion: fs.readFileSync(path.join(data, 'PG_VERSION'), 'utf8').trim(), sizeBytes: dirSize(data), tables: fp.tables, objects: fp.objects, tablesWrittenDuringBackup: wrote, verification: { recoveredOnSparePort: true, mismatchedTables: mismatches, ok } }
  fs.writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify(manifest, null, 2))
  fs.writeFileSync(path.join(dest, 'files.sha256.json'), JSON.stringify(fileHashes(data), null, 1))
  const rows = Object.values(fp.tables).reduce((a, t) => a + t.rows, 0)
  console.log(`${ok ? 'BACKUP VERIFIED' : 'BACKUP NOT VERIFIED'}: ${id}  (${Object.keys(fp.tables).length} tables, ${rows} rows, ${(manifest.sizeBytes / 1048576).toFixed(0)} MB)`)
  if (wrote.length) console.log(`note: ${wrote.length} table(s) changed while the backup ran (${wrote.slice(0, 5).join(', ')}); those were not compared row by row, the copy is still consistent`)
  if (!ok) { console.log('mismatched tables: ' + mismatches.join(', ')); process.exit(2) }
}

async function verify(id) {
  const dest = path.join(BACKUPS, id), data = path.join(dest, 'pgdata')
  if (!fs.existsSync(path.join(dest, 'manifest.json'))) fail('no such backup: ' + id)
  const m = JSON.parse(fs.readFileSync(path.join(dest, 'manifest.json'), 'utf8'))
  const want = JSON.parse(fs.readFileSync(path.join(dest, 'files.sha256.json'), 'utf8')), got = fileHashes(data)
  const badFiles = Object.keys(want).filter((k) => got[k] !== want[k]).concat(Object.keys(got).filter((k) => !(k in want)))
  console.log(badFiles.length ? `FILES CHANGED since the backup: ${badFiles.slice(0, 5).join(', ')}` : `files intact (${Object.keys(want).length} files, sha256)`)
  const fp = await recoverAndFingerprint(data, id + '-reverify')
  const bad = diff({ tables: m.tables }, fp)
  console.log(bad.length ? `RECOVERED COPY DIFFERS in: ${bad.join(', ')}` : `recovered copy matches the manifest (${Object.keys(m.tables).length} tables)`)
  if (bad.length || badFiles.length) process.exit(2)
}

function list() {
  if (!fs.existsSync(BACKUPS)) { console.log('no backups yet'); return }
  for (const id of fs.readdirSync(BACKUPS).sort()) { try { const m = JSON.parse(fs.readFileSync(path.join(BACKUPS, id, 'manifest.json'), 'utf8')); console.log(`${id}  ${(m.sizeBytes / 1048576).toFixed(0)} MB  ${m.verification.ok ? 'verified' : 'NOT VERIFIED'}  ${m.label || ''}`) } catch { console.log(id + '  (no manifest)') } }
}

function restore(id) {
  if (dbRunning()) fail('stop the database first (stop; the server is stopped with it)')
  if (appPid()) fail('stop the 3102 server first')
  const data = path.join(BACKUPS, id, 'pgdata'); if (!fs.existsSync(data)) fail('no such backup: ' + id)
  const moved = DATA + '.before-restore-' + stamp(); fs.renameSync(DATA, moved)
  fs.cpSync(data, DATA, { recursive: true })
  console.log(`restored ${id}. The previous data directory was kept at ${moved} (delete it yourself once you are sure). Start with: start`)
}

// One-time: build this cluster from a running cluster (the session one), keeping ONLY the acceptance database. Used once, documented in the procedures file.
async function bootstrap(srcPort, srcData) {
  if (fs.existsSync(DATA)) fail('the data directory already exists: ' + DATA + ' (refusing to overwrite)')
  const keep = new Set()
  const c = new Client({ connectionString: url(Number(srcPort)) }); await c.connect()
  const r = await c.query(`select oid::text o, datname from pg_database where datname in ('template0','template1','postgres',$1)`, [DBNAME]); for (const x of r.rows) keep.add(x.o); await c.end()
  const tmp = path.join(HOME, 'bootstrap-tmp'); fs.rmSync(tmp, { recursive: true, force: true })
  await onlineBackup(Number(srcPort), srcData, tmp, { keepOids: keep })
  fs.renameSync(tmp, DATA)
  fs.writeFileSync(path.join(DATA, 'postgresql.auto.conf'), `# NIVENXA acceptance cluster\nlisten_addresses = 'localhost'\nautovacuum = on\n`)
  console.log('cluster created at ' + DATA)
}

;(async () => {
  const [cmd, a1, a2] = process.argv.slice(2)
  if (!fs.existsSync(PWFILE) && cmd !== 'help') fail('missing ' + PWFILE)
  if (cmd === 'status') {
    console.log(`home:      ${HOME}\ndatabase:  ${dbRunning() ? 'RUNNING on localhost:' + PORT : 'stopped'}\nserver:    ${appPid() ? 'RUNNING on http://localhost:' + APP_PORT + ' (pid ' + appPid() + ')' : 'stopped'}`)
    if (dbRunning()) { const n = await withClient(PORT, 'postgres', async (c) => (await c.query('select pg_size_pretty(pg_database_size($1)) s', [DBNAME])).rows[0].s); console.log(`${DBNAME}: ${n}`) }
    list()
  } else if (cmd === 'start') { startDb(); startApp() }
  else if (cmd === 'stop') { stopApp(); stopDb() }
  else if (cmd === 'start-db') startDb()
  else if (cmd === 'stop-db') stopDb()
  else if (cmd === 'start-app') startApp()
  else if (cmd === 'stop-app') stopApp()
  else if (cmd === 'backup') await backup(a1)
  else if (cmd === 'verify') await verify(a1 || fail('give a backup id (see list)'))
  else if (cmd === 'list') list()
  else if (cmd === 'restore') restore(a1 || fail('give a backup id (see list)'))
  else if (cmd === 'bootstrap') await bootstrap(a1, a2)
  else { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 14).join('\n')) }
})().catch((e) => fail(e.stack || e.message))
