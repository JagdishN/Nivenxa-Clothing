-- LIVING EFFECTIVE-DATED FLAT CONFIGURATION, OCCUPANCY AND BULK ONBOARDING (package 6q, 20261231): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231100000_living_flat_configuration_onboarding.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 7 client function(s) and SELECT on its 5 table(s) and 8 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working.
-- To resume: flat-configuration-onboarding-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regclass('public.biz_flat_config') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_expected_resident_cancel(uuid)', 'public.biz_expected_resident_link(uuid,uuid,date)', 'public.biz_flat_config_set(uuid,date,numeric,boolean,text,text)', 'public.biz_flat_occupancy_set(uuid,date,text,text,text)', 'public.biz_import_confirm(uuid,text)', 'public.biz_import_discard(uuid)', 'public.biz_import_stage(uuid,text,jsonb,text,date)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_expected_residents', 'public.biz_flat_config', 'public.biz_flat_occupancy', 'public.biz_import_batches', 'public.biz_import_rows', 'public.biz_v_apartment_setup', 'public.biz_v_expected_residents', 'public.biz_v_flat_config', 'public.biz_v_flat_directory', 'public.biz_v_flat_occupancy', 'public.biz_v_import_batches', 'public.biz_v_import_rows', 'public.biz_v_members'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_expected_resident_cancel(uuid)', 'public.biz_expected_resident_link(uuid,uuid,date)', 'public.biz_flat_config_set(uuid,date,numeric,boolean,text,text)', 'public.biz_flat_occupancy_set(uuid,date,text,text,text)', 'public.biz_import_confirm(uuid,text)', 'public.biz_import_discard(uuid)', 'public.biz_import_stage(uuid,text,jsonb,text,date)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
