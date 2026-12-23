-- LIVING FOUNDATION (20261210100000): PRE-EXECUTION CHECK. READ-ONLY: one SELECT, catalogue reads and counts only. Run BEFORE the migration (the runner's --pre-verify, expecting PASS).
-- PASS means: this is a first run (no foundation object exists), the legacy tables and auth.uid() exist, btree_gist is usable by this role, the legacy living_flats data can carry the additive unique constraint
-- (id, apartment_id) with ZERO conflicting rows, and the Supabase roles the grants refer to exist. Nothing is merged, deleted or corrected by this script. A SQL error is a FAILED check.
with checks(seq, name, status, detail) as (
  select 10, 'the legacy tables the migration needs exist',
         case when to_regclass('public.living_apartments') is not null and to_regclass('public.living_flats') is not null and to_regclass('public.living_memberships') is not null and to_regclass('public.living_maintenance_months') is not null and to_regclass('auth.users') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'auth.uid() exists (every authorisation check reads it)', case when to_regprocedure('auth.uid()') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'no foundation object exists yet (tables, views, functions, the additive constraint): first run only',
         case when (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname like 'fnd\_%') = 0 and (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'fnd\_%') = 0
                   and not exists (select 1 from pg_constraint where conname = 'living_flats_id_apartment_uk') then 'PASS' else 'FAIL' end,
         'tables_views=' || (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname like 'fnd\_%') || ' functions=' || (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'fnd\_%')
  union all
  select 40, 'btree_gist is available on this server', case when exists (select 1 from pg_available_extensions where name = 'btree_gist') then 'PASS' else 'FAIL' end,
         coalesce((select 'default_version=' || default_version || ' installed=' || coalesce(installed_version, 'no') from pg_available_extensions where name = 'btree_gist'), 'not available')
  union all
  select 41, 'this role can install btree_gist (it is already installed, or the extension is trusted, or the role is a superuser)',
         case when exists (select 1 from pg_extension where extname = 'btree_gist') then 'PASS'
              when coalesce((select bool_or(trusted) from pg_available_extension_versions where name = 'btree_gist'), false) or (select rolsuper from pg_roles where rolname = current_user) then 'PASS' else 'FAIL' end,
         'trusted=' || coalesce((select bool_or(trusted)::text from pg_available_extension_versions where name = 'btree_gist'), 'unknown') || ' superuser=' || (select rolsuper::text from pg_roles where rolname = current_user)
  union all
  select 42, 'extension schema that will be used', 'INFO', case when exists (select 1 from pg_namespace where nspname = 'extensions') then 'extensions (Supabase convention); installed in: ' || coalesce((select n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'btree_gist'), 'not yet installed') else 'public (no extensions schema on this server)' end
  union all
  select 50, 'living_flats: no two rows share (id, apartment_id) and none has a null apartment_id (the additive unique constraint cannot be violated)',
         case when (select count(*) from (select id, apartment_id from public.living_flats group by 1, 2 having count(*) > 1) q) = 0 and (select count(*) from public.living_flats where apartment_id is null) = 0 then 'PASS' else 'FAIL' end,
         'flats=' || (select count(*) from public.living_flats) || ' duplicate_pairs=' || (select count(*) from (select id, apartment_id from public.living_flats group by 1, 2 having count(*) > 1) q) || ' null_apartment=' || (select count(*) from public.living_flats where apartment_id is null)
  union all
  select 51, 'living_flats: flats whose apartment does not exist (informational; the existing foreign key already forbids this)', 'INFO', (select count(*) from public.living_flats f where not exists (select 1 from public.living_apartments a where a.id = f.apartment_id))::text
  union all
  select 52, 'living_flats: flat numbers repeated inside one apartment (informational: the legacy unique (apartment_id, flat_no) should make this 0; NOTHING is merged or deleted by the migration)', 'INFO',
         (select count(*) from (select apartment_id, flat_no from public.living_flats group by 1, 2 having count(*) > 1) q)::text
  union all
  select 60, 'Supabase roles the grants refer to exist', case when (select count(*) from pg_roles where rolname in ('anon', 'authenticated')) = 2 then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'server version is PostgreSQL 15 or later', case when current_setting('server_version_num')::int >= 150000 then 'PASS' else 'FAIL' end, current_setting('server_version')
  union all
  select 80, 'gen_random_uuid() and sha256() are available', case when to_regprocedure('gen_random_uuid()') is not null and to_regprocedure('sha256(bytea)') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 90, 'lock impact (informational): the additive constraint builds a unique index on living_flats under a short exclusive table lock; size and open sessions', 'INFO',
         'living_flats_rows=' || (select count(*) from public.living_flats) || ' table_bytes=' || pg_total_relation_size('public.living_flats') || ' other_sessions=' || (select count(*) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid())
)
select 0 as seq, 'OVERALL: foundation pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
