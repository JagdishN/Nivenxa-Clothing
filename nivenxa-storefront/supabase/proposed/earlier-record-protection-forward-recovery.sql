-- LIVING EARLIER-RECORD PROTECTION (package 7o, 20261231999900, RE-01 to RE-06 and RE-17): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration).
-- It takes the guards off the nine earlier-record tables: the database then accepts what it accepted before 7o. The five operations stay, because the application calls them.
-- It changes no record and loses none, whatever was recorded since. While the guards are off only the application protects closed months. To resume: earlier-record-protection-forward-recovery-reenable.sql.
-- Idempotent; one transaction.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $$ begin if to_regprocedure('public.living_i_closed_guard()') is null then raise exception 'the package is not installed'; end if; end $$;
do $$
declare t text;
begin
  foreach t in array array['living_maintenance_months', 'living_flat_ledger', 'living_advance_transfers', 'living_water_readings', 'living_water_supply_costs', 'living_water_bill_snapshots', 'living_reimbursement_settlements', 'living_financial_statements', 'living_expenses'] loop
    execute format('drop trigger if exists living_records_guard on public.%I', t);
  end loop;
end $$;
commit;
