-- LIVING ADVANCE TRANSFER BETWEEN FLATS (package 7c, 20261231940000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231940000_living_advance_transfers.sql was applied and clients must be stopped from using it.
-- It REVOKES EXECUTE on 4 client function(s) and SELECT on 0 table(s) and 1 view(s) from signed-in users. It deletes nothing. Moves already posted stay in the ledger and the reports. Nothing new can be moved, decided or reversed until this is re-enabled; advances can still be applied to dues or refunded as before.
-- To resume: advance-transfers-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_advance_transfers') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_decide_advance_transfer(uuid,boolean,text)', 'public.biz_preview_advance_transfer(uuid,uuid,uuid,numeric)', 'public.biz_reverse_advance_transfer(uuid,text,date)', 'public.biz_transfer_advance(uuid,text,date,uuid,uuid,numeric,text,text,text)']::text[] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); end if;
  end loop;
  foreach s in array array['public.biz_v_advance_transfers']::text[] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); end if;
  end loop;
end $$;
commit;
