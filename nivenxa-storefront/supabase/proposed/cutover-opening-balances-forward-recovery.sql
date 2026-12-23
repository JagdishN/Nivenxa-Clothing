-- LIVING CUTOVER, OPENING BALANCES AND HISTORY (package 6u, 20261231): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231500000_living_cutover_opening_balances_history.sql was applied and clients must be stopped from using this package until a corrected version is prepared.
-- It REVOKES EXECUTE on this package's 8 client function(s) and SELECT on its 5 table(s) and 4 view(s) from signed-in users. It deletes nothing and it does NOT lift any freeze: history, opening balances, the ledger and every guard stay as they are. To let an apartment's earlier records be edited again BEFORE its opening balances are posted, use the loader's "unfreeze" command.
-- To resume: cutover-opening-balances-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_opening_batches') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_earlier_summary(uuid,date,date)', 'public.biz_opening_add(uuid,text,text,numeric,text,uuid,text,text,text,jsonb)', 'public.biz_opening_confirm(uuid,numeric,boolean,text,jsonb)', 'public.biz_opening_decide(uuid,boolean,text,boolean)', 'public.biz_opening_post(uuid,boolean)', 'public.biz_opening_start(uuid,date)', 'public.biz_opening_submit(uuid)', 'public.biz_opening_withdraw(uuid,text,boolean)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); end if;
  end loop;
  foreach s in array array['public.biz_legacy_freeze', 'public.biz_legacy_load_runs', 'public.biz_legacy_records', 'public.biz_opening_batches', 'public.biz_opening_items', 'public.biz_v_cutover', 'public.biz_v_earlier_records', 'public.biz_v_opening_batches', 'public.biz_v_opening_items'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); end if;
  end loop;
end $$;
commit;
