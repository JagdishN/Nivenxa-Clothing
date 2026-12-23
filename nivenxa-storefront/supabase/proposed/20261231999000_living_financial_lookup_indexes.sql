-- NIVENXA LIVING: FINANCIAL LOOKUP INDEXES (R44, document 25). PROPOSED, NOT APPLIED to staging or production. A SEPARATE package, outside the
-- 42-package manifest; applied after 7j (20261231997000) through scripts/ops/migrate.cjs, inside the runner's single transaction.
-- Five indexes, each justified by a measured query plan (200 apartments x 40 flats x 24 months). ADDITIVE ONLY: no table, column, constraint,
-- policy, function, view, grant or row changes. An index changes no query result; it only changes how rows are found.
-- Plain CREATE INDEX (never CONCURRENTLY: the runner refuses it inside a transaction). It takes a SHARE lock on each table for the build:
-- reads continue, writes to that table wait until the transaction commits (measured: milliseconds at staging and production volume).
-- Companions: financial-lookup-indexes-pre-check.sql, financial-lookup-indexes-post-deploy-verification.sql, financial-lookup-indexes-forward-recovery.sql.
do $$
begin
  if to_regclass('public.biz_payment_allocations') is null or to_regclass('public.biz_maint_bills') is null or to_regclass('public.biz_resident_payments') is null or to_regclass('public.fnd_ledger_entries') is null
  then raise exception 'R44: the foundation (1) and business (3) packages must be installed first'; end if;
  if exists (select 1 from pg_class where relnamespace = 'public'::regnamespace and relname in ('biz_payment_allocations_bill', 'biz_payment_allocations_payment', 'biz_maint_bills_flat', 'biz_resident_payments_flat', 'fnd_ledger_entries_fund'))
  then raise exception 'R44: an index with one of these names already exists (this package has already been applied)'; end if;
end $$;

-- Which payments settled a bill (bill screen, reversals, dues, views) / which bills one payment settled (payment screen, receipts, reversals).
create index biz_payment_allocations_bill on public.biz_payment_allocations (bill_id);
create index biz_payment_allocations_payment on public.biz_payment_allocations (payment_id);
-- One flat's bills across periods (flat statement, resident "My bills", dues by flat).
create index biz_maint_bills_flat on public.biz_maint_bills (apartment_id, flat_id);
-- One flat's payments, newest first (payment history, receipts, resident view).
create index biz_resident_payments_flat on public.biz_resident_payments (apartment_id, flat_id, paid_date);
-- Fund balances (fund statement, reserve and operating balances, reconciliation by fund).
create index fnd_ledger_entries_fund on public.fnd_ledger_entries (apartment_id, fund_id);

do $$
begin
  if (select count(*) from pg_index i join pg_class c on c.oid = i.indexrelid where c.relnamespace = 'public'::regnamespace and i.indisvalid and i.indisready
      and c.relname in ('biz_payment_allocations_bill', 'biz_payment_allocations_payment', 'biz_maint_bills_flat', 'biz_resident_payments_flat', 'fnd_ledger_entries_fund')) <> 5
  then raise exception 'R44: expected 5 valid indexes'; end if;
end $$;
