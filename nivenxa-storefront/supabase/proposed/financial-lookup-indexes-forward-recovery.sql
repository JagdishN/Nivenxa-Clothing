-- LIVING FINANCIAL LOOKUP INDEXES (R44, 20261231999000): FORWARD RECOVERY (an emergency switch for THIS package only, NOT a migration).
-- Use only if one of the five indexes is found to harm the database (for example a write-heavy table slowed beyond tolerance). It DROPS the five
-- indexes and nothing else; no row, result or permission changes (an index changes no query result). Lookups return to the earlier plans.
-- DROP INDEX takes an ACCESS EXCLUSIVE lock on the table for the moment of the drop: run it in a quiet period. Idempotent; one transaction.
-- The migration history keeps the package as applied; record this recovery with its approval reference in the run log.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
drop index if exists public.biz_payment_allocations_bill;
drop index if exists public.biz_payment_allocations_payment;
drop index if exists public.biz_maint_bills_flat;
drop index if exists public.biz_resident_payments_flat;
drop index if exists public.fnd_ledger_entries_fund;
commit;
