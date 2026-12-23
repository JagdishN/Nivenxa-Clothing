/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// LOCAL TESTS ONLY. A small stand-in for the two Supabase services the Living application calls (sign-in sessions and the REST interface to the database), in front of a LOCAL synthetic PostgreSQL database, so that a
// NORMAL PRODUCTION BUILD can be tested in a browser with signed-in people. The application is not changed and does not know: it uses its ordinary client, its ordinary session cookie and its ordinary proxy.
// It is NOT Supabase: what it answers was written from the documented behaviour, only for the requests the Living screens make, and anything else is refused with an error instead of a guess.
// Every request runs as the role `authenticated` with the person's id, in its own transaction, so the real row-level security and the real functions decide. The signing secret is made at start and never stored.
const http = require('http'), crypto = require('crypto'), fs = require('fs'), path = require('path')
const { Pool } = require('pg')
const ID = /^[a-z_][a-z0-9_]*$/i, ident = (s) => { if (!ID.test(s)) throw bad('not a name: ' + s); return '"' + s + '"' }
const bad = (m, code = 'PGRST100', status = 400) => Object.assign(new Error(m), { code, status })
const b64 = (x) => Buffer.from(x).toString('base64url')
const splitTop = (s) => { const out = []; let d = 0, q = false, cur = ''; for (const ch of s) { if (ch === '"') q = !q; if (!q && ch === '(') d++; if (!q && ch === ')') d--; if (ch === ',' && d === 0 && !q) { out.push(cur.trim()); cur = '' } else cur += ch } if (cur.trim()) out.push(cur.trim()); return out }
const OPS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }

/**
 * reviewCode and filesDir are only for the owner's review (scripts/dev/owner-review-env.cjs): with reviewCode the ordinary sign-in screen works, with this fixed code instead of an email; with filesDir documents can be
 * uploaded and opened, under the real access rules of storage.objects, and their content is kept in that folder. The automated tests use neither.
 * @param {{ databaseUrl: string, port: number, reviewCode?: string, filesDir?: string }} o */
exports.startLocalService = async ({ databaseUrl, port, reviewCode, filesDir }) => {
  const host = new URL(databaseUrl); if (!/^(localhost|127\.0\.0\.1)$/.test(host.hostname) || !/^\/nivenxa_synthetic_[a-z0-9_]+$/.test(host.pathname)) throw new Error('Only a local synthetic database.')
  const pool = new Pool({ connectionString: databaseUrl, max: 8 }), secret = crypto.randomBytes(32), refresh = new Map(), revoked = new Set()
  pool.on('error', () => undefined)   // the test database was made anew between two suites
    /** what a test can set: delay (ms) of every answer; down: no answer at all (the connection is cut) */
  const fault = { delay: 0, down: false }; let served = 0

  const sign = (p) => { const h = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), b = b64(JSON.stringify(p)); return `${h}.${b}.${crypto.createHmac('sha256', secret).update(h + '.' + b).digest('base64url')}` }
  const userOf = (token) => { const [h, b, s] = String(token).split('.'); if (!s || crypto.createHmac('sha256', secret).update(h + '.' + b).digest('base64url') !== s) return null; const p = JSON.parse(Buffer.from(b, 'base64url')); return p.exp * 1000 > Date.now() && !revoked.has(p.session_id) ? p : null }
  const emails = new Map()   // review only: the address the person signed in with
  const person = (id) => ({ id, aud: 'authenticated', role: 'authenticated', email: emails.get(id) || `${id.slice(0, 2)}@synthetic.invalid`, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })
  const session = (id, seconds = 3600, sid = crypto.randomUUID()) => { const now = Math.floor(Date.now() / 1000), rt = crypto.randomBytes(12).toString('hex'); refresh.set(rt, { id, sid })
    return { access_token: sign({ sub: id, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + seconds, session_id: sid }), token_type: 'bearer', expires_in: seconds, expires_at: now + seconds, refresh_token: rt, user: person(id) } }

  async function asUser(id, write, fn) {
    const c = await pool.connect()
    try {
      await c.query('begin'); await c.query(`set local role ${id ? 'authenticated' : 'anon'}`); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [id || '']); await c.query(`set local timezone = 'UTC'`)
      const r = await fn((s, p) => c.query(s, p)); await c.query(write ? 'commit' : 'rollback'); return r
    } catch (e) { await c.query('rollback').catch(() => undefined); throw e } finally { c.release() }
  }
  async function columns(q, table, list) {
    if (!list || list.replace(/\s/g, '') === '*') return 't.*'
    const parts = []
    for (const item of splitTop(list)) {
      const m = /^([a-z_][a-z0-9_]*)\s*:\s*([a-z_][a-z0-9_]*)\s*\(([\s\S]*)\)$/i.exec(item)
      if (!m) { parts.push(item === '*' ? 't.*' : 't.' + ident(item)); continue }
      const fk = (await q(`select a.attname col, fa.attname ref from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1] join pg_attribute fa on fa.attrelid = c.confrelid and fa.attnum = c.confkey[1]
        where c.contype = 'f' and c.conrelid = to_regclass('public.' || $1) and c.confrelid = to_regclass('public.' || $2) and cardinality(c.conkey) = 1`, [table, m[2]])).rows
      if (fk.length !== 1) throw bad(`embed ${m[1]}:${m[2]} needs exactly one foreign key`, 'PGRST201')
      const inner = m[3].replace(/\s/g, '') === '*' ? 'e.*' : splitTop(m[3]).map((c) => 'e.' + ident(c)).join(', ')
      parts.push(`(select to_jsonb(x) from (select ${inner} from public.${ident(m[2])} e where e.${ident(fk[0].ref)} = t.${ident(fk[0].col)}) x) as ${ident(m[1])}`)
    }
    return parts.join(', ')
  }
  /** one condition: column + "eq.5", "not.is.null", "in.(a,b)" */
  function condition(col, expr, params) {
    let not = false; if (expr.startsWith('not.')) { not = true; expr = expr.slice(4) }
    const i = expr.indexOf('.'), op = expr.slice(0, i), v = expr.slice(i + 1), c = 't.' + ident(col), put = (x) => { params.push(x); return '$' + params.length }
    let s
    if (op === 'is') { if (!['null', 'true', 'false'].includes(v)) throw bad('is.' + v); s = `${c} is ${v}` }
    else if (op === 'in') s = `${c} = any(${put(splitTop(v.replace(/^\(|\)$/g, '')).map((x) => x.replace(/^"|"$/g, '')))})`
    else if (op === 'ilike') s = `${c} ilike ${put(v.replace(/\*/g, '%'))}`
    else if (OPS[op]) s = `${c} ${OPS[op]} ${put(v)}`
    else throw bad('operator not supported: ' + op)
    return not ? `not (${s})` : s
  }

  async function rest(req, url, body, uid) {
    const name = url.pathname.replace('/rest/v1/', ''), accept = String(req.headers.accept || ''), prefer = String(req.headers.prefer || ''), one = accept.includes('vnd.pgrst.object')
    if (name.startsWith('rpc/')) {
      const fn = name.slice(4), args = body || {}, keys = Object.keys(args)
      return asUser(uid, true, async (q) => {
        const f = (await q(`select p.proretset, p.prorettype::regtype::text rt, t.typtype, p.proargnames names, coalesce(p.proargmodes::text[], null) modes, (select array_agg(format_type(x, null) order by o) from unnest(coalesce(p.proallargtypes, p.proargtypes::oid[])) with ordinality a(x, o)) types
          from pg_proc p join pg_type t on t.oid = p.prorettype where p.pronamespace = 'public'::regnamespace and p.proname = $1`, [fn])).rows.filter((r) => keys.every((k) => (r.names || []).includes(k)))
        if (f.length !== 1) throw bad(`Could not find the function public.${fn} in the schema cache`, 'PGRST202', 404)
        const type = (k) => f[0].types[f[0].names.indexOf(k)]
        const call = `public.${ident(fn)}(${keys.map((k) => `${ident(k)} => (select ${ident(k)} from a)`).join(', ')})`
        const withA = keys.length ? `with a as (select * from json_to_record($1) as _(${keys.map((k) => `${ident(k)} ${type(k)}`).join(', ')})) ` : '', p = keys.length ? [JSON.stringify(args)] : []
        if (f[0].rt === 'void') { await q(`${withA}select ${call}`, p); return { status: 204, body: null } }
        if (f[0].proretset) { const rows = (await q(`${withA}select coalesce(json_agg(r), '[]')::text x from ${call} r`, p)).rows[0].x; return { status: 200, raw: rows } }
        return { status: 200, raw: (await q(`${withA}select coalesce(to_json(${call})::text, 'null') x`, p)).rows[0].x }
      })
    }
    const table = name, params = [], where = [], P = url.searchParams, RESERVED = ['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or']
    for (const [k, v] of P) if (!RESERVED.includes(k)) where.push(condition(k, v, params))
    for (const v of P.getAll('or')) where.push('(' + splitTop(v.replace(/^\(|\)$/g, '')).map((x) => { const i = x.indexOf('.'); return condition(x.slice(0, i), x.slice(i + 1), params) }).join(' or ') + ')')
    const T = `public.${ident(table)}`, W = where.length ? ' where ' + where.join(' and ') : ''
    const answer = (rows, extra = {}) => { if (one && rows.length !== 1) throw bad('JSON object requested, multiple (or no) rows returned', 'PGRST116', 406); return { status: 200, body: one ? rows[0] : rows, ...extra } }
    if (req.method === 'GET' || req.method === 'HEAD') return asUser(uid, false, async (q) => {
      const total = /count=exact/.test(prefer) ? Number((await q(`select count(*) n from ${T} t${W}`, params)).rows[0].n) : null
      const order = (P.get('order') || '').split(',').filter(Boolean).map((o) => { const [c, ...m] = o.split('.'); return `${ident(c)} ${m.includes('desc') ? 'desc' : 'asc'}${m.includes('nullsfirst') ? ' nulls first' : m.includes('nullslast') ? ' nulls last' : ''}` })
      const off = Number(P.get('offset') || 0), lim = Math.min(Number(P.get('limit') || 1000), 1000)
      const rows = req.method === 'HEAD' ? [] : (await q(`select to_json(y) j from (select ${await columns(q, table, P.get('select'))} from ${T} t${W}${order.length ? ' order by ' + order.join(', ') : ''} limit ${lim} offset ${off}) y`, params)).rows.map((r) => r.j)
      return answer(rows, { range: `${rows.length ? `${off}-${off + rows.length - 1}` : '*'}/${total ?? '*'}` })
    })
    return asUser(uid, true, async (q) => {
      const back = /return=representation/.test(prefer); let sql
      if (req.method === 'DELETE') sql = `delete from ${T} t${W}`
      else {
        const rows = Array.isArray(body) ? body : [body], cols = [...new Set(rows.flatMap((r) => Object.keys(r)))].map(ident)
        params.push(JSON.stringify(req.method === 'PATCH' ? rows[0] : rows)); const J = `$${params.length}::json`
        if (req.method === 'PATCH') sql = `update ${T} t set ${cols.map((c) => `${c} = (select r.${c} from json_populate_record(null::${T}, ${J}) r)`).join(', ')}${W}`
        else { const up = /resolution=(merge|ignore)-duplicates/.exec(prefer), key = (P.get('on_conflict') || 'id').split(',').map(ident).join(', ')
          sql = `insert into ${T} as t (${cols.join(', ')}) select ${cols.map((c) => 'r.' + c).join(', ')} from json_populate_recordset(null::${T}, ${J}) r` + (up ? ` on conflict (${key}) ${up[1] === 'ignore' ? 'do nothing' : 'do update set ' + cols.map((c) => `${c} = excluded.${c}`).join(', ')}` : '') }
      }
      if (!back) { await q(sql, params); return { status: req.method === 'POST' ? 201 : 204, body: null } }
      const rows = (await q(`with w as (${sql} returning ${await columns(q, table, P.get('select'))}) select to_json(w) j from w`, params)).rows.map((r) => r.j)
      return answer(rows, { status: req.method === 'POST' ? 201 : 200 })
    })
  }

  // ── review only: signing in with the fixed code, and files ──
  const signIn = async (what, body) => {
    const email = String(body.email || '').trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw Object.assign(new Error('Unable to validate email address: invalid format'), { status: 400, code: 'validation_failed' })
    let u = (await pool.query('select id from auth.users where lower(email) = $1', [email])).rows[0]
    if (what === 'otp') { if (!u && !body.create_user) throw Object.assign(new Error('Signups not allowed for otp'), { status: 422, code: 'otp_disabled' }); return {} }
    if (body.token !== reviewCode) throw Object.assign(new Error('Token has expired or is invalid'), { status: 403, code: 'otp_expired' })
    if (!u) u = (await pool.query('insert into auth.users (id, email) values (gen_random_uuid(), $1) returning id', [email])).rows[0]
    emails.set(u.id, email); return session(u.id)
  }
  const knowEmail = async (id) => { if (reviewCode && !emails.has(id)) { const e = (await pool.query('select email from auth.users where id = $1', [id])).rows[0]; if (e) emails.set(id, e.email) } }
  const signed = new Map()
  async function files(req, url, raw, uid) {
    const p = decodeURIComponent(url.pathname.replace('/storage/v1/object/', '')), json = () => JSON.parse(raw.toString() || '{}')
    const split = (x) => { const i = x.indexOf('/'); return i < 0 ? [x, ''] : [x.slice(0, i), x.slice(i + 1)] }, disk = (b, n) => path.join(filesDir, crypto.createHash('sha256').update(b + '/' + n).digest('hex'))
    const gone = () => Object.assign(new Error('Object not found'), { status: 400, code: 'not_found' })
    const read = async (b, n) => { const o = await asUser(uid, false, (q) => q('select metadata from storage.objects where bucket_id = $1 and name = $2', [b, n])); if (!o.rowCount || !fs.existsSync(disk(b, n))) throw gone(); return { bytes: fs.readFileSync(disk(b, n)), type: (o.rows[0].metadata || {}).mimetype || 'application/octet-stream' } }
    if (req.method === 'GET' && p.startsWith('sign/')) { const s = signed.get(url.searchParams.get('token')); if (!s || s.until < Date.now() || s.path !== p.slice(5)) throw gone(); return s.file }
    if (req.method === 'POST' && p.startsWith('sign/')) { const file = await read(...split(p.slice(5))), token = crypto.randomBytes(16).toString('hex'); signed.set(token, { path: p.slice(5), file, until: Date.now() + (json().expiresIn || 600) * 1000 }); return { json: { signedURL: `/object/sign/${p.slice(5).split('/').map(encodeURIComponent).join('/')}?token=${token}` } } }
    if (req.method === 'GET') return read(...split(p.replace(/^authenticated\//, '')))
    if (req.method === 'DELETE') { const out = []; for (const n of json().prefixes || []) { const r = await asUser(uid, true, (q) => q('delete from storage.objects where bucket_id = $1 and name = $2 returning name', [p, n])); if (r.rowCount) { fs.rmSync(disk(p, n), { force: true }); out.push({ name: n }) } } return { json: out } }
    if (req.method === 'POST') {
      const [b, n] = split(p), type = String(req.headers['content-type'] || ''); let bytes = raw, mime = type
      if (type.startsWith('multipart/')) { const form = await new Response(raw, { headers: { 'content-type': type } }).formData(), f = [...form.values()].find((v) => typeof v !== 'string'); bytes = Buffer.from(await f.arrayBuffer()); mime = f.type }
      await asUser(uid, true, (q) => q('insert into storage.objects (bucket_id, name, owner, metadata) values ($1, $2, $3, $4)', [b, n, uid, JSON.stringify({ mimetype: mime, size: bytes.length })]))
      fs.mkdirSync(filesDir, { recursive: true }); fs.writeFileSync(disk(b, n), bytes); return { json: { Key: p, Id: crypto.randomUUID() } }
    }
    throw bad('not part of the local service: ' + req.method + ' ' + url.pathname)
  }

  const server = http.createServer(async (req, res) => {
    served++
    const send = (status, body, headers = {}) => { const text = body === null || body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body); res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*', ...headers }); res.end(req.method === 'HEAD' ? '' : text) }
    try {
      if (req.method === 'OPTIONS') return send(204, null)
      const chunks = []; for await (const c of req) chunks.push(c)
      const control = /^\/__test\/(\w+)$/.exec(req.url)
      if (control && req.method === 'POST' && !req.headers.origin) {
        const a = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}
        if (control[1] === 'session') { const s = session(a.user, a.seconds || 3600), v = 'base64-' + b64(JSON.stringify(s)), size = 3180, parts = v.match(new RegExp(`.{1,${size}}`, 'g')); return send(200, { sid: JSON.parse(Buffer.from(s.access_token.split('.')[1], 'base64url')).session_id, cookies: parts.map((x, i) => ({ name: 'sb-127-auth-token' + (parts.length > 1 ? '.' + i : ''), value: x })) }) }
        if (control[1] === 'fault') { Object.assign(fault, { delay: 0, down: false }, a); return send(200, fault) }
        if (control[1] === 'revoke') { revoked.add(a.sid); return send(200, {}) }
        return send(404, {})
      }
      if (fault.down) return req.socket.destroy()
      if (fault.delay) await new Promise((r) => setTimeout(r, fault.delay))
      const url = new URL(req.url, 'http://x'), isFile = url.pathname.startsWith('/storage/v1/object/'), body = chunks.length && !isFile ? JSON.parse(Buffer.concat(chunks).toString()) : null, claims = userOf((req.headers.authorization || '').replace(/^Bearer /i, ''))
      if (claims) await knowEmail(claims.sub)
      if (isFile && filesDir) { const a = await files(req, url, Buffer.concat(chunks), claims && claims.sub); if (a.json) return send(200, a.json); res.writeHead(200, { 'content-type': a.type, 'content-length': a.bytes.length, 'access-control-allow-origin': '*' }); return res.end(a.bytes) }
      if (reviewCode && (url.pathname === '/auth/v1/otp' || url.pathname === '/auth/v1/verify')) return send(200, await signIn(url.pathname.slice(9), body))
      if (url.pathname === '/auth/v1/.well-known/jwks.json') return send(200, { keys: [] })
      if (url.pathname === '/auth/v1/user') return claims ? send(200, person(claims.sub)) : send(403, { code: 403, error_code: 'bad_jwt', msg: 'invalid JWT' })
      if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token') { const r = refresh.get(body.refresh_token); if (!r || revoked.has(r.sid)) return send(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' }); return send(200, session(r.id, 3600, r.sid)) }
      if (url.pathname === '/auth/v1/logout') { if (claims) revoked.add(claims.session_id); return send(204, null) }
      if (!url.pathname.startsWith('/rest/v1/')) return send(404, { message: 'not part of the local service: ' + url.pathname })
      if (req.headers.authorization && !claims && (req.headers.authorization.match(/\./g) || []).length === 2) return send(401, { code: 'PGRST303', message: 'JWT expired' })
      const a = await rest(req, url, body, claims && claims.sub); send(a.status, a.raw ?? a.body, a.range ? { 'content-range': a.range } : {})
    } catch (e) { send(e.status || (e.code === '42501' ? 403 : e.code === '23505' ? 409 : 400), { code: e.code || 'XX000', message: e.message, details: null, hint: null, ...(req.url.startsWith('/auth/') ? { error_code: e.code, msg: e.message } : {}) }) }
  })
  await new Promise((r, j) => { server.once('error', j); server.listen(port, '127.0.0.1', r) })
  return {
    url: `http://127.0.0.1:${port}`, served: () => served,
    async stop() { server.closeAllConnections(); await new Promise((r) => server.close(r)); await pool.end() },
  }
}
