-- LIVING EARLIER-RECORD PROTECTION (package 7o, 20261231999900, RE-01 to RE-06 and RE-17): RE-ENABLE after earlier-record-protection-forward-recovery.sql, once the defect is understood. Puts the guards of the package back.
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
do $$
declare t text;
begin
  foreach t in array array['living_maintenance_months', 'living_flat_ledger', 'living_advance_transfers', 'living_water_readings', 'living_water_supply_costs', 'living_water_bill_snapshots', 'living_reimbursement_settlements'] loop
    execute format('create trigger living_records_guard before insert or update or delete on public.%I for each row execute function public.living_i_records_guard()', t);
  end loop;
end $$;
create trigger living_records_guard before insert or update or delete on public.living_financial_statements for each row execute function public.living_i_closed_guard();
create trigger living_records_guard before delete on public.living_expenses for each row execute function public.living_i_expense_guard();
commit;
