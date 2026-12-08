// Schema "catalogue" of the public schema (structure only: no row data, no secrets) and a diff between two catalogues.
// Used to prove that the staging database has the same structure as production (parity) and to find drift.
const Q = {
  columns: `select table_name t, column_name c, data_type || ':' || udt_name as ty, is_nullable n, coalesce(column_default,'') d from information_schema.columns where table_schema='public'`,
  constraints: `select c.relname t, con.conname name, con.contype::text || ' ' || pg_get_constraintdef(con.oid) def from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'`,
  indexes: `select tablename t, indexname name, indexdef def from pg_indexes where schemaname='public'`,
  policies: `select tablename t, policyname name, cmd || ' ' || roles::text || ' USING ' || coalesce(qual,'-') || ' CHECK ' || coalesce(with_check,'-') def from pg_policies where schemaname='public'`,
  triggers: `select c.relname t, tg.tgname name, pg_get_triggerdef(tg.oid) def from pg_trigger tg join pg_class c on c.oid=tg.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not tg.tgisinternal`,
  functions: `select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' name, 'secdef=' || p.prosecdef::text || ' cfg=' || coalesce(p.proconfig::text,'-') || ' anon=' || has_function_privilege('anon', p.oid, 'execute')::text || ' auth=' || has_function_privilege('authenticated', p.oid, 'execute')::text || ' svc=' || has_function_privilege('service_role', p.oid, 'execute')::text def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'`,
  tables: `select c.relname name, 'rls=' || c.relrowsecurity::text as def from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r'`,
  grants: `select c.relname name, 'anon=' || coalesce((select string_agg(p,',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where has_table_privilege('anon', c.oid, p)),'-') || ' auth=' || coalesce((select string_agg(p,',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p where has_table_privilege('authenticated', c.oid, p)),'-') || ' svc=' || coalesce((select string_agg(p,',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE']) p where has_table_privilege('service_role', c.oid, p)),'-') as def from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r'`,
  buckets: `select id name, 'public=' || public::text || ' size=' || coalesce(file_size_limit::text,'-') || ' mime=' || coalesce(allowed_mime_types::text,'-') def from storage.buckets`,
}

async function extractCatalogue(client) {
  const out = {}
  for (const [k, sql] of Object.entries(Q)) {
    try { out[k] = (await client.query(sql)).rows } catch (e) { out[k] = { error: e.message } }
  }
  return out
}

const keyOf = (cat, row) => (cat === 'columns' ? `${row.t}.${row.c}` : row.t ? `${row.t}.${row.name}` : row.name)
const valOf = (cat, row) => (cat === 'columns' ? `${row.ty} null=${row.n} default=${row.d}` : row.def)

function diffCatalogues(a, b, labelA = 'A', labelB = 'B') {
  const report = {}
  let total = 0
  for (const cat of Object.keys(Q)) {
    const ra = Array.isArray(a[cat]) ? a[cat] : [], rb = Array.isArray(b[cat]) ? b[cat] : []
    const ma = new Map(ra.map((r) => [keyOf(cat, r), valOf(cat, r)])), mb = new Map(rb.map((r) => [keyOf(cat, r), valOf(cat, r)]))
    const onlyA = [...ma.keys()].filter((k) => !mb.has(k)).sort()
    const onlyB = [...mb.keys()].filter((k) => !ma.has(k)).sort()
    const different = [...ma.keys()].filter((k) => mb.has(k) && ma.get(k) !== mb.get(k)).sort().map((k) => ({ key: k, [labelA]: ma.get(k), [labelB]: mb.get(k) }))
    report[cat] = { [`only_in_${labelA}`]: onlyA, [`only_in_${labelB}`]: onlyB, different }
    total += onlyA.length + onlyB.length + different.length
  }
  return { total, report }
}

module.exports = { Q, extractCatalogue, diffCatalogues }
