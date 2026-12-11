-- LIVING FLAT AND WATER CONFIGURATION APPROVAL (package 6t, 20261231): RE-ENABLE after configuration-approval-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted for this package: SELECT on its tables and views and EXECUTE on its client-callable functions to signed-in users (never on internal helpers, never to anon or PUBLIC).
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege, so it cannot restore access to a weakened database. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regprocedure('public.biz_propose_flat_config(uuid,date,numeric,boolean,text,text)') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_change_flat_config', 'public.biz_change_flat_effects', 'public.biz_change_flat_water_mode', 'public.biz_change_published', 'public.biz_change_water_basis', 'public.biz_change_water_rule'] loop
    if to_regclass(s) is not null and not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_v_change_details', 'public.biz_v_change_flat_effects'] loop
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_propose_flat_config(uuid,date,numeric,boolean,text,text)', 'public.biz_propose_flat_water_mode(uuid,date,text,text)', 'public.biz_propose_water_basis(uuid,date,text,date,text)', 'public.biz_propose_water_rule(uuid,date,text,numeric,text,text)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
