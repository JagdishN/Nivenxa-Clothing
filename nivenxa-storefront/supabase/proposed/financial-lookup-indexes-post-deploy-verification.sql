-- LIVING FINANCIAL LOOKUP INDEXES (R44, 20261231999000): POST-DEPLOYMENT VERIFICATION. READ-ONLY: one SELECT. Run AFTER the package (runner --post-verify, expecting OVERALL PASS).
-- The runner runs it INSIDE the migration transaction, while the new indexes hold their table locks: it is kept to catalogue checks only (no table scans), so writes wait
-- as briefly as possible. The ledger cannot change through this package; its balance is checked before (pre-check) and by the strict reconciliation afterwards.
with want(n, def) as (values
  ('biz_payment_allocations_bill', 'CREATE INDEX biz_payment_allocations_bill ON public.biz_payment_allocations USING btree (bill_id)'),
  ('biz_payment_allocations_payment', 'CREATE INDEX biz_payment_allocations_payment ON public.biz_payment_allocations USING btree (payment_id)'),
  ('biz_maint_bills_flat', 'CREATE INDEX biz_maint_bills_flat ON public.biz_maint_bills USING btree (apartment_id, flat_id)'),
  ('biz_resident_payments_flat', 'CREATE INDEX biz_resident_payments_flat ON public.biz_resident_payments USING btree (apartment_id, flat_id, paid_date)'),
  ('fnd_ledger_entries_fund', 'CREATE INDEX fnd_ledger_entries_fund ON public.fnd_ledger_entries USING btree (apartment_id, fund_id)')),
checks(seq, name, status, detail) as (
  select 10, 'all five indexes exist with exactly the proposed definitions', case when (select count(*) from want w join pg_class c on c.relname = w.n and c.relnamespace = 'public'::regnamespace where pg_get_indexdef(c.oid) = w.def) = 5 then 'PASS' else 'FAIL' end,
    (select count(*) from want w join pg_class c on c.relname = w.n and c.relnamespace = 'public'::regnamespace where pg_get_indexdef(c.oid) = w.def)::text || ' of 5 match'
  union all
  select 20, 'every one is valid and ready (no failed or half-built index)', case when (select count(*) from want w join pg_class c on c.relname = w.n and c.relnamespace = 'public'::regnamespace join pg_index i on i.indexrelid = c.oid where i.indisvalid and i.indisready) = 5 then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'none is unique or partial (an index here must never change which rows are allowed)', case when not exists (select 1 from want w join pg_class c on c.relname = w.n and c.relnamespace = 'public'::regnamespace join pg_index i on i.indexrelid = c.oid where i.indisunique or i.indpred is not null) then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'no invalid index exists anywhere in the public schema', case when not exists (select 1 from pg_index i join pg_class c on c.oid = i.indexrelid where c.relnamespace = 'public'::regnamespace and not i.indisvalid) then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'row-level security is still on every foundation and business table and clients still cannot write', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 70, 'informational: size of the five indexes', 'INFO', pg_size_pretty((select coalesce(sum(pg_relation_size(c.oid)), 0) from want w join pg_class c on c.relname = w.n and c.relnamespace = 'public'::regnamespace))
)
select 0 as seq, 'OVERALL: financial lookup indexes post-deployment verification' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
