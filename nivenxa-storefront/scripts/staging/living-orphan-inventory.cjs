/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS script */
// CR-07: READ-ONLY inventory of the files NIVENXA Living stores, on STAGING ONLY. Run only through the launcher:
//   node scripts/ops/with-env.cjs .env.staging.local --purpose read -- node scripts/staging/living-orphan-inventory.cjs --out <new file.json>
// What it does: confirms the project is the declared staging project, then in ONE read-only transaction (the server refuses any write; always rolled back) compares storage.objects with every Living record
// that names a file, and classifies each file and each reference. It reads no file content, calls no application function and no Storage API. A second, separate read-only transaction afterwards proves nothing changed:
// row counts of every Living table, the set of storage objects, and the migration history, before and after.
// The output holds NO paths, file names, descriptions or people: an object is named by its storage id, an apartment by a short hash. Production is refused.
const fs = require('fs'), crypto = require('crypto')
const { Client } = require('pg')
const { assertSafeScriptTarget, refsFromEnv } = require('../lib/target-guard.cjs')
const { inspectDbEnv, tlsOptions, sanitise } = require('../lib/conn-diagnostics.cjs')
const STAGING_REFS = ['ynmqvpkkygbekowbodun']
const LOCAL = process.argv.includes('--local-test')   // the local test database only (tests/db-real/living-orphan-inventory-test.cjs)
const oi = process.argv.indexOf('--out'), OUT = oi > -1 ? process.argv[oi + 1] : null
if (!OUT || fs.existsSync(OUT)) { console.error('--out <new file.json> is required and must not exist. Nothing was run.'); process.exit(2) }
let conn, project
if (LOCAL) {
  const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); if (!/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) { console.error('--local-test needs a local database'); process.exit(3) }
  u.pathname = '/' + (process.env.INVENTORY_DB || ''); conn = { connectionString: u.toString(), ssl: false }; project = 'local test'
} else {
  assertSafeScriptTarget({ purpose: 'read', script: 'staging living-orphan-inventory' })
  if (process.env.NIVENXA_TARGET !== 'staging') { console.error('Run through the staging launcher. Nothing was run.'); process.exit(3) }
  const refs = [...new Set(Object.values(refsFromEnv(process.env)))]
  if (refs.length !== 1 || !STAGING_REFS.includes(refs[0])) { console.error('refused: the configured project is not the declared staging project'); process.exit(3) }
  const cfg = inspectDbEnv(process.env); if (cfg.problems.length) { console.error('Invalid staging database configuration:\n - ' + cfg.problems.join('\n - ')); process.exit(2) }
  conn = { host: process.env.SUPABASE_host, port: Number(process.env.SUPABASE_port || 5432), database: process.env.SUPABASE_database || 'postgres', user: process.env.SUPABASE_user, password: process.env.SUPABASE_DB_PASSWORD, ssl: tlsOptions(process.env, process.env.SUPABASE_host).ssl }
  project = refs[0]
}
const LIVING_BUCKETS = ['expense-documents', 'reading-evidence', 'living-documents', 'expense-receipts']
// Every record that names a stored file, and whether the record is live, historical (voided, rejected, reversed, replaced or removed: the file is evidence and is kept) or still waiting for its upload.
const REFS = `
  select 'expense-documents'::text bucket, 'biz_expense_documents'::text source, d.id::text record, d.storage_path path, d.apartment_id, d.sha256, d.bytes::bigint bytes,
         case when exists (select 1 from public.biz_expense_document_removals x where x.document_id = d.id) then 'historical: document removed from the list'
              when e.status in ('voided', 'rejected') then 'historical: expense ' || e.status else 'active' end state
    from public.biz_expense_documents d join public.biz_expenses e on e.id = d.expense_id
  union all select 'expense-documents', 'biz_money_entry_documents', m.id::text, m.storage_path, m.apartment_id, m.sha256, m.bytes::bigint,
         case when m.removed_at is not null then 'historical: document removed from the list' when n.reversed_at is not null or n.status in ('reversed', 'cancelled', 'rejected') then 'historical: entry ' || n.status else 'active' end
    from public.biz_money_entry_documents m join public.biz_money_entries n on n.id = m.entry_id
  union all select 'reading-evidence', 'biz_reading_photos (' || p.purpose || ')', p.id::text, p.storage_path, p.apartment_id, p.sha256, p.bytes::bigint,
         case when p.status = 'registered' then 'pending upload' else 'active' end from public.biz_reading_photos p
  union all select 'living-documents', 'living_bill_documents (earlier screens)', b.id::text, b.file_path, b.apartment_id, null, null, 'active' from public.living_bill_documents b
  union all select 'expense-receipts', 'living_expenses (earlier screens)', x.id::text, x.receipt_path, x.apartment_id, null, null, case when x.voided_at is not null then 'historical: expense voided' else 'active' end from public.living_expenses x where x.receipt_path is not null`
const short = (v) => crypto.createHash('sha256').update(String(v)).digest('hex').slice(0, 8)

async function inReadOnly(fn) {
  const c = new Client(conn); await c.connect()
  try {
    await c.query('begin transaction isolation level repeatable read read only')
    if ((await c.query('show transaction_read_only')).rows[0].transaction_read_only !== 'on') throw new Error('the transaction is not read-only')
    await c.query("set local statement_timeout = '60s'")
    return await fn(async (sql, p) => (await c.query(sql, p)).rows)
  } finally { await c.query('rollback').catch(() => undefined); await c.end() }
}
// what must not change: row counts of every Living table, the storage objects (id, bucket, version, created, updated), the migration histories
async function state(q) {
  const tables = (await q(`select c.relname t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname ~ '^(biz|fnd|living)_' order by 1`)).map((r) => r.t)
  const rows = {}; for (const t of tables) rows[t] = Number((await q(`select count(*) n from public."${t}"`))[0].n)
  const objects = (await q(`select count(*)::int n, coalesce(md5(string_agg(id::text || bucket_id || created_at::text || coalesce(updated_at::text, ''), ',' order by id)), '') fp from storage.objects`))[0]
  const hist = {}
  for (const [k, t, col] of [['nivenxa_ops.migration_history', 'nivenxa_ops.migration_history', 'h'], ['supabase_migrations.schema_migrations', 'supabase_migrations.schema_migrations', 'h']]) {
    hist[k] = (await q('select to_regclass($1) is not null ok', [t]))[0].ok ? (await q(`select count(*)::int n, coalesce(md5(string_agg(${col}::text, ',' order by ${col}::text)), '') fp from ${t} ${col}`))[0] : 'not present'
  }
  return { livingTables: tables.length, livingRows: Object.values(rows).reduce((a, b) => a + b, 0), rowsFingerprint: crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex'), storageObjects: objects, migrationHistory: hist }
}

;(async () => {
  const before = await inReadOnly(state)
  const inv = await inReadOnly(async (q) => {
    const refs = await q(REFS)
    const buckets = await q(`select b.id bucket, b.public, (select count(*)::int from storage.objects o where o.bucket_id = b.id) objects from storage.buckets b order by 1`)
    const objs = await q(`select o.id::text id, o.bucket_id bucket, o.name path, o.created_at, extract(epoch from now() - o.created_at) / 3600 age_h, coalesce((o.metadata ->> 'size')::bigint, 0) bytes, o.metadata ->> 'mimetype' mime from storage.objects o where o.bucket_id = any ($1)`, [LIVING_BUCKETS])
    const apartments = new Set((await q('select id::text id from public.living_apartments')).map((r) => r.id))
    return { refs, buckets, objs, apartments }
  })
  const key = (b, p) => b + '\n' + p
  const byPath = new Map(); for (const r of inv.refs) { const k = key(r.bucket, r.path); byPath.set(k, [...(byPath.get(k) || []), r]) }
  const have = new Map(inv.objs.map((o) => [key(o.bucket, o.path), o]))
  const CLASSES = ['active', 'historical', 'pending_or_interrupted', 'unreferenced', 'duplicate_or_ambiguous', 'unknown_owner_or_purpose']
  const detail = [], perBucket = Object.fromEntries(LIVING_BUCKETS.map((b) => [b, { stored: 0, ...Object.fromEntries(CLASSES.map((c) => [c, 0])), bytes: 0, unreferenced_bytes: 0, missing_files: 0, pending_records_without_file: 0 }]))
  for (const o of inv.objs) {
    const rs = byPath.get(key(o.bucket, o.path)) || [], first = o.path.split('/')[0], known = inv.apartments.has(first)
    const cls = rs.length > 1 ? 'duplicate_or_ambiguous'
      : rs.length === 1 ? (rs[0].state === 'active' ? 'active' : rs[0].state === 'pending upload' ? 'pending_or_interrupted' : 'historical')
        : !known ? 'unknown_owner_or_purpose' : Number(o.age_h) < 24 ? 'pending_or_interrupted' : 'unreferenced'
    const b = perBucket[o.bucket]; b.stored++; b[cls]++; b.bytes += Number(o.bytes); if (cls === 'unreferenced') b.unreferenced_bytes += Number(o.bytes)
    const wrongApartment = rs.some((r) => r.apartment_id !== first), wrongSize = rs.some((r) => r.bytes !== null && Number(r.bytes) !== Number(o.bytes))
    if (cls !== 'active' || wrongApartment || wrongSize) detail.push({ class: cls, bucket: o.bucket, object_id: o.id, apartment: known ? 'apt-' + short(first) : 'not an apartment of this database', created: new Date(o.created_at).toISOString().slice(0, 10), bytes: Number(o.bytes), mime: o.mime, records: rs.map((r) => r.source + ': ' + r.state), path_outside_apartment: wrongApartment || undefined, size_differs_from_record: wrongSize || undefined })
  }
  const missing = inv.refs.filter((r) => !have.has(key(r.bucket, r.path))).map((r) => { if (r.state === 'pending upload') perBucket[r.bucket].pending_records_without_file++; else perBucket[r.bucket].missing_files++; return { class: r.state === 'pending upload' ? 'pending_or_interrupted (record waits for its file)' : 'missing_file', bucket: r.bucket, source: r.source, record: r.record, state: r.state, apartment: 'apt-' + short(r.apartment_id) } })
  // the same content stored twice under different paths (by the fingerprint the records keep): reported, never a reason to delete
  const bySha = new Map(); for (const r of inv.refs) if (r.sha256) { const k = r.apartment_id + r.sha256; bySha.set(k, new Set([...(bySha.get(k) || []), key(r.bucket, r.path)])) }
  const sameContent = [...bySha.values()].filter((s) => s.size > 1).length
  const bySource = {}; for (const r of inv.refs) { const s = bySource[r.source] = bySource[r.source] || {}; s[r.state] = (s[r.state] || 0) + 1 }
  const after = await inReadOnly(state)
  const unchanged = JSON.stringify(before) === JSON.stringify(after)
  const out = { generatedUtc: new Date().toISOString(), project, readOnly: true, livingBuckets: perBucket, referencesBySource: bySource, sameContentStoredMoreThanOnce: sameContent, otherBuckets: inv.buckets.filter((b) => !LIVING_BUCKETS.includes(b.bucket)), livingBucketsPresent: inv.buckets.filter((b) => LIVING_BUCKETS.includes(b.bucket)).map((b) => ({ bucket: b.bucket, public: b.public })), detail, missing, unchanged, before, after }
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1))
  console.log(JSON.stringify({ project, livingBuckets: perBucket, referencesBySource: bySource, sameContentStoredMoreThanOnce: sameContent, otherBuckets: out.otherBuckets, livingBucketsPresent: out.livingBucketsPresent, detailRows: detail.length, missingRows: missing.length, unchanged, before: { tables: before.livingTables, rows: before.livingRows, objects: before.storageObjects.n } }, null, 1))
  process.exit(unchanged ? 0 : 1)
})().catch((e) => { console.error('FAILED (nothing was written): ' + (typeof sanitise === 'function' ? sanitise(e.message) : e.code || 'error')); process.exit(1) })
