-- LIVING AUTOMATIC BILL ADJUSTMENT (package 7e, 20261231960000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231960000_living_automatic_bill_adjustments.sql was applied and clients must be stopped from using it.
-- It REVOKES EXECUTE on 6 client function(s) and SELECT on 0 table(s) and 2 view(s) from signed-in users. It deletes nothing. Adjustments already made stay in the ledger and the history. Signed-in users cannot change the policy, preview or read the adjustment history until this is re-enabled. Publishing still applies an approved policy; to stop that too, withdraw the policy.
-- To resume: bill-adjustments-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_bill_adjustments') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_decide_adjustment_policy(uuid,boolean,text)', 'public.biz_preview_bill_adjustments(uuid,date)', 'public.biz_propose_adjustment_policy(uuid,date,boolean,text,text)', 'public.biz_release_transferred_advance(uuid,text)', 'public.biz_set_adjustment_exclusion(uuid,boolean,text)', 'public.biz_set_reimbursement_mode(uuid,text,text)']::text[] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); end if;
  end loop;
  foreach s in array array['public.biz_v_bill_adjustments', 'public.biz_v_adjustment_settings']::text[] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); end if;
  end loop;
end $$;
commit;
