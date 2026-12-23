-- LIVING MAINTENANCE POLICIES AND ACTUAL-EXPENSE MAINTENANCE (package 6d, 20261219): RE-ENABLE after maintenance-policies-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted for this package: SELECT on its tables and views and EXECUTE on its client-callable functions to signed-in users (never on internal helpers, never to anon or PUBLIC).
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege, so it cannot restore access to a weakened database. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_maintenance_policies') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_maintenance_policies', 'public.biz_policy_expense_basis'] loop
    if to_regclass(s) is not null and not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_v_maintenance_policies', 'public.biz_v_maintenance_policy_issues', 'public.biz_v_policy_expense_basis'] loop
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_apply_maintenance_policy(uuid)', 'public.biz_maintenance_policy_in_force(uuid,date)', 'public.biz_maintenance_preview(uuid,date)', 'public.biz_set_maintenance_policy(uuid,date,text,numeric,numeric,jsonb,numeric,text,boolean,integer,text)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
