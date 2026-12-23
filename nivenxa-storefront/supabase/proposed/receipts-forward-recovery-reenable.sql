-- LIVING RECEIPTS (package 6x, 20261231800000): RE-ENABLE after receipts-forward-recovery.sql. NOT a migration. Restores exactly what the migration granted to signed-in users.
-- It refuses to run unless row-level security is still enabled on every table of the package and no client holds a write privilege. Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_receipts') is null then raise exception 'the package is not installed'; end if;
  foreach s in array array['public.biz_receipts'] loop
    if not (select relrowsecurity from pg_class where oid = to_regclass(s)) then raise exception 'row-level security is disabled on %: do not re-enable', s; end if;
    if has_table_privilege('authenticated', to_regclass(s), 'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'a client holds a write privilege on %: do not re-enable', s; end if;
    execute format('grant select on %s to authenticated', s);
  end loop;
  foreach s in array array['public.biz_v_receipts'] loop execute format('grant select on %s to authenticated', s); end loop;
  foreach s in array array['public.biz_issue_missing_receipts(uuid)'] loop execute format('grant execute on function %s to authenticated', to_regprocedure(s)); end loop;
end $$;
commit;
