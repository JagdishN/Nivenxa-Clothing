-- LIVING FACILITIES AND SERVICES, CATEGORY PROTECTION (package 6f, 20261221): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261221100000_living_facilities_services.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 4 client function(s) and SELECT on its 2 table(s) and 2 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working.
-- To resume: facilities-services-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regclass('public.biz_facilities') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_add_custom_facility(uuid,text,text,text)', 'public.biz_set_category_active(uuid,text,boolean)', 'public.biz_set_facility_active(uuid,boolean)', 'public.biz_set_facility_enabled(uuid,text,boolean)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_facilities', 'public.biz_facility_catalog', 'public.biz_v_expense_categories', 'public.biz_v_facilities'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_add_custom_facility(uuid,text,text,text)', 'public.biz_set_category_active(uuid,text,boolean)', 'public.biz_set_facility_active(uuid,boolean)', 'public.biz_set_facility_enabled(uuid,text,boolean)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
