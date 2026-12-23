-- LIVING BILLING TIMING COMPLETION (package 6i, 20261224): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261224100000_living_billing_timing_completion.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 5 client function(s) and SELECT on its 6 table(s) and 5 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working.
-- To resume: billing-timing-completion-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regclass('public.biz_flat_due_extensions') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_apply_service_gap_adjustment(uuid,uuid,boolean)', 'public.biz_create_supplementary_period(uuid,date,text,text,boolean)', 'public.biz_decide_service_gap(uuid,text,text,date,integer,boolean)', 'public.biz_extend_flat_due_date(uuid,date,text,boolean)', 'public.biz_transition_preview(uuid,date,text,text)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_flat_due_extensions', 'public.biz_period_skipped_service', 'public.biz_service_gap_decisions', 'public.biz_service_gap_lines', 'public.biz_service_gap_schedule', 'public.biz_service_gaps', 'public.biz_v_flat_due_extensions', 'public.biz_v_service_gap_schedule', 'public.biz_v_service_gaps', 'public.biz_v_skipped_service', 'public.biz_v_supplementary_periods'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_apply_service_gap_adjustment(uuid,uuid,boolean)', 'public.biz_create_supplementary_period(uuid,date,text,text,boolean)', 'public.biz_decide_service_gap(uuid,text,text,date,integer,boolean)', 'public.biz_extend_flat_due_date(uuid,date,text,boolean)', 'public.biz_transition_preview(uuid,date,text,text)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
