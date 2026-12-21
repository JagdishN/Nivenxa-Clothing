-- LIVING STATEMENT CASH BASIS (package 7u, 20261231999960): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration).
-- Use it if something in 7u is suspected of being wrong. It does NOT bring the earlier rule back: that rule took expenses paid by residents off the balance twice and accepted repayments above what was owed. Instead it
-- PAUSES the changes this package is about, for signed-in people, with a clear message: publishing a statement, recording a repayment to a resident, and recording, reversing or deleting an expense on the earlier
-- screens. Everything can still be read; payments, bills, readings and the new financial system are not paused. Nothing recorded is changed, and everything recorded since 7u stays valid.
-- Afterwards: correct the cause with a new forward package, then run statement-cash-basis-forward-recovery-reenable.sql. The cumulative verification reports FAIL while the pause is on. Idempotent; one transaction.
begin;
do $$ begin if to_regclass('public.living_statement_details') is null then raise exception 'the package is not installed'; end if; end $$;
alter table public.living_financial_statements enable trigger living_hold_money;
alter table public.living_reimbursement_settlements enable trigger living_hold_money;
alter table public.living_expenses enable trigger living_hold_money;
commit;
