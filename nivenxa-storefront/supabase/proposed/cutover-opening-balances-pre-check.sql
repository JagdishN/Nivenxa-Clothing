-- LIVING CUTOVER, OPENING BALANCES AND HISTORY (package 6u, 20261231): PRE-EXECUTION CHECK. READ-ONLY: one SELECT. Run BEFORE 20261231500000_living_cutover_opening_balances_history.sql (runner --pre-verify, expecting PASS). Nothing is changed.
with checks(seq, name, status, detail) as (
  select 10, 'the configuration approval package (20261231400000, package 6t) is installed', case when to_regclass('public.biz_change_flat_config') is not null then 'PASS' else 'FAIL' end, ''
  union all
  select 20, 'this package is not installed yet (first run only)', case when to_regclass('public.biz_opening_batches') is null then 'PASS' else 'FAIL' end, ''
  union all
  select 30, 'row-level security is on every foundation and business table and clients cannot write', case when (select count(*) from pg_class c where c.relnamespace = 'public'::regnamespace and (c.relname like 'fnd\_%' or c.relname like 'biz\_%') and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE'))) = 0 then 'PASS' else 'FAIL' end, ''
  union all
  select 40, 'the sixteen earlier Living tables the freeze protects all exist', case when (select count(*) from unnest(array['public.living_maintenance_months', 'public.living_flat_ledger', 'public.living_payments', 'public.living_expenses', 'public.living_reimbursement_settlements', 'public.living_advance_transfers', 'public.living_water_readings', 'public.living_water_bill_snapshots', 'public.living_water_supply_costs', 'public.living_financial_statements', 'public.living_event_collections', 'public.living_event_expenses', 'public.living_slab_configs', 'public.living_tanker_rates', 'public.living_bill_documents', 'public.living_apartments']) s where to_regclass(s) is not null) = 16 then 'PASS' else 'FAIL' end, ''
  union all
  select 50, 'every freeze-protected table names its apartment', case when (select count(*) from pg_attribute a where a.attrelid = any (array(select to_regclass(s)::oid from unnest(array['public.living_maintenance_months', 'public.living_flat_ledger', 'public.living_payments', 'public.living_expenses', 'public.living_reimbursement_settlements', 'public.living_advance_transfers', 'public.living_water_readings', 'public.living_water_bill_snapshots', 'public.living_water_supply_costs', 'public.living_financial_statements', 'public.living_event_collections', 'public.living_event_expenses', 'public.living_slab_configs', 'public.living_tanker_rates', 'public.living_bill_documents']) s)) and a.attname = 'apartment_id' and not a.attisdropped) = 15 then 'PASS' else 'FAIL' end, ''
  union all
  select 60, 'informational: ledger entries of kind opening that already exist (they stay valid)', 'INFO', (select count(*)::text from public.fnd_ledger_transactions where kind = 'opening')
)
select 0 as seq, 'OVERALL: cutover-opening-balances pre-execution check' as check_name, case when exists (select 1 from checks where status = 'FAIL') then 'FAIL' else 'PASS' end as status, '' as detail
union all select seq, name, status, detail from checks order by seq;
