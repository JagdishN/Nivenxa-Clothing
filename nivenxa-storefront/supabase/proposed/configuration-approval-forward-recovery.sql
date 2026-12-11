-- LIVING FLAT AND WATER CONFIGURATION APPROVAL (package 6t, 20261231): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231400000_living_flat_and_water_configuration_approval.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 4 proposal function(s) and SELECT on its 6 table(s) and 2 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working. While it is off, flat and water configuration cannot be proposed at all (the direct setters still refuse), requests already made can still be decided, and billing carries on with the configuration in force.
-- To resume: configuration-approval-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regprocedure('public.biz_propose_flat_config(uuid,date,numeric,boolean,text,text)') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_propose_flat_config(uuid,date,numeric,boolean,text,text)', 'public.biz_propose_flat_water_mode(uuid,date,text,text)', 'public.biz_propose_water_basis(uuid,date,text,date,text)', 'public.biz_propose_water_rule(uuid,date,text,numeric,text,text)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_change_flat_config', 'public.biz_change_flat_effects', 'public.biz_change_flat_water_mode', 'public.biz_change_published', 'public.biz_change_water_basis', 'public.biz_change_water_rule', 'public.biz_v_change_details', 'public.biz_v_change_flat_effects'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_propose_flat_config(uuid,date,numeric,boolean,text,text)', 'public.biz_propose_flat_water_mode(uuid,date,text,text)', 'public.biz_propose_water_basis(uuid,date,text,date,text)', 'public.biz_propose_water_rule(uuid,date,text,numeric,text,text)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
