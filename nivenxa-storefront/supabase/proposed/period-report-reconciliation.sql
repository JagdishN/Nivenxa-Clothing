-- LIVING COMBINED FINANCIAL PERIOD REPORT (package 6e, 20261220): RECONCILIATION. READ-ONLY: one SELECT. For EVERY apartment and EVERY month that has ledger activity it evaluates the report's own checks and reports the months that fail: published billing must equal the
-- ledger's billing entries, collections must equal the ledger's receipts, the bridge from the operating result to the movement in cash must close with nothing unexplained, and the water gap identity must hold. Run as the database owner (it calls the internal
-- report function, which has no caller check, so that it can cover all apartments). Nothing is changed.
with months as (
  select distinct t.apartment_id, date_trunc('month', t.txn_date)::date as month from public.fnd_ledger_transactions t
), reports as (
  select m.apartment_id, m.month, public.biz_i_period_financial_report(m.apartment_id, m.month) as r from months m
), checks(seq, name, status, detail) as (
  select 10, 'billing equals the ledger in every month (published bill items against the maintenance income and recovery billing entries)',
         case when (select count(*) from reports where not (r->'checks'->>'billing_equals_ledger')::boolean) = 0 then 'PASS' else 'FAIL' end,
         coalesce((select string_agg(apartment_id || ' ' || month || ' diff=' || (r->'checks'->>'billing_difference'), '; ') from reports where not (r->'checks'->>'billing_equals_ledger')::boolean), '')
  union all
  select 20, 'collections equal the ledger in every month (posted cash-method payments against the bank and cash debits of their transactions)',
         case when (select count(*) from reports where not (r->'checks'->>'collections_equal_ledger')::boolean) = 0 then 'PASS' else 'FAIL' end,
         coalesce((select string_agg(apartment_id || ' ' || month || ' diff=' || (r->'checks'->>'collections_difference'), '; ') from reports where not (r->'checks'->>'collections_equal_ledger')::boolean), '')
  union all
  select 30, 'the bridge from the operating result to the movement in cash closes in every month (no unexplained difference)',
         case when (select count(*) from reports where not (r->'checks'->>'bridge_closes')::boolean) = 0 then 'PASS' else 'FAIL' end,
         coalesce((select string_agg(apartment_id || ' ' || month || ' diff=' || (r->'checks'->>'bridge_difference'), '; ') from reports where not (r->'checks'->>'bridge_closes')::boolean), '')
  union all
  select 40, 'the water gap identity holds wherever a water billing exists (gap = cost - individual charges - common water recovered - funded by the association)',
         case when (select count(*) from reports where (r->'checks'->>'water_gap_identity') = 'false') = 0 then 'PASS' else 'FAIL' end,
         coalesce((select string_agg(apartment_id || ' ' || month, '; ') from reports where (r->'checks'->>'water_gap_identity') = 'false'), '')
  union all
  select 50, 'informational: apartments and months covered', 'INFO', 'apartments=' || (select count(distinct apartment_id) from reports) || ' months=' || (select count(*) from reports)
)
select 0 as seq, 'OVERALL: period report reconciliation' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
