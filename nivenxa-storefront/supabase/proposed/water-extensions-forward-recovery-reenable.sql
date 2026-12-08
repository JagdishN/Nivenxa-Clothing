-- LIVING WATER EXTENSIONS (package 6, 20261215): RE-ENABLE after water-extensions-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted for this package: SELECT on its tables and views and EXECUTE on its client-callable functions to signed-in users (never on internal helpers, never to anon or PUBLIC).
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege, so it cannot restore access to a weakened database. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_water_tariffs') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_water_common_estimates', 'public.biz_water_config', 'public.biz_water_flat_modes', 'public.biz_water_gap_carryforwards', 'public.biz_water_gap_policies', 'public.biz_water_meter_mappings', 'public.biz_water_tariff_slabs', 'public.biz_water_tariffs'] loop
    if to_regclass(s) is not null and not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_v_common_water_component', 'public.biz_v_water_billing_detail', 'public.biz_v_water_common_estimates', 'public.biz_v_water_config', 'public.biz_v_water_flat_modes', 'public.biz_v_water_gap_carryforwards', 'public.biz_v_water_gap_policy', 'public.biz_v_water_meter_mappings', 'public.biz_v_water_tariffs'] loop
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_water_add_additional_meter(uuid,uuid,text,date,text)', 'public.biz_water_basis_for(uuid,date)', 'public.biz_water_cancel_gap_carry(uuid,text)', 'public.biz_water_common_meter_in_service(uuid,date)', 'public.biz_water_decide_gap_carry(uuid,boolean,text)', 'public.biz_water_map_meter(uuid,date,uuid,text)', 'public.biz_water_preview_charge(uuid,date,numeric)', 'public.biz_water_preview_period(uuid)', 'public.biz_water_propose_gap_carry(uuid,date,numeric,date,text)', 'public.biz_water_set_billing_basis(uuid,text,date,text)', 'public.biz_water_set_common_estimate(uuid,date,numeric,text)', 'public.biz_water_set_flat_mode(uuid,uuid,date,text,text)', 'public.biz_water_set_gap_policy(uuid,text,numeric,text,boolean)', 'public.biz_water_set_tariff(uuid,date,text,text,numeric,text,jsonb,text,text,numeric,numeric,text,numeric,text,text,numeric,text,jsonb,text)', 'public.biz_water_setup_issues(uuid,date)', 'public.biz_water_tariff_in_force(uuid,date)', 'public.biz_water_unmap_meter(uuid,date,text)', 'public.biz_water_prepare_period(uuid)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
