-- LIVING REPORTING VIEWS (package 7i, 20261231995000): RE-ENABLE after reporting-views-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted to signed-in users (SELECT on the spending view).
-- It refuses to run unless no client holds a write privilege on a foundation or business table. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
begin
  if to_regclass('public.biz_v_report_spending') is null then raise exception 'the package is not installed'; end if;
  if exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE')) then raise exception 'a client can write to a financial table: fix that first'; end if;
  grant select on public.biz_v_report_spending to authenticated;
end $$;
commit;
