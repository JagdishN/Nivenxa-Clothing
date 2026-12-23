-- LIVING ADJUSTMENT PREVIEW AND REGISTRATION (package 7h, 20261231990000): RE-ENABLE after adjustment-preview-registration-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted to signed-in users.
-- It refuses to run unless no client holds a write privilege on a foundation or business table. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regprocedure('public.biz_publish_month_checked(uuid,date,text,text)') is null then raise exception 'the package is not installed'; end if;
  if exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')) then raise exception 'a client holds a write privilege: do not re-enable'; end if;
  foreach s in array array['public.biz_publish_month_checked(uuid,date,text,text)', 'public.living_register_apartment(text,text,text,text,integer,text[])']::text[] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
