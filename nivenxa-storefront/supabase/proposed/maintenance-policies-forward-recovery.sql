-- LIVING MAINTENANCE POLICIES AND ACTUAL-EXPENSE MAINTENANCE (package 6d, 20261219): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261219100000_living_maintenance_policies.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 4 client function(s) and SELECT on its 2 table(s) and 3 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working.
-- To resume: maintenance-policies-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regclass('public.biz_maintenance_policies') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_apply_maintenance_policy(uuid)', 'public.biz_maintenance_policy_in_force(uuid,date)', 'public.biz_maintenance_preview(uuid,date)', 'public.biz_set_maintenance_policy(uuid,date,text,numeric,numeric,jsonb,numeric,text,boolean,integer,text)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_maintenance_policies', 'public.biz_policy_expense_basis', 'public.biz_v_maintenance_policies', 'public.biz_v_maintenance_policy_issues', 'public.biz_v_policy_expense_basis'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_apply_maintenance_policy(uuid)', 'public.biz_maintenance_policy_in_force(uuid,date)', 'public.biz_maintenance_preview(uuid,date)', 'public.biz_set_maintenance_policy(uuid,date,text,numeric,numeric,jsonb,numeric,text,boolean,integer,text)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
