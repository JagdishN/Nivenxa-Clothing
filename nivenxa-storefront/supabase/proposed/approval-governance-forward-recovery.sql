-- LIVING APPROVAL GOVERNANCE (package 6y, 20261231900000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231900000_living_approval_governance.sql was applied and clients must be stopped from using it.
-- It REVOKES EXECUTE on 11 client function(s) and SELECT on 1 table(s) and 3 view(s) from signed-in users. It deletes nothing. Requests already made stay. Switching off stops new governance requests, decisions and recovery; the guards on roles stay on, so an approver still cannot be removed by one person alone.
-- To resume: approval-governance-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_governance_requests') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_approval_capacity(uuid)', 'public.biz_close_recovery_objection(uuid,text)', 'public.biz_complete_governance_recovery(uuid)', 'public.biz_confirm_governance_recovery(uuid,boolean,text)', 'public.biz_object_governance_recovery(uuid,text)', 'public.biz_recovery_can_confirm(uuid,date)', 'public.biz_revoke_recovery_confirmation(uuid,text)', 'public.biz_decide_governance_change(uuid,boolean,text)', 'public.biz_request_governance_change(uuid,text,uuid,text,boolean,text)', 'public.biz_request_governance_recovery(uuid,text)', 'public.biz_withdraw_governance_recovery(uuid,text)']::text[] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); end if;
  end loop;
  foreach s in array array['public.biz_governance_requests', 'public.biz_v_governance_requests', 'public.biz_v_governance_recovery', 'public.biz_v_recovery_objections']::text[] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); end if;
  end loop;
end $$;
commit;
