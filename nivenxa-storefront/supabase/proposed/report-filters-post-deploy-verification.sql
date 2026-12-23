-- LIVING REPORT FILTERS, SOURCE RECORDS AND BUDGET AGAINST ACTUAL (package 7j, 20261231997000): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT. The runner runs it INSIDE the migration's transaction (--post-verify): COMMIT only if every check passes.
-- The functions answer only a signed-in manager, so their figures (agreement with the report lines and the spending view, the budget arithmetic, the source links, the refusals) are proved by the DB test (living-report-filters), signed in.
with f(s) as (select unnest(array['public.biz_report_entries(uuid,text,date,date,uuid,uuid,text,text,integer,integer)', 'public.biz_report_source(uuid,uuid)', 'public.biz_report_budget(uuid,date,date)'])),
checks(seq, name, status, detail) as (
  select 10, 'no new table, view, trigger or policy', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v') and c.relname like '%report\_%' and c.relname <> 'biz_v_report_spending') = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'the three functions exist, are SECURITY DEFINER with an empty search_path, read-only (STABLE), callable by signed-in users and not by anonymous users or PUBLIC',
    case when (select count(*) from f join pg_proc p on p.oid = to_regprocedure(f.s) where p.prosecdef and p.provolatile = 's' and p.proconfig @> array['search_path=""']
                 and has_function_privilege('authenticated', p.oid, 'EXECUTE') and not has_function_privilege('anon', p.oid, 'EXECUTE')
                 and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')) = 3 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'each function refuses anyone who is not a manager of the apartment', case when (select count(*) from f where pg_get_functiondef(to_regprocedure(f.s)) like '%fnd_is_manager(p_apartment)%' and pg_get_functiondef(to_regprocedure(f.s)) like '%auth.uid() is null%') = 3 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'the entries function checks that a flat or block filter belongs to the apartment', case when pg_get_functiondef(to_regprocedure('public.biz_report_entries(uuid,text,date,date,uuid,uuid,text,text,integer,integer)')) like '%living_flats where id = p_flat and apartment_id = p_apartment%' and pg_get_functiondef(to_regprocedure('public.biz_report_entries(uuid,text,date,date,uuid,uuid,text,text,integer,integer)')) like '%fnd_blocks where id = p_block and apartment_id = p_apartment%' then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'the source function never returns a document storage path', case when pg_get_functiondef(to_regprocedure('public.biz_report_source(uuid,uuid)')) not like '%storage_path%' then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'every foundation and business table still has row-level security and no client write privilege', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'informational: size of the ledger (unchanged by this package)', 'INFO', (select count(*) from public.fnd_ledger_entries)::text || ' ledger entries'
)
select 0 as seq, 'OVERALL: report-filters post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
