-- LIVING POSTING PERMISSIONS (package 6v, 20261231600000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231600000_living_posting_permissions.sql was applied and clients must be stopped from using it.
-- It REVOKES EXECUTE on 4 client function(s) and SELECT on 1 table(s) and 1 view(s) from signed-in users. It deletes nothing. It does NOT give the low-level posting functions back to anybody: that would reopen the gap this package closes. Making the approval rule less strict stays impossible until this is re-enabled.
-- To resume: posting-permissions-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_approval_policy_requests') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_propose_approval_policy(uuid,text,numeric,text)', 'public.biz_decide_approval_policy(uuid,boolean,text)', 'public.biz_opening_problems(uuid)', 'public.biz_opening_totals(uuid)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); end if;
  end loop;
  foreach s in array array['public.biz_approval_policy_requests', 'public.biz_v_approval_policy_requests'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); end if;
  end loop;
end $$;
commit;
