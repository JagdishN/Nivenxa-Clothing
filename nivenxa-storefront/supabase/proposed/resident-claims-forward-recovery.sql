-- LIVING RESIDENT EXPENSE CLAIMS (package 7l, 20261231999700): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo).
-- It REVOKES EXECUTE on the three new client functions that change a claim (return for correction, claim update, duplicate review): no claim can be returned, edited or reviewed while a defect is examined.
-- It deliberately leaves the replaced expense functions (submit, approve, reject, documents) in place: their new rules only ADD refusals (who may decide, duplicate review), and putting the earlier versions back
-- would remove those protections. A flagged claim then simply waits. biz_claim_decision_status stays callable because the managers' review view reads it. It deletes nothing and changes no record.
-- A defect in a replaced function needs a corrected migration, approved separately. To resume: resident-claims-forward-recovery-reenable.sql. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_expense_events') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_return_expense(uuid,text)', 'public.biz_update_expense_claim(uuid,numeric,date,text,text,text,uuid)', 'public.biz_review_duplicate(uuid,text,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', s);
  end loop;
end $$;
commit;
