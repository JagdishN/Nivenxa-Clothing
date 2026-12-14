-- LIVING PAYMENT SETTLEMENT (package 7g, 20261231980000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231980000_living_payment_settlement.sql was applied and clients must be stopped from using it.
-- It REVOKES EXECUTE on 3 client function(s) and SELECT on 0 table(s) and 3 view(s) from signed-in users. It deletes nothing. Settlements, unapplied money and payment requests already recorded stay, in the records and the ledger. Signed-in users cannot preview a remainder, record a payment with a selection or apply unapplied money until this is re-enabled; payments without a selection still work and still settle charge adjustments.
-- To resume: payment-settlement-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_adjustment_allocations') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_preview_payment_remainder(uuid,uuid,numeric,jsonb)', 'public.biz_record_resident_payment_v2(uuid,text,date,uuid,numeric,text,text,text,text,jsonb,text[])', 'public.biz_apply_unapplied_money(uuid,text,jsonb,numeric,text)']::text[] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); end if;
  end loop;
  foreach s in array array['public.biz_v_manual_adjustments', 'public.biz_v_payment_settlements', 'public.biz_v_unapplied_money']::text[] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); end if;
  end loop;
end $$;
commit;
