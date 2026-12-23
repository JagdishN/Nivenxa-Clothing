-- LIVING OTHER INCOME AND TRANSFERS (package 6w, 20261231700000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration, NOT an undo). Use only if a defect is found after 20261231700000_living_other_income_transfers.sql was applied and clients must be stopped from using it.
-- It REVOKES EXECUTE on 10 client function(s) and SELECT on 4 table(s) and 5 view(s) from signed-in users. It deletes nothing. Income and transfers already recorded stay in the ledger and in the reports; nothing new can be recorded, approved or reversed until this is re-enabled.
-- To resume: other-income-forward-recovery-reenable.sql. Idempotent; one transaction; touches only the named objects.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$
declare s text;
begin
  if to_regclass('public.biz_money_entries') is null then raise exception 'the package is not installed: nothing to switch off'; end if;
  foreach s in array array['public.biz_add_income_category(uuid,text,text)', 'public.biz_set_income_category_active(uuid,boolean)', 'public.biz_add_event_fund(uuid,text)', 'public.biz_record_income(uuid,text,date,text,numeric,text,text,text,text,text,uuid,text,text,boolean,uuid,uuid)', 'public.biz_record_transfer(uuid,text,date,numeric,text,text,text,text,text)', 'public.biz_release_prepaid(uuid,text,date,numeric)', 'public.biz_decide_money_entry(uuid,boolean,text)', 'public.biz_reverse_money_entry(uuid,text,date)', 'public.biz_add_money_document(uuid,text,text,text,bigint)', 'public.biz_remove_money_document(uuid,text)'] loop
    if to_regprocedure(s) is not null then execute format('revoke all on function %s from public, anon, authenticated', to_regprocedure(s)); end if;
  end loop;
  foreach s in array array['public.biz_income_categories', 'public.biz_money_entries', 'public.biz_money_entry_decisions', 'public.biz_money_entry_documents', 'public.biz_v_income_categories', 'public.biz_v_funds', 'public.biz_v_money_entries', 'public.biz_v_money_documents', 'public.biz_v_other_income'] loop
    if to_regclass(s) is not null then execute format('revoke all on %s from public, anon, authenticated', s); end if;
  end loop;
end $$;
commit;
