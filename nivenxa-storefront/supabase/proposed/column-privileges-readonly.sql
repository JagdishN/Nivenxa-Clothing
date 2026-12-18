-- READ-ONLY: counts column-level privilege entries (pg_attribute.attacl) per schema. Catalogue only; no row data. Used to decide whether a backup made by an
-- export without column grants (before 18 Dec 2026) is complete for that database.
select n.nspname as schema_name, count(*) filter (where a.attacl is not null) as columns_with_column_privileges,
       count(distinct c.oid) filter (where a.attacl is not null) as relations_with_column_privileges
  from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
 where n.nspname in ('public', 'storage', 'nivenxa_ops') and a.attnum > 0 and not a.attisdropped
 group by n.nspname order by n.nspname
