-- LIVING ROLE EXPIRY AT THE APARTMENT'S LOCAL TIME (package 7m, 20261231999800, CS-02): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo).
-- It REVOKES EXECUTE on the direct date-based role functions (biz_grant_role, biz_remove_role) and on biz_preview_role_end: no role can be given a future date, or ended on a date,
-- while a defect is examined. Governance requests and decisions keep working (they need no date: a removal ends at the moment of approval), and every permission check keeps
-- using the stored instants. It deliberately does NOT put the UTC-day checks back: that would move every role end set since the package and could extend a permission.
-- It deletes nothing and changes no record. A defect in the checks needs a corrected migration, approved separately. To resume: role-expiry-forward-recovery-reenable.sql.
-- Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fnd_management_roles' and column_name = 'valid_period') then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_grant_role(uuid,text,date)', 'public.biz_remove_role(uuid,text,date)', 'public.biz_preview_role_end(uuid,text,date)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', s);
  end loop;
end $$;
commit;
