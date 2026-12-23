-- LIVING BROKEN-METER LIFECYCLE (package 6o, 20261229): RE-ENABLE after meter-faults-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted for this package: SELECT on its tables and views and EXECUTE on its client-callable functions to signed-in users (never on internal helpers, never to anon or PUBLIC).
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege, so it cannot restore access to a weakened database. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_meter_faults') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_meter_fault_charges', 'public.biz_meter_fault_events', 'public.biz_meter_fault_notices', 'public.biz_meter_fault_policies', 'public.biz_meter_faults', 'public.biz_meter_replacements'] loop
    if to_regclass(s) is not null and not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_v_meter_evidence', 'public.biz_v_meter_fault_charges', 'public.biz_v_meter_fault_events', 'public.biz_v_meter_fault_notices', 'public.biz_v_meter_fault_policy', 'public.biz_v_meter_faults', 'public.biz_v_meter_health', 'public.biz_v_meter_replacements'] loop
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_meter_evidence_register(text,uuid,text,text,text,bigint,text)', 'public.biz_meter_fault_acknowledge(uuid)', 'public.biz_meter_fault_apply_charges(uuid)', 'public.biz_meter_fault_charge_preview(uuid)', 'public.biz_meter_fault_close(uuid,text)', 'public.biz_meter_fault_confirm(uuid,numeric,text)', 'public.biz_meter_fault_report(uuid,date,text)', 'public.biz_meter_fault_run(uuid,date)', 'public.biz_meter_fault_set_policy(uuid,date,integer,integer,integer,jsonb,numeric,boolean,boolean,integer,text)', 'public.biz_meter_replacement_authorise_recovery(uuid,text)', 'public.biz_meter_replacement_link_expense(uuid,uuid)', 'public.biz_meter_replacement_record(uuid,text,date,numeric,text,numeric,numeric,numeric,text)', 'public.biz_meter_replacement_verify(uuid,text)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
