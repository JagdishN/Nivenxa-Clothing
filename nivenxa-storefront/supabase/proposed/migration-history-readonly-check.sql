-- MIGRATION HISTORY CHECK: READ-ONLY (one SELECT; catalogue reads plus the history rows' identifying columns; no resident or financial data).
-- Confirms nivenxa_ops.migration_history exists with the runner's 16 columns, RLS on, no client access, the append-only trigger and function, and lists its entries.
with t as (select to_regclass('nivenxa_ops.migration_history') rel),
cols as (select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else '' end, ', ' order by a.attnum) c
         from pg_attribute a, t where a.attrelid = t.rel and a.attnum > 0 and not a.attisdropped),
tb as (select c.relrowsecurity rls, coalesce(c.relacl::text, '(default)') acl,
         has_table_privilege('anon', c.oid, 'select') anon_select, has_table_privilege('authenticated', c.oid, 'select') auth_select,
         has_table_privilege('authenticated', c.oid, 'insert') auth_insert, has_schema_privilege('anon', c.relnamespace, 'usage') anon_usage,
         has_schema_privilege('authenticated', c.relnamespace, 'usage') auth_usage
       from pg_class c, t where c.oid = t.rel),
tg as (select string_agg(tgname || ':' || tgenabled::text || ':' || pg_get_triggerdef(g.oid), ' ; ') d from pg_trigger g, t where g.tgrelid = t.rel and not g.tgisinternal),
fn as (select string_agg(p.oid::regprocedure::text || ' md5=' || md5(p.prosrc) || ' acl=' || coalesce(p.proacl::text, '(default)'), ' ; ') d
       from pg_proc p where p.pronamespace = (select oid from pg_namespace where nspname = 'nivenxa_ops')),
h as (select coalesce(json_agg(json_build_object('run', left(x.run_id::text, 8), 'file', x.file_name, 'sha', left(x.sha256, 12), 'status', x.status, 'ref', x.approval_ref,
         'at', x.finished_at) order by x.started_at), '[]'::json) e
      from (select (xpath('/row/run_id/text()', r))[1]::text::uuid run_id, (xpath('/row/file_name/text()', r))[1]::text file_name, (xpath('/row/sha256/text()', r))[1]::text sha256,
                   (xpath('/row/status/text()', r))[1]::text status, (xpath('/row/approval_ref/text()', r))[1]::text approval_ref, (xpath('/row/finished_at/text()', r))[1]::text finished_at,
                   (xpath('/row/started_at/text()', r))[1]::text started_at
            from t, unnest(xpath('/table/row', case when t.rel is null then '<table/>'::xml
                 else query_to_xml('select run_id, file_name, sha256, status, approval_ref, started_at, finished_at from nivenxa_ops.migration_history', false, false, '') end)) r) x)
select (select rel is not null from t) history_exists, (select c from cols) columns, (select row_to_json(tb) from tb) table_access, (select d from tg) triggers, (select d from fn) functions,
       (select json_array_length(e) from h) entries, (select e from h) entry_list;
