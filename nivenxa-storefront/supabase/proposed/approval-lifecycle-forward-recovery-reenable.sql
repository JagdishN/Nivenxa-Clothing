-- LIVING APPROVAL-GATED FINANCIAL CONFIGURATION (package 6j, 20261225): RE-ENABLE after approval-lifecycle-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted for this package: SELECT on its tables and views and EXECUTE on its client-callable functions to signed-in users (never on internal helpers, never to anon or PUBLIC).
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege, so it cannot restore access to a weakened database. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_change_requests') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_approval_rule_roles', 'public.biz_approval_rules', 'public.biz_change_approval_rule', 'public.biz_change_approval_rule_roles', 'public.biz_change_billing_config', 'public.biz_change_category_policy', 'public.biz_change_gap_decision', 'public.biz_change_maintenance_policy', 'public.biz_change_policy_type_rates', 'public.biz_change_requests', 'public.biz_change_supplementary', 'public.biz_change_supply_mode', 'public.biz_change_tariff_slabs', 'public.biz_change_water_tariff'] loop
    if to_regclass(s) is not null and not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_v_approval_rules', 'public.biz_v_change_requests'] loop
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_apply_change(uuid,boolean)', 'public.biz_decide_change(uuid,boolean,text,boolean)', 'public.biz_propose_approval_rule(uuid,text,date,text,numeric,numeric,boolean,text[],text[],text)', 'public.biz_propose_billing_config(uuid,date,text,integer,integer,integer,text,text,text,text)', 'public.biz_propose_category_policy(uuid,text,date,text,text,text)', 'public.biz_propose_maintenance_policy(uuid,date,text,numeric,numeric,jsonb,numeric,text,boolean,integer,text,text)', 'public.biz_propose_service_gap_decision(uuid,text,date,integer,text)', 'public.biz_propose_supplementary_period(uuid,date,text,text,text)', 'public.biz_propose_water_supply_mode(uuid,date,text,text)', 'public.biz_propose_water_tariff(uuid,date,text,text,numeric,text,jsonb,text,text,numeric,numeric,text,numeric,text,text,numeric,text,jsonb,text,text)', 'public.biz_withdraw_change(uuid,text)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
