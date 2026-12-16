-- LIVING INITIAL SETTINGS, APARTMENT LIFECYCLE AND ACTIVATION (package 7k, 20261231999500): RE-ENABLE after lifecycle-activation-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted (EXECUTE on the three client functions to signed-in users).
-- It refuses to run unless every lifecycle guard is still enabled and no client holds a write privilege on a foundation or business table. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_apartment_activations') is null then raise exception 'the package is not installed'; end if;
  if exists (select 1 from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE')) then raise exception 'a client holds a write privilege on a financial table: resolve that first'; end if;
  if (select count(*) from pg_trigger t where not t.tgisinternal and t.tgenabled = 'O' and t.tgname in ('biz_activation_guard', 'biz_lifecycle_guard', 'living_lifecycle_guard', 'biz_opening_lifecycle_guard')) <> 46 then raise exception 'a lifecycle guard is missing or disabled: resolve that first'; end if;
  foreach s in array array['public.biz_activate_apartment(uuid,text,boolean)', 'public.biz_activation_preview(uuid)', 'public.fnd_apply_initial_settings(uuid,text,date,date,text)'] loop
    execute format('grant execute on function %s to authenticated', s);
  end loop;
end $$;
commit;
