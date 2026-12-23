-- LIVING ROLE EXPIRY AT THE APARTMENT'S LOCAL TIME (package 7m, 20261231999800, CS-02): RE-ENABLE after role-expiry-forward-recovery.sql, once the defect is understood.
-- Grants EXECUTE on the three functions back to signed-in users only. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fnd_management_roles' and column_name = 'valid_period') then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_grant_role(uuid,text,date)', 'public.biz_remove_role(uuid,text,date)', 'public.biz_preview_role_end(uuid,text,date)'] loop
    execute format('revoke all on function %s from public, anon', s);
    execute format('grant execute on function %s to authenticated', s);
  end loop;
end $$;
commit;
