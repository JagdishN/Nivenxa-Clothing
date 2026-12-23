-- LIVING LATE PAYMENT CHARGES (package 7f, 20261231970000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231970000_living_late_charges.sql was applied and clients must be stopped from using it.
-- It REVOKES EXECUTE on 9 client function(s) and SELECT on 0 table(s) and 4 view(s) from signed-in users. It deletes nothing. Charges, waivers and reversals already posted stay in the ledger and the reports, and payments still settle open late charges. Nothing new can be proposed, prepared, posted, waived or reversed until this is re-enabled.
-- To resume: late-charges-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_late_charges') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_decide_late_charge_policy(uuid,boolean,text)', 'public.biz_late_charge_corrections(uuid)', 'public.biz_post_late_charges(uuid,uuid[])', 'public.biz_prepare_late_charges(uuid,date)', 'public.biz_propose_late_charge_policy(uuid,date,boolean,text,numeric,text,integer,numeric,boolean,boolean,text)', 'public.biz_raise_bill_dispute(uuid,numeric,text)', 'public.biz_resolve_bill_dispute(uuid,text)', 'public.biz_reverse_late_charge(uuid,numeric,text,text)', 'public.biz_waive_late_charge(uuid,numeric,text,text)']::text[] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); end if;
  end loop;
  foreach s in array array['public.biz_v_late_charges', 'public.biz_v_late_charge_proposals', 'public.biz_v_late_charge_policies', 'public.biz_v_bill_disputes']::text[] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); end if;
  end loop;
end $$;
commit;
