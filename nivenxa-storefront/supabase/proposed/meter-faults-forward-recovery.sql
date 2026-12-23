-- LIVING BROKEN-METER LIFECYCLE (package 6o, 20261229): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261229100000_living_meter_faults.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 13 client function(s) and SELECT on its 6 table(s) and 8 view(s) from signed-in users. It deletes nothing: every row, the ledger and the audit trail stay as they are. Other packages keep working.
-- To resume: meter-faults-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text; n_f int := 0; n_t int := 0;
begin
  if to_regclass('public.biz_meter_faults') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_meter_evidence_register(text,uuid,text,text,text,bigint,text)', 'public.biz_meter_fault_acknowledge(uuid)', 'public.biz_meter_fault_apply_charges(uuid)', 'public.biz_meter_fault_charge_preview(uuid)', 'public.biz_meter_fault_close(uuid,text)', 'public.biz_meter_fault_confirm(uuid,numeric,text)', 'public.biz_meter_fault_report(uuid,date,text)', 'public.biz_meter_fault_run(uuid,date)', 'public.biz_meter_fault_set_policy(uuid,date,integer,integer,integer,jsonb,numeric,boolean,boolean,integer,text)', 'public.biz_meter_replacement_authorise_recovery(uuid,text)', 'public.biz_meter_replacement_link_expense(uuid,uuid)', 'public.biz_meter_replacement_record(uuid,text,date,numeric,text,numeric,numeric,numeric,text)', 'public.biz_meter_replacement_verify(uuid,text)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); n_f := n_f + 1; end if;
  end loop;
  foreach s in array array['public.biz_meter_fault_charges', 'public.biz_meter_fault_events', 'public.biz_meter_fault_notices', 'public.biz_meter_fault_policies', 'public.biz_meter_faults', 'public.biz_meter_replacements', 'public.biz_v_meter_evidence', 'public.biz_v_meter_fault_charges', 'public.biz_v_meter_fault_events', 'public.biz_v_meter_fault_notices', 'public.biz_v_meter_fault_policy', 'public.biz_v_meter_faults', 'public.biz_v_meter_health', 'public.biz_v_meter_replacements'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); n_t := n_t + 1; end if;
  end loop;
  raise notice 'revoked: % functions, % tables and views', n_f, n_t;
  if exists (select 1 from unnest(array['public.biz_meter_evidence_register(text,uuid,text,text,text,bigint,text)', 'public.biz_meter_fault_acknowledge(uuid)', 'public.biz_meter_fault_apply_charges(uuid)', 'public.biz_meter_fault_charge_preview(uuid)', 'public.biz_meter_fault_close(uuid,text)', 'public.biz_meter_fault_confirm(uuid,numeric,text)', 'public.biz_meter_fault_report(uuid,date,text)', 'public.biz_meter_fault_run(uuid,date)', 'public.biz_meter_fault_set_policy(uuid,date,integer,integer,integer,jsonb,numeric,boolean,boolean,integer,text)', 'public.biz_meter_replacement_authorise_recovery(uuid,text)', 'public.biz_meter_replacement_link_expense(uuid,uuid)', 'public.biz_meter_replacement_record(uuid,text,date,numeric,text,numeric,numeric,numeric,text)', 'public.biz_meter_replacement_verify(uuid,text)']) x where to_regprocedure(x) is not null and has_function_privilege('authenticated', to_regprocedure(x), 'EXECUTE')) then raise exception 'a package function is still callable by clients'; end if;
end $$;
commit;
