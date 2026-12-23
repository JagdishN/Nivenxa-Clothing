-- LIVING BILLING TIMING COMPLETION (package 6i, 20261224): RE-ENABLE after billing-timing-completion-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted for this package: SELECT on its tables and views and EXECUTE on its client-callable functions to signed-in users (never on internal helpers, never to anon or PUBLIC).
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege, so it cannot restore access to a weakened database. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_flat_due_extensions') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_flat_due_extensions', 'public.biz_period_skipped_service', 'public.biz_service_gap_decisions', 'public.biz_service_gap_lines', 'public.biz_service_gap_schedule', 'public.biz_service_gaps'] loop
    if to_regclass(s) is not null and not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if to_regclass(s) is not null and has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_v_flat_due_extensions', 'public.biz_v_service_gap_schedule', 'public.biz_v_service_gaps', 'public.biz_v_skipped_service', 'public.biz_v_supplementary_periods'] loop
    if to_regclass(s) is not null then execute format('grant select on %s to authenticated', s); end if;
  end loop;
  foreach s in array array['public.biz_apply_service_gap_adjustment(uuid,uuid,boolean)', 'public.biz_create_supplementary_period(uuid,date,text,text,boolean)', 'public.biz_decide_service_gap(uuid,text,text,date,integer,boolean)', 'public.biz_extend_flat_due_date(uuid,date,text,boolean)', 'public.biz_transition_preview(uuid,date,text,text)'] loop
    if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if;
  end loop;
end $$;
commit;
