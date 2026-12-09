-- LIVING BUDGET-BASED MAINTENANCE AND BUDGET RECONCILIATION (package 6l, 20261227): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261227100000_living_budget_maintenance.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 3 client function(s) and SELECT on its 8 table(s) and 4 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working.
-- To resume: budget-maintenance-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regclass('public.biz_maintenance_budgets') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_propose_budget_outcome(uuid,text,numeric,uuid,text)', 'public.biz_propose_maintenance_budget(uuid,date,integer,text,text,numeric,jsonb,text,text)', 'public.biz_record_budget_reconciliation(uuid,date)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_budget_lines', 'public.biz_budget_outcomes', 'public.biz_budget_reconciliation_lines', 'public.biz_budget_reconciliations', 'public.biz_change_budget', 'public.biz_change_budget_lines', 'public.biz_change_budget_outcome', 'public.biz_maintenance_budgets', 'public.biz_v_budget_lines', 'public.biz_v_budget_reconciliation_lines', 'public.biz_v_budget_reconciliations', 'public.biz_v_maintenance_budgets'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_propose_budget_outcome(uuid,text,numeric,uuid,text)', 'public.biz_propose_maintenance_budget(uuid,date,integer,text,text,numeric,jsonb,text,text)', 'public.biz_record_budget_reconciliation(uuid,date)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
