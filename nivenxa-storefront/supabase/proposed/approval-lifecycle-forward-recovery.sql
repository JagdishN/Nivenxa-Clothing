-- LIVING APPROVAL-GATED FINANCIAL CONFIGURATION (package 6j, 20261225): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261225100000_living_approval_lifecycle.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 11 client function(s) and SELECT on its 14 table(s) and 2 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working.
-- To resume: approval-lifecycle-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regclass('public.biz_change_requests') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_apply_change(uuid,boolean)', 'public.biz_decide_change(uuid,boolean,text,boolean)', 'public.biz_propose_approval_rule(uuid,text,date,text,numeric,numeric,boolean,text[],text[],text)', 'public.biz_propose_billing_config(uuid,date,text,integer,integer,integer,text,text,text,text)', 'public.biz_propose_category_policy(uuid,text,date,text,text,text)', 'public.biz_propose_maintenance_policy(uuid,date,text,numeric,numeric,jsonb,numeric,text,boolean,integer,text,text)', 'public.biz_propose_service_gap_decision(uuid,text,date,integer,text)', 'public.biz_propose_supplementary_period(uuid,date,text,text,text)', 'public.biz_propose_water_supply_mode(uuid,date,text,text)', 'public.biz_propose_water_tariff(uuid,date,text,text,numeric,text,jsonb,text,text,numeric,numeric,text,numeric,text,text,numeric,text,jsonb,text,text)', 'public.biz_withdraw_change(uuid,text)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_approval_rule_roles', 'public.biz_approval_rules', 'public.biz_change_approval_rule', 'public.biz_change_approval_rule_roles', 'public.biz_change_billing_config', 'public.biz_change_category_policy', 'public.biz_change_gap_decision', 'public.biz_change_maintenance_policy', 'public.biz_change_policy_type_rates', 'public.biz_change_requests', 'public.biz_change_supplementary', 'public.biz_change_supply_mode', 'public.biz_change_tariff_slabs', 'public.biz_change_water_tariff', 'public.biz_v_approval_rules', 'public.biz_v_change_requests'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_apply_change(uuid,boolean)', 'public.biz_decide_change(uuid,boolean,text,boolean)', 'public.biz_propose_approval_rule(uuid,text,date,text,numeric,numeric,boolean,text[],text[],text)', 'public.biz_propose_billing_config(uuid,date,text,integer,integer,integer,text,text,text,text)', 'public.biz_propose_category_policy(uuid,text,date,text,text,text)', 'public.biz_propose_maintenance_policy(uuid,date,text,numeric,numeric,jsonb,numeric,text,boolean,integer,text,text)', 'public.biz_propose_service_gap_decision(uuid,text,date,integer,text)', 'public.biz_propose_supplementary_period(uuid,date,text,text,text)', 'public.biz_propose_water_supply_mode(uuid,date,text,text)', 'public.biz_propose_water_tariff(uuid,date,text,text,numeric,text,jsonb,text,text,numeric,numeric,text,numeric,text,text,numeric,text,jsonb,text,text)', 'public.biz_withdraw_change(uuid,text)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
