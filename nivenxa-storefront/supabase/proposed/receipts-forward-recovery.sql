-- LIVING RECEIPTS (package 6x, 20261231800000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231800000_living_receipts.sql was applied and clients must be stopped from using it.
-- It REVOKES EXECUTE on 1 client function(s) and SELECT on 1 table(s) and 1 view(s) from signed-in users. It deletes nothing. Receipts already issued stay, and payments still get their receipt when they are recorded; they are only hidden until this is re-enabled.
-- To resume: receipts-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_receipts') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_issue_missing_receipts(uuid)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); end if;
  end loop;
  foreach s in array array['public.biz_receipts', 'public.biz_v_receipts'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); end if;
  end loop;
end $$;
commit;
