-- CR-02 POST-DEPLOY VERIFICATION (read-only). One row per check; seq 0 is the overall result. Checks 1-3 belong to part A, checks 4-5 to part B:
-- after part A alone, read checks 1-3 (checks 4-5 stay FAIL until part B is approved and applied).
-- Revision 2 (19 Dec 2026, R-A2): check 1 covers all 16 Living sequences (living_*, biz_* and fnd_*). On an already-compliant database (staging, measured 18 Dec)
-- checks 1-3 pass with or without part A.
with
c1 as (select count(*) n, string_agg(c.relname::text, ', ' order by c.relname) d from pg_class c
       where c.relkind = 'S' and c.relnamespace = 'public'::regnamespace and (c.relname like 'living\_%' or c.relname like 'biz\_%' or c.relname like 'fnd\_%')
         and (has_sequence_privilege('anon', c.oid, 'USAGE') or has_sequence_privilege('anon', c.oid, 'SELECT') or has_sequence_privilege('anon', c.oid, 'UPDATE')
              or has_sequence_privilege('authenticated', c.oid, 'UPDATE'))),
c2 as (select count(*) n, string_agg(c.relname::text || ':' || p, ', ' order by c.relname) d from pg_class c cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
       where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m','f') and (c.relname like 'living\_%' or c.relname like 'biz\_%') and has_table_privilege('anon', c.oid, p)),
-- the three caller-identity helpers stay executable on purpose (storage policies call them; legacy privilege hardening, L1)
c3 as (select count(*) n, string_agg(p.oid::regprocedure::text, ', ') d from pg_proc p
       where p.pronamespace = 'public'::regnamespace and (p.proname like 'living\_%' or p.proname like 'biz\_%') and has_function_privilege('anon', p.oid, 'EXECUTE')
         and p.proname not in ('living_my_apartment_id', 'living_my_role', 'living_owner_flat_id')),
dt as (select a.grantee, a.privilege_type from pg_default_acl d cross join lateral aclexplode(d.defaclacl) a
       where d.defaclrole = 'postgres'::regrole and d.defaclnamespace = 'public'::regnamespace and d.defaclobjtype = 'r'),
c4 as (select count(*) n, string_agg(a.grantee::regrole::text || ':' || a.privilege_type, ', ') d from dt a
       where a.grantee in ('anon'::regrole, 'authenticated'::regrole) and a.privilege_type in ('TRUNCATE','REFERENCES','TRIGGER','MAINTAIN')),
c5 as (select count(*) n, string_agg(a.privilege_type, ', ') d from pg_default_acl d cross join lateral aclexplode(d.defaclacl) a
       where d.defaclrole = 'postgres'::regrole and d.defaclnamespace = 'public'::regnamespace and d.defaclobjtype = 'S' and a.grantee = 'anon'::regrole),
rows as (
  select 1 seq, 'A: no Living sequence is usable by anon, nor updatable by authenticated' chk, case when n = 0 then 'PASS' else 'FAIL' end status, coalesce(d, '') detail from c1
  union all select 2, 'A: no Living table, view or foreign table grants anon anything', case when n = 0 then 'PASS' else 'FAIL' end, coalesce(d, '') from c2
  union all select 3, 'A: no Living function is executable by anon (except the three identity helpers kept by L1)', case when n = 0 then 'PASS' else 'FAIL' end, coalesce(d, '') from c3
  union all select 4, 'B: new public tables no longer start with TRUNCATE, REFERENCES, TRIGGER or MAINTAIN for anon or authenticated', case when n = 0 then 'PASS' else 'FAIL' end, coalesce(d, '') from c4
  union all select 5, 'B: new public sequences no longer start open to anon', case when n = 0 then 'PASS' else 'FAIL' end, coalesce(d, '') from c5
)
select 0 seq, 'overall' chk, case when bool_and(status = 'PASS') then 'PASS' else 'FAIL' end status, '' detail from rows
union all select * from rows
order by seq;
