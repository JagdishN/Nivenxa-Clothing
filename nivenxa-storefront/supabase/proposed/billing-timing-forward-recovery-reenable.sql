-- LIVING BILLING TIMING, DUE DATES AND DUPLICATE-BILLING PREVENTION (package 6g, 20261222): RE-ENABLE after billing-timing-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted for this package: SELECT on its tables and views and EXECUTE on its client-callable functions to signed-in users (never on internal helpers, never to anon or PUBLIC).
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege, so it cannot restore access to a weakened database. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_billing_config') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_billed_service', 'public.biz_billing_config', 'public.biz_due_date_history'] loop
    if to_regclass(s) is not null and not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_v_bill_dues', 'public.biz_v_bill_lines', 'public.biz_v_billed_service', 'public.biz_v_billing_config', 'public.biz_v_due_date_history'] loop
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_apartment_today(uuid)', 'public.biz_extend_due_date(uuid,date,text)', 'public.biz_set_billing_config(uuid,date,text,integer,integer,integer,text,text,text)', 'public.biz_set_water_billing_month(uuid,date)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
