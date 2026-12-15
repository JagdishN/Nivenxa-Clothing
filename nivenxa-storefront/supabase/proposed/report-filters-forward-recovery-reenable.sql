-- LIVING REPORT FILTERS, SOURCE RECORDS AND BUDGET AGAINST ACTUAL (package 7j, 20261231997000): RE-ENABLE after report-filters-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted (EXECUTE on the three report functions to signed-in users).
-- It refuses to run unless no client holds a write privilege on a foundation or business table. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regprocedure('public.biz_report_entries(uuid,text,date,date,uuid,uuid,text,text,integer,integer)') is null then raise exception 'the package is not installed'; end if;
  if exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE')) then raise exception 'a client can write to a financial table: fix that first'; end if;
  foreach s in array array['public.biz_report_entries(uuid,text,date,date,uuid,uuid,text,text,integer,integer)', 'public.biz_report_source(uuid,uuid)', 'public.biz_report_budget(uuid,date,date)'] loop
    execute format('grant execute on function %s to authenticated', s);
  end loop;
end $$;
commit;
