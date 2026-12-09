-- LIVING EXPENSE RESPONSIBILITY, CATEGORY FUNDING AND WATER-SUPPLY ROUTING (package 6h, 20261223): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261223100000_living_responsibility_and_funding.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 7 client function(s) and SELECT on its 6 table(s) and 4 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working.
-- To resume: responsibility-funding-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regclass('public.biz_expense_responsibility') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_apply_category_default(uuid)', 'public.biz_create_responsible_recovery_schedule(uuid,integer,date,text)', 'public.biz_expense_treatment_default(uuid,text,date)', 'public.biz_override_expense_recovery(uuid,text,text)', 'public.biz_set_category_policy(uuid,text,date,text,text,text)', 'public.biz_set_expense_responsibility(uuid,text,uuid[],uuid[],text)', 'public.biz_set_water_supply_mode(uuid,date,text,text)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_category_policies', 'public.biz_expense_responsibility', 'public.biz_expense_responsibility_blocks', 'public.biz_expense_responsibility_flats', 'public.biz_expense_treatment_overrides', 'public.biz_water_supply_modes', 'public.biz_v_category_policies', 'public.biz_v_expense_responsibility', 'public.biz_v_expense_treatment_overrides', 'public.biz_v_water_supply_modes'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_apply_category_default(uuid)', 'public.biz_create_responsible_recovery_schedule(uuid,integer,date,text)', 'public.biz_expense_treatment_default(uuid,text,date)', 'public.biz_override_expense_recovery(uuid,text,text)', 'public.biz_set_category_policy(uuid,text,date,text,text,text)', 'public.biz_set_expense_responsibility(uuid,text,uuid[],uuid[],text)', 'public.biz_set_water_supply_mode(uuid,date,text,text)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
