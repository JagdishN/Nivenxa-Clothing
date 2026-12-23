import { promises as fs } from 'node:fs'
import path from 'node:path'
import { cookies } from 'next/headers'
import { Pool, types } from 'pg'
import type { SupabaseClient } from '@supabase/supabase-js'
import { SYNTHETIC_COOKIE, SYNTHETIC_USERS, syntheticUiEnabled } from './syntheticUi'

// DEVELOPMENT-ONLY (see syntheticUi.ts). A minimal stand-in for the caller's Supabase client that runs each call on a LOCAL PostgreSQL as the role `authenticated` with a SYNTHETIC user's id, in its own
// transaction, so the real row-level security and the real SQL functions apply. Supports only what the Living screens use. Never imported unless syntheticUiEnabled() is true.
// A second lock: if this file were ever loaded in a production build it stops at once. The words of this message are also what scripts/dev/check-no-synthetic-in-build.cjs looks for in a build.
if (process.env.NODE_ENV === 'production') throw new Error('NX-SYNTHETIC-UI-CLIENT is test-only and must never be part of a production build')
let pool: Pool | null = null
// PostgREST returns dates as 'YYYY-MM-DD' and timestamps as ISO strings; match that so screens see the same shapes
types.setTypeParser(1082, (v: string) => v)
types.setTypeParser(1184, (v: string) => new Date(v).toISOString())
// numeric and bigint columns arrive as JSON numbers from PostgREST, never as text
types.setTypeParser(1700, Number)
types.setTypeParser(20, Number)
const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw new Error('bad identifier')
  return '"' + s + '"'
}

type Q = (sql: string, p?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>

/** The test person chosen with the test cookie, or null: a missing or unknown cookie is nobody (no fallback to a default person), so the pages send the visitor to the login page. */
async function currentUser(): Promise<string | null> {
  const c = (await cookies()).get(SYNTHETIC_COOKIE)?.value
  // NIVENXA_SYNTHETIC_EXTRA_USERS: extra user ids (comma-separated UUIDs) of people in a LOCAL restored copy, e.g. a staging recovery point, so the
  // screens can be checked as those people against the copy's real row-level security. Synthetic mode only (localhost database, development or test).
  const extra = (process.env.NIVENXA_SYNTHETIC_EXTRA_USERS ?? '').split(',').map((s) => s.trim()).filter((s) => /^[0-9a-f-]{36}$/i.test(s))
  return c && (Object.values(SYNTHETIC_USERS).includes(c) || extra.includes(c)) ? c : null
}
/** Runs as that person (role authenticated), or as nobody (role anon, no user id) when there is no person, as the hosted service does for a request without a session. */
async function withUser<T>(user: string | null, commit: boolean, fn: (q: Q) => Promise<T>): Promise<T> {
  if (!syntheticUiEnabled()) throw new Error('synthetic UI mode is not enabled')
  pool ??= new Pool({ connectionString: process.env.NIVENXA_SYNTHETIC_DATABASE_URL, max: 4 })
  const c = await pool.connect()
  try {
    await c.query('begin')
    await c.query(user ? 'set local role authenticated' : 'set local role anon')
    await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user ?? ''])
    await c.query(`set local timezone = 'UTC'`)
    const r = await fn((sql, p) => c.query(sql, p))
    await c.query(commit ? 'commit' : 'rollback')
    return r
  } catch (e) {
    await c.query('rollback').catch(() => undefined)
    throw e
  } finally {
    c.release()
  }
}
const wrap = (e: unknown) => {
  const x = e as { code?: string; message?: string }
  return { code: x.code, message: x.message ?? 'error' }
}

/** Splits a PostgREST select list at top-level commas ("*, flat:living_flats(id, flat_no)" -> ["*", "flat:living_flats(id, flat_no)"]). */
export function splitSelect(s: string): string[] {
  const out: string[] = []
  let depth = 0, cur = ''
  for (const ch of s) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = '' } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}
/**
 * The select list as SQL. Plain columns as before; a many-to-one embed "alias:table(cols)" becomes a correlated subquery that returns the
 * embedded row as JSON (null when there is none or the reader may not see it), the way PostgREST returns it. The join column is the single
 * foreign key from the base table to the embedded table, read from the catalogue; the subquery runs as the same reader, so the real
 * row-level security and column privileges apply.
 */
async function selectList(q: Q, table: string, list: string): Promise<string> {
  if (list.replace(/\s/g, '') === '*') return 't.*'
  const parts: string[] = []
  for (const item of splitSelect(list)) {
    const m = /^([a-z_][a-z0-9_]*)\s*:\s*([a-z_][a-z0-9_]*)\s*\(([\s\S]*)\)$/i.exec(item)
    if (!m) { parts.push(item === '*' ? 't.*' : 't.' + ident(item)); continue }
    const [, alias, target, inner] = m
    const fk = (await q(`select a.attname col, fa.attname ref from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
        join pg_attribute fa on fa.attrelid = c.confrelid and fa.attnum = c.confkey[1]
       where c.contype = 'f' and c.conrelid = ('public.' || $1)::regclass and c.confrelid = ('public.' || $2)::regclass and cardinality(c.conkey) = 1`, [table, target])).rows
    if (fk.length !== 1) throw new Error(`synthetic client: embed ${alias}:${target} needs exactly one foreign key from ${table}`)
    const innerCols = inner.replace(/\s/g, '') === '*' ? 'e.*' : splitSelect(inner).map((c) => 'e.' + ident(c)).join(', ')
    parts.push(`(select to_jsonb(x) from (select ${innerCols} from public.${ident(target)} e where e.${ident(String(fk[0].ref))} = t.${ident(String(fk[0].col))}) x) as ${ident(alias)}`)
  }
  return parts.join(', ')
}

class Query {
  private filters: [string, string, unknown][] = []
  private ors: [string, string, unknown][][] = []
  private ord: string[] = []
  private lim = 1000
  private off = 0
  private cols = '*'
  private wantOne = false
  private maybe = false
  private write: { kind: 'insert' | 'update' | 'delete' | 'upsert'; values?: Record<string, unknown>[]; onConflict?: string; ignore?: boolean } | null = null
  private returning = false
  private count = false
  private head = false
  constructor(
    private table: string,
    private user: string | null,
  ) {}
  select(cols = '*', o?: { count?: 'exact'; head?: boolean }) {
    this.cols = cols
    if (this.write) this.returning = true
    this.count = o?.count === 'exact'
    this.head = o?.head === true
    return this
  }
  insert(v: Record<string, unknown> | Record<string, unknown>[]) {
    this.write = { kind: 'insert', values: Array.isArray(v) ? v : [v] }
    return this
  }
  upsert(v: Record<string, unknown> | Record<string, unknown>[], o?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.write = { kind: 'upsert', values: Array.isArray(v) ? v : [v], onConflict: o?.onConflict ?? 'id', ignore: o?.ignoreDuplicates === true }
    return this
  }
  update(v: Record<string, unknown>) {
    this.write = { kind: 'update', values: [v] }
    return this
  }
  delete() {
    this.write = { kind: 'delete' }
    return this
  }
  eq(c: string, v: unknown) {
    this.filters.push([c, '=', v])
    return this
  }
  neq(c: string, v: unknown) {
    this.filters.push([c, '<>', v])
    return this
  }
  lt(c: string, v: unknown) {
    this.filters.push([c, '<', v])
    return this
  }
  gt(c: string, v: unknown) {
    this.filters.push([c, '>', v])
    return this
  }
  gte(c: string, v: unknown) {
    this.filters.push([c, '>=', v])
    return this
  }
  lte(c: string, v: unknown) {
    this.filters.push([c, '<=', v])
    return this
  }
  /** Case-insensitive pattern match, as PostgREST's ilike (the caller escapes % and _). */
  ilike(c: string, v: string) {
    this.filters.push([c, 'ilike', v])
    return this
  }
  in(c: string, v: unknown[]) {
    this.filters.push([c, '= any', v])
    return this
  }
  is(c: string, v: unknown) {
    this.filters.push([c, v === null ? 'is null' : '=', v])
    return this
  }
  not(c: string, op: string, v: unknown) {
    if (op === 'is' && v === null) this.filters.push([c, 'is not null', null])
    else if (op === 'is') this.filters.push([c, '<>', v])
    else if (op === 'eq') this.filters.push([c, '<>', v])
    else if (op === 'in') this.filters.push([c, '<> all', v])
    else throw new Error(`synthetic client: not(${op}) is not supported`)
    return this
  }
  /** Only the simple "col.is.null,col.eq.value" form is supported; anything else throws rather than guessing. */
  or(expr: string) {
    this.ors.push(
      expr.split(',').map((part) => {
        const m = /^([a-z_][a-z0-9_]*).(is|eq).(.*)$/i.exec(part.trim())
        if (!m) throw new Error(`synthetic client: or(${part}) is not supported`)
        return m[2] === 'is' && m[3] === 'null' ? ([m[1], 'is null', null] as [string, string, unknown]) : ([m[1], '=', m[3]] as [string, string, unknown])
      }),
    )
    return this
  }
  order(c: string, o?: { ascending?: boolean; nullsFirst?: boolean }) {
    this.ord.push(`${ident(c)} ${o?.ascending === false ? 'desc' : 'asc'}${o?.nullsFirst === undefined ? '' : o.nullsFirst ? ' nulls first' : ' nulls last'}`)
    return this
  }
  limit(n: number) {
    this.lim = n
    return this
  }
  /** PostgREST's inclusive row range (from, to). */
  range(from: number, to: number) {
    this.off = from
    this.lim = to - from + 1
    return this
  }
  maybeSingle() {
    this.wantOne = true
    this.maybe = true
    return this
  }
  single() {
    this.wantOne = true
    return this
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  then(res: (v: any) => unknown, rej?: (e: unknown) => unknown) {
    return this.run().then(res, rej)
  }
  /** The statement of a write, as PostgREST sends it: the row-level security and the column rights of the signed-in person decide. Values travel as JSON, so jsonb, dates and numbers arrive as their column type. */
  private writeSql(where: string[], params: unknown[]): string {
    const w = this.write!, t = `public.${ident(this.table)}`
    const cond = where.length ? ` where ${where.join(' and ')}` : ''
    if (w.kind === 'delete') return `delete from ${t} t${cond}`
    const cols = [...new Set(w.values!.flatMap((v) => Object.keys(v).filter((k) => v[k] !== undefined)))].map(ident)
    params.push(JSON.stringify(w.kind === 'update' ? w.values![0] : w.values))
    const from = `$${params.length}::jsonb`
    if (w.kind === 'update') return `update ${t} t set ${cols.map((c) => `${c} = (select r.${c} from jsonb_populate_record(null::${t}, ${from}) r)`).join(', ')}${cond}`
    const conflict = w.kind === 'upsert' ? ` on conflict (${w.onConflict!.split(',').map((c) => ident(c.trim())).join(', ')}) ${w.ignore ? 'do nothing' : `do update set ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}`}` : ''
    return `insert into ${t} as t (${cols.join(', ')}) select ${cols.map((c) => 'r.' + c).join(', ')} from jsonb_populate_recordset(null::${t}, ${from}) r${conflict}`
  }
  private async run() {
    try {
      const params: unknown[] = []
      const where = this.filters.map(([c, op, v]) => {
        if (op === 'is null') return `${ident(c)} is null`
        if (op === 'is not null') return `${ident(c)} is not null`
        params.push(v)
        if (op === '= any') return `${ident(c)} = any($${params.length})`
        if (op === '<> all') return `${ident(c)} <> all($${params.length})`
        return `${ident(c)} ${op} $${params.length}`
      })
      for (const group of this.ors) {
        const parts = group.map(([c, op, v]) => {
          if (op === 'is null') return `${ident(c)} is null`
          params.push(v)
          return `${ident(c)} = $${params.length}`
        })
        where.push(`(${parts.join(' or ')})`)
      }
      if (this.write) {
        const sql = this.writeSql(where, params)
        const rows = (await withUser(this.user, true, async (q) => q(sql + (this.returning ? ` returning ${await selectList(q, this.table, this.cols)}` : ''), params))).rows
        if (!this.returning) return { data: null, error: null, count: null }
        if (this.wantOne) return rows.length > 1 || (rows.length === 0 && !this.maybe) ? { data: null, error: { code: 'PGRST116', message: 'not exactly one row' }, count: null } : { data: rows[0] ?? null, error: null, count: null }
        return { data: rows, error: null, count: null }
      }
      let total: number | null = null
      const rows = (await withUser(this.user, false, async (q) => {
        if (this.count) total = Number((await q(`select count(*) n from public.${ident(this.table)} t${where.length ? ' where ' + where.join(' and ') : ''}`, params)).rows[0].n)
        if (this.head) return { rows: [] }
        const cols = await selectList(q, this.table, this.cols)
        const sql = `select ${cols} from public.${ident(this.table)} t${where.length ? ' where ' + where.join(' and ') : ''}${this.ord.length ? ' order by ' + this.ord.join(', ') : ''} limit ${Number(this.lim)}${this.off ? ' offset ' + Number(this.off) : ''}`
        return q(sql, params)
      })).rows
      if (this.wantOne) {
        if (rows.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows' }, count: total }
        return { data: rows[0] ?? null, error: null, count: total }
      }
      return { data: this.head ? null : rows, error: null, count: total }
    } catch (e) {
      return { data: null, error: wrap(e), count: null }
    }
  }
}

function syntheticBucket(bucket: string, user: string | null) {
  const root = path.join(process.cwd(), '.synthetic-storage')
  const target = (p: string) => { const full = path.join(root, bucket, p); if (!full.startsWith(path.join(root, bucket) + path.sep)) throw new Error('bad path'); return full }
  return {
    // the bytes, or a File or Blob from a form (the hosted client takes either)
    async upload(p: string, body: Uint8Array | Blob) {
      try {
        const bytes = body instanceof Blob ? new Uint8Array(await body.arrayBuffer()) : body
        await withUser(user, true, (q) => q(`insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3)`, [bucket, p, user]))
        const full = target(p); await fs.mkdir(path.dirname(full), { recursive: true }); await fs.writeFile(full, bytes)
        return { data: { path: p }, error: null }
      } catch (e) { return { data: null, error: wrap(e) } }
    },
    async download(p: string) {
      try {
        const r = await withUser(user, false, (q) => q(`select 1 from storage.objects where bucket_id = $1 and name = $2`, [bucket, p]))
        if (r.rows.length === 0) return { data: null, error: { message: 'not found' } }
        return { data: new Blob([new Uint8Array(await fs.readFile(target(p)))]), error: null }
      } catch (e) { return { data: null, error: wrap(e) } }
    },
    // the Open link: when the storage policy lets this person read the file, a link to the test-only file route (app/api/living/synthetic-file), which asks the same policy again
    // as whoever opens it; else an error, as the hosted client gives. The hosted client also takes how long the link lasts: here every opening is checked instead.
    async createSignedUrl(p: string) {
      try {
        if (!(await syntheticFile(bucket, p, user))) return { data: null, error: { message: 'Object not found' } }
        return { data: { signedUrl: `/api/living/synthetic-file?${new URLSearchParams({ bucket, path: p })}` }, error: null }
      } catch (e) { return { data: null, error: wrap(e) } }
    },
    // removal: the storage policy decides which rows go (as on the hosted service, a path the person may not remove is left alone); the bytes of those removed go too
    async remove(paths: string[]) {
      try {
        const r = await withUser(user, true, (q) => q(`delete from storage.objects where bucket_id = $1 and name = any ($2::text[]) returning name`, [bucket, paths]))
        const names = (r.rows as { name: string }[]).map((row) => row.name)
        for (const n of names) await fs.rm(target(n), { force: true })
        return { data: names.map((name) => ({ name, bucket_id: bucket })), error: null }
      } catch (e) { return { data: null, error: wrap(e) } }
    },
  }
}

const FILE_TYPES: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', txt: 'text/plain', csv: 'text/csv', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
/** A stored file and its type, when the real storage policy lets this person read it; null for nobody, when the policy does not let them, or when there is no such file. */
async function syntheticFile(bucket: string, p: string, user: string | null): Promise<{ bytes: Uint8Array; type: string } | null> {
  if (!user) return null   // nobody: no file (a private bucket gives nothing without a session; the database refuses the lookup outright)
  const r = await withUser(user, false, (q) => q(`select 1 from storage.objects where bucket_id = $1 and name = $2`, [bucket, p]))
  if (r.rows.length === 0) return null
  const full = path.join(process.cwd(), '.synthetic-storage', bucket, p)
  if (!full.startsWith(path.join(process.cwd(), '.synthetic-storage', bucket) + path.sep)) return null
  const bytes = await fs.readFile(full).catch(() => null)
  return bytes ? { bytes: new Uint8Array(bytes), type: FILE_TYPES[(/\.([a-z0-9]+)$/i.exec(p)?.[1] ?? '').toLowerCase()] ?? 'application/octet-stream' } : null
}
/** For the test-only file route: the file, as the person of the test cookie (nobody without one). */
export async function readSyntheticFile(bucket: string, p: string) {
  if (!syntheticUiEnabled()) return null
  return syntheticFile(bucket, p, await currentUser())
}

export async function createSyntheticClient(): Promise<SupabaseClient> {
  if (!syntheticUiEnabled()) throw new Error('synthetic UI mode is not enabled')
  const user = await currentUser()
  const client = {
    auth: {
      getUser: async () => ({ data: { user: user ? { id: user, email: `${user.slice(0, 2)}@synthetic.invalid` } : null }, error: null }),
      signOut: async () => ({ error: null }),
    },
    from: (t: string) => new Query(t, user),
    // storage stand-in: the access decision is the REAL storage policy on the local database's storage.objects; the bytes go to a local folder (never to a hosted service)
    storage: { from: (bucket: string) => syntheticBucket(bucket, user) },
    async rpc(fn: string, args: Record<string, unknown> = {}) {
      try {
        const keys = Object.keys(args)
        const vals = keys.map((k) => (Array.isArray(args[k]) && args[k].some((x) => x && typeof x === 'object') ? JSON.stringify(args[k]) : args[k]))
        const call = `public.${ident(fn)}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(', ')})`
        const r = await withUser(user, true, async (q) => {
          // A function returning a table row comes back from the pg driver as a text tuple; the hosted client returns an object, so return the row as JSON like it does.
          const rowType = (await q(`select exists (select 1 from pg_proc p join pg_type t on t.oid = p.prorettype where p.pronamespace = 'public'::regnamespace and p.proname = $1 and t.typtype = 'c' and not p.proretset) as c`, [fn])).rows[0].c
          return q(`select ${rowType ? `to_jsonb(${call})` : call} as r`, vals)
        })
        return { data: r.rows[0].r, error: null }
      } catch (e) {
        return { data: null, error: wrap(e) }
      }
    },
  }
  return client as unknown as SupabaseClient
}
