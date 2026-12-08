import { cookies } from 'next/headers'
import { Pool, types } from 'pg'
import type { SupabaseClient } from '@supabase/supabase-js'
import { SYNTHETIC_COOKIE, SYNTHETIC_USERS, syntheticUiEnabled } from './syntheticUi'

// DEVELOPMENT-ONLY (see syntheticUi.ts). A minimal stand-in for the caller's Supabase client that runs each call on a LOCAL PostgreSQL as the role `authenticated` with a SYNTHETIC user's id, in its own
// transaction, so the real row-level security and the real SQL functions apply. Supports only what the Living screens use. Never imported unless syntheticUiEnabled() is true.
let pool: Pool | null = null
// PostgREST returns dates as 'YYYY-MM-DD' and timestamps as ISO strings; match that so screens see the same shapes
types.setTypeParser(1082, (v: string) => v)
types.setTypeParser(1184, (v: string) => new Date(v).toISOString())
const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw new Error('bad identifier')
  return '"' + s + '"'
}

type Q = (sql: string, p?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>

async function currentUser(): Promise<string> {
  const c = (await cookies()).get(SYNTHETIC_COOKIE)?.value
  return c && Object.values(SYNTHETIC_USERS).includes(c) ? c : SYNTHETIC_USERS.admin
}
async function withUser<T>(user: string, commit: boolean, fn: (q: Q) => Promise<T>): Promise<T> {
  if (!syntheticUiEnabled()) throw new Error('synthetic UI mode is not enabled')
  pool ??= new Pool({ connectionString: process.env.NIVENXA_SYNTHETIC_DATABASE_URL, max: 4 })
  const c = await pool.connect()
  try {
    await c.query('begin')
    await c.query('set local role authenticated')
    await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user])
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

class Query {
  private filters: [string, string, unknown][] = []
  private ord: string[] = []
  private lim = 1000
  private cols = '*'
  private wantOne = false
  constructor(
    private table: string,
    private user: string,
  ) {}
  select(cols = '*') {
    this.cols = cols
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
  gte(c: string, v: unknown) {
    this.filters.push([c, '>=', v])
    return this
  }
  lte(c: string, v: unknown) {
    this.filters.push([c, '<=', v])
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
  order(c: string, o?: { ascending?: boolean }) {
    this.ord.push(`${ident(c)} ${o?.ascending === false ? 'desc' : 'asc'}`)
    return this
  }
  limit(n: number) {
    this.lim = n
    return this
  }
  maybeSingle() {
    this.wantOne = true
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
  private async run() {
    try {
      const params: unknown[] = []
      const where = this.filters.map(([c, op, v]) => {
        if (op === 'is null') return `${ident(c)} is null`
        params.push(v)
        return op === '= any' ? `${ident(c)} = any($${params.length})` : `${ident(c)} ${op} $${params.length}`
      })
      const cols = this.cols.replace(/\s/g, '') === '*' ? '*' : this.cols.split(',').map((x) => ident(x.trim())).join(', ')
      const sql = `select ${cols} from public.${ident(this.table)}${where.length ? ' where ' + where.join(' and ') : ''}${this.ord.length ? ' order by ' + this.ord.join(', ') : ''} limit ${Number(this.lim)}`
      const rows = (await withUser(this.user, false, (q) => q(sql, params))).rows
      if (this.wantOne) {
        if (rows.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows' } }
        return { data: rows[0] ?? null, error: null }
      }
      return { data: rows, error: null }
    } catch (e) {
      return { data: null, error: wrap(e) }
    }
  }
}

export async function createSyntheticClient(): Promise<SupabaseClient> {
  if (!syntheticUiEnabled()) throw new Error('synthetic UI mode is not enabled')
  const user = await currentUser()
  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: user, email: `${user.slice(0, 2)}@synthetic.invalid` } }, error: null }),
      signOut: async () => ({ error: null }),
    },
    from: (t: string) => new Query(t, user),
    async rpc(fn: string, args: Record<string, unknown> = {}) {
      try {
        const keys = Object.keys(args)
        const vals = keys.map((k) => (Array.isArray(args[k]) && args[k].some((x) => x && typeof x === 'object') ? JSON.stringify(args[k]) : args[k]))
        const r = await withUser(user, true, (q) => q(`select public.${ident(fn)}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(', ')}) as r`, vals))
        return { data: r.rows[0].r, error: null }
      } catch (e) {
        return { data: null, error: wrap(e) }
      }
    },
  }
  return client as unknown as SupabaseClient
}
