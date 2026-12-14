-- LIVING APPROVAL GOVERNANCE (package 6y, 20261231900000): RE-ENABLE after approval-governance-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted to signed-in users.
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_governance_requests') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_governance_requests']::text[] loop
    if not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    execute format('grant select on %s to authenticated', s);
  end loop;
  foreach s in array array['public.biz_v_governance_requests', 'public.biz_v_governance_recovery', 'public.biz_v_recovery_objections']::text[] loop execute format('grant select on %s to authenticated', s); end loop;
  foreach s in array array['public.biz_approval_capacity(uuid)', 'public.biz_close_recovery_objection(uuid,text)', 'public.biz_complete_governance_recovery(uuid)', 'public.biz_confirm_governance_recovery(uuid,boolean,text)', 'public.biz_object_governance_recovery(uuid,text)', 'public.biz_recovery_can_confirm(uuid,date)', 'public.biz_revoke_recovery_confirmation(uuid,text)', 'public.biz_decide_governance_change(uuid,boolean,text)', 'public.biz_request_governance_change(uuid,text,uuid,text,boolean,text)', 'public.biz_request_governance_recovery(uuid,text)', 'public.biz_withdraw_governance_recovery(uuid,text)']::text[] loop if to_regprocedure(s) is not null then execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end if; end loop;
end $$;
commit;
