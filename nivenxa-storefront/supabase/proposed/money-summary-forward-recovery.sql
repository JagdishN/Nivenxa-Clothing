-- LIVING FLAT MONEY SUMMARY (package 7b, 20261231930000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231930000_living_resident_money_summary.sql was applied and clients must be stopped from using it.
-- It REVOKES EXECUTE on 0 client function(s) and SELECT on 0 table(s) and 1 view(s) from signed-in users. It deletes nothing. Nothing is lost: it is one read-only view. The resident home page says the figures are not available until this is re-enabled.
-- To resume: money-summary-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_v_flat_money_summary') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array[]::text[] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); end if;
  end loop;
  foreach s in array array['public.biz_v_flat_money_summary']::text[] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); end if;
  end loop;
end $$;
commit;
