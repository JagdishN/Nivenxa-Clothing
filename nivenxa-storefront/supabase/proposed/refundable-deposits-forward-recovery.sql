-- LIVING REFUNDABLE DEPOSITS (package 7a, 20261231920000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231920000_living_refundable_deposits.sql was applied and clients must be stopped from using it.
-- It REVOKES EXECUTE on 5 client function(s) and SELECT on 2 table(s) and 3 view(s) from signed-in users. It deletes nothing. Deposits already recorded stay in the ledger, the reports and the receipts; nothing new can be collected, refunded or deducted until this is re-enabled.
-- To resume: refundable-deposits-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_deposits') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_add_deposit_purpose(uuid,text,text)', 'public.biz_collect_deposit(uuid,text,date,text,numeric,text,text,text,uuid,text,text)', 'public.biz_deduct_deposit(uuid,text,date,numeric,text)', 'public.biz_refund_deposit(uuid,text,date,numeric,text,text,text,text)', 'public.biz_set_deposit_purpose_active(uuid,boolean)']::text[] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); end if;
  end loop;
  foreach s in array array['public.biz_deposit_purposes', 'public.biz_deposits', 'public.biz_v_deposit_purposes', 'public.biz_v_deposits', 'public.biz_v_deposit_entries']::text[] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); end if;
  end loop;
end $$;
commit;
