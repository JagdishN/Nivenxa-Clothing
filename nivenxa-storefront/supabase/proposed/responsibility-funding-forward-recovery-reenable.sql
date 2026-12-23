-- LIVING EXPENSE RESPONSIBILITY, CATEGORY FUNDING AND WATER-SUPPLY ROUTING (package 6h, 20261223): RE-ENABLE after responsibility-funding-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted for this package: SELECT on its tables and views and EXECUTE on its client-callable functions to signed-in users (never on internal helpers, never to anon or PUBLIC).
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege, so it cannot restore access to a weakened database. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_expense_responsibility') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_category_policies', 'public.biz_expense_responsibility', 'public.biz_expense_responsibility_blocks', 'public.biz_expense_responsibility_flats', 'public.biz_expense_treatment_overrides', 'public.biz_water_supply_modes'] loop
    if to_regclass(s) is not null and not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_v_category_policies', 'public.biz_v_expense_responsibility', 'public.biz_v_expense_treatment_overrides', 'public.biz_v_water_supply_modes'] loop
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_apply_category_default(uuid)', 'public.biz_create_responsible_recovery_schedule(uuid,integer,date,text)', 'public.biz_expense_treatment_default(uuid,text,date)', 'public.biz_override_expense_recovery(uuid,text,text)', 'public.biz_set_category_policy(uuid,text,date,text,text,text)', 'public.biz_set_expense_responsibility(uuid,text,uuid[],uuid[],text)', 'public.biz_set_water_supply_mode(uuid,date,text,text)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
