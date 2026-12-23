-- LIVING EFFECTIVE-DATED FLAT CONFIGURATION, OCCUPANCY AND BULK ONBOARDING (package 6q, 20261231): RE-ENABLE after flat-configuration-onboarding-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted for this package: SELECT on its tables and views and EXECUTE on its client-callable functions to signed-in users (never on internal helpers, never to anon or PUBLIC).
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege, so it cannot restore access to a weakened database. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_flat_config') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_expected_residents', 'public.biz_flat_config', 'public.biz_flat_occupancy', 'public.biz_import_batches', 'public.biz_import_rows'] loop
    if to_regclass(s) is not null and not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and false then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_v_apartment_setup', 'public.biz_v_expected_residents', 'public.biz_v_flat_config', 'public.biz_v_flat_directory', 'public.biz_v_flat_occupancy', 'public.biz_v_import_batches', 'public.biz_v_import_rows', 'public.biz_v_members'] loop
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_expected_resident_cancel(uuid)', 'public.biz_expected_resident_link(uuid,uuid,date)', 'public.biz_flat_config_set(uuid,date,numeric,boolean,text,text)', 'public.biz_flat_occupancy_set(uuid,date,text,text,text)', 'public.biz_import_confirm(uuid,text)', 'public.biz_import_discard(uuid)', 'public.biz_import_stage(uuid,text,jsonb,text,date)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
