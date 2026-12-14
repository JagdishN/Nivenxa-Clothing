-- LIVING FINANCIAL CONTROLS (package 7d, 20261231950000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231950000_living_financial_controls.sql was applied and clients must be stopped from using it.
-- It REVOKES EXECUTE on 5 client function(s) and SELECT on 0 table(s) and 1 view(s) from signed-in users. It deletes nothing. Requests already made stay. Refunds, reversals, adjustments and reimbursement settlements cannot be made by signed-in users until this is re-enabled (they were not left running without the threshold); recovery confirmations, objection closing and exceptional recovery also stop.
-- To resume: financial-controls-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_financial_requests') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_close_recovery_objection(uuid,text,text)', 'public.biz_confirm_governance_recovery(uuid,boolean,text,text)', 'public.biz_decide_financial_request(uuid,boolean,text)', 'public.biz_recovery_request_can_confirm(uuid)', 'public.biz_request_governance_recovery_exceptional(uuid,text,text)']::text[] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); end if;
  end loop;
  foreach s in array array['public.biz_v_financial_requests']::text[] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); end if;
  end loop;
end $$;
commit;
