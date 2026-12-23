-- LIVING STATEMENT CASH BASIS (package 7u, 20261231999960): ENDS THE PAUSE (see statement-cash-basis-forward-recovery.sql). Nothing recorded is changed. Idempotent; one transaction.
begin;
do $$ begin if to_regclass('public.living_statement_details') is null then raise exception 'the package is not installed'; end if; end $$;
alter table public.living_financial_statements disable trigger living_hold_money;
alter table public.living_reimbursement_settlements disable trigger living_hold_money;
alter table public.living_expenses disable trigger living_hold_money;
commit;
