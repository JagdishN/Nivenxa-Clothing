-- CR-02 PRE-CHECK (read-only; PROPOSAL, not approved for any hosted database). Run before part A or part B, and keep the output: its restore_sql column IS the rollback.
-- It reads (1) the schema-wide default privileges in public, (2) every privilege held on a Living sequence, (3) anon privileges on Living tables and views, (4) Living
-- functions executable by anon or PUBLIC. Nothing is changed. Every restore statement recreates exactly one privilege that exists now, so applying them all after
-- part A or part B returns the database to the state read here, no more and no less.
with
defaults as (
  select 'default privileges' as section,
         pg_get_userbyid(d.defaclrole) || ' / ' || coalesce(d.defaclnamespace::regnamespace::text, 'all schemas') || ' / ' ||
           case d.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions' when 'T' then 'types' when 'n' then 'schemas' end as object,
         coalesce(nullif(a.grantee, 0)::regrole::text, 'PUBLIC') || ': ' || a.privilege_type as privilege,
         format('alter default privileges for role %I%s grant %s on %s to %s;', pg_get_userbyid(d.defaclrole),
           case when d.defaclnamespace = 0 then '' else ' in schema ' || quote_ident(d.defaclnamespace::regnamespace::text) end, a.privilege_type,
           case d.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions' when 'T' then 'types' when 'n' then 'schemas' end,
           case when a.grantee = 0 then 'public' else quote_ident(a.grantee::regrole::text) end) as restore_sql
  from pg_default_acl d cross join lateral aclexplode(d.defaclacl) a
  where d.defaclnamespace in (0, 'public'::regnamespace)
),
living_sequences as (
  select 'Living sequence' as section, c.oid::regclass::text as object,
         coalesce(nullif(a.grantee, 0)::regrole::text, 'PUBLIC') || ': ' || a.privilege_type as privilege,
         format('grant %s on sequence %s to %s;', a.privilege_type, c.oid::regclass, case when a.grantee = 0 then 'public' else quote_ident(a.grantee::regrole::text) end) as restore_sql
  from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault('s', c.relowner))) a
  where c.relkind = 'S' and c.relnamespace = 'public'::regnamespace and (c.relname like 'living\_%' or c.relname like 'biz\_%')
    and a.grantee <> c.relowner
),
anon_relations as (
  select 'Living relation open to anon (should be none)' as section, c.oid::regclass::text as object, 'anon: ' || p as privilege, null::text as restore_sql
  from pg_class c cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m','f') and (c.relname like 'living\_%' or c.relname like 'biz\_%')
    and has_table_privilege('anon', c.oid, p)
),
open_functions as (
  select 'Living function executable by anon or PUBLIC' as section, p.oid::regprocedure::text as object,
         case when exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') then 'PUBLIC' else 'anon' end || ': EXECUTE' as privilege,
         null::text as restore_sql
  from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'living\_%' or p.proname like 'biz\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')
)
select section, object, privilege, restore_sql from defaults
union all select * from living_sequences
union all select * from anon_relations
union all select * from open_functions
order by 1, 2, 3;
